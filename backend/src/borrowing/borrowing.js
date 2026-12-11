import { Router } from 'express'
import { borrowingRange, isBorrowable, pickupDeadline } from './borrowing-policy.js'
import { transaction } from '../db/db.js'
import { HttpError, invalid, notFound, object, positiveInt, text } from '../http.js'
import { activeLoan, requireNoOverdue } from '../loans/loan-store.js'
import { getPolicy } from '../policy/policy.js'
import { componentsUnreadySql, loanResourcesSql, overdueSql, reservedSql, lockResources } from '../kits.js'
import { lockWaitlistScheduler, runWaitlistMaintenance } from '../waitlist/waitlist.js'
import { queueNotification } from '../operations/outbox.js'
import { asSystem } from '../operations/context.js'
import { paginatedQuery, pagination, statusFilter } from '../pagination.js'

const requestStatuses = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'CHECKED_OUT', 'RETURNED']
const requestGroups = { DONE: ['REJECTED', 'CANCELLED', 'EXPIRED', 'RETURNED'] }
const requestColumns = `r.id, r.unit_id AS "unitId", u.code AS "unitCode", m.name AS "itemName",
  r.pickup_at AS "pickupAt", r.due_at AS "dueAt", r.pickup_location AS "pickupLocation",
  r.status, r.decision_reason AS "decisionReason", r.created_at AS "createdAt",
  s.expires_at AS "pickupDeadline", r.replaces_request_id AS "replacesRequestId",
  r.policy_snapshot AS "policySnapshot",
  COALESCE((SELECT json_agg(c.code ORDER BY c.code) FROM kit_components kc JOIN inventory_units c ON c.id=kc.component_unit_id
    WHERE kc.kit_unit_id=r.unit_id), '[]'::json) AS "kitComponents"`
const requestFrom = `FROM borrow_requests r JOIN inventory_units u ON u.id = r.unit_id
  JOIN item_models m ON m.id = u.item_model_id LEFT JOIN reservations s ON s.request_id = r.id`
const requestQuery = `SELECT ${requestColumns} ${requestFrom}`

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
  return asSystem(() => transaction(pool, client => expireReservationsInTransaction(client, now)))
}

// Caller owns a system transaction; all expiry writers take the same scheduler
// lock before request/reservation row locks, including HTTP-triggered sweeps.
export async function expireReservationsInTransaction(pool, now) {
  await lockWaitlistScheduler(pool)
  await pool.query(`WITH expired AS (
    UPDATE borrow_requests r SET status='EXPIRED' WHERE r.status='PENDING' AND EXISTS (
      SELECT 1 FROM reservations s WHERE s.request_id=r.id AND s.status='HELD' AND s.expires_at <= $1
    ) RETURNING id
  ) UPDATE reservations s SET status='RELEASED' FROM expired e WHERE s.request_id=e.id`, [new Date(now)])
  await pool.query(
    `WITH expired AS (
       UPDATE borrow_requests r SET status = 'EXPIRED'
       WHERE r.status = 'APPROVED' AND EXISTS (
         SELECT 1 FROM reservations s WHERE s.request_id = r.id AND s.status = 'CONFIRMED' AND s.expires_at <= $1
       ) AND EXISTS (
         SELECT 1 FROM inventory_units u WHERE u.id = r.unit_id AND u.maintenance_status = 'READY'
           AND u.condition IN ('GOOD', 'WORN') AND NOT ${componentsUnreadySql('u.id')}
       ) AND NOT EXISTS (
         SELECT 1 FROM loans l WHERE l.closed_at IS NULL AND (${loanResourcesSql('r.unit_id')})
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
     WHERE ${byCode ? 'code' : 'id'} = $1`, [key],
  )
  if (!unit || unit.maintenance_status === 'ARCHIVED') notFound('Không tìm thấy đơn vị thiết bị.')
  const resources = await lockResources(client, unit.id)
  if (resources.some(resource => !isBorrowable(resource))) conflict('UNIT_UNAVAILABLE', 'Thiết bị chưa sẵn sàng để cho mượn.')
  return unit
}

