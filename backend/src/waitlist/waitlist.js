import { Router } from 'express'
import { componentsUnreadySql, conflict, expireReservations, getRequest, overdueSql, requireStudent, reservedSql } from '../borrowing/borrowing.js'
import { borrowingRange, isDeskRange, nextDeskDay } from '../borrowing/borrowing-policy.js'
import { transaction } from '../db/db.js'
import { invalid, notFound, object, positiveInt } from '../http.js'
import { requireNoOverdue } from '../loans/loan-store.js'
import { getPolicy } from '../policy.js'

const hourMs = 60 * 60 * 1000
const entryColumns = `e.id, e.item_model_id AS "itemId", m.name AS "itemName", e.pickup_at AS "pickupAt",
  e.due_at AS "dueAt", e.status, e.created_at AS "createdAt",
  (SELECT count(*)::int + 1 FROM waitlist_entries x WHERE x.item_model_id = e.item_model_id AND x.status = 'ACTIVE'
    AND (x.created_at, x.id) < (e.created_at, e.id)) AS position,
  (SELECT json_build_object('id', o.id, 'unitCode', u.code, 'pickupAt', o.pickup_at, 'dueAt', o.due_at,
     'shifted', o.shifted, 'respondBy', o.respond_by, 'status', o.status, 'requestId', o.request_id)
   FROM waitlist_offers o JOIN inventory_units u ON u.id = o.unit_id
   WHERE o.entry_id = e.id ORDER BY o.id DESC LIMIT 1) AS offer`

async function notifyOffer(client, offer, studentId, type) {
  await client.query(
    `INSERT INTO notifications (user_id, waitlist_offer_id, type, dedupe_key) VALUES ($1, $2, $3, $4)
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [studentId, offer, type, type + ':offer:' + offer],
  )
}

async function closeOffer(client, offer, status, entryStatus, now) {
  await client.query('UPDATE waitlist_offers SET status = $2, responded_at = $3 WHERE id = $1', [offer.id, status, new Date(now)])
  await client.query("UPDATE reservations SET status = 'RELEASED' WHERE id = $1 AND status <> 'RELEASED'", [offer.reservation_id])
  await client.query(
    'UPDATE waitlist_entries SET status = $2, closed_at = CASE WHEN $2 = \'ACTIVE\' THEN NULL ELSE $3::timestamptz END WHERE id = $1',
    [offer.entry_id, entryStatus, new Date(now)],
  )
}

// Hết hạn lời mời chưa phản hồi, đơn từ lời mời chưa được duyệt trước giờ nhận và mục chờ đã qua giờ nhận.
async function expireWaitlist(client, now) {
  const at = new Date(now)
  const { rows: expired } = await client.query(
    `SELECT o.*, e.student_id FROM waitlist_offers o JOIN waitlist_entries e ON e.id = o.entry_id
     WHERE o.status = 'OFFERED' AND o.respond_by <= $1 ORDER BY o.id FOR UPDATE OF o, e`, [at],
  )
  for (const offer of expired) {
    await closeOffer(client, offer, 'EXPIRED', 'EXPIRED', now)
    await notifyOffer(client, offer.id, offer.student_id, 'WAITLIST_OFFER_EXPIRED')
  }
  const { rows: held } = await client.query(
    `UPDATE borrow_requests r SET status = 'EXPIRED', decision_reason = 'Lời mời chờ chưa được duyệt trước giờ nhận.'
     FROM reservations s WHERE s.request_id = r.id AND s.status = 'HELD' AND s.expires_at <= $1 AND r.status = 'PENDING'
     RETURNING r.id`, [at],
  )
  if (held.length) {
    await client.query("UPDATE reservations SET status = 'RELEASED' WHERE request_id = ANY($1::int[])", [held.map(row => row.id)])
  }
  await client.query(
    "UPDATE waitlist_entries SET status = 'EXPIRED', closed_at = $1 WHERE status = 'ACTIVE' AND pickup_at <= $1", [at],
  )
}

// Lời mời mất hiệu lực khi thiết bị được giữ chuyển sang cần kiểm tra, sửa chữa hoặc ngừng dùng.
async function revokeUnusableOffers(client, now) {
  const { rows } = await client.query(
    `SELECT o.*, e.student_id FROM waitlist_offers o JOIN waitlist_entries e ON e.id = o.entry_id
     JOIN inventory_units u ON u.id = o.unit_id
     WHERE o.status = 'OFFERED' AND (u.maintenance_status <> 'READY' OR u.condition NOT IN ('GOOD', 'WORN')
       OR ${componentsUnreadySql('u')})
     ORDER BY o.id FOR UPDATE OF o, e`,
  )
  for (const offer of rows) {
    await closeOffer(client, offer, 'REVOKED', 'ACTIVE', now)
    await notifyOffer(client, offer.id, offer.student_id, 'WAITLIST_OFFER_REVOKED')
  }
}

async function findUnit(client, modelId, pickup, due, now) {
  const { rows } = await client.query(
    `SELECT u.id FROM inventory_units u WHERE u.item_model_id = $1 AND u.maintenance_status = 'READY'
       AND u.condition IN ('GOOD', 'WORN') AND NOT ${componentsUnreadySql('u')}
       AND NOT ${overdueSql('u', '$4')} AND NOT ${reservedSql('u', '$2', '$3')}
     ORDER BY u.code`, [modelId, pickup, due, new Date(now)],
  )
  return rows
}

async function tryHold(client, entry, pickup, due, respondBy, shifted, now) {
  for (const unit of await findUnit(client, entry.item_model_id, pickup, due, now)) {
    await client.query('SAVEPOINT waitlist_hold')
    try {
      const { rows: [reservation] } = await client.query(
        `INSERT INTO reservations (unit_id, slot, status, expires_at)
         VALUES ($1, tstzrange($2, $3, '[)'), 'HELD', $4) RETURNING id`, [unit.id, pickup, due, respondBy],
      )
      const { rows: [offer] } = await client.query(
        `INSERT INTO waitlist_offers (entry_id, unit_id, reservation_id, pickup_at, due_at, shifted, respond_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [entry.id, unit.id, reservation.id, pickup, due, shifted, respondBy, new Date(now)],
      )
      await client.query('RELEASE SAVEPOINT waitlist_hold')
      return offer.id
    } catch (error) {
      await client.query('ROLLBACK TO SAVEPOINT waitlist_hold')
      if (error.code !== '23P01' && error.code !== '23505') throw error
    }
  }
  return null
}

