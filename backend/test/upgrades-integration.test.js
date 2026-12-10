import assert from 'node:assert/strict'
import { test } from 'node:test'
import { harness } from '../test-support/harness.js'

const slot = (pickupAt, dueAt, unitId = 'A01') => ({ unitId, pickupAt: pickupAt + '+07:00', dueAt: dueAt + '+07:00' })

test('POL-02 current policy controls ordinary approvals and preserves prior snapshots', async t => {
  const h = await harness(t)
  const manager = await h.login(0), student = await h.login(1)
  const post = (url, body, session = manager) => h.request(url, { method: 'POST', body, session })
  const changed = await h.request('/admin/policy', { method: 'PATCH', session: manager, body: { maxActiveLoans: 1, maxLoanHours: 120, pickupLocation: 'Phòng 101' } })
  assert.equal(changed.status, 200)
  const { rows: [model] } = await h.pool.query('SELECT id FROM item_models LIMIT 1')
  assert.equal((await post(`/admin/items/${model.id}/units`, { code: 'A02' })).status, 201)
  const made = await post('/requests', slot('2026-12-14T09:00', '2026-12-18T09:00'), student)
  assert.equal(made.status, 201)
  const approved = await post(`/admin/requests/${made.data.id}/approve`, {})
  assert.equal(approved.status, 200)
  assert.equal(approved.data.pickupLocation, 'Phòng 101')
  assert.equal(approved.data.policySnapshot.maxLoanHours, 120)
  const second = await post('/requests', slot('2026-12-15T13:00', '2026-12-15T17:00', 'A02'), student)
  assert.equal(second.status, 201)
  const denied = await post(`/admin/requests/${second.data.id}/approve`, {})
  assert.equal(denied.status, 409)
  assert.equal(denied.data.error.code, 'BORROW_LIMIT')
  await h.request('/admin/policy', { method: 'PATCH', session: manager, body: { maxLoanHours: 48, pickupLocation: 'Phòng 202' } })
  const mine = await h.request('/requests/me', { session: student })
  const old = mine.data.items.find(row => row.id === made.data.id)
  assert.equal(old.policySnapshot.maxLoanHours, 120)
  assert.equal(old.pickupLocation, 'Phòng 101')
})

test('WL-03 cancel releases capacity, notification is visible, accepted request reuses hold and has 60-minute pickup', async t => {
  const h = await harness(t)
  const manager = await h.login(0), a = await h.login(1), b = await h.login(2)
  const post = (url, body, session) => h.request(url, { method: 'POST', body, session })
  const made = await post('/requests', slot('2026-12-14T13:00', '2026-12-16T17:00'), a)
  assert.equal((await post(`/admin/requests/${made.data.id}/approve`, {}, manager)).status, 200)
  const { rows: [model] } = await h.pool.query('SELECT id FROM item_models LIMIT 1')
  const joined = await post('/waitlist', { itemModelId: model.id, pickupAt: '2026-12-16T16:00:00+07:00', dueAt: '2026-12-17T16:00:00+07:00' }, b)
  assert.equal(joined.status, 201)
  assert.equal((await post(`/requests/${made.data.id}/cancel`, {}, a)).status, 200)
  const notices = await h.request('/notifications', { session: b })
  assert.equal(notices.data.items.some(row => row.type === 'WAITLIST_OFFERED' && row.unitCode === 'A01'), true)
  const listed = await h.request('/waitlist/me', { session: b })
  const offer = listed.data.items[0].offer
  assert.equal(offer.status, 'OFFERED')
  const accepted = await post(`/waitlist/offers/${offer.id}/respond`, { decision: 'ACCEPT' }, b)
  assert.equal(accepted.status, 200)
  const approved = await post(`/admin/requests/${accepted.data.requestId}/approve`, {}, manager)
  assert.equal(approved.status, 200)
  assert.equal(new Date(approved.data.pickupDeadline).toISOString(), '2026-12-16T10:00:00.000Z')
  const { rows: [count] } = await h.pool.query("SELECT count(*)::int AS n FROM reservations WHERE status IN ('HELD','CONFIRMED')")
  assert.equal(count.n, 1)
  assert.equal((await post(`/admin/items/${model.id}/units`, { code: 'A02' }, manager)).status, 201)
  await h.pool.query("UPDATE inventory_units SET maintenance_status='NEEDS_INSPECTION' WHERE code='A01'")
  const swapped = await post(`/admin/requests/${accepted.data.requestId}/resolve-unavailable`, {}, manager)
  assert.equal(swapped.status, 200)
  assert.equal(swapped.data.unitCode, 'A02')
  assert.equal(new Date(swapped.data.pickupDeadline).toISOString(), '2026-12-16T10:00:00.000Z')
})

test('WL-03 an ACCEPT waiting for the scheduler lock cannot cross the reply deadline', async t => {
  const h = await harness(t, '2026-12-10T09:00:00+07:00')
  const manager = await h.login(0), a = await h.login(1), b = await h.login(2)
  const post = (url, body, session) => h.request(url, { method: 'POST', body, session })
  const made = await post('/requests', slot('2026-12-11T13:00', '2026-12-11T17:00'), a)
  await post(`/admin/requests/${made.data.id}/approve`, {}, manager)
  const { rows: [model] } = await h.pool.query('SELECT id FROM item_models LIMIT 1')
  await post('/waitlist', { itemModelId: model.id, pickupAt: '2026-12-11T16:00:00+07:00', dueAt: '2026-12-11T18:00:00+07:00' }, b)
  await post(`/requests/${made.data.id}/cancel`, {}, a)
  const offer = (await h.request('/waitlist/me', { session: b })).data.items[0].offer
  const blocker = await h.pool.connect()
  let pending
  try {
    await blocker.query('BEGIN')
    const { rows: [{ pid }] } = await blocker.query('SELECT pg_backend_pid() AS pid')
    await blocker.query('SELECT pg_advisory_xact_lock(hashtext(current_schema()),55005)')
    h.setNow('2026-12-10T15:59:59+07:00')
    pending = post(`/waitlist/offers/${offer.id}/respond`, { decision: 'ACCEPT' }, b)
    let waiting = false
    const deadline = Date.now() + 3000
    while (!waiting && Date.now() < deadline) {
      const { rowCount } = await h.pool.query(`SELECT 1 FROM pg_locks w JOIN pg_locks b
        USING(locktype,database,classid,objid,objsubid) WHERE b.pid=$1 AND b.granted AND NOT w.granted`, [pid])
      waiting = rowCount > 0
      if (!waiting) await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.equal(waiting, true, 'response must be blocked on the scheduler lock')
    h.setNow('2026-12-10T16:00:01+07:00')
    await blocker.query('COMMIT')
  } finally {
    await blocker.query('ROLLBACK')
    blocker.release()
  }
  const result = await pending
  assert.equal(result.status, 409)
  assert.equal(result.data.error.code, 'OFFER_EXPIRED')
  const { rows: [state] } = await h.pool.query('SELECT status,request_id FROM waitlist_offers WHERE id=$1', [offer.id])
  assert.equal(state.status, 'EXPIRED')
  assert.equal(state.request_id, null)
})
