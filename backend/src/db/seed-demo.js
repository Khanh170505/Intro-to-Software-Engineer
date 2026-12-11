// Dữ liệu demo bổ sung cho tuần 5–8: sinh viên C cho kịch bản danh sách chờ, nhãn nhu cầu,
// tripod, cảm biến và một bộ thực hành IoT gồm nhiều thành phần. Chạy sau `npm run db:seed`, chạy lặp an toàn.
import { fileURLToPath } from 'node:url'
import { createPool, transaction } from './db.js'
import { hashPassword } from '../auth/password.js'

const models = [
  { category: ['quay-chup', 'Quay chụp'], name: 'Tripod quay phim', guide: 'Kiểm tra đủ chân, đầu xoay và túi đựng khi nhận.',
    units: [{ code: 'T01', accessories: [['Đầu xoay', 1], ['Túi đựng', 1]] }, { code: 'T02', accessories: [['Đầu xoay', 1], ['Túi đựng', 1]] }],
    tags: ['Quay thuyết trình'] },
  { category: ['dien-tu', 'Điện tử'], name: 'Cảm biến nhiệt độ', guide: 'Cắm đúng chân VCC, GND, DATA.',
    units: [{ code: 'S01', accessories: [['Dây nối', 3]] }, { code: 'S02', accessories: [['Dây nối', 3]] }], tags: ['Thực hành IoT'] },
  { category: ['dien-tu', 'Điện tử'], name: 'Bộ thực hành IoT', guide: 'Bộ gồm hộp đựng và hai cảm biến S01, S02. Đối chiếu từng thành phần.',
    units: [{ code: 'K01', accessories: [['Hộp đựng', 1]], components: ['S01', 'S02'] }], tags: ['Thực hành IoT'] },
  { category: ['tinh-toan', 'Máy tính cầm tay'], name: 'Máy tính Casio FX-580', guide: 'Trả kèm nắp bảo vệ.',
    units: [{ code: 'C01', accessories: [['Nắp bảo vệ', 1]] }], tags: ['Thi cuối kỳ'] },
]

export async function seedDemo(pool, studentPassword) {
  const hash = await hashPassword(studentPassword)
  await transaction(pool, async client => {
    await client.query(
      `INSERT INTO users (email, display_name, role, password_hash) VALUES ('sinhvien.c@campusshare.test', 'Sinh viên C', 'STUDENT', $1)
       ON CONFLICT (email) DO NOTHING`, [hash],
    )
    await client.query("INSERT INTO task_tags (name) VALUES ('Thực hành IoT') ON CONFLICT (name) DO NOTHING")
    await client.query(
      `INSERT INTO item_model_tags (item_model_id, tag_id) SELECT m.id, t.id FROM item_models m, task_tags t
       WHERE m.name = 'Bộ Arduino' AND t.name = 'Thực hành IoT' ON CONFLICT DO NOTHING`,
    )
    for (const model of models) {
      const [slug, categoryName] = model.category
      await client.query('INSERT INTO categories (slug, name) VALUES ($1, $2) ON CONFLICT (slug) DO NOTHING', [slug, categoryName])
      const { rows: [item] } = await client.query(
        `INSERT INTO item_models (category_id, name, guide) SELECT id, $2, $3 FROM categories WHERE slug = $1
         ON CONFLICT (category_id, name) DO UPDATE SET name = item_models.name RETURNING id`, [slug, model.name, model.guide],
      )
      for (const tag of model.tags) {
        await client.query('INSERT INTO task_tags (name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [tag])
        await client.query(
          'INSERT INTO item_model_tags (item_model_id, tag_id) SELECT $1, id FROM task_tags WHERE name = $2 ON CONFLICT DO NOTHING',
          [item.id, tag],
        )
      }
      for (const unit of model.units) {
        if (unit.components?.length) {
          // New kit membership changes reservation resources; never attach busy components.
          const { rows: components } = await client.query(
            'SELECT id FROM inventory_units WHERE code = ANY($1::text[]) ORDER BY id FOR NO KEY UPDATE', [unit.components],
          )
          if (components.length !== unit.components.length) continue
          const { rowCount: busy } = await client.query(
            `SELECT 1 FROM inventory_units u WHERE u.id = ANY($1::int[]) AND (
              EXISTS (SELECT 1 FROM loans l WHERE l.unit_id = u.id AND l.closed_at IS NULL)
              OR EXISTS (SELECT 1 FROM reservations r WHERE r.unit_id = u.id AND r.status IN ('HELD', 'CONFIRMED'))
              OR EXISTS (SELECT 1 FROM kit_components k WHERE k.component_unit_id = u.id)) LIMIT 1`,
            [components.map(component => component.id)],
          )
          if (busy) continue
        }
        const { rows: [added] } = await client.query(
          `INSERT INTO inventory_units (item_model_id, code) VALUES ($1, $2) ON CONFLICT (code) DO NOTHING RETURNING id`,
          [item.id, unit.code],
        )
        if (!added) continue
        for (const [name, quantity] of unit.accessories) {
          await client.query('INSERT INTO unit_accessories (unit_id, name, expected_quantity) VALUES ($1, $2, $3)', [added.id, name, quantity])
        }
        for (const code of unit.components ?? []) {
          await client.query(
            'INSERT INTO kit_components (kit_unit_id, component_unit_id) SELECT $1, id FROM inventory_units WHERE code = $2',
            [added.id, code],
          )
        }
      }
    }
  })
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.env.NODE_ENV === 'production' && process.env.CAMPUSSHARE_ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Seed demo chỉ dùng cho development hoặc staging được cấu hình riêng.')
  }
  const password = process.env.DEMO_STUDENT_PASSWORD
  if (typeof password !== 'string' || password.length < 12) throw new Error('Đặt DEMO_STUDENT_PASSWORD tối thiểu 12 ký tự.')
  const pool = createPool()
  try {
    await seedDemo(pool, password)
    console.log('Đã nạp dữ liệu demo tuần 5–8: sinh viên C, tripod, cảm biến, bộ IoT K01, máy tính cầm tay và nhãn nhu cầu.')
  } finally {
    await pool.end()
  }
}
