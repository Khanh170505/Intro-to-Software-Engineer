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

test('QR scanning a component finds its approved parent kit and the active kit loan', async t => {
  const h = await harness(t)
  const manager = await h.login(0), student = await h.login(1)
  const { rows: [component] } = await h.pool.query("SELECT id,item_model_id FROM inventory_units WHERE code='A01'")
  const { rows: [kit] } = await h.pool.query("INSERT INTO inventory_units(item_model_id,code) VALUES($1,'KIT-QR') RETURNING id", [component.item_model_id])
  await h.pool.query('INSERT INTO kit_components(kit_unit_id,component_unit_id) VALUES($1,$2)', [kit.id, component.id])
  const created = await h.request('/requests', { method: 'POST', session: student, body: {
    unitId: 'KIT-QR', pickupAt: '2026-12-14T13:00:00+07:00', dueAt: '2026-12-14T17:00:00+07:00',
  } })
  assert.equal((await h.request(`/admin/requests/${created.data.id}/approve`, { method: 'POST', session: manager, body: {} })).status, 200)
  const pending = await h.request('/admin/qr/A01', { session: manager })
  assert.equal(pending.data.requests[0]?.unitCode, 'KIT-QR')
  h.setNow('2026-12-14T13:00:00+07:00')
  const checklist = await h.request(`/admin/requests/${created.data.id}/checkout`, { session: manager })
  const checkout = await h.request(`/admin/requests/${created.data.id}/checkout`, { method: 'POST', session: manager,
    body: { condition: 'GOOD', lines: checklist.data.lines.map(row => ({ accessoryId: row.accessoryId, actualQuantity: row.expectedQuantity })) },
  })
  assert.equal(checkout.status, 201)
  const result = await h.request('/admin/qr/A01', { session: manager })
  assert.equal(result.data.loans[0]?.id, checkout.data.id)
  assert.equal(result.data.loans[0]?.unitCode, 'KIT-QR')
})
