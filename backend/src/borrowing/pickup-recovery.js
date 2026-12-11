import { componentsUnreadySql, loanResourcesSql, reservedSql } from '../kits.js'
import { Router } from 'express'
import { checkSlot, conflict, expireReservations, getRequest, lockRequest, lockUnit, notify, requireApprovalEligibility } from './borrowing.js'
import { borrowingRange, isBorrowable, pickupDeadline, requireOpenDesk } from './borrowing-policy.js'
import { transaction } from '../db/db.js'
import { HttpError, object, positiveInt } from '../http.js'
import { activeLoan } from '../loans/loan-store.js'
import { getPolicy } from '../policy/policy.js'
import { lockWaitlistScheduler, runWaitlistMaintenance } from '../waitlist/waitlist.js'

export function createPickupRecovery(pool, auth, options = {}) {
  const router = Router()
  const manager = [auth.requireSession, auth.requireManager, auth.requireCsrf]
  const clock = options.clock ?? Date.now

  router.post('/admin/requests/:id/rebook', ...manager, async (request, response) => {
    const id = positiveInt(request.params.id)
    const { dueAt } = object(request.body)
    await expireReservations(pool, clock())
    await runWaitlistMaintenance(pool, clock())
    const saved = await transaction(pool, async client => {
      await lockWaitlistScheduler(client)
      const original = await lockRequest(client, id)
      if (original.status !== 'EXPIRED') conflict('STATE_CONFLICT', 'Chỉ lập lại đơn đã quá giờ đến lấy.')
      const now = clock()
      requireOpenDesk(now)
      const policy = await getPolicy(client, options)
      const { pickup, due } = borrowingRange({ pickupAt: new Date(now).toISOString(), dueAt }, now - 1, policy)
      await requireApprovalEligibility(client, original.student_id, now, policy)
      const unit = await lockUnit(client, original.unit_id)
      if (await activeLoan(client, unit.id)) conflict('UNIT_UNAVAILABLE', 'Thiết bị chưa về kho.')
      await checkSlot(client, unit.id, pickup, due)
      const { rows: [created] } = await client.query(
        `INSERT INTO borrow_requests (student_id, unit_id, pickup_at, due_at, status, pickup_location,
           decided_by, decided_at, replaces_request_id, policy_snapshot)
         VALUES ($1, $2, $3, $4, 'APPROVED', $5, $6, $3, $7, $8) RETURNING id, student_id`,
        [original.student_id, unit.id, pickup, due, policy.pickupLocation, request.auth.id, original.id, policy],
      )
      await client.query(
        `INSERT INTO reservations (request_id, unit_id, slot, status, expires_at)
         VALUES ($1, $2, tstzrange($3, $4, '[)'), 'CONFIRMED', $5)`,
        [created.id, unit.id, pickup, due, pickupDeadline(pickup, due)],
      )
      await client.query(
        "UPDATE borrow_requests SET status = 'CANCELLED', decision_reason = 'Đến muộn, đã lập đơn mới tại quầy.' WHERE id = $1",
        [id],
      )
      await notify(client, created, 'REQUEST_APPROVED')
      return getRequest(client, created.id)
    })
    response.status(201).json(saved)
  })

  router.post('/admin/requests/:id/resolve-unavailable', ...manager, async (request, response) => {
    const id = positiveInt(request.params.id)
    await expireReservations(pool, clock())
    await runWaitlistMaintenance(pool, clock())
    const saved = await transaction(pool, async client => {
      await lockWaitlistScheduler(client)
      const row = await lockRequest(client, id)
      if (row.status !== 'APPROVED') conflict('STATE_CONFLICT', 'Chỉ đổi thiết bị cho đơn đã duyệt.')
      const { rows: units } = await client.query(
        `SELECT u.id, u.maintenance_status, u.condition, ${componentsUnreadySql('u.id')} AS components_unready FROM inventory_units u
         WHERE u.item_model_id = (SELECT item_model_id FROM inventory_units WHERE id = $1)
         ORDER BY u.id FOR NO KEY UPDATE`, [row.unit_id],
      )
      const original = units.find(unit => unit.id === row.unit_id)
      const open = await activeLoan(client, original.id)
      const now = clock()
      const policy = await getPolicy(client, options)
      if (isBorrowable(original) && !original.components_unready && (!open || (now <= +open.due_at && now < +row.pickup_at))) {
        conflict('STATE_CONFLICT', 'Thiết bị ban đầu vẫn sẵn sàng theo lịch.')
      }
      const pickup = new Date(Math.max(now, +row.pickup_at))
      const due = row.due_at
      let usableRange = false
      try {
        borrowingRange({ pickupAt: pickup.toISOString(), dueAt: due.toISOString() }, now - 1, policy)
        usableRange = true
      } catch (error) {
        if (!(error instanceof HttpError && error.status === 400)) throw error
      }

      let replacement
      if (usableRange) {
        const { rows: [reservation] } = await client.query(
          "SELECT id FROM reservations WHERE request_id = $1 AND parent_reservation_id IS NULL AND status = 'CONFIRMED'", [id],
        )
        const { rows: [candidate] } = await client.query(
          `SELECT u.id FROM inventory_units u WHERE u.id = ANY($1::int[])
           AND NOT EXISTS (SELECT FROM loans l WHERE (${loanResourcesSql('u.id')}) AND l.closed_at IS NULL
             AND (l.due_at > $2 OR l.due_at < $4 OR $2 <= $4))
           AND NOT ${componentsUnreadySql('u.id')} AND NOT ${reservedSql('u.id', '$2', '$3', '$5')}
           ORDER BY u.id LIMIT 1`,
          [units.filter(unit => unit.id !== original.id && isBorrowable(unit)).map(unit => unit.id), pickup, due, new Date(now), reservation?.id ?? null],
        )
        replacement = candidate
      }

      if (replacement) {
        const { rowCount: fromWaitlist } = await client.query('SELECT 1 FROM waitlist_offers WHERE request_id=$1', [id])
        await client.query(
          `UPDATE borrow_requests SET previous_unit_id = unit_id, original_pickup_at = COALESCE(original_pickup_at, pickup_at),
             unit_id = $2, pickup_at = $3, pickup_location = $4 WHERE id = $1`, [id, replacement.id, pickup, policy.pickupLocation],
        )
        await client.query(
          `UPDATE reservations SET unit_id = $2, slot = tstzrange($3, $4, '[)'), expires_at = $5
           WHERE request_id = $1 AND status = 'CONFIRMED'`, [id, replacement.id, pickup, due, pickupDeadline(pickup, due, fromWaitlist > 0)],
        )
        await notify(client, row, 'REQUEST_SUBSTITUTED', replacement.id + ':' + now)
      } else {
        await client.query(
          "UPDATE borrow_requests SET status = 'CANCELLED', decision_reason = 'Thiết bị chưa sẵn sàng và không có bộ thay thế phù hợp.' WHERE id = $1",
          [id],
        )
        await client.query("UPDATE reservations SET status = 'RELEASED' WHERE request_id = $1", [id])
        await notify(client, row, 'REQUEST_UNAVAILABLE')
      }
      return getRequest(client, id)
    })
    await runWaitlistMaintenance(pool, clock())
    response.json(saved)
  })

  return router
}
