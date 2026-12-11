import { Router } from 'express'
import { conflict, requireStudent } from './borrowing/borrowing.js'
import { transaction } from './db/db.js'
import { invalid, notFound, object, positiveInt, text } from './http.js'
import { loanResourcesSql } from './kits.js'
import { lockWaitlistScheduler } from './waitlist/waitlist.js'
import { paginatedQuery, pagination, statusFilter } from './pagination.js'

const dayMs = 24 * 60 * 60 * 1000
const actions = ['START_REPAIR', 'NOTE', 'COMPLETE', 'WRITE_OFF']
const incidentQuery = `SELECT d.id, d.unit_id AS "unitId", u.code AS "unitCode", m.name AS "itemName",
  d.loan_id AS "loanId", d.description, d.status, d.created_at AS "createdAt", d.closed_at AS "closedAt",
  r.display_name AS "reportedBy", r.role = 'STUDENT' AS "reportedByStudent", u.maintenance_status AS "maintenanceStatus",
  COALESCE((SELECT json_agg(p.id ORDER BY p.id) FROM inspection_photos p WHERE p.incident_id = d.id), '[]'::json) AS "photoIds",
  COALESCE((SELECT json_agg(json_build_object('id', e.id, 'action', e.action, 'notes', e.notes, 'costVnd', e.cost_vnd,
    'recordedAt', e.recorded_at, 'recordedBy', w.display_name) ORDER BY e.id)
    FROM repair_events e JOIN users w ON w.id = e.recorded_by WHERE e.incident_id = d.id), '[]'::json) AS events
  FROM incidents d JOIN inventory_units u ON u.id = d.unit_id JOIN item_models m ON m.id = u.item_model_id
  JOIN users r ON r.id = d.reported_by`

function reportInput(input) {
  const { description, photoIds = [] } = object(input)
  const summary = text(description, 'Mô tả hư hỏng', 2000)
  if (!Array.isArray(photoIds) || photoIds.length > 3) invalid('Mỗi báo hỏng có thể gắn tối đa 3 ảnh.')
  const photos = photoIds.map(id => positiveInt(id, 'Mã ảnh'))
  if (photos.length !== new Set(photos).size) invalid('Danh sách ảnh bị trùng.')
  return { summary, photos }
}

async function openIncident(client, { unitId, loanId, userId, summary, photos, now }) {
  const { rows: [incident] } = await client.query(
    `INSERT INTO incidents (unit_id, loan_id, reported_by, description, created_at)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`, [unitId, loanId, userId, summary, new Date(now)],
  )
  await client.query(
    `INSERT INTO repair_events (incident_id, unit_id, action, notes, recorded_by, recorded_at)
     VALUES ($1, $2, 'REPORTED', $3, $4, $5)`, [incident.id, unitId, summary, userId, new Date(now)],
  )
  if (photos.length) {
    const { rowCount } = await client.query(
      `UPDATE inspection_photos SET incident_id = $1 WHERE id = ANY($2::int[]) AND uploaded_by = $3
       AND inspection_id IS NULL AND incident_id IS NULL AND uploaded_at > $4`,
      [incident.id, photos, userId, new Date(now - dayMs)],
    )
    if (rowCount !== photos.length) invalid('Một ảnh đã hết hạn, đã dùng hoặc thuộc tài khoản khác.')
  }
  // Đồ bị báo hỏng được loại khỏi kết quả đặt mới cho đến khi quản lý kiểm tra xong.
  await client.query(
    "UPDATE inventory_units SET maintenance_status = 'NEEDS_INSPECTION' WHERE id = $1 AND maintenance_status = 'READY'", [unitId],
  )
  return incident.id
}

