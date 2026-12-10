import assert from 'node:assert/strict'
import { test } from 'node:test'
import { harness } from '../test-support/harness.js'

test('FIX-01 resolves unavailable unit using replacement whose uncollected reservation expired', async t => {
  const h = await harness(t)
  const manager = await h.login(0)
  const student = await h.login(1)
  const other = await h.login(2)
  const { rows: [unit] } = await h.pool.query("SELECT * FROM inventory_units WHERE code='A01'")
  const { rows: [replacement] } = await h.pool.query(
    "INSERT INTO inventory_units(item_model_id,code,condition,maintenance_status) VALUES($1,'A02','GOOD','READY') RETURNING id", [unit.item_model_id],
  )
  const post = (path, body, session = manager) => h.request(path, { method: 'POST', body, session })
  const a = await post('/requests', { unitId: unit.id, pickupAt: '2026-12-14T13:00:00+07:00', dueAt: '2026-12-14T17:00:00+07:00' }, student)
  const b = await post('/requests', { unitId: replacement.id, pickupAt: '2026-12-14T13:00:00+07:00', dueAt: '2026-12-14T17:00:00+07:00' }, other)
  assert.equal(a.status, 201)
  assert.equal(b.status, 201)
  assert.equal((await post(`/admin/requests/${a.data.id}/approve`, {})).status, 200)
  assert.equal((await post(`/admin/requests/${b.data.id}/approve`, {})).status, 200)
  await h.pool.query("UPDATE inventory_units SET condition='DAMAGED',maintenance_status='NEEDS_INSPECTION' WHERE id=$1", [unit.id])
  h.setNow('2026-12-14T13:31:00+07:00')
  const result = await post(`/admin/requests/${a.data.id}/resolve-unavailable`, {})
  assert.equal(result.status, 200)
  assert.equal(result.data.status, 'APPROVED')
  assert.equal(result.data.unitCode, 'A02')
  const { rows: [old] } = await h.pool.query('SELECT status FROM borrow_requests WHERE id=$1', [b.data.id])
  assert.equal(old.status, 'EXPIRED')
})
