import assert from 'node:assert/strict'
import { test } from 'node:test'
import { harness } from '../test-support/harness.js'

test('QR-01 lookup requires manager and returns matching requests without creating loans', async t => {
  const h = await harness(t)
  const manager = await h.login(0)
  const student = await h.login(1)
  assert.equal((await h.request('/admin/qr/A01')).status, 401)
  assert.equal((await h.request('/admin/qr/A01', { session: student })).status, 403)
  const made = await h.request('/requests', { session: student, method: 'POST', body: {
    unitId: 'A01', pickupAt: '2026-12-14T13:00:00+07:00', dueAt: '2026-12-14T17:00:00+07:00',
  } })
  assert.equal(made.status, 201)
  assert.equal((await h.request(`/admin/requests/${made.data.id}/approve`, { session: manager, method: 'POST', body: {} })).status, 200)
  const result = await h.request('/admin/qr/A01', { session: manager })
  assert.equal(result.status, 200)
  assert.equal(result.data.unit.code, 'A01')
  assert.equal(result.data.requests[0].id, made.data.id)
  assert.equal(result.data.requests[0].status, 'APPROVED')
  assert.deepEqual(result.data.loans, [])
  const { rows: [counts] } = await h.pool.query('SELECT count(*)::int AS count FROM loans')
  assert.equal(counts.count, 0)
  assert.equal((await h.request('/admin/qr/NO_SUCH_UNIT', { session: manager })).status, 404)
  assert.equal((await h.request('/admin/qr/%3Cscript%3E', { session: manager })).status, 400)
})
