import { Router } from 'express'
import { borrowingRange, isBorrowable, pickupDeadline } from './borrowing-policy.js'
import { transaction } from '../db/db.js'
import { HttpError, invalid, notFound, object, positiveInt, text } from '../http.js'
import { activeLoan, requireNoOverdue } from '../loans/loan-store.js'
import { getPolicy } from '../policy.js'

const requestStatuses = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'CHECKED_OUT', 'RETURNED']
const requestColumns = `r.id, r.unit_id AS "unitId", u.code AS "unitCode", m.name AS "itemName",
  r.pickup_at AS "pickupAt", r.due_at AS "dueAt", r.pickup_location AS "pickupLocation",
  r.status, r.decision_reason AS "decisionReason", r.created_at AS "createdAt",
  s.expires_at AS "pickupDeadline", r.replaces_request_id AS "replacesRequestId",
  r.waitlist_offer_id AS "waitlistOfferId", s.status AS "reservationStatus",
  COALESCE((SELECT json_agg(c.code ORDER BY c.code) FROM kit_components k JOIN inventory_units c ON c.id = k.component_unit_id
    WHERE k.kit_unit_id = r.unit_id), '[]'::json) AS "kitComponents"`
const requestFrom = `FROM borrow_requests r JOIN inventory_units u ON u.id = r.unit_id
  JOIN item_models m ON m.id = u.item_model_id LEFT JOIN reservations s ON s.request_id = r.id`
const requestQuery = `SELECT ${requestColumns} ${requestFrom}`

// Một bộ (kit) chỉ sẵn sàng khi mọi thành phần sẵn sàng. Lượt quá hạn của bộ chặn thành phần và ngược lại.
export const overdueSql = (unit, now) => `EXISTS (SELECT FROM loans l WHERE l.closed_at IS NULL AND l.due_at < ${now}
  AND (l.unit_id = ${unit}.id
    OR l.unit_id IN (SELECT kit_unit_id FROM kit_components WHERE component_unit_id = ${unit}.id)
    OR l.unit_id IN (SELECT component_unit_id FROM kit_components WHERE kit_unit_id = ${unit}.id)))`
export const componentsUnreadySql = unit => `EXISTS (SELECT FROM kit_components k
  JOIN inventory_units c ON c.id = k.component_unit_id WHERE k.kit_unit_id = ${unit}.id
  AND (c.maintenance_status <> 'READY' OR c.condition NOT IN ('GOOD', 'WORN')))`
export const reservedSql = (unit, from, to) => `EXISTS (SELECT FROM reservations s
  WHERE s.status IN ('CONFIRMED', 'HELD') AND s.slot && tstzrange(${from}, ${to}, '[)')
  AND (s.unit_id = ${unit}.id OR s.unit_id IN (SELECT component_unit_id FROM kit_components WHERE kit_unit_id = ${unit}.id)))`

export function conflict(code, message) {
  throw new HttpError(409, code, message)
}

export function requireStudent(request, _response, next) {
  if (request.auth.role !== 'STUDENT') {
    throw new HttpError(403, 'FORBIDDEN', 'Chỉ sinh viên có thể thực hiện thao tác này.')
  }
  next()
}

export async function expireReservations(pool, now) {
  await pool.query(
    `WITH expired AS (
       UPDATE borrow_requests r SET status = 'EXPIRED'
       WHERE r.status = 'APPROVED' AND EXISTS (
         SELECT 1 FROM reservations s WHERE s.request_id = r.id AND s.status = 'CONFIRMED' AND s.expires_at <= $1
       ) AND EXISTS (
         SELECT 1 FROM inventory_units u WHERE u.id = r.unit_id AND u.maintenance_status = 'READY'
           AND u.condition IN ('GOOD', 'WORN')
       ) AND NOT EXISTS (
         SELECT 1 FROM loans l WHERE l.unit_id = r.unit_id AND l.closed_at IS NULL
       ) RETURNING id
     ) UPDATE reservations s SET status = 'RELEASED' FROM expired e WHERE s.request_id = e.id`,
    [new Date(now)],
  )
}

export async function getRequest(client, id) {
  const { rows: [request] } = await client.query(requestQuery + ' WHERE r.id = $1', [id])
  return request
}

