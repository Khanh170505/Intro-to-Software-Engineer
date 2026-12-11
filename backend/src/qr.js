import { Router } from 'express'
import { getRequest } from './borrowing/borrowing.js'
import { getLoan } from './loans/loan-store.js'
import { invalid, notFound, text } from './http.js'
import { componentsUnreadySql, loanResourcesSql, resourceIdsSql } from './kits.js'

export function createQr(pool, auth, options = {}) {
  const router = Router()
  const clock = options.clock ?? Date.now
  router.get('/admin/qr/:code', auth.requireSession, auth.requireManager, async (request, response) => {
    const code = text(request.params.code, 'Mã thiết bị', 40).toUpperCase()
    if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code)) invalid('Mã thiết bị không hợp lệ.')
    const { rows: [unit] } = await pool.query(
      `SELECT u.id, u.code, m.name AS "itemName" FROM inventory_units u
       JOIN item_models m ON m.id = u.item_model_id WHERE u.code = $1`, [code],
    )
    if (!unit) notFound('Không tìm thấy thiết bị theo mã này.')
    const { rows: requestRows } = await pool.query(
      `SELECT r.id, x.display_name AS "studentName",
        (u.maintenance_status <> 'READY' OR u.condition NOT IN ('GOOD', 'WORN') OR ${componentsUnreadySql('u.id')}
          OR EXISTS (SELECT FROM loans l WHERE (${loanResourcesSql('u.id')}) AND l.closed_at IS NULL
            AND ($2 > l.due_at OR $2 >= r.pickup_at))) AS affected
       FROM borrow_requests r JOIN users x ON x.id=r.student_id
       JOIN inventory_units u ON u.id=r.unit_id WHERE r.status='APPROVED' AND
         (r.unit_id IN (${resourceIdsSql('$1')}) OR EXISTS (
           SELECT 1 FROM kit_components k WHERE k.kit_unit_id=r.unit_id AND k.component_unit_id=$1))
       ORDER BY r.pickup_at,r.id`, [unit.id, new Date(clock())],
    )
    const requests = []
    for (const row of requestRows) requests.push({ ...await getRequest(pool, row.id), ...row })
    const { rows: loanRows } = await pool.query(`SELECT l.id FROM loans l WHERE (${loanResourcesSql('$1')})
      AND l.closed_at IS NULL ORDER BY l.id`, [unit.id])
    const loans = []
    for (const row of loanRows) loans.push(await getLoan(pool, row.id, clock()))
    response.json({ unit, requests, loans })
  })
  return router
}
