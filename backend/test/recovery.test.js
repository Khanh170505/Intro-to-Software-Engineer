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

test('FIX-01 substitution coordinates with the scheduler before locking multiple units', async t => {
  let releaseUnits, reachedUnits
  const unitsGate = new Promise(resolve => { releaseUnits = resolve })
  const atUnits = new Promise(resolve => { reachedUnits = resolve })
  const h = await harness(t, '2026-12-14T08:30:00+07:00', { wrapPool(pool) {
    return {
      query: (...args) => pool.query(...args),
      connect: async () => {
        const client = await pool.connect()
        return {
          async query(sql, ...args) {
            if (sql.includes('SELECT u.id, u.maintenance_status')) { reachedUnits(); await unitsGate }
            return client.query(sql, ...args)
          },
          release: () => client.release(),
        }
      },
    }
  } })
  const manager = await h.login(0), student = await h.login(1)
  const { rows: [unit] } = await h.pool.query("SELECT * FROM inventory_units WHERE code='A01'")
  await h.pool.query("INSERT INTO inventory_units(item_model_id,code,condition,maintenance_status) VALUES($1,'B01','GOOD','READY')", [unit.item_model_id])
  const made = await h.request('/requests', { method: 'POST', session: student, body: {
    unitId: 'A01', pickupAt: '2026-12-18T10:00:00+07:00', dueAt: '2026-12-18T12:00:00+07:00',
  } })
  await h.request(`/admin/requests/${made.data.id}/approve`, { method: 'POST', session: manager, body: {} })
  await h.pool.query("UPDATE inventory_units SET condition='DAMAGED',maintenance_status='NEEDS_INSPECTION' WHERE code='A01'")
  const pending = h.request(`/admin/requests/${made.data.id}/resolve-unavailable`, { method: 'POST', session: manager, body: {} })
  await atUnits
  const sweep = await h.pool.connect()
  let acquired
  try {
    await sweep.query('BEGIN')
    acquired = (await sweep.query('SELECT pg_try_advisory_xact_lock(hashtext(current_schema()),55005) AS acquired')).rows[0].acquired
  } finally {
    await sweep.query('ROLLBACK')
    sweep.release()
    releaseUnits()
  }
  const result = await pending
  assert.equal(acquired, false, 'a multi-unit sweep cannot interleave with a multi-unit replacement')
  assert.equal(result.status, 200)
  assert.equal(result.data.unitCode, 'B01')
})