export async function lockRequest(client, id, studentId = null) {
  const { rows: [request] } = await client.query(
    'SELECT * FROM borrow_requests WHERE id = $1 AND ($2::int IS NULL OR student_id = $2) FOR UPDATE',
    [id, studentId],
  )
  if (!request) notFound('Không tìm thấy yêu cầu mượn.')
  return request
}

export async function lockUnit(client, unitId) {
  // Strings in the request body identify inventory by its printed code.
  const byCode = typeof unitId === 'string'
  const key = byCode ? text(unitId, 'Mã thiết bị', 40).toUpperCase() : positiveInt(unitId, 'Đơn vị thiết bị')
  const { rows: [unit] } = await client.query(
    `SELECT id, condition, maintenance_status FROM inventory_units
     WHERE ${byCode ? 'code' : 'id'} = $1 FOR NO KEY UPDATE`, [key],
  )
  if (!unit || unit.maintenance_status === 'ARCHIVED') notFound('Không tìm thấy đơn vị thiết bị.')
  if (!isBorrowable(unit)) conflict('UNIT_UNAVAILABLE', 'Thiết bị chưa sẵn sàng để cho mượn.')
  const { rows: components } = await client.query(
    `SELECT u.id, u.code, u.condition, u.maintenance_status FROM kit_components k
     JOIN inventory_units u ON u.id = k.component_unit_id WHERE k.kit_unit_id = $1
     ORDER BY u.id FOR NO KEY UPDATE OF u`, [unit.id],
  )
  const unready = components.find(component => !isBorrowable(component))
  if (unready) conflict('UNIT_UNAVAILABLE', 'Thành phần ' + unready.code + ' của bộ chưa sẵn sàng.')
  return { ...unit, components }
}

export async function checkSlot(client, unitId, pickup, due) {
  const { rowCount } = await client.query(
    `SELECT 1 FROM inventory_units u WHERE u.id = $1 AND ${reservedSql('u', '$2', '$3')}`, [unitId, pickup, due],
  )
  if (rowCount) conflict('SCHEDULE_CONFLICT', 'Thiết bị đã được giữ trong khoảng giờ đã chọn.')
}