// Xét hàng chờ: người đăng ký sớm nhất có khoảng mượn phù hợp được mời trước. Mục chưa phù hợp giữ vị trí.
export async function reviewWaitlist(pool, now) {
  return transaction(pool, async client => {
    await client.query('SELECT pg_advisory_xact_lock(912242)')
    await expireReservations(client, now)
    await expireWaitlist(client, now)
    await revokeUnusableOffers(client, now)
    const policy = await getPolicy(client)
    const responseMs = policy.offerResponseHours * hourMs
    const { rows: entries } = await client.query(
      "SELECT * FROM waitlist_entries WHERE status = 'ACTIVE' ORDER BY created_at, id FOR UPDATE",
    )
    let offered = 0
    for (const entry of entries) {
      let pickup = entry.pickup_at
      let due = entry.due_at
      let shifted = false
      let respondBy = new Date(+pickup - responseMs)
      if (+respondBy <= now) {
        // Đã qua mốc phản hồi của lịch gốc: đề xuất dời tối đa một ngày quầy mở, giữ nguyên thời lượng.
        ({ pickup, due } = nextDeskDay(pickup, due))
        shifted = true
        respondBy = new Date(+pickup - responseMs)
        if (+respondBy <= now || !isDeskRange(pickup, due)) continue
      }
      const offer = await tryHold(client, entry, pickup, due, respondBy, shifted, now)
      if (!offer) continue
      await client.query("UPDATE waitlist_entries SET status = 'OFFERED' WHERE id = $1", [entry.id])
      await notifyOffer(client, offer, entry.student_id, shifted ? 'WAITLIST_OFFER_SHIFTED' : 'WAITLIST_OFFERED')
      offered++
    }
    return offered
  })
}