export function createIncidents(pool, auth, options = {}) {
  const router = Router()
  const clock = options.clock ?? Date.now
  const released = options.afterRelease ?? (async () => {})
  const manager = [auth.requireSession, auth.requireManager]
  const get = async (db, id) => (await db.query(incidentQuery + ' WHERE d.id = $1', [id])).rows[0]

  router.post('/loans/:id/incidents', auth.requireSession, requireStudent, auth.requireCsrf, async (request, response) => {
    const loanId = positiveInt(request.params.id)
    const input = reportInput(request.body)
    const saved = await transaction(pool, async client => {
      await lockWaitlistScheduler(client)
      const { rows: [loan] } = await client.query(
        'SELECT * FROM loans WHERE id = $1 AND student_id = $2 FOR UPDATE', [loanId, request.auth.id],
      )
      if (!loan) notFound('Không tìm thấy lượt mượn.')
      if (loan.closed_at) conflict('STATE_CONFLICT', 'Chỉ báo hỏng khi lượt mượn còn mở.')
      await client.query('SELECT id FROM inventory_units WHERE id = $1 FOR NO KEY UPDATE', [loan.unit_id])
      const id = await openIncident(client, { ...input, unitId: loan.unit_id, loanId, userId: request.auth.id, now: clock() })
      return get(client, id)
    })
    await released()
    response.status(201).json(saved)
  })

  router.get('/incidents/me', auth.requireSession, requireStudent, async (request, response) => {
    response.json(await paginatedQuery(pool, incidentQuery + ' WHERE d.reported_by = $1', [request.auth.id], pagination(request.query),
      { statuses: statusFilter(request.query, ['OPEN', 'IN_REPAIR', 'RESOLVED', 'WRITTEN_OFF']) }))
  })

  router.post('/admin/units/:id/incidents', ...manager, auth.requireCsrf, async (request, response) => {
    const unitId = positiveInt(request.params.id)
    const input = reportInput(request.body)
    const saved = await transaction(pool, async client => {
      await lockWaitlistScheduler(client)
      const { rows: [unit] } = await client.query('SELECT id FROM inventory_units WHERE id = $1 FOR NO KEY UPDATE', [unitId])
      if (!unit) notFound('Không tìm thấy đơn vị thiết bị.')
      const { rows: [loan] } = await client.query('SELECT id FROM loans WHERE unit_id = $1 AND closed_at IS NULL', [unitId])
      const id = await openIncident(client, { ...input, unitId, loanId: loan?.id ?? null, userId: request.auth.id, now: clock() })
      return get(client, id)
    })
    await released()
    response.status(201).json(saved)
  })

  router.get('/admin/incidents', ...manager, async (request, response) => {
    const open = request.query.open === 'true'
    const statuses = statusFilter(request.query, ['OPEN', 'IN_REPAIR', 'RESOLVED', 'WRITTEN_OFF'])
    response.json(await paginatedQuery(pool, incidentQuery, [], pagination(request.query), {
      statuses: open ? (statuses ?? ['OPEN', 'IN_REPAIR']).filter(status => ['OPEN', 'IN_REPAIR'].includes(status)) : statuses,
      orderBy: "CASE WHEN status IN ('OPEN','IN_REPAIR') THEN 0 ELSE 1 END,id DESC",
    }))
  })

  router.post('/admin/incidents/:id/actions', ...manager, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id)
    const { action, notes = '', costVnd } = object(request.body)
    if (!actions.includes(action)) invalid('Thao tác sửa chữa không hợp lệ.')
    const detail = text(notes, 'Ghi chú', 2000, action === 'NOTE' || action === 'WRITE_OFF')
    if (costVnd !== undefined && costVnd !== null && (!Number.isInteger(costVnd) || costVnd < 0 || costVnd > 1e9)) {
      invalid('Chi phí sửa chữa không hợp lệ.')
    }
    const saved = await transaction(pool, async client => {
      await lockWaitlistScheduler(client)
      const { rows: [incident] } = await client.query('SELECT * FROM incidents WHERE id = $1 FOR UPDATE', [id])
      if (!incident) notFound('Không tìm thấy báo hỏng.')
      if (!['OPEN', 'IN_REPAIR'].includes(incident.status)) conflict('STATE_CONFLICT', 'Báo hỏng đã đóng.')
      const { rows: [unit] } = await client.query('SELECT maintenance_status FROM inventory_units WHERE id = $1 FOR NO KEY UPDATE', [incident.unit_id])
      const now = new Date(clock())
      const { rowCount: onLoan } = await client.query(
        `SELECT 1 FROM loans l WHERE l.closed_at IS NULL AND (${loanResourcesSql('$1::int')}) LIMIT 1`, [incident.unit_id],
      )
      if (action !== 'NOTE' && onLoan) {
        conflict('UNIT_ON_LOAN', 'Thiết bị chưa về kho. Nhận trả thiết bị trước khi sửa chữa.')
      }
      if (action === 'START_REPAIR' && unit.maintenance_status === 'ARCHIVED') conflict('STATE_CONFLICT', 'Thiết bị đã ngừng sử dụng.')
      const next = { START_REPAIR: ['IN_REPAIR', 'IN_REPAIR'], COMPLETE: ['RESOLVED', 'READY'], WRITE_OFF: ['WRITTEN_OFF', 'ARCHIVED'] }[action]
      if (action === 'START_REPAIR' && incident.status === 'IN_REPAIR') conflict('STATE_CONFLICT', 'Thiết bị đã đang sửa.')
      if (next) {
        await client.query(
          'UPDATE incidents SET status = $2, closed_at = CASE WHEN $2 IN (\'RESOLVED\', \'WRITTEN_OFF\') THEN $3::timestamptz END WHERE id = $1',
          [id, next[0], now],
        )
        // The unit lock serializes decisions for separate incidents on the same unit.
        const { rows: [remaining] } = await client.query(
          `SELECT CASE WHEN bool_or(status = 'IN_REPAIR') THEN 'IN_REPAIR'
             WHEN bool_or(status = 'OPEN') THEN 'NEEDS_INSPECTION' ELSE 'READY' END AS status
           FROM incidents WHERE unit_id = $1 AND status IN ('OPEN', 'IN_REPAIR')`, [incident.unit_id],
        )
        const maintenance = unit.maintenance_status === 'ARCHIVED' || action === 'WRITE_OFF' ? 'ARCHIVED' : remaining.status
        await client.query(
          `UPDATE inventory_units SET maintenance_status = $2,
             condition = CASE WHEN $2 = 'READY' THEN 'GOOD' ELSE condition END WHERE id = $1`,
          [incident.unit_id, maintenance],
        )
      }
      await client.query(
        `INSERT INTO repair_events (incident_id, unit_id, action, notes, cost_vnd, recorded_by, recorded_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`, [id, incident.unit_id, action, detail, costVnd ?? null, request.auth.id, now],
      )
      return get(client, id)
    })
    // Hoàn tất sửa chữa mở lại lịch và xét danh sách chờ.
    await released()
    response.json(saved)
  })

  router.get('/admin/units/:id/history', ...manager, async (request, response) => {
    const unitId = positiveInt(request.params.id)
    const { rows: [unit] } = await pool.query(
      `SELECT u.id, u.code, u.maintenance_status AS "maintenanceStatus", u.condition, m.name AS "itemName",
         (SELECT count(*)::int FROM loans l WHERE l.unit_id = u.id) AS "loanCount"
       FROM inventory_units u JOIN item_models m ON m.id = u.item_model_id WHERE u.id = $1`, [unitId],
    )
    if (!unit) notFound('Không tìm thấy đơn vị thiết bị.')
    const { rows: incidents } = await pool.query(incidentQuery + ' WHERE d.unit_id = $1 ORDER BY d.id DESC', [unitId])
    response.json({ ...unit, incidents })
  })

  return router
}
