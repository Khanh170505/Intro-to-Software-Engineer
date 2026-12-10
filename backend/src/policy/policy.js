import { Router } from 'express'
import { transaction } from '../db/db.js'
import { invalid, object, text } from '../http.js'

const columns = `max_active_loans AS "maxActiveLoans", max_loan_hours AS "maxLoanHours",
  max_renewals AS "maxRenewals", block_overdue AS "blockOverdue", pickup_location AS "pickupLocation", version`
const fields = {
  maxActiveLoans: ['max_active_loans', 1, 20],
  maxLoanHours: ['max_loan_hours', 1, 720],
  maxRenewals: ['max_renewals', 0, 10],
  blockOverdue: ['block_overdue'],
  pickupLocation: ['pickup_location'],
}

function withLocation(policy, options) {
  return { ...policy, pickupLocation: policy.pickupLocation ?? options.pickupLocation ?? 'Quầy kho CLB' }
}

export async function getPolicy(db, options = {}) {
  const { rows: [policy] } = await db.query('SELECT ' + columns + ' FROM borrow_policies WHERE id = 1')
  if (!policy) throw new Error('Chưa có chính sách mượn. Hãy chạy migration.')
  return withLocation(policy, options)
}

function policyPatch(input) {
  const body = object(input)
  const keys = Object.keys(body)
  if (!keys.length || keys.some(key => !Object.hasOwn(fields, key))) invalid('Chỉ cập nhật các trường chính sách được hỗ trợ.')
  return keys.map(key => {
    const [column, min, max] = fields[key]
    let value = body[key]
    if (min !== undefined && (!Number.isInteger(value) || value < min || value > max)) invalid(key + ' không hợp lệ.')
    if (key === 'blockOverdue' && typeof value !== 'boolean') invalid('blockOverdue phải là boolean.')
    if (key === 'pickupLocation') value = text(value, 'Điểm nhận', 200)
    return { key, column, value }
  })
}

export function createPolicy(pool, auth, options = {}) {
  const router = Router()
  router.get('/policy', auth.requireSession, async (_request, response) => {
    response.json(await getPolicy(pool, options))
  })
  router.patch('/admin/policy', auth.requireSession, auth.requireManager, auth.requireCsrf, async (request, response) => {
    const patch = policyPatch(request.body)
    const saved = await transaction(pool, async client => {
      const { rows: [current] } = await client.query('SELECT ' + columns + ' FROM borrow_policies WHERE id = 1 FOR UPDATE')
      const changed = patch.filter(({ key, value }) => current[key] !== value)
      if (changed.length) {
        const values = changed.map(({ value }) => value)
        values.push(request.auth.id)
        await client.query(`UPDATE borrow_policies SET ${changed.map(({ column }, index) => column + ' = $' + (index + 1)).join(', ')},
          version = version + 1, updated_by = $${values.length}, updated_at = CURRENT_TIMESTAMP WHERE id = 1`, values)
      }
      return getPolicy(client, options)
    })
    response.json(saved)
  })
  return router
}
