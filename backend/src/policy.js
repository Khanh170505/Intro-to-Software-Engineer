import { Router } from 'express'
import { invalid, object } from './http.js'

const columns = `max_active_items AS "maxActiveItems", max_loan_hours AS "maxLoanHours",
  max_extensions AS "maxExtensions", max_extension_hours AS "maxExtensionHours",
  block_when_overdue AS "blockWhenOverdue", pickup_window_minutes AS "pickupWindowMinutes",
  offer_pickup_window_minutes AS "offerPickupWindowMinutes", offer_response_hours AS "offerResponseHours",
  updated_at AS "updatedAt"`

const limits = {
  maxActiveItems: [1, 20, 'Số món tối đa'],
  maxLoanHours: [1, 720, 'Thời lượng mượn tối đa'],
  maxExtensions: [0, 5, 'Số lần gia hạn'],
  maxExtensionHours: [1, 720, 'Số giờ gia hạn tối đa'],
  pickupWindowMinutes: [5, 240, 'Khung đến lấy'],
  offerPickupWindowMinutes: [5, 240, 'Khung đến lấy của lời mời'],
  offerResponseHours: [1, 168, 'Hạn phản hồi lời mời'],
}

export const defaultPolicy = {
  maxActiveItems: 2, maxLoanHours: 72, maxExtensions: 1, maxExtensionHours: 48, blockWhenOverdue: true,
  pickupWindowMinutes: 30, offerPickupWindowMinutes: 60, offerResponseHours: 24,
}

export async function getPolicy(db, lock = false) {
  const { rows: [policy] } = await db.query(`SELECT ${columns} FROM lending_policy${lock ? ' FOR UPDATE' : ''}`)
  return policy ?? { ...defaultPolicy }
}

export function policyInput(input) {
  const body = object(input)
  const values = {}
  for (const [key, [min, max, label]] of Object.entries(limits)) {
    const value = body[key]
    if (value === undefined) continue
    if (!Number.isInteger(value) || value < min || value > max) invalid(`${label} phải từ ${min} đến ${max}.`)
    values[key] = value
  }
  if (body.blockWhenOverdue !== undefined) {
    if (typeof body.blockWhenOverdue !== 'boolean') invalid('Cách xử lý quá hạn không hợp lệ.')
    values.blockWhenOverdue = body.blockWhenOverdue
  }
  if (!Object.keys(values).length) invalid('Chọn ít nhất một quy định cần cập nhật.')
  return values
}

const dbColumns = {
  maxActiveItems: 'max_active_items', maxLoanHours: 'max_loan_hours', maxExtensions: 'max_extensions',
  maxExtensionHours: 'max_extension_hours', blockWhenOverdue: 'block_when_overdue',
  pickupWindowMinutes: 'pickup_window_minutes', offerPickupWindowMinutes: 'offer_pickup_window_minutes',
  offerResponseHours: 'offer_response_hours',
}

export function createPolicy(pool, auth, options = {}) {
  const router = Router()
  const clock = options.clock ?? Date.now

  router.get('/policy', auth.requireSession, async (_request, response) => {
    response.json(await getPolicy(pool))
  })

  router.patch('/admin/policy', auth.requireSession, auth.requireManager, auth.requireCsrf, async (request, response) => {
    const values = policyInput(request.body)
    const keys = Object.keys(values)
    const assignments = keys.map((key, index) => `${dbColumns[key]} = $${index + 1}`)
    const { rows: [policy] } = await pool.query(
      `UPDATE lending_policy SET ${assignments.join(', ')}, updated_by = $${keys.length + 1}, updated_at = $${keys.length + 2}
       RETURNING ${columns}`,
      [...keys.map(key => values[key]), request.auth.id, new Date(clock())],
    )
    response.json(policy)
  })

  return router
}
