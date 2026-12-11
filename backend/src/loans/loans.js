import { Router } from 'express'
import { conflict, lockRequest, lockUnit, notify, requireStudent } from '../borrowing/borrowing.js'
import { requireOpenDesk } from '../borrowing/borrowing-policy.js'
import { transaction } from '../db/db.js'
import { invalid, notFound, object, positiveInt, text } from '../http.js'
import { dayMs, inspectionInput, lateFeeVnd } from './loan-policy.js'
import { activeLoan, getLoan, loanSummary, lockLoan, paginatedLoans } from './loan-store.js'
import { lockResources } from '../kits.js'
import { lockWaitlistScheduler, runWaitlistMaintenance } from '../waitlist/waitlist.js'

async function checkoutChecklist(db, unitId) {
  const { rows: accessories } = await db.query(
    `SELECT a.id AS "accessoryId", CASE WHEN a.unit_id=$1 THEN a.name ELSE c.code || ' · ' || a.name END AS name,
      a.expected_quantity AS "expectedQuantity", a.unit_id AS "sourceUnitId", NULL::int AS "componentUnitId"
     FROM unit_accessories a JOIN inventory_units c ON c.id=a.unit_id
     WHERE a.unit_id=$1 OR a.unit_id IN (SELECT component_unit_id FROM kit_components WHERE kit_unit_id=$1)
     ORDER BY a.unit_id,a.id`, [unitId],
  )
  const { rows: components } = await db.query(`SELECT c.id, c.code FROM kit_components k
    JOIN inventory_units c ON c.id=k.component_unit_id WHERE k.kit_unit_id=$1 ORDER BY c.id`, [unitId])
  // Persist physical identity separately from the checklist's local line IDs.
  const maxId = Math.max(0, ...accessories.map(line => line.accessoryId))
  return [...accessories, ...components.map((part, index) => ({
    accessoryId: maxId + index + 1, name: 'Thành phần ' + part.code, expectedQuantity: 1,
    sourceUnitId: part.id, componentUnitId: part.id,
  }))]
}

async function returnChecklist(db, loanId) {
  return (await db.query(
    `SELECT il.accessory_id AS "accessoryId", il.accessory_name AS name, il.actual_quantity AS "expectedQuantity",
      il.source_unit_id AS "sourceUnitId", il.component_unit_id AS "componentUnitId"
     FROM inspection_lines il JOIN inspections i ON i.id=il.inspection_id
     WHERE i.loan_id=$1 AND i.kind='CHECKOUT' ORDER BY il.accessory_id`, [loanId],
  )).rows
}

async function writeInspection(client, loanId, kind, managerId, now, report) {
  const { rows: [{ id }] } = await client.query(
    `INSERT INTO inspections (loan_id, kind, recorded_by, recorded_at, condition, notes, functional_test)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [loanId, kind, managerId, new Date(now), report.condition, report.notes, report.functionalTest],
  )
  for (const row of report.lines) {
    await client.query(
      `INSERT INTO inspection_lines (inspection_id, accessory_id, accessory_name, expected_quantity, actual_quantity, damaged, source_unit_id, component_unit_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, row.accessoryId, row.name, row.expectedQuantity, row.actualQuantity, row.damaged, row.sourceUnitId, row.componentUnitId],
    )
  }
  if (report.photos.length) {
    const { rowCount } = await client.query(
      `UPDATE inspection_photos SET inspection_id = $1
       WHERE id = ANY($2::int[]) AND uploaded_by = $3 AND inspection_id IS NULL AND incident_id IS NULL AND uploaded_at > $4`,
      [id, report.photos, managerId, new Date(now - dayMs)],
    )
    if (rowCount !== report.photos.length) invalid('Một ảnh đã hết hạn, đã dùng hoặc thuộc tài khoản khác.')
  }
}

