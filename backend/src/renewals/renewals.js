import { Router } from 'express'
import { conflict, lockRequest, notify, requireStudent } from '../borrowing/borrowing.js'
import { borrowingRange, isBorrowable } from '../borrowing/borrowing-policy.js'
import { transaction } from '../db/db.js'
import { notFound, object, positiveInt, text } from '../http.js'
import { lockLoan, requireNoOverdue } from '../loans/loan-store.js'
import { getPolicy } from '../policy/policy.js'
import { lockWaitlistScheduler } from '../waitlist/waitlist.js'
import { componentsUnreadySql, lockResources, resourceIdsSql } from '../kits.js'
import { paginatedQuery, pagination, statusFilter } from '../pagination.js'

const renewalQuery = `SELECT e.id, e.loan_id AS "loanId", m.name AS "itemName", u.code AS "unitCode",
  s.display_name AS "studentName", e.current_due_at AS "currentDueAt", e.due_at AS "dueAt",
  e.status, e.reason, e.created_at AS "createdAt", e.decided_at AS "decidedAt",
  e.decided_by AS "decidedBy", e.policy_snapshot AS "policySnapshot"
  FROM loan_renewals e JOIN loans l ON l.id = e.loan_id JOIN users s ON s.id = l.student_id
  JOIN inventory_units u ON u.id = l.unit_id JOIN item_models m ON m.id = u.item_model_id`

async function getRenewal(client, id) {
  return (await client.query(renewalQuery + ' WHERE e.id = $1', [id])).rows[0]
}

async function lockContext(client, loanId, studentId = null) {
  await lockWaitlistScheduler(client)
  // Match the return path: loan, request, account, then unit. Every schedule writer
  // also locks the unit, while the exclusion constraint remains the final guard.
  const loan = await lockLoan(client, loanId)
  if (studentId !== null && loan.student_id !== studentId) notFound('Không tìm thấy lượt mượn.')
  const original = await lockRequest(client, loan.request_id)
  const { rows: [account] } = await client.query('SELECT active FROM users WHERE id = $1 FOR NO KEY UPDATE', [loan.student_id])
  const units = await lockResources(client, loan.unit_id)
  const unit = units.find(row => row.id === loan.unit_id)
  return { loan, original, account, unit }
}

async function validateRenewal(client, { loan, original, account, unit }, inputDue, now, policy) {
  if (!account.active) conflict('STUDENT_INACTIVE', 'Tài khoản sinh viên đã ngừng hoạt động.')
  if (!isBorrowable(unit)) conflict('UNIT_UNAVAILABLE', 'Thiết bị chưa sẵn sàng để gia hạn.')
  const { rows: [components] } = await client.query(`SELECT ${componentsUnreadySql('$1')} AS unready`, [loan.unit_id])
  if (components.unready) conflict('UNIT_UNAVAILABLE', 'Một thành phần của bộ chưa sẵn sàng để gia hạn.')
  if (loan.closed_at || original.status !== 'CHECKED_OUT') conflict('STATE_CONFLICT', 'Chỉ gia hạn lượt mượn đang mở.')
  if (+loan.due_at < now) conflict('LOAN_OVERDUE', 'Không thể gia hạn lượt đã quá hạn.')
  await requireNoOverdue(client, loan.student_id, now, policy)
  const pickup = new Date(loan.checked_out_at)
  const { due } = borrowingRange({ pickupAt: pickup.toISOString(), dueAt: inputDue }, +pickup - 1, { maxLoanHours: 720 })
  if (+due <= +loan.due_at) conflict('RENEWAL_DUE', 'Hạn mới phải sau hạn trả hiện tại.')
  if (due - pickup > policy.maxLoanHours * 60 * 60 * 1000) conflict('RENEWAL_DURATION', 'Tổng thời lượng vượt giới hạn chính sách hiện hành.')
  const { rows: [{ count }] } = await client.query("SELECT count(*)::int AS count FROM loan_renewals WHERE loan_id = $1 AND status = 'APPROVED'", [loan.id])
  if (count >= policy.maxRenewals) conflict('RENEWAL_LIMIT', 'Lượt mượn đã đạt giới hạn gia hạn.')
  const { rowCount } = await client.query(
    `SELECT 1 FROM reservations s WHERE s.unit_id IN (${resourceIdsSql('$1')})
      AND NOT EXISTS (SELECT 1 FROM reservations own WHERE own.request_id=$2
        AND (s.id=own.id OR s.parent_reservation_id=own.id))
      AND s.status IN ('HELD', 'CONFIRMED') AND s.slot && tstzrange($3, $4, '[)') LIMIT 1`,
    [loan.unit_id, loan.request_id, loan.due_at, due],
  )
  if (rowCount) conflict('SCHEDULE_CONFLICT', 'Khoảng gia hạn trùng lịch giữ tiếp theo hoặc lời mời hàng chờ.')
  return due
}