export async function checkSlot(client, unitId, pickup, due) {
  const { rowCount } = await client.query(
    `SELECT 1 WHERE ${reservedSql('$1', '$2', '$3')}`, [unitId, pickup, due],
  )
  if (rowCount) conflict('SCHEDULE_CONFLICT', 'Thiết bị đã được giữ trong khoảng giờ đã chọn.')
}

export async function notify(client, request, type, event = '') {
  await queueNotification(client, { userId: request.student_id, requestId: request.id, type,
    dedupeKey: type + ':' + request.id + (event ? ':' + event : '') })
}

export async function requireApprovalEligibility(client, studentId, now, policy = null, ownRequestId = null) {
  policy ??= await getPolicy(client)
  const { rows: [account] } = await client.query('SELECT active FROM users WHERE id = $1 FOR NO KEY UPDATE', [studentId])
  if (!account.active) conflict('STUDENT_INACTIVE', 'Tài khoản sinh viên đã ngừng hoạt động.')
  await requireNoOverdue(client, studentId, now, policy)
  const { rows: [{ count }] } = await client.query(
    `SELECT ((SELECT count(*) FROM borrow_requests WHERE student_id = $1 AND status IN ('APPROVED', 'CHECKED_OUT')) +
      (SELECT count(*) FROM waitlist_offers o JOIN waitlist_entries e ON e.id=o.entry_id
       LEFT JOIN borrow_requests r ON r.id=o.request_id WHERE e.student_id=$1
       AND ($2::int IS NULL OR o.request_id IS DISTINCT FROM $2)
       AND (o.status='OFFERED' OR (o.status='ACCEPTED' AND r.status='PENDING'))))::int AS count`,
    [studentId, ownRequestId],
  )
  if (count >= policy.maxActiveLoans) conflict('BORROW_LIMIT', 'Sinh viên đã đạt giới hạn ' + policy.maxActiveLoans + ' món đang giữ hoặc đang mượn.')
}

