import { Router } from 'express'
import { conflict, notify, requireStudent } from '../borrowing/borrowing.js'
import { borrowingRange } from '../borrowing/borrowing-policy.js'
import { transaction } from '../db/db.js'
import { invalid, notFound, object, positiveInt, text } from '../http.js'
import { getPolicy } from '../policy.js'

const extensionQuery = `SELECT x.id, x.loan_id AS "loanId", x.previous_due_at AS "previousDueAt",
  x.requested_due_at AS "requestedDueAt", x.status, x.decision_reason AS "decisionReason",
  x.created_at AS "createdAt", x.decided_at AS "decidedAt", s.display_name AS "studentName",
  u.code AS "unitCode", m.name AS "itemName", l.due_at AS "currentDueAt"
  FROM extension_requests x JOIN loans l ON l.id = x.loan_id JOIN users s ON s.id = x.student_id
  JOIN inventory_units u ON u.id = l.unit_id JOIN item_models m ON m.id = u.item_model_id`

async function getExtension(client, id) {
  const { rows: [row] } = await client.query(extensionQuery + ' WHERE x.id = $1', [id])
  return row
}

// Kiểm tra quy định gia hạn và lịch kế tiếp của thiết bị (gồm cả thành phần nếu là bộ).
async function validateExtension(client, loan, requestedDue, now, policy) {
  if (loan.closed_at) conflict('STATE_CONFLICT', 'Lượt mượn đã đóng.')
  if (+loan.due_at <= now) conflict('LOAN_OVERDUE', 'Lượt mượn đã quá hạn nên không thể gia hạn. Hãy trả thiết bị tại quầy.')
  const { due } = borrowingRange(
    { pickupAt: new Date(loan.due_at).toISOString(), dueAt: requestedDue }, 0, policy.maxExtensionHours,
  )
  const { rows: [{ count }] } = await client.query(
    "SELECT count(*)::int AS count FROM extension_requests WHERE loan_id = $1 AND status = 'APPROVED'", [loan.id],
  )
  if (count >= policy.maxExtensions) {
    conflict('EXTENSION_LIMIT', 'Mỗi lượt mượn được gia hạn tối đa ' + policy.maxExtensions + ' lần.')
  }
  const { rowCount } = await client.query(
    `SELECT 1 FROM inventory_units u WHERE u.id = $1 AND EXISTS (SELECT FROM reservations s
       WHERE s.status IN ('CONFIRMED', 'HELD') AND s.slot && tstzrange($2, $3, '[)')
       AND (s.request_id IS DISTINCT FROM $4) AND (s.parent_reservation_id IS NULL OR s.parent_reservation_id NOT IN
         (SELECT id FROM reservations WHERE request_id = $4))
       AND (s.unit_id = u.id OR s.unit_id IN (SELECT component_unit_id FROM kit_components WHERE kit_unit_id = u.id)))`,
    [loan.unit_id, loan.due_at, due, loan.request_id],
  )
  if (rowCount) conflict('SCHEDULE_CONFLICT', 'Thiết bị đã có lịch kế tiếp trong khoảng gia hạn.')
  return due
}