export function createRenewals(pool, auth, options = {}) {
  const router = Router()
  const clock = options.clock ?? Date.now
  const student = [auth.requireSession, requireStudent]
  const manager = [auth.requireSession, auth.requireManager]

  router.get('/renewals/me', ...student, async (request, response) => {
    response.json(await paginatedQuery(pool, renewalQuery + ' WHERE l.student_id = $1', [request.auth.id], pagination(request.query),
      { statuses: statusFilter(request.query, ['PENDING', 'APPROVED', 'REJECTED']) }))
  })
  router.get('/admin/renewals', ...manager, async (request, response) => {
    response.json(await paginatedQuery(pool, renewalQuery, [], pagination(request.query),
      { statuses: statusFilter(request.query, ['PENDING', 'APPROVED', 'REJECTED']) }))
  })
  router.post('/loans/:id/renewals', ...student, auth.requireCsrf, async (request, response) => {
    const loanId = positiveInt(request.params.id)
    const { dueAt } = object(request.body)
    const saved = await transaction(pool, async client => {
      const context = await lockContext(client, loanId, request.auth.id)
      const { loan } = context
      const now = clock()
      const policy = await getPolicy(client, options)
      const { rowCount } = await client.query("SELECT 1 FROM loan_renewals WHERE loan_id = $1 AND status = 'PENDING'", [loan.id])
      if (rowCount) conflict('RENEWAL_PENDING', 'Lượt mượn đã có một yêu cầu gia hạn đang chờ.')
      const due = await validateRenewal(client, context, dueAt, now, policy)
      const { rows: [{ id }] } = await client.query(
        `INSERT INTO loan_renewals (loan_id, current_due_at, due_at, created_at)
          VALUES ($1, $2, $3, $4) RETURNING id`, [loan.id, loan.due_at, due, new Date(now)],
      )
      return getRenewal(client, id)
    })
    response.status(201).json(saved)
  })

  for (const action of ['approve', 'reject']) {
    router.post('/admin/renewals/:id/' + action, ...manager, auth.requireCsrf, async (request, response) => {
      const id = positiveInt(request.params.id)
      const reason = action === 'reject' ? text(object(request.body).reason, 'Lý do từ chối', 500) : null
      const saved = await transaction(pool, async client => {
        const { rows: [reference] } = await client.query('SELECT loan_id FROM loan_renewals WHERE id = $1', [id])
        if (!reference) notFound('Không tìm thấy yêu cầu gia hạn.')
        const context = await lockContext(client, reference.loan_id)
        const { loan, original } = context
        const { rows: [renewal] } = await client.query('SELECT * FROM loan_renewals WHERE id = $1 FOR UPDATE', [id])
        if (renewal.status !== 'PENDING') conflict('STATE_CONFLICT', 'Yêu cầu gia hạn đã được quyết định.')
        const now = clock()
        const policy = await getPolicy(client, options)
        if (action === 'approve') {
          if (+renewal.current_due_at !== +loan.due_at) conflict('STATE_CONFLICT', 'Hạn trả đã thay đổi. Cần gửi yêu cầu gia hạn mới.')
          const due = await validateRenewal(client, context, renewal.due_at.toISOString(), now, policy)
          const { rowCount } = await client.query(
            `UPDATE reservations SET slot = tstzrange(lower(slot), $2, '[)')
             WHERE request_id = $1 AND status = 'CONFIRMED'`, [loan.request_id, due],
          )
          if (rowCount !== 1) conflict('STATE_CONFLICT', 'Lịch giữ của lượt mượn không còn hiệu lực.')
          await client.query('UPDATE loans SET due_at = $2 WHERE id = $1', [loan.id, due])
          await client.query('UPDATE borrow_requests SET due_at = $2 WHERE id = $1', [loan.request_id, due])
        }
        await client.query(
          `UPDATE loan_renewals SET status = $2, reason = $3, decided_at = $4, decided_by = $5, policy_snapshot = $6 WHERE id = $1`,
          [id, action === 'approve' ? 'APPROVED' : 'REJECTED', reason, new Date(now), request.auth.id, policy],
        )
        await notify(client, original, action === 'approve' ? 'RENEWAL_APPROVED' : 'RENEWAL_REJECTED', String(id))
        return getRenewal(client, id)
      })
      response.json(saved)
    })
  }
  return router
}
