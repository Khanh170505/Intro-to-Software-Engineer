import assert from 'node:assert/strict'
import { test } from 'node:test'
import { harness } from '../test-support/harness.js'

async function borrowedKit(t) {
  const h = await harness(t)
  const manager = await h.login(0), student = await h.login(1), other = await h.login(2)
  const call = (path, body, session = manager, method = 'POST') => h.request(path, { method, body, session })
  const model = (await h.pool.query('SELECT id FROM item_models LIMIT 1')).rows[0]
  const kit = await call(`/admin/items/${model.id}/units`, { code: 'KIT1' })
  assert.equal(kit.status, 201)
  assert.equal((await call(`/admin/units/${kit.data.id}/components`, { codes: ['A01'] }, manager, 'PUT')).status, 200)
  const request = await call('/requests', { unitId: 'KIT1', pickupAt: '2026-12-14T13:00:00+07:00', dueAt: '2026-12-15T13:00:00+07:00' }, student)
  assert.equal(request.status, 201)
  assert.equal((await call(`/admin/requests/${request.data.id}/approve`, {})).status, 200)
  h.setNow('2026-12-14T13:00:00+07:00')
  const checklist = await h.request(`/admin/requests/${request.data.id}/checkout`, { session: manager })
  const loan = await call(`/admin/requests/${request.data.id}/checkout`, { condition: 'GOOD', lines: checklist.data.lines.map(row => ({ accessoryId: row.accessoryId, actualQuantity: row.expectedQuantity })) })
  assert.equal(loan.status, 201)
  return { h, call, manager, student, other, loan: loan.data }
}

test('kit renewal is refused when any component has a future reservation', async t => {
  const { h, call, other, student, loan } = await borrowedKit(t)
  const next = await call('/requests', { unitId: 'A01', pickupAt: '2026-12-15T15:00:00+07:00', dueAt: '2026-12-16T14:00:00+07:00' }, other)
  assert.equal(next.status, 201)
  assert.equal((await call(`/admin/requests/${next.data.id}/approve`, {})).status, 200)
  const result = await call(`/loans/${loan.id}/renewals`, { dueAt: '2026-12-16T13:00:00+07:00' }, student)
  assert.equal(result.status, 409)
  assert.equal(result.data.error.code, 'SCHEDULE_CONFLICT')
  assert.equal((await h.pool.query("SELECT count(*)::int AS n FROM loan_renewals WHERE status='PENDING'")).rows[0].n, 0)
})

test('kit renewal is refused when one component becomes unready', async t => {
  const { h, call, student, loan } = await borrowedKit(t)
  await h.pool.query("UPDATE inventory_units SET maintenance_status='NEEDS_INSPECTION' WHERE code='A01'")
  const result = await call(`/loans/${loan.id}/renewals`, { dueAt: '2026-12-16T13:00:00+07:00' }, student)
  assert.equal(result.status, 409)
  assert.equal(result.data.error.code, 'UNIT_UNAVAILABLE')
})
