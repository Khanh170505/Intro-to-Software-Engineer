import { fileURLToPath } from 'node:url'
import { createPool, transaction } from './db.js'
import { hashPassword } from '../auth/password.js'

const item = {
  unitId: 'A01',
  name: 'Bộ Arduino',
  category: 'Điện tử',
  condition: 'GOOD',
  maintenanceStatus: 'READY',
  accessories: [
    { name: 'Bo mạch Arduino', expectedQuantity: 1 },
    { name: 'Cáp USB', expectedQuantity: 1 },
    { name: 'Cảm biến', expectedQuantity: 1 },
  ],
}

export const demoAccounts = [
  { email: 'quanly@campusshare.test', name: 'Quản lý kho', role: 'MANAGER' },
  { email: 'sinhvien.a@campusshare.test', name: 'Sinh viên A', role: 'STUDENT' },
  { email: 'sinhvien.b@campusshare.test', name: 'Sinh viên B', role: 'STUDENT' },
]

export async function seed(pool, passwords) {
  const hashes = await Promise.all(demoAccounts.map(account => {
    const password = passwords[account.role]
    if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
      throw new Error('Mỗi mật khẩu seed phải có từ 12 đến 128 ký tự.')
    }
    return hashPassword(password)
  }))

  await transaction(pool, async client => {
    for (const [index, account] of demoAccounts.entries()) {
      await client.query(
        `INSERT INTO users (email, display_name, role, password_hash)
         VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING`,
        [account.email, account.name, account.role, hashes[index]],
      )
    }

    await client.query('INSERT INTO categories (slug, name) VALUES ($1, $2) ON CONFLICT (slug) DO NOTHING', ['dien-tu', item.category])
    await client.query(
      `INSERT INTO item_models (category_id, name, guide)
       SELECT id, $1, $2 FROM categories WHERE slug = 'dien-tu'
       ON CONFLICT (category_id, name) DO NOTHING`,
      [item.name, 'Đối chiếu đủ bo mạch, cáp USB và cảm biến tại quầy trước khi nhận.'],
    )
    const added = await client.query(
      `INSERT INTO inventory_units (item_model_id, code, condition, maintenance_status)
       SELECT m.id, $1, $2, $3 FROM item_models m JOIN categories c ON c.id = m.category_id
       WHERE m.name = $4 AND c.slug = 'dien-tu'
       ON CONFLICT (code) DO NOTHING RETURNING id`,
      [item.unitId, item.condition, item.maintenanceStatus, item.name],
    )
    if (added.rowCount) {
      for (const accessory of item.accessories) {
        await client.query(
          'INSERT INTO unit_accessories (unit_id, name, expected_quantity) VALUES ($1, $2, $3)',
          [added.rows[0].id, accessory.name, accessory.expectedQuantity],
        )
      }
    }
  })
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.env.NODE_ENV === 'production' && process.env.CAMPUSSHARE_ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Seed demo chỉ dùng cho development hoặc staging được cấu hình riêng.')
  }
  const pool = createPool()
  try {
    await seed(pool, { MANAGER: process.env.DEMO_MANAGER_PASSWORD, STUDENT: process.env.DEMO_STUDENT_PASSWORD })
    console.log('Đã nạp tài khoản demo và A01.')
  } finally {
    await pool.end()
  }
}
