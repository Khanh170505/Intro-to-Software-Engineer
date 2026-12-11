import { componentsUnreadySql, loanConflictSql, reservedSql } from '../kits.js'
import { Router } from 'express'
import { borrowingRange, isBorrowable } from '../borrowing/borrowing-policy.js'
import { transaction } from '../db/db.js'
import { HttpError, invalid, notFound, object, positiveInt } from '../http.js'
import { getPolicy } from '../policy/policy.js'
import { queueNotification } from '../operations/outbox.js'
import { asSystem } from '../operations/context.js'
import { paginatedQuery, pagination, statusFilter } from '../pagination.js'

const dayMs = 86400000
const liveEntries = ['WAITING', 'OFFERED', 'ACCEPTED']
const entrySelect = `SELECT e.id, e.item_model_id AS "itemModelId", m.name AS "itemName",
  e.pickup_at AS "pickupAt", e.due_at AS "dueAt", e.status,
  e.student_id AS "studentId", student.display_name AS "studentName", e.created_at AS "createdAt",
  CASE WHEN o.id IS NULL THEN NULL ELSE json_build_object('id',o.id,'unitCode',u.code,
    'pickupAt',o.pickup_at,'dueAt',o.due_at,'replyBy',o.reply_by,'status',o.status) END AS offer,
  o.request_id AS "requestId", r.status AS "requestStatus"
  FROM waitlist_entries e JOIN item_models m ON m.id=e.item_model_id
  JOIN users student ON student.id=e.student_id
  LEFT JOIN LATERAL (SELECT * FROM waitlist_offers WHERE entry_id=e.id ORDER BY id DESC LIMIT 1) o ON true
  LEFT JOIN borrow_requests r ON r.id=o.request_id
  LEFT JOIN reservations s ON s.id=o.reservation_id LEFT JOIN inventory_units u ON u.id=s.unit_id`

function conflict(code, message) { throw new HttpError(409, code, message) }
function requireStudent(request, _response, next) {
  if (request.auth.role !== 'STUDENT') throw new HttpError(403, 'FORBIDDEN', 'Chỉ sinh viên có thể dùng hàng chờ.')
  next()
}

// The scheduler and offer responses share one database lock; separate API workers
// therefore make the same FIFO decision. Account and unit row locks also coordinate
// with ordinary borrowing, checkout and renewals.
export async function lockWaitlistScheduler(client) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext(current_schema()),55005)')
}

async function getEntry(client, id) {
  return (await client.query(entrySelect + ' WHERE e.id=$1', [id])).rows[0]
}

async function lockAccount(client, studentId) {
  return (await client.query('SELECT active FROM users WHERE id=$1 FOR NO KEY UPDATE', [studentId])).rows[0]
}

async function eligible(client, studentId, now, policy, excludeOffer = null, excludeRequest = null) {
  const account = await lockAccount(client, studentId)
  if (!account?.active) return false
  if (policy.blockOverdue) {
    const { rowCount } = await client.query(
      'SELECT 1 FROM loans WHERE student_id=$1 AND closed_at IS NULL AND due_at < $2 LIMIT 1',
      [studentId, new Date(now)],
    )
    if (rowCount) return false
  }
  const { rows: [{ count }] } = await client.query(`SELECT (
    (SELECT count(*) FROM borrow_requests WHERE student_id=$1 AND status IN ('APPROVED','CHECKED_OUT')
       AND ($3::int IS NULL OR id<>$3)) +
    (SELECT count(*) FROM waitlist_offers o JOIN waitlist_entries e ON e.id=o.entry_id
       LEFT JOIN borrow_requests r ON r.id=o.request_id
       WHERE e.student_id=$1 AND ($2::int IS NULL OR o.id<>$2)
       AND (o.status='OFFERED' OR (o.status='ACCEPTED' AND r.status='PENDING'))))::int AS count`,
  [studentId, excludeOffer, excludeRequest])
  return count < policy.maxActiveLoans
}

