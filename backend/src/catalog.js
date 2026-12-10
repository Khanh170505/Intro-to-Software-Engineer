import { Router } from 'express'
import { transaction } from './db/db.js'
import { invalid, notFound, object, positiveInt, text } from './http.js'
import { runWaitlistMaintenance } from './waitlist/waitlist.js'

const conditions = ['GOOD', 'WORN', 'DAMAGED', 'MISSING']
const maintenanceStates = ['READY', 'NEEDS_INSPECTION', 'IN_REPAIR', 'ARCHIVED']
const unitColumns = `u.id, u.code, u.condition, u.maintenance_status AS "maintenanceStatus",
  COALESCE((SELECT json_agg(json_build_object('id', a.id, 'name', a.name, 'expectedQuantity', a.expected_quantity)
    ORDER BY a.id) FROM unit_accessories a WHERE a.unit_id = u.id), '[]'::json) AS accessories`

function allowed(value, choices, label) {
  if (!choices.includes(value)) invalid(label + ' không hợp lệ.')
  return value
}

function unitCode(value) {
  const code = text(value, 'Mã thiết bị', 40).toUpperCase()
  if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code)) invalid('Mã thiết bị chỉ dùng chữ A–Z, số, gạch ngang và gạch dưới.')
  return code
}

function accessories(value) {
  if (!Array.isArray(value) || value.length > 100) invalid('Danh sách phụ kiện không hợp lệ.')
  const names = new Set()
  return value.map(entry => {
    const { name, expectedQuantity } = object(entry)
    const label = text(name, 'Tên phụ kiện', 100)
    if (names.has(label)) invalid('Tên phụ kiện bị trùng.')
    names.add(label)
    return { name: label, quantity: positiveInt(expectedQuantity, 'Số lượng phụ kiện', 10000) }
  })
}

async function saveAccessories(client, unitId, entries) {
  await client.query(
    'DELETE FROM unit_accessories WHERE unit_id = $1 AND NOT (name = ANY($2::text[]))',
    [unitId, entries.map(entry => entry.name)],
  )
  for (const { name, quantity } of entries) {
    await client.query(
      `INSERT INTO unit_accessories (unit_id, name, expected_quantity) VALUES ($1, $2, $3)
       ON CONFLICT (unit_id, name) DO UPDATE SET expected_quantity = EXCLUDED.expected_quantity`,
      [unitId, name, quantity],
    )
  }
}

async function getUnit(client, id) {
  const { rows } = await client.query(`SELECT ${unitColumns} FROM inventory_units u WHERE u.id = $1`, [id])
  return rows[0]
}