export async function notify(client, request, type, event = '') {
  await client.query(
    `INSERT INTO notifications (user_id, request_id, type, dedupe_key) VALUES ($1, $2, $3, $4)
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [request.student_id, request.id, type, type + ':' + request.id + (event ? ':' + event : '')],
  )
}

export async function requireApprovalEligibility(client, studentId, now, policy) {
  policy ??= await getPolicy(client)
  const { rows: [account] } = await client.query('SELECT active FROM users WHERE id = $1 FOR NO KEY UPDATE', [studentId])
  if (!account.active) conflict('STUDENT_INACTIVE', 'Tài khoản sinh viên đã ngừng hoạt động.')
  if (policy.blockWhenOverdue) await requireNoOverdue(client, studentId, now)
  const { rows: [{ count }] } = await client.query(
    "SELECT count(*)::int AS count FROM borrow_requests WHERE student_id = $1 AND status IN ('APPROVED', 'CHECKED_OUT')",
    [studentId],
  )
  if (count >= policy.maxActiveItems) {
    conflict('BORROW_LIMIT', 'Sinh viên đã đạt giới hạn ' + policy.maxActiveItems + ' món đang giữ hoặc đang mượn.')
  }
}

export function createBorrowing(pool, auth, options = {}) {
  const router = Router()
  const clock = options.clock ?? Date.now
  const pickupLocation = options.pickupLocation ?? 'Quầy kho CLB'
  const released = options.afterRelease ?? (async () => {})
  const student = [auth.requireSession, requireStudent]
  const manager = [auth.requireSession, auth.requireManager]

  router.get('/items/:id/availability', auth.requireSession, async (request, response) => {
    const modelId = positiveInt(request.params.id)
    const now = clock()
    const policy = await getPolicy(pool)
    const { pickup, due } = borrowingRange(request.query, now, policy.maxLoanHours)
    await expireReservations(pool, now)
    const { rows: [model] } = await pool.query('SELECT id FROM item_models WHERE id = $1', [modelId])
    if (!model) notFound('Không tìm thấy mẫu đồ.')
    const { rows } = await pool.query(
      `SELECT u.id, u.code, u.condition, u.maintenance_status,
         ${overdueSql('u', '$4')} OR ${componentsUnreadySql('u')} AS overdue,
         ${reservedSql('u', '$2', '$3')} AS reserved
       FROM inventory_units u WHERE u.item_model_id = $1 AND u.maintenance_status <> 'ARCHIVED'
       ORDER BY u.code`,
      [modelId, pickup, due, new Date(now)],
    )
    const units = rows.map(unit => ({
      id: unit.id, code: unit.code,
      status: !isBorrowable(unit) || unit.overdue ? 'UNAVAILABLE' : unit.reserved ? 'RESERVED' : 'AVAILABLE',
    }))
    const { rows: [waiting] } = request.auth.role === 'STUDENT' ? await pool.query(
      `SELECT id, status FROM waitlist_entries WHERE student_id = $1 AND item_model_id = $2
       AND pickup_at = $3 AND due_at = $4 AND status IN ('ACTIVE', 'OFFERED')`,
      [request.auth.id, modelId, pickup, due],
    ) : { rows: [] }
    response.json({ itemId: model.id, pickupAt: pickup, dueAt: due, units, waitlistEntryId: waiting?.id ?? null })
  })

  router.post('/requests', ...student, auth.requireCsrf, async (request, response) => {
    const body = object(request.body)
    const now = clock()
    const policy = await getPolicy(pool)
    const { pickup, due } = borrowingRange(body, now, policy.maxLoanHours)
    await expireReservations(pool, now)
    const saved = await transaction(pool, async client => {
      await client.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [request.auth.id])
      if (policy.blockWhenOverdue) await requireNoOverdue(client, request.auth.id, now)
      const unit = await lockUnit(client, body.unitId)
      const open = await activeLoan(client, unit.id)
      if (open && +open.due_at < now) conflict('UNIT_UNAVAILABLE', 'Thiết bị đang quá hạn và chưa được trả.')
      await checkSlot(client, unit.id, pickup, due)
      const { rows: [{ id }] } = await client.query(
        `INSERT INTO borrow_requests (student_id, unit_id, pickup_at, due_at) VALUES ($1, $2, $3, $4)
         RETURNING id`, [request.auth.id, unit.id, pickup, due],
      )
      return getRequest(client, id)
    })
    response.status(201).json(saved)
  })

  router.get('/requests/me', ...student, async (request, response) => {
    await expireReservations(pool, clock())
    const { rows } = await pool.query(requestQuery + ' WHERE r.student_id = $1 ORDER BY r.id DESC', [request.auth.id])
    response.json({ items: rows })
  })

  router.post('/requests/:id/cancel', ...student, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    await expireReservations(pool, clock())
    const saved = await transaction(pool, async client => {
      const row = await lockRequest(client, id, request.auth.id)
      if (!['PENDING', 'APPROVED'].includes(row.status)) conflict('STATE_CONFLICT', 'Yêu cầu không còn ở trạng thái có thể hủy.')
      await client.query("UPDATE borrow_requests SET status = 'CANCELLED' WHERE id = $1", [id])
      await client.query("UPDATE reservations SET status = 'RELEASED' WHERE request_id = $1 AND status <> 'RELEASED'", [id])
      return getRequest(client, id)
    })
    await released()
    response.json(saved)
  })

  router.get('/admin/requests', ...manager, async (request, response) => {
    await expireReservations(pool, clock())
    const status = request.query.status
    if (status !== undefined && !requestStatuses.includes(status)) invalid('Trạng thái yêu cầu không hợp lệ.')
    const { rows } = await pool.query(
      `SELECT ${requestColumns}, x.display_name AS "studentName",
       (r.status = 'APPROVED' AND (u.maintenance_status <> 'READY' OR u.condition NOT IN ('GOOD', 'WORN')
         OR ${componentsUnreadySql('u')} OR EXISTS (SELECT 1 FROM loans l WHERE l.unit_id = r.unit_id AND l.closed_at IS NULL
           AND ($2 > l.due_at OR $2 >= r.pickup_at)))) AS affected ${requestFrom}
       JOIN users x ON x.id = r.student_id WHERE ($1::text IS NULL OR r.status = $1)
       ORDER BY CASE WHEN r.status = 'PENDING' THEN 0 ELSE 1 END, r.id DESC`,
      [status ?? null, new Date(clock())],
    )
    response.json({ items: rows })
  })

  router.post('/admin/requests/:id/approve', ...manager, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    await expireReservations(pool, clock())
    const saved = await transaction(pool, async client => {
      const row = await lockRequest(client, id)
      if (row.status !== 'PENDING') conflict('STATE_CONFLICT', 'Chỉ duyệt được yêu cầu đang chờ.')
      const policy = await getPolicy(client)
      await requireApprovalEligibility(client, row.student_id, clock(), policy)
      const unit = await lockUnit(client, row.unit_id)
      const open = await activeLoan(client, unit.id)
      if (open && +open.due_at < clock()) conflict('UNIT_UNAVAILABLE', 'Thiết bị đang quá hạn và chưa được trả.')
      if (+row.pickup_at <= clock()) conflict('PICKUP_PASSED', 'Giờ nhận đã qua. Sinh viên cần gửi một yêu cầu mới.')

      let reservation
      if (row.waitlist_offer_id) {
        // Đơn từ lời mời chờ đã có lịch giữ tạm: chuyển thành lịch chính thức với khung đến lấy dài hơn.
        const deadline = pickupDeadline(row.pickup_at, row.due_at, policy.offerPickupWindowMinutes);
        ({ rows: [reservation] } = await client.query(
          `UPDATE reservations SET status = 'CONFIRMED', expires_at = $2
           WHERE request_id = $1 AND status = 'HELD' AND expires_at > $3 RETURNING id`,
          [id, deadline, new Date(clock())],
        ))
        if (!reservation) conflict('HOLD_EXPIRED', 'Lượt giữ chỗ của lời mời đã hết hạn.')
      } else {
        ({ rows: [reservation] } = await client.query(
          `INSERT INTO reservations (unit_id, request_id, slot, status, expires_at)
           VALUES ($1, $2, tstzrange($3, $4, '[)'), 'CONFIRMED', $5) RETURNING id`,
          [unit.id, id, row.pickup_at, row.due_at, pickupDeadline(row.pickup_at, row.due_at, policy.pickupWindowMinutes)],
        ))
      }
      await client.query(
        `UPDATE borrow_requests SET status = 'APPROVED', pickup_location = $2, decided_by = $3, decided_at = CURRENT_TIMESTAMP,
         policy_snapshot = $4 WHERE id = $1`, [id, pickupLocation, request.auth.id, JSON.stringify(policy)],
      )
      await notify(client, row, 'REQUEST_APPROVED')
      return { ...await getRequest(client, id), reservationId: reservation.id }
    })
    response.json(saved)
  })

  router.post('/admin/requests/:id/reject', ...manager, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    const reason = text(object(request.body).reason, 'Lý do từ chối', 500)
    const saved = await transaction(pool, async client => {
      const row = await lockRequest(client, id)
      if (row.status !== 'PENDING') conflict('STATE_CONFLICT', 'Chỉ từ chối được yêu cầu đang chờ.')
      await client.query(
        `UPDATE borrow_requests SET status = 'REJECTED', decision_reason = $2,
         decided_by = $3, decided_at = CURRENT_TIMESTAMP WHERE id = $1`, [id, reason, request.auth.id],
      )
      await client.query("UPDATE reservations SET status = 'RELEASED' WHERE request_id = $1 AND status <> 'RELEASED'", [id])
      await notify(client, row, 'REQUEST_REJECTED')
      return getRequest(client, id)
    })
    await released()
    response.json(saved)
  })

  router.get('/notifications', ...student, async (request, response) => {
    const { rows } = await pool.query(
      `SELECT n.id, n.type, n.created_at AS "createdAt", n.request_id AS "requestId",
         n.waitlist_offer_id AS "offerId", o.respond_by AS "respondBy", o.shifted,
         r.pickup_location AS "pickupLocation", COALESCE(r.pickup_at, o.pickup_at) AS "pickupAt",
         COALESCE(r.due_at, o.due_at) AS "dueAt",
         r.decision_reason AS "decisionReason", l.id AS "loanId",
         COALESCE(l.due_at, r.due_at, o.due_at) AS "currentDueAt", u.code AS "unitCode"
       FROM notifications n LEFT JOIN borrow_requests r ON r.id = n.request_id
       LEFT JOIN waitlist_offers o ON o.id = n.waitlist_offer_id
       JOIN inventory_units u ON u.id = COALESCE(r.unit_id, o.unit_id)
       LEFT JOIN loans l ON l.request_id = r.id WHERE n.user_id = $1
       ORDER BY n.id DESC`, [request.auth.id],
    )
    response.json({ items: rows })
  })

  return router
}