async function availableUnits(client, modelId, pickup, due, now, excludeReservation = null) {
  const { rows } = await client.query(`SELECT u.* FROM inventory_units u WHERE u.item_model_id=$1
    AND u.maintenance_status='READY' AND u.condition IN ('GOOD','WORN')
    AND NOT ${componentsUnreadySql('u.id')}
    AND NOT ${reservedSql('u.id', '$2', '$3', '$5')}
    AND NOT ${loanConflictSql('u.id', '$4', '$2')}
    ORDER BY u.code,u.id FOR NO KEY UPDATE OF u`, [modelId, pickup, due, new Date(now), excludeReservation])
  return rows
}

function offeredRange(entry, now, policy) {
  const pickup = +entry.pickup_at, due = +entry.due_at
  let shifted = pickup
  if (now >= pickup - dayMs) {
    shifted += dayMs
    while ([0, 6].includes(new Date(shifted + 7 * 3600000).getUTCDay())) shifted += dayMs
  }
  if (now >= shifted - dayMs) return null
  try {
    return borrowingRange({ pickupAt: new Date(shifted).toISOString(), dueAt: new Date(due + shifted - pickup).toISOString() }, now, policy)
  } catch (error) {
    if (error instanceof HttpError && error.status === 400) return null
    throw error
  }
}

async function notifyOffer(client, entry, offer, type) {
  const { rows: [data] } = await client.query(`SELECT
      jsonb_build_object('pickupAt',o.pickup_at,'dueAt',o.due_at,'replyBy',o.reply_by,
        'unitCode',u.code,'itemName',m.name)
      AS payload
    FROM waitlist_offers o JOIN reservations s ON s.id=o.reservation_id
    JOIN inventory_units u ON u.id=s.unit_id JOIN item_models m ON m.id=u.item_model_id
    WHERE o.id=$1`, [offer.id])
  await queueNotification(client, { userId: entry.student_id, requestId: offer.request_id ?? null,
    entryId: entry.id, offerId: offer.id, type, dedupeKey: type + ':' + offer.id, payload: data.payload })
}

async function finishOffer(client, entry, offer, offerStatus, entryStatus, type) {
  await client.query("UPDATE reservations SET status='RELEASED' WHERE id=$1 AND status<>'RELEASED'", [offer.reservation_id])
  await client.query('UPDATE waitlist_offers SET status=$2 WHERE id=$1', [offer.id, offerStatus])
  await client.query('UPDATE waitlist_entries SET status=$2 WHERE id=$1', [entry.id, entryStatus])
  if (type) await notifyOffer(client, entry, offer, type)
}