export function createExtensions(pool, auth, options = {}) {
  const router = Router()
  const clock = options.clock ?? Date.now
  const manager = [auth.requireSession, auth.requireManager]

  router.post('/loans/:id/extensions', auth.requireSession, requireStudent, auth.requireCsrf, async (request, response) => {
    const loanId = positiveInt(request.params.id)
    const { dueAt } = object(request.body)
    const saved = await transaction(pool, async client => {
      const { rows: [loan] } = await client.query(
        'SELECT * FROM loans WHERE id = $1 AND student_id = $2 FOR UPDATE', [loanId, request.auth.id],
      )
      if (!loan) notFound('Không tìm thấy lượt mượn.')
      const now = clock()
      const due = await validateExtension(client, loan, dueAt, now, await getPolicy(client))
      const { rows: [created] } = await client.query(
        `INSERT INTO extension_requests (loan_id, student_id, previous_due_at, requested_due_at, created_at)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`, [loan.id, request.auth.id, loan.due_at, due, new Date(now)],
      )
      return getExtension(client, created.id)
    })
    response.status(201).json(saved)
  })

  router.post('/extensions/:id/cancel', auth.requireSession, requireStudent, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    const { rowCount } = await pool.query(
      "UPDATE extension_requests SET status = 'CANCELLED' WHERE id = $1 AND student_id = $2 AND status = 'PENDING'",
      [id, request.auth.id],
    )
    if (!rowCount) conflict('STATE_CONFLICT', 'Yêu cầu gia hạn không còn ở trạng thái chờ.')
    response.json(await getExtension(pool, id))
  })

  router.get('/admin/extensions', ...manager, async (request, response) => {
    const { status } = request.query
    if (status !== undefined && !['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].includes(status)) {
      invalid('Trạng thái gia hạn không hợp lệ.')
    }
    const { rows } = await pool.query(
      extensionQuery + ` WHERE ($1::text IS NULL OR x.status = $1)
        ORDER BY CASE WHEN x.status = 'PENDING' THEN 0 ELSE 1 END, x.id DESC LIMIT 200`, [status ?? null],
    )
    response.json({ items: rows })
  })

  router.post('/admin/extensions/:id/approve', ...manager, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    const saved = await transaction(pool, async client => {
      const { rows: [extension] } = await client.query('SELECT * FROM extension_requests WHERE id = $1 FOR UPDATE', [id])
      if (!extension) notFound('Không tìm thấy yêu cầu gia hạn.')
      if (extension.status !== 'PENDING') conflict('STATE_CONFLICT', 'Yêu cầu gia hạn đã được xử lý.')
      const { rows: [loan] } = await client.query('SELECT * FROM loans WHERE id = $1 FOR UPDATE', [extension.loan_id])
      await client.query('SELECT id FROM inventory_units WHERE id = $1 FOR NO KEY UPDATE', [loan.unit_id])
      const now = clock()
      const due = await validateExtension(client, loan, new Date(extension.requested_due_at).toISOString(), now,
        await getPolicy(client))
      // Cập nhật hạn trả và lịch giữ trong cùng giao dịch. Ràng buộc chống chồng lịch là lớp bảo vệ cuối.
      await client.query(
        "UPDATE reservations SET slot = tstzrange(lower(slot), $2, '[)') WHERE request_id = $1 AND status = 'CONFIRMED'",
        [loan.request_id, due],
      )
      await client.query('UPDATE loans SET due_at = $2 WHERE id = $1', [loan.id, due])
      await client.query('UPDATE borrow_requests SET due_at = $2 WHERE id = $1', [loan.request_id, due])
      await client.query(
        "UPDATE extension_requests SET status = 'APPROVED', decided_by = $2, decided_at = $3 WHERE id = $1",
        [id, request.auth.id, new Date(now)],
      )
      await notify(client, { id: loan.request_id, student_id: loan.student_id }, 'EXTENSION_APPROVED', String(id))
      return getExtension(client, id)
    })
    response.json(saved)
  })

  router.post('/admin/extensions/:id/reject', ...manager, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    const reason = text(object(request.body).reason, 'Lý do từ chối', 500)
    const saved = await transaction(pool, async client => {
      const { rows: [extension] } = await client.query(
        `UPDATE extension_requests SET status = 'REJECTED', decision_reason = $2, decided_by = $3, decided_at = $4
         WHERE id = $1 AND status = 'PENDING' RETURNING loan_id`, [id, reason, request.auth.id, new Date(clock())],
      )
      if (!extension) conflict('STATE_CONFLICT', 'Yêu cầu gia hạn đã được xử lý hoặc không tồn tại.')
      const { rows: [loan] } = await client.query('SELECT request_id, student_id FROM loans WHERE id = $1', [extension.loan_id])
      await notify(client, { id: loan.request_id, student_id: loan.student_id }, 'EXTENSION_REJECTED', String(id))
      return getExtension(client, id)
    })
    response.json(saved)
  })

  return router
}