export function createWaitlist(pool, auth, options = {}) {
  const router = Router()
  const clock = options.clock ?? Date.now
  const student = [auth.requireSession, requireStudent]
  const review = () => reviewWaitlist(pool, clock())

  router.post('/waitlist', ...student, auth.requireCsrf, async (request, response) => {
    const body = object(request.body)
    const modelId = positiveInt(body.itemId, 'Mẫu đồ')
    const now = clock()
    const policy = await getPolicy(pool)
    const { pickup, due } = borrowingRange(body, now, policy.maxLoanHours)
    await review()
    const saved = await transaction(pool, async client => {
      await client.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [request.auth.id])
      if (policy.blockWhenOverdue) await requireNoOverdue(client, request.auth.id, now)
      const { rows: [model] } = await client.query('SELECT id FROM item_models WHERE id = $1', [modelId])
      if (!model) notFound('Không tìm thấy mẫu đồ.')
      if ((await findUnit(client, modelId, pickup, due, now)).length) {
        conflict('UNITS_AVAILABLE', 'Mẫu đồ vẫn còn đơn vị trống trong khoảng này. Hãy gửi yêu cầu mượn trực tiếp.')
      }
      const { rows: [entry] } = await client.query(
        `INSERT INTO waitlist_entries (student_id, item_model_id, pickup_at, due_at, created_at)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`, [request.auth.id, modelId, pickup, due, new Date(now)],
      )
      return entry
    })
    const { rows: [entry] } = await pool.query(
      `SELECT ${entryColumns} FROM waitlist_entries e JOIN item_models m ON m.id = e.item_model_id WHERE e.id = $1`, [saved.id],
    )
    response.status(201).json(entry)
  })

  router.get('/waitlist/me', ...student, async (request, response) => {
    await review()
    const { rows } = await pool.query(
      `SELECT ${entryColumns} FROM waitlist_entries e JOIN item_models m ON m.id = e.item_model_id
       WHERE e.student_id = $1 ORDER BY CASE WHEN e.status IN ('ACTIVE', 'OFFERED') THEN 0 ELSE 1 END, e.id DESC`,
      [request.auth.id],
    )
    response.json({ items: rows })
  })

  router.post('/waitlist/:id/cancel', ...student, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    const now = clock()
    await transaction(pool, async client => {
      const { rows: [entry] } = await client.query(
        'SELECT * FROM waitlist_entries WHERE id = $1 AND student_id = $2 FOR UPDATE', [id, request.auth.id],
      )
      if (!entry) notFound('Không tìm thấy mục chờ.')
      if (!['ACTIVE', 'OFFERED'].includes(entry.status)) conflict('STATE_CONFLICT', 'Mục chờ đã kết thúc.')
      const { rows: [offer] } = await client.query(
        "SELECT * FROM waitlist_offers WHERE entry_id = $1 AND status = 'OFFERED' FOR UPDATE", [id],
      )
      if (offer) await closeOffer(client, offer, 'DECLINED', 'CANCELLED', now)
      else await client.query("UPDATE waitlist_entries SET status = 'CANCELLED', closed_at = $2 WHERE id = $1", [id, new Date(now)])
    })
    await review()
    response.json({ id, status: 'CANCELLED' })
  })

  router.post('/waitlist/offers/:id/respond', ...student, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    const { accept } = object(request.body)
    if (typeof accept !== 'boolean') invalid('Chọn nhận hoặc từ chối lời mời.')
    await review()
    const now = clock()
    const result = await transaction(pool, async client => {
      const { rows: [offer] } = await client.query(
        `SELECT o.*, e.student_id FROM waitlist_offers o JOIN waitlist_entries e ON e.id = o.entry_id
         WHERE o.id = $1 AND e.student_id = $2 FOR UPDATE OF o, e`, [id, request.auth.id],
      )
      if (!offer) notFound('Không tìm thấy lời mời.')
      if (offer.status !== 'OFFERED') conflict('OFFER_CLOSED', 'Lời mời đã hết hạn hoặc đã được xử lý.')
      if (+offer.respond_by <= now) conflict('OFFER_CLOSED', 'Lời mời đã quá hạn phản hồi.')
      if (!accept) {
        await closeOffer(client, offer, 'DECLINED', 'DECLINED', now)
        return { offerId: id, status: 'DECLINED' }
      }
      const policy = await getPolicy(client)
      await client.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [request.auth.id])
      if (policy.blockWhenOverdue) await requireNoOverdue(client, request.auth.id, now)
      const { rows: [created] } = await client.query(
        `INSERT INTO borrow_requests (student_id, unit_id, pickup_at, due_at, waitlist_offer_id)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [request.auth.id, offer.unit_id, offer.pickup_at, offer.due_at, id],
      )
      // Lượt giữ sau khi chấp nhận kéo dài đến giờ nhận để quản lý duyệt.
      await client.query(
        "UPDATE reservations SET request_id = $2, expires_at = $3 WHERE id = $1 AND status = 'HELD'",
        [offer.reservation_id, created.id, offer.pickup_at],
      )
      await client.query(
        "UPDATE waitlist_offers SET status = 'ACCEPTED', responded_at = $2, request_id = $3 WHERE id = $1",
        [id, new Date(now), created.id],
      )
      await client.query("UPDATE waitlist_entries SET status = 'FULFILLED', closed_at = $2 WHERE id = $1", [offer.entry_id, new Date(now)])
      return { offerId: id, status: 'ACCEPTED', request: await getRequest(client, created.id) }
    })
    if (!accept) await review()
    response.json(result)
  })

  router.get('/admin/waitlist', auth.requireSession, auth.requireManager, async (_request, response) => {
    await review()
    const { rows } = await pool.query(
      `SELECT ${entryColumns}, x.display_name AS "studentName" FROM waitlist_entries e
       JOIN item_models m ON m.id = e.item_model_id JOIN users x ON x.id = e.student_id
       ORDER BY CASE WHEN e.status IN ('ACTIVE', 'OFFERED') THEN 0 ELSE 1 END, e.created_at, e.id LIMIT 200`,
    )
    response.json({ items: rows })
  })

  return router
}