export function createBorrowing(pool, auth, options = {}) {
  const router = Router()
  const clock = options.clock ?? Date.now
  async function maintain() {
    await expireReservations(pool, clock())
    await runWaitlistMaintenance(pool, clock())
  }
  const student = [auth.requireSession, requireStudent]
  const manager = [auth.requireSession, auth.requireManager]

  router.get('/items/:id/availability', auth.requireSession, async (request, response) => {
    const modelId = positiveInt(request.params.id)
    const now = clock()
    const { pickup, due } = borrowingRange(request.query, now, await getPolicy(pool, options))
    await maintain()
    const { rows: [model] } = await pool.query('SELECT id FROM item_models WHERE id = $1', [modelId])
    if (!model) notFound('Không tìm thấy mẫu đồ.')
    const { rows } = await pool.query(
      `SELECT u.id, u.code, u.condition, u.maintenance_status,
         ${componentsUnreadySql('u.id')} AS components_unready,
         ${overdueSql('u.id', '$4')} AS overdue,
         ${reservedSql('u.id', '$2', '$3')} AS reserved
       FROM inventory_units u WHERE u.item_model_id = $1 AND u.maintenance_status <> 'ARCHIVED'
       ORDER BY u.code`,
      [modelId, pickup, due, new Date(now)],
    )
    const units = rows.map(unit => ({
      id: unit.id, code: unit.code,
      status: !isBorrowable(unit) || unit.components_unready || unit.overdue ? 'UNAVAILABLE' : unit.reserved ? 'RESERVED' : 'AVAILABLE',
    }))
    response.json({ itemId: model.id, pickupAt: pickup, dueAt: due, units })
  })

  router.post('/requests', ...student, auth.requireCsrf, async (request, response) => {
    const body = object(request.body)
    const now = clock()
    const { pickup, due } = borrowingRange(body, now, await getPolicy(pool, options))
    await maintain()
    const saved = await transaction(pool, async client => {
      await lockWaitlistScheduler(client)
      await client.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [request.auth.id])
      await requireNoOverdue(client, request.auth.id, now, await getPolicy(client, options))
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
    const paging = pagination(request.query)
    const statuses = statusFilter({ status: request.query.filter ?? request.query.status }, requestStatuses, requestGroups)
    await maintain()
    response.json(await paginatedQuery(pool, requestQuery + ' WHERE r.student_id = $1', [request.auth.id], paging, { statuses }))
  })

  router.post('/requests/:id/cancel', ...student, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    await maintain()
    const saved = await transaction(pool, async client => {
      await lockWaitlistScheduler(client)
      const row = await lockRequest(client, id, request.auth.id)
      if (!['PENDING', 'APPROVED'].includes(row.status)) conflict('STATE_CONFLICT', 'Yêu cầu không còn ở trạng thái có thể hủy.')
      await client.query("UPDATE borrow_requests SET status = 'CANCELLED' WHERE id = $1", [id])
      await client.query("UPDATE reservations SET status = 'RELEASED' WHERE request_id = $1 AND status <> 'RELEASED'", [id])
      return getRequest(client, id)
    })
    await runWaitlistMaintenance(pool, clock())
    response.json(saved)
  })

  router.get('/admin/requests', ...manager, async (request, response) => {
    const paging = pagination(request.query)
    const statuses = statusFilter({ status: request.query.filter ?? request.query.status }, requestStatuses, requestGroups)
    if (request.query.sort !== undefined && request.query.sort !== 'pickup') invalid('Thứ tự không hợp lệ.')
    await maintain()
    response.json(await paginatedQuery(pool,
      `SELECT ${requestColumns}, x.display_name AS "studentName",
       (r.status = 'APPROVED' AND (u.maintenance_status <> 'READY' OR u.condition NOT IN ('GOOD', 'WORN')
         OR ${componentsUnreadySql('u.id')}
         OR EXISTS (SELECT 1 FROM loans l WHERE l.closed_at IS NULL AND (${loanResourcesSql('u.id')})
           AND ($1 > l.due_at OR $1 >= r.pickup_at)))) AS affected ${requestFrom}
       JOIN users x ON x.id = r.student_id`, [new Date(clock())], paging,
      { statuses, orderBy: request.query.sort === 'pickup' ? '"pickupAt" ASC,id ASC' : "CASE WHEN status='PENDING' THEN 0 ELSE 1 END,id DESC" },
    ))
  })

  router.post('/admin/requests/:id/approve', ...manager, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    await maintain()
    const saved = await transaction(pool, async client => {
      await lockWaitlistScheduler(client)
      const row = await lockRequest(client, id)
      if (row.status !== 'PENDING') conflict('STATE_CONFLICT', 'Chỉ duyệt được yêu cầu đang chờ.')
      const policy = await getPolicy(client, options)
      await requireApprovalEligibility(client, row.student_id, clock(), policy, id)
      const unit = await lockUnit(client, row.unit_id)
      const open = await activeLoan(client, unit.id)
      if (open && +open.due_at < clock()) conflict('UNIT_UNAVAILABLE', 'Thiết bị đang quá hạn và chưa được trả.')
      if (+row.pickup_at <= clock()) conflict('PICKUP_PASSED', 'Giờ nhận đã qua. Sinh viên cần gửi một yêu cầu mới.')
      borrowingRange({ pickupAt: row.pickup_at.toISOString(), dueAt: row.due_at.toISOString() }, clock(), policy)

      const { rows: [offer] } = await client.query("SELECT id FROM waitlist_offers WHERE request_id=$1 AND status='ACCEPTED'", [id])
      let reservation
      if (offer) {
        const held = await client.query(`UPDATE reservations SET status='CONFIRMED', expires_at=$2
          WHERE request_id=$1 AND status='HELD' AND expires_at>$3 RETURNING id`,
        [id, pickupDeadline(row.pickup_at, row.due_at, true), new Date(clock())])
        if (!held.rowCount) conflict('OFFER_EXPIRED', 'Giữ chỗ từ lời mời đã hết hiệu lực.')
        reservation = held.rows[0]
      } else {
        reservation = (await client.query(
          `INSERT INTO reservations (unit_id, request_id, slot, status, expires_at)
           VALUES ($1, $2, tstzrange($3, $4, '[)'), 'CONFIRMED', $5) RETURNING id`,
          [unit.id, id, row.pickup_at, row.due_at, pickupDeadline(row.pickup_at, row.due_at)],
        )).rows[0]
      }
      await client.query(
        `UPDATE borrow_requests SET status = 'APPROVED', pickup_location = $2, decided_by = $3,
         decided_at = CURRENT_TIMESTAMP, policy_snapshot=$4 WHERE id = $1`, [id, policy.pickupLocation, request.auth.id, policy],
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
      await lockWaitlistScheduler(client)
      const row = await lockRequest(client, id)
      if (row.status !== 'PENDING') conflict('STATE_CONFLICT', 'Chỉ từ chối được yêu cầu đang chờ.')
      await client.query(
        `UPDATE borrow_requests SET status = 'REJECTED', decision_reason = $2,
         decided_by = $3, decided_at = CURRENT_TIMESTAMP WHERE id = $1`, [id, reason, request.auth.id],
      )
      await client.query("UPDATE reservations SET status='RELEASED' WHERE request_id=$1", [id])
      await notify(client, row, 'REQUEST_REJECTED')
      return getRequest(client, id)
    })
    await runWaitlistMaintenance(pool, clock())
    response.json(saved)
  })

  router.get('/notifications', ...student, async (request, response) => {
    const paging = pagination(request.query)
    await maintain()
    response.json(await paginatedQuery(pool,
      `SELECT n.id, n.type, n.created_at AS "createdAt", n.read_at AS "readAt", n.request_id AS "requestId",
         n.entry_id AS "entryId", n.offer_id AS "offerId", n.payload,
         r.pickup_location AS "pickupLocation", COALESCE(r.pickup_at::text,n.payload->>'pickupAt') AS "pickupAt",
         COALESCE(r.due_at::text,n.payload->>'dueAt') AS "dueAt", n.payload->>'replyBy' AS "replyBy", n.payload->>'itemName' AS "itemName",
         r.decision_reason AS "decisionReason", l.id AS "loanId",
         COALESCE(l.due_at, r.due_at) AS "currentDueAt", COALESCE(u.code,n.payload->>'unitCode') AS "unitCode"
       FROM notifications n LEFT JOIN borrow_requests r ON r.id = n.request_id
       LEFT JOIN inventory_units u ON u.id = r.unit_id
       LEFT JOIN loans l ON l.request_id = r.id WHERE n.user_id = $1`, [request.auth.id], paging,
      { orderBy: '"createdAt" DESC,id DESC' },
    ))
  })

  router.patch('/notifications/:id', ...student, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    const { read } = object(request.body)
    if (typeof read !== 'boolean') invalid('Trạng thái đã đọc phải là boolean.')
    const saved = await transaction(pool, async client => {
      const { rows: [notification] } = await client.query(
        `UPDATE notifications SET read_at=CASE WHEN $3::boolean THEN COALESCE(read_at,$4::timestamptz) ELSE NULL END
         WHERE id=$1 AND user_id=$2 RETURNING id,read_at AS "readAt"`, [id, request.auth.id, read, new Date(clock())],
      )
      if (!notification) notFound('Không tìm thấy thông báo.')
      return notification
    })
    response.json(saved)
  })

  return router
}