export function createLoans(pool, auth, options = {}) {
  const router = Router()
  const manager = [auth.requireSession, auth.requireManager]
  const clock = options.clock ?? Date.now

  router.get('/admin/requests/:id/checkout', ...manager, async (request, response) => {
    const id = positiveInt(request.params.id)
    const { rows: [row] } = await pool.query(
      `SELECT r.status, r.unit_id, u.code AS "unitCode", u.condition,
        r.pickup_at AS "pickupAt", s.expires_at AS "pickupDeadline"
       FROM borrow_requests r JOIN inventory_units u ON u.id = r.unit_id
       LEFT JOIN reservations s ON s.request_id = r.id WHERE r.id = $1`, [id],
    )
    if (!row) notFound('Không tìm thấy yêu cầu mượn.')
    if (row.status !== 'APPROVED') conflict('STATE_CONFLICT', 'Chỉ giao thiết bị theo đơn đã duyệt.')
    response.json({ ...row, lines: await checkoutChecklist(pool, row.unit_id) })
  })

  router.post('/admin/requests/:id/checkout', ...manager, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    const saved = await transaction(pool, async client => {
      await lockWaitlistScheduler(client)
      const row = await lockRequest(client, id)
      if (row.status !== 'APPROVED') conflict('STATE_CONFLICT', 'Chỉ giao thiết bị theo đơn đã duyệt.')
      const unit = await lockUnit(client, row.unit_id)
      if (await activeLoan(client, unit.id)) conflict('UNIT_UNAVAILABLE', 'Thiết bị vẫn đang được mượn.')
      const { rows: [reservation] } = await client.query(
        "SELECT expires_at FROM reservations WHERE request_id = $1 AND status = 'CONFIRMED'", [id],
      )
      const now = clock()
      requireOpenDesk(now)
      if (!reservation?.expires_at || now < +row.pickup_at || now >= +reservation.expires_at || now >= +row.due_at) {
        conflict('PICKUP_WINDOW', 'Chỉ giao thiết bị trong khung nhận đã duyệt.')
      }
      const report = inspectionInput(request.body, await checkoutChecklist(client, unit.id), true)
      const { rows: [loan] } = await client.query(
        `INSERT INTO loans (request_id, unit_id, student_id, checked_out_at, due_at)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [id, unit.id, row.student_id, new Date(now), row.due_at],
      )
      await writeInspection(client, loan.id, 'CHECKOUT', request.auth.id, now, report)
      await client.query('UPDATE inventory_units SET condition = $2 WHERE id = $1', [unit.id, report.condition])
      await client.query("UPDATE borrow_requests SET status = 'CHECKED_OUT' WHERE id = $1", [id])
      await notify(client, row, 'LOAN_CHECKED_OUT')
      return getLoan(client, loan.id, now)
    })
    response.status(201).json(saved)
  })

  router.get('/loans/me', auth.requireSession, requireStudent, async (request, response) => {
    response.json(await paginatedLoans(pool, clock(), request.query, request.auth.id))
  })

  router.get('/admin/loans', ...manager, async (request, response) => {
    response.json(await paginatedLoans(pool, clock(), request.query))
  })

  router.get('/admin/dashboard', ...manager, async (_request, response) => {
    response.json({ summary: await loanSummary(pool, clock()) })
  })

  router.get('/admin/reports/loans', ...manager, async (request, response) => {
    const now = clock()
    const [summary, page] = await Promise.all([loanSummary(pool, now), paginatedLoans(pool, now, request.query)])
    response.json({ summary, ...page })
  })

  router.get('/admin/reports/overdue', ...manager, async (request, response) => {
    response.json(await paginatedLoans(pool, clock(), request.query, null, true))
  })

  router.post('/admin/loans/:id/return', ...manager, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    const saved = await transaction(pool, async client => {
      await lockWaitlistScheduler(client)
      const loan = await lockLoan(client, id)
      if (loan.closed_at) conflict('STATE_CONFLICT', 'Lượt mượn đã đóng.')
      const original = await lockRequest(client, loan.request_id)
      const resources = await lockResources(client, loan.unit_id)
      const unit = resources.find(resource => resource.id === loan.unit_id)
      const now = clock()
      requireOpenDesk(now)
      if (now < +loan.checked_out_at) conflict('STATE_CONFLICT', 'Giờ trả phải sau hoặc bằng giờ giao.')
      const report = inspectionInput(request.body, await returnChecklist(client, id), false)
      const source = new Date(now)
      const outcome = report.lost ? 'LOST' : 'RETURNED'
      const issue = report.missing || report.damaged || report.lost
      const unitStatus = issue && unit.maintenance_status === 'READY' ? 'NEEDS_INSPECTION' : unit.maintenance_status

      await writeInspection(client, id, 'RETURN', request.auth.id, now, report)
      await client.query(
        'UPDATE loans SET closed_at = $2, returned_at = $3, outcome = $4 WHERE id = $1',
        [id, source, report.lost ? null : source, outcome],
      )
      await client.query("UPDATE borrow_requests SET status = 'RETURNED' WHERE id = $1", [loan.request_id])
      await client.query("UPDATE reservations SET status = 'RELEASED' WHERE request_id = $1", [loan.request_id])
      await client.query(
        'UPDATE inventory_units SET condition = $2, maintenance_status = $3 WHERE id = $1',
        [loan.unit_id, report.lost ? 'MISSING' : report.condition, unitStatus],
      )
      const checkoutLines = await returnChecklist(client, id)
      const parts = new Set(checkoutLines.map(line => line.componentUnitId).filter(Boolean))
      for (const partId of parts) {
        const presence = report.lines.find(line => line.componentUnitId === partId)
        const missing = report.lost || (presence && presence.actualQuantity < presence.expectedQuantity)
        const issue = missing || report.lines.some(line => line.sourceUnitId === partId &&
          (line.damaged || line.actualQuantity < line.expectedQuantity))
        if (issue) await client.query(`UPDATE inventory_units SET
          condition=CASE WHEN $2 THEN 'MISSING' WHEN $3 THEN 'DAMAGED' ELSE condition END,
          maintenance_status=CASE WHEN maintenance_status='READY' THEN 'NEEDS_INSPECTION' ELSE maintenance_status END
          WHERE id=$1`, [partId, Boolean(missing), Boolean(presence?.damaged)])
      }
      const late = lateFeeVnd(+loan.due_at, now, report.lost)
      const replacement = report.lost || report.missing
      if (late || replacement) {
        await client.query(
          `INSERT INTO penalties (loan_id, late_amount_vnd, replacement_required, recorded_by, recorded_at)
           VALUES ($1, $2, $3, $4, $5)`, [id, late, replacement, request.auth.id, source],
        )
        if (!replacement) await notify(client, original, 'PENALTY_RECORDED')
      }
      await notify(client, original, report.lost ? 'LOAN_LOST' : 'LOAN_RETURNED')
      return { ...await getLoan(client, id, now), unitStatus }
    })
    await runWaitlistMaintenance(pool, clock())
    response.json(saved)
  })

  router.post('/admin/loans/:id/penalty', ...manager, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    const { replacementAmountVnd, basis } = object(request.body)
    const amount = positiveInt(replacementAmountVnd, 'Giá thay thế')
    const reason = text(basis, 'Căn cứ giá thay thế', 500)
    const saved = await transaction(pool, async client => {
      await lockWaitlistScheduler(client)
      const loan = await lockLoan(client, id)
      const now = clock()
      const { rowCount } = await client.query(
        `UPDATE penalties SET replacement_amount_vnd = $2, reason = $3, recorded_by = $4, recorded_at = $5
         WHERE loan_id = $1 AND replacement_required AND replacement_amount_vnd IS NULL AND collected_at IS NULL`,
        [id, amount, reason, request.auth.id, new Date(now)],
      )
      if (!rowCount) conflict('STATE_CONFLICT', 'Lượt này không còn khoản thay thế cần ghi.')
      await notify(client, { id: loan.request_id, student_id: loan.student_id }, 'PENALTY_RECORDED')
      return getLoan(client, id, now)
    })
    response.json(saved)
  })

  router.post('/admin/loans/:id/penalty/collect', ...manager, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    const saved = await transaction(pool, async client => {
      await lockWaitlistScheduler(client)
      const loan = await lockLoan(client, id)
      const now = clock()
      requireOpenDesk(now)
      const { rowCount } = await client.query(
        `UPDATE penalties SET collected_at = $2, collected_by = $3 WHERE loan_id = $1 AND collected_at IS NULL
         AND (NOT replacement_required OR replacement_amount_vnd IS NOT NULL)`, [id, new Date(now), request.auth.id],
      )
      if (!rowCount) conflict('STATE_CONFLICT', 'Khoản phạt chưa hoàn tất hoặc đã được thu.')
      await notify(client, { id: loan.request_id, student_id: loan.student_id }, 'PENALTY_COLLECTED')
      return getLoan(client, id, now)
    })
    response.json(saved)
  })

  return router
}