export function createCatalog(pool, auth, options = {}) {
  const catalog = Router()
  const admin = Router()

  catalog.get('/categories', auth.requireSession, async (_request, response) => {
    const { rows } = await pool.query('SELECT id, name FROM categories ORDER BY name, id')
    response.json({ items: rows, total: rows.length, page: 1, pageSize: rows.length })
  })

  catalog.get('/items', auth.requireSession, async (request, response) => {
    const { q = '', categoryId, condition } = request.query
    const page = request.query.page === undefined ? 1 : positiveInt(request.query.page, 'Trang', 100000)
    const pageSize = request.query.pageSize === undefined ? 12 : positiveInt(request.query.pageSize, 'Kích thước trang', 100)
    const { rows: [result] } = await pool.query(
      `WITH matching AS (
         SELECT m.id, m.name, m.guide, c.id AS "categoryId", c.name AS "categoryName",
           (SELECT count(*)::int FROM inventory_units u WHERE u.item_model_id = m.id
             AND ($4::boolean OR u.maintenance_status <> 'ARCHIVED')) AS "unitCount"
         FROM item_models m JOIN categories c ON c.id = m.category_id
         WHERE ($2::int IS NULL OR c.id = $2)
           AND ($1 = '' OR strpos(lower(m.name), lower($1)) > 0 OR EXISTS (
             SELECT 1 FROM inventory_units u WHERE u.item_model_id = m.id
             AND ($4::boolean OR u.maintenance_status <> 'ARCHIVED') AND strpos(lower(u.code), lower($1)) > 0
           ))
           AND ($3::text IS NULL OR EXISTS (
             SELECT 1 FROM inventory_units u WHERE u.item_model_id = m.id
             AND ($4::boolean OR u.maintenance_status <> 'ARCHIVED') AND u.condition = $3
           ))
       ), page_rows AS (SELECT * FROM matching ORDER BY name, id LIMIT $5 OFFSET $6)
       SELECT (SELECT count(*)::int FROM matching) AS total,
         COALESCE(json_agg(page_rows ORDER BY page_rows.name, page_rows.id), '[]'::json) AS items
       FROM page_rows`,
      [
        text(q, 'Từ khóa', 100, false),
        categoryId === undefined ? null : positiveInt(categoryId, 'Loại đồ'),
        condition === undefined ? null : allowed(condition, conditions, 'Tình trạng'),
        request.auth.role === 'MANAGER',
        pageSize,
        (page - 1) * pageSize,
      ],
    )
    response.json({ ...result, page, pageSize })
  })

  catalog.get('/items/:id', auth.requireSession, async (request, response) => {
    const { rows: [item] } = await pool.query(
      `SELECT m.id, m.name, m.guide, c.id AS "categoryId", c.name AS "categoryName",
         COALESCE((SELECT json_agg(units ORDER BY units.code)
           FROM (SELECT ${unitColumns} FROM inventory_units u WHERE u.item_model_id = m.id
             AND ($2::boolean OR u.maintenance_status <> 'ARCHIVED')) units), '[]'::json) AS units
       FROM item_models m JOIN categories c ON c.id = m.category_id WHERE m.id = $1`,
      [positiveInt(request.params.id), request.auth.role === 'MANAGER'],
    )
    if (!item) notFound('Không tìm thấy mẫu đồ.')
    response.json(item)
  })

  admin.use(auth.requireSession, auth.requireManager, auth.requireCsrf)
  admin.post('/items', async (request, response) => {
    const { name, categoryId, guide = '' } = object(request.body)
    const { rows: [item] } = await pool.query(
      `INSERT INTO item_models (name, category_id, guide) VALUES ($1, $2, $3)
       RETURNING id, name, guide, category_id AS "categoryId"`,
      [text(name, 'Tên mẫu đồ', 120), positiveInt(categoryId, 'Loại đồ'), text(guide, 'Hướng dẫn', 2000, false)],
    )
    response.status(201).json(item)
  })

  admin.post('/items/:id/units', async (request, response) => {
    const modelId = positiveInt(request.params.id)
    const { code, condition = 'GOOD', maintenanceStatus = 'READY', accessories: input = [] } = object(request.body)
    const entries = accessories(input)
    const values = [modelId, unitCode(code), allowed(condition, conditions, 'Tình trạng'),
      allowed(maintenanceStatus, maintenanceStates, 'Trạng thái kho')]
    const unit = await transaction(pool, async client => {
      const { rows: [added] } = await client.query(
        `INSERT INTO inventory_units (item_model_id, code, condition, maintenance_status)
         SELECT id, $2, $3, $4 FROM item_models WHERE id = $1 RETURNING id`, values,
      )
      if (!added) notFound('Không tìm thấy mẫu đồ.')
      await saveAccessories(client, added.id, entries)
      return getUnit(client, added.id)
    })
    await runWaitlistMaintenance(pool, (options.clock ?? Date.now)())
    response.status(201).json(unit)
  })

  admin.patch('/units/:id', async (request, response) => {
    const id = positiveInt(request.params.id)
    const { code, condition, maintenanceStatus, accessories: input } = object(request.body)
    if ([code, condition, maintenanceStatus, input].every(value => value === undefined)) {
      invalid('Chọn ít nhất một trường cần cập nhật.')
    }
    const entries = input === undefined ? undefined : accessories(input)
    const values = [
      id,
      code === undefined ? null : unitCode(code),
      condition === undefined ? null : allowed(condition, conditions, 'Tình trạng'),
      maintenanceStatus === undefined ? null : allowed(maintenanceStatus, maintenanceStates, 'Trạng thái kho'),
    ]
    const unit = await transaction(pool, async client => {
      const updated = await client.query(
        `UPDATE inventory_units SET code = COALESCE($2, code), condition = COALESCE($3, condition),
         maintenance_status = COALESCE($4, maintenance_status) WHERE id = $1 RETURNING id`, values,
      )
      if (!updated.rowCount) notFound('Không tìm thấy đơn vị thiết bị.')
      if (entries) await saveAccessories(client, id, entries)
      return getUnit(client, id)
    })
    await runWaitlistMaintenance(pool, (options.clock ?? Date.now)())
    response.json(unit)
  })

  return { catalog, admin }
}