async function maintain(client, now) {
  await lockWaitlistScheduler(client)
  now = typeof now === 'function' ? now() : +now
  const policy = await getPolicy(client)
  const { rows: offers } = await client.query(`SELECT o.*,e.student_id,e.item_model_id
    FROM waitlist_offers o JOIN waitlist_entries e ON e.id=o.entry_id
    WHERE o.status IN ('OFFERED','ACCEPTED') ORDER BY o.id FOR UPDATE OF o,e`)
  // Acquire request locks before all account locks, and all account locks before
  // any unit locks. A sweep can touch several requests for one student; taking
  // these lazily would invert approval's request -> account -> unit lock order.
  const requestIds = offers.map(offer => offer.request_id).filter(Boolean)
  if (requestIds.length) await client.query(
    'SELECT id FROM borrow_requests WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE', [requestIds],
  )
  await client.query(`SELECT id FROM users WHERE id IN (
    SELECT student_id FROM waitlist_entries WHERE status IN ('WAITING','OFFERED','ACCEPTED')
  ) ORDER BY id FOR NO KEY UPDATE`)
  for (const offer of offers) {
    const entry = { id: offer.entry_id, student_id: offer.student_id }
    // Match ordinary request decisions' lock order before inspecting the account.
    const request = offer.request_id ? (await client.query('SELECT * FROM borrow_requests WHERE id=$1 FOR UPDATE', [offer.request_id])).rows[0] : null
    if (request && ['REJECTED','CANCELLED','EXPIRED'].includes(request.status)) {
      const status = request.status === 'EXPIRED' ? 'EXPIRED' : 'CANCELLED'
      await finishOffer(client, entry, offer, status, status, 'WAITLIST_' + status)
      continue
    }
    if (request && request.status !== 'PENDING') continue
    const expiry = request ? +offer.pickup_at : +offer.reply_by
    if (now >= expiry) {
      if (request) await client.query("UPDATE borrow_requests SET status='EXPIRED' WHERE id=$1", [request.id])
      await finishOffer(client, entry, offer, 'EXPIRED', 'EXPIRED', 'WAITLIST_EXPIRED')
      continue
    }
    const canBorrow = await eligible(client, offer.student_id, now, policy, offer.id, offer.request_id)
    const { rows: [unit] } = await client.query(`SELECT u.* FROM inventory_units u
      JOIN reservations s ON s.unit_id=u.id WHERE s.id=$1 FOR NO KEY UPDATE OF u`, [offer.reservation_id])
    const { rows: [reservation] } = await client.query('SELECT status FROM reservations WHERE id=$1', [offer.reservation_id])
    const units = canBorrow && isBorrowable(unit) && reservation.status === 'HELD'
      ? await availableUnits(client, offer.item_model_id, offer.pickup_at, offer.due_at, now, offer.reservation_id) : []
    let validRange = true
    try { borrowingRange({ pickupAt: offer.pickup_at.toISOString(), dueAt: offer.due_at.toISOString() }, now, policy) }
    catch (error) { if (error instanceof HttpError && error.status === 400) validRange = false; else throw error }
    if (!validRange || !units.some(candidate => candidate.id === unit.id)) {
      if (request) await client.query("UPDATE borrow_requests SET status='CANCELLED',decision_reason='Lời mời không còn đủ điều kiện.' WHERE id=$1", [request.id])
      await finishOffer(client, entry, offer, 'REVOKED', validRange ? 'WAITING' : 'EXPIRED', 'WAITLIST_REVOKED')
    }
  }
  const { rows: waiting } = await client.query("SELECT * FROM waitlist_entries WHERE status='WAITING' ORDER BY created_at,id FOR UPDATE")
  for (const entry of waiting) {
    const range = offeredRange(entry, now, policy)
    if (!range) {
      await client.query("UPDATE waitlist_entries SET status='EXPIRED' WHERE id=$1", [entry.id])
      continue
    }
    if (!await eligible(client, entry.student_id, now, policy)) continue
    const [unit] = await availableUnits(client, entry.item_model_id, range.pickup, range.due, now)
    if (!unit) continue
    // An ordinary approval can race the initial availability query. Locking the
    // unit plus a second READ COMMITTED query observes its newly committed slot.
    const [rechecked] = await availableUnits(client, entry.item_model_id, range.pickup, range.due, now)
    if (!rechecked) continue
    await client.query('SAVEPOINT waitlist_slot')
    let reservation
    try {
      reservation = (await client.query(`INSERT INTO reservations(unit_id,slot,status,expires_at)
        VALUES($1,tstzrange($2,$3,'[)'),'HELD',$4) RETURNING id`,
      [rechecked.id, range.pickup, range.due, new Date(+range.pickup - dayMs)])).rows[0]
      await client.query('RELEASE SAVEPOINT waitlist_slot')
    } catch (error) {
      await client.query('ROLLBACK TO SAVEPOINT waitlist_slot')
      if (error.code === '23P01') continue
      throw error
    }
    const { rows: [offer] } = await client.query(`INSERT INTO waitlist_offers(entry_id,reservation_id,pickup_at,due_at,reply_by)
      VALUES($1,$2,$3,$4,$5) RETURNING *`, [entry.id, reservation.id, range.pickup, range.due, new Date(+range.pickup - dayMs)])
    await client.query("UPDATE waitlist_entries SET status='OFFERED' WHERE id=$1", [entry.id])
    await notifyOffer(client, entry, offer, 'WAITLIST_OFFERED')
  }
}

