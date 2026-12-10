import { Router } from 'express'
import QRCode from 'qrcode'
import { expireReservations } from './borrowing/borrowing.js'
import { invalid, notFound, positiveInt, text } from './http.js'

export const qrPrefix = 'campusshare:unit:'

// Nhận cả nội dung QR đầy đủ lẫn mã in trên thiết bị (ví dụ A01).
export function codeFromScan(value) {
  const raw = text(value, 'Mã quét', 120)
  const code = (raw.toLowerCase().startsWith(qrPrefix) ? raw.slice(qrPrefix.length) : raw).trim().toUpperCase()
  if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code)) invalid('Mã quét không phải mã thiết bị CampusShare.')
  return code
}

export function createScan(pool, auth, options = {}) {
  const router = Router()
  const clock = options.clock ?? Date.now
  const manager = [auth.requireSession, auth.requireManager]

  router.get('/admin/units/:id/qr.svg', ...manager, async (request, response) => {
    const { rows: [unit] } = await pool.query('SELECT code FROM inventory_units WHERE id = $1', [positiveInt(request.params.id)])
    if (!unit) notFound('Không tìm thấy đơn vị thiết bị.')
    const svg = await QRCode.toString(qrPrefix + unit.code, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
    response.set('Cache-Control', 'private, max-age=300').type('image/svg+xml').send(svg)
  })

  // Quét mở đúng hồ sơ: lượt đang mượn để nhận trả, hoặc đơn đã duyệt để giao. Quản lý vẫn tự xác nhận.
  router.get('/admin/scan', ...manager, async (request, response) => {
    const code = codeFromScan(request.query.code)
    const now = clock()
    await expireReservations(pool, now)
    const { rows: [unit] } = await pool.query(
      `SELECT u.id, u.code, u.condition, u.maintenance_status AS "maintenanceStatus", m.id AS "itemId", m.name AS "itemName"
       FROM inventory_units u JOIN item_models m ON m.id = u.item_model_id WHERE u.code = $1`, [code],
    )
    if (!unit) notFound('Không tìm thấy thiết bị ' + code + '.')
    const { rows: [loan] } = await pool.query(
      `SELECT l.id, l.request_id AS "requestId", l.checked_out_at AS "checkedOutAt", l.due_at AS "dueAt",
         s.display_name AS "studentName" FROM loans l JOIN users s ON s.id = l.student_id
       WHERE l.unit_id = $1 AND l.closed_at IS NULL`, [unit.id],
    )
    const { rows: requests } = await pool.query(
      `SELECT r.id, r.pickup_at AS "pickupAt", r.due_at AS "dueAt", s.expires_at AS "pickupDeadline",
         x.display_name AS "studentName", (r.pickup_at <= $2 AND s.expires_at > $2) AS "inWindow"
       FROM borrow_requests r JOIN reservations s ON s.request_id = r.id JOIN users x ON x.id = r.student_id
       WHERE r.unit_id = $1 AND r.status = 'APPROVED' ORDER BY r.pickup_at LIMIT 10`, [unit.id, new Date(now)],
    )
    response.json({ unit, openLoan: loan ?? null, approvedRequests: requests })
  })

  return router
}