export async function runWaitlistMaintenance(pool, now = Date.now()) {
  return asSystem(() => transaction(pool, client => maintain(client, now)))
}

export function createWaitlist(pool, auth, options = {}) {
  const router = Router()
  const clock = options.clock ?? Date.now
  const student = [auth.requireSession, requireStudent]
  const manager = [auth.requireSession, auth.requireManager]

  router.post('/waitlist', ...student, auth.requireCsrf, async (request, response) => {
    const body = object(request.body)
    const modelId = positiveInt(body.itemModelId, 'Mẫu đồ')
    await runWaitlistMaintenance(pool, clock)
    const saved = await transaction(pool, async client => {
      await lockWaitlistScheduler(client)
      const now = clock()
      const policy = await getPolicy(client)
      const { pickup, due } = borrowingRange(body, now, policy)
      const { rowCount } = await client.query('SELECT 1 FROM item_models WHERE id=$1', [modelId])
      if (!rowCount) notFound('Không tìm thấy mẫu đồ.')
      if (!await eligible(client, request.auth.id, now, policy)) conflict('STUDENT_INELIGIBLE', 'Tài khoản chưa đủ điều kiện mượn thêm.')
      const duplicate = await client.query(`SELECT 1 FROM waitlist_entries WHERE student_id=$1 AND item_model_id=$2
        AND pickup_at=$3 AND due_at=$4 AND status=ANY($5::text[])`, [request.auth.id, modelId, pickup, due, liveEntries])
      if (duplicate.rowCount) conflict('DUPLICATE_WAITLIST', 'Bạn đã có mục hàng chờ cho khoảng giờ này.')
      if ((await availableUnits(client, modelId, pickup, due, now)).length) conflict('UNIT_AVAILABLE', 'Đã có bộ phù hợp. Hãy gửi yêu cầu mượn trực tiếp.')
      const { rows: [{ id }] } = await client.query(`INSERT INTO waitlist_entries(student_id,item_model_id,pickup_at,due_at)
        VALUES($1,$2,$3,$4) RETURNING id`, [request.auth.id, modelId, pickup, due])
      return getEntry(client, id)
    })
    response.status(201).json(saved)
  })

  router.get('/waitlist/me', ...student, async (request, response) => {
    const paging = pagination(request.query)
    const statuses = statusFilter(request.query, ['WAITING', 'OFFERED', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED'])
    await runWaitlistMaintenance(pool, clock)
    response.json(await paginatedQuery(pool, entrySelect + ' WHERE e.student_id=$1', [request.auth.id], paging,
      { statuses, orderBy: '"createdAt" ASC,id ASC' }))
  })
  router.get('/admin/waitlist', ...manager, async (request, response) => {
    const paging = pagination(request.query)
    const statuses = statusFilter(request.query, ['WAITING', 'OFFERED', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED'])
    await runWaitlistMaintenance(pool, clock)
    response.json(await paginatedQuery(pool, entrySelect, [], paging, { statuses, orderBy: '"createdAt" ASC,id ASC' }))
  })

  router.post('/waitlist/:id/cancel', ...student, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    await runWaitlistMaintenance(pool, clock)
    const saved = await transaction(pool, async client => {
      await lockWaitlistScheduler(client)
      const { rows: [entry] } = await client.query('SELECT * FROM waitlist_entries WHERE id=$1 AND student_id=$2 FOR UPDATE', [id, request.auth.id])
      if (!entry) notFound('Không tìm thấy mục hàng chờ.')
      if (!liveEntries.includes(entry.status)) conflict('STATE_CONFLICT', 'Mục hàng chờ không còn có thể hủy.')
      const { rows: [offer] } = await client.query("SELECT * FROM waitlist_offers WHERE entry_id=$1 AND status IN ('OFFERED','ACCEPTED') FOR UPDATE", [id])
      if (offer?.request_id) {
        const { rows: [borrow] } = await client.query('SELECT status FROM borrow_requests WHERE id=$1 FOR UPDATE', [offer.request_id])
        if (!['PENDING','APPROVED'].includes(borrow.status)) conflict('STATE_CONFLICT', 'Yêu cầu mượn không còn có thể hủy.')
        await client.query("UPDATE borrow_requests SET status='CANCELLED' WHERE id=$1", [offer.request_id])
      }
      if (offer) await finishOffer(client, entry, offer, 'CANCELLED', 'CANCELLED', 'WAITLIST_CANCELLED')
      else await client.query("UPDATE waitlist_entries SET status='CANCELLED' WHERE id=$1", [id])
      return getEntry(client, id)
    })
    await runWaitlistMaintenance(pool, clock)
    response.json(saved)
  })

  router.post('/waitlist/offers/:id/respond', ...student, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    const { decision } = object(request.body)
    if (!['ACCEPT','DECLINE'].includes(decision)) invalid('Chọn ACCEPT hoặc DECLINE.')
    await runWaitlistMaintenance(pool, clock)
    const saved = await transaction(pool, async client => {
      await lockWaitlistScheduler(client)
      const now = clock()
      const { rows: [offer] } = await client.query(`SELECT o.* FROM waitlist_offers o JOIN waitlist_entries e ON e.id=o.entry_id
        WHERE o.id=$1 AND e.student_id=$2 FOR UPDATE OF o,e`, [id, request.auth.id])
      if (!offer) notFound('Không tìm thấy lời mời.')
      if (offer.status !== 'OFFERED' || now >= +offer.reply_by) conflict('OFFER_EXPIRED', 'Lời mời không còn hiệu lực.')
      const { rows: [entry] } = await client.query('SELECT * FROM waitlist_entries WHERE id=$1', [offer.entry_id])
      if (decision === 'DECLINE') {
        await finishOffer(client, entry, offer, 'DECLINED', 'DECLINED', 'WAITLIST_DECLINED')
        return getEntry(client, entry.id)
      }
      const policy = await getPolicy(client)
      borrowingRange({ pickupAt: offer.pickup_at.toISOString(), dueAt: offer.due_at.toISOString() }, now, policy)
      if (!await eligible(client, request.auth.id, now, policy, offer.id)) conflict('STUDENT_INELIGIBLE', 'Tài khoản chưa đủ điều kiện nhận lời mời.')
      const { rows: [reservation] } = await client.query('SELECT * FROM reservations WHERE id=$1', [offer.reservation_id])
      const units = await availableUnits(client, entry.item_model_id, offer.pickup_at, offer.due_at, now, offer.reservation_id)
      if (reservation.status !== 'HELD' || !units.some(unit => unit.id === reservation.unit_id)) conflict('UNIT_UNAVAILABLE', 'Bộ được mời không còn sẵn sàng.')
      if (clock() >= +offer.reply_by) conflict('OFFER_EXPIRED', 'Lời mời không còn hiệu lực.')
      const { rows: [{ id: requestId }] } = await client.query(`INSERT INTO borrow_requests(student_id,unit_id,pickup_at,due_at)
        VALUES($1,$2,$3,$4) RETURNING id`, [request.auth.id, reservation.unit_id, offer.pickup_at, offer.due_at])
      await client.query('UPDATE reservations SET request_id=$2,expires_at=$3 WHERE id=$1', [reservation.id, requestId, offer.pickup_at])
      await client.query("UPDATE waitlist_offers SET status='ACCEPTED',request_id=$2 WHERE id=$1", [id, requestId])
      await client.query("UPDATE waitlist_entries SET status='ACCEPTED' WHERE id=$1", [entry.id])
      await notifyOffer(client, entry, { ...offer, request_id: requestId }, 'WAITLIST_ACCEPTED')
      return getEntry(client, entry.id)
    })
    await runWaitlistMaintenance(pool, clock)
    response.json(saved)
  })
  return router
}
