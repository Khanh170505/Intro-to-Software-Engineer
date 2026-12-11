import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import express from 'express'
import { createAuth } from '../src/auth/auth.js'
import { sendError } from '../src/http.js'
import { createRecommendations } from '../src/recommendations.js'
import { harness } from '../test-support/harness.js'

const vn = value => value + '+07:00'
const post = (h, path, body, session) => h.request(path, { method: 'POST', body, session })

async function equipment(h) {
  return (await h.pool.query("SELECT * FROM inventory_units WHERE code='A01'")).rows[0]
}

async function recommendationQuery(h, unit, pickupAt, dueAt) {
  const { rows: [tag] } = await h.pool.query("INSERT INTO task_tags(name) VALUES('regression') RETURNING id")
  await h.pool.query('INSERT INTO item_model_tags(item_model_id,tag_id) VALUES($1,$2)', [unit.item_model_id, tag.id])
  return '/recommendations?' + new URLSearchParams({ tagId: tag.id, pickupAt: vn(pickupAt), dueAt: vn(dueAt) })
}

async function addLoan(h, unit, checkedOut, closed = null) {
  const { rows: [student] } = await h.pool.query("SELECT id FROM users WHERE role='STUDENT' ORDER BY id LIMIT 1")
  const due = new Date(+new Date(vn(checkedOut)) + 48 * 3600000)
  const { rows: [borrow] } = await h.pool.query(`INSERT INTO borrow_requests(student_id,unit_id,pickup_at,due_at,status)
    VALUES($1,$2,$3,$4,$5) RETURNING id`, [student.id, unit.id, vn(checkedOut), due, closed ? 'RETURNED' : 'CHECKED_OUT'])
  await h.pool.query(`INSERT INTO loans(request_id,unit_id,student_id,checked_out_at,due_at,closed_at,returned_at,outcome)
    VALUES($1,$2,$3,$4,$5,$6,$6,$7)`,
  [borrow.id, unit.id, student.id, vn(checkedOut), due, closed ? vn(closed) : null, closed ? 'RETURNED' : null])
}

test('AUDIT-06 zero loans and a model without units contribute zero usage, including a future report', async t => {
  const h = await harness(t)
  const manager = await h.login(0)
  const unit = await equipment(h)
  await h.pool.query("INSERT INTO item_models(category_id,name) SELECT category_id,'No physical units' FROM item_models WHERE id=$1", [unit.item_model_id])
  assert.equal((await h.pool.query('SELECT count(*)::int n FROM loans')).rows[0].n, 0)
  for (const range of ['from=2026-12-14&to=2026-12-16', 'from=2026-12-15&to=2026-12-16']) {
    const report = await h.request('/admin/reports/advanced?' + range, { session: manager })
    assert.equal(report.status, 200)
    assert.equal(report.data.usageByItem.items.length, 2)
    for (const row of report.data.usageByItem.items) {
      assert.equal(row.loans, 0)
      assert.equal(row.usageHours, 0, row.name + ' has no real loan interval')
    }
  }
})

test('loans entirely before or after the report period contribute zero usage', async t => {
  const h = await harness(t, vn('2026-12-18T12:00:00'))
  const manager = await h.login(0), unit = await equipment(h)
  await addLoan(h, unit, '2026-12-13T09:00:00', '2026-12-13T11:00:00')
  await addLoan(h, unit, '2026-12-15T09:00:00', '2026-12-15T11:00:00')
  const report = await h.request('/admin/reports/advanced?from=2026-12-14&to=2026-12-14', { session: manager })
  assert.equal(report.status, 200)
  assert.deepEqual(report.data.usageByItem.items.map(({ loans, usageHours }) => ({ loans, usageHours })), [{ loans: 0, usageHours: 0 }])
})

test('usage clips real intervals to report boundaries and now, even when a stored close is in the future', async t => {
  const h = await harness(t, vn('2026-12-14T10:30:00'))
  const manager = await h.login(0), unit = await equipment(h)
  const { rows: others } = await h.pool.query(`INSERT INTO inventory_units(item_model_id,code)
    VALUES($1,'A02'),($1,'A03'),($1,'UNUSED') RETURNING *`, [unit.item_model_id])
  await addLoan(h, unit, '2026-12-13T22:00:00', '2026-12-14T10:00:00')
  await addLoan(h, others[0], '2026-12-14T08:00:00')
  await addLoan(h, others[1], '2026-12-14T09:00:00', '2026-12-14T17:00:00')
  const report = await h.request('/admin/reports/advanced?from=2026-12-14&to=2026-12-14', { session: manager })
  assert.equal(report.status, 200)
  const item = report.data.usageByItem.items.find(row => row.id === unit.item_model_id)
  // 00:00–10:00 + 08:00–10:30 + 09:00–10:30; UNUSED contributes nothing.
  assert.equal(item.usageHours, 14)
  assert.equal(item.loans, 2)
  h.setNow(vn('2026-12-16T12:00:00'))
  const historical = await h.request('/admin/reports/advanced?from=2026-12-14&to=2026-12-14', { session: manager })
  assert.equal(historical.status, 200)
  assert.equal(historical.data.usageByItem.items.find(row => row.id === unit.item_model_id).usageHours, 34)
})

test('AUDIT-04 recommendations preserve a valid pickup hold and release it at the exact deadline', async t => {
  const h = await harness(t)
  const manager = await h.login(0), student = await h.login(1), unit = await equipment(h)
  const query = await recommendationQuery(h, unit, '2026-12-14T10:00:00', '2026-12-14T16:00:00')
  const requested = await post(h, '/requests', { unitId: unit.id, pickupAt: vn('2026-12-14T09:00:00'), dueAt: vn('2026-12-14T17:00:00') }, student)
  assert.equal(requested.status, 201)
  assert.equal((await post(h, '/admin/requests/' + requested.data.id + '/approve', {}, manager)).status, 200)
  h.setNow(vn('2026-12-14T09:29:59'))
  const held = await h.request(query, { session: student })
  assert.equal(held.status, 200)
  assert.deepEqual(held.data.items, [])
  h.setNow(vn('2026-12-14T09:30:00'))
  const released = await h.request(query, { session: student })
  assert.equal(released.status, 200)
  assert.deepEqual(released.data.items.flatMap(item => item.units.map(row => row.code)), ['A01'])
  assert.equal((await h.pool.query('SELECT status FROM borrow_requests WHERE id=$1', [requested.data.id])).rows[0].status, 'EXPIRED')
  const availability = await h.request('/items/' + unit.item_model_id + '/availability?' + query.split('?')[1], { session: student })
  assert.equal(availability.status, 200)
  assert.equal(availability.data.units[0].status, 'AVAILABLE')
})

for (const standalone of [false, true]) {
  test(`recommendations advance the queue and retain its live HELD reservation (${standalone ? 'standalone router' : 'application maintenance'})`, async t => {
    const h = await harness(t)
    const manager = await h.login(0), a = await h.login(1), b = await h.login(2), unit = await equipment(h)
    const query = await recommendationQuery(h, unit, '2026-12-16T14:00:00', '2026-12-16T17:00:00')
    const requested = await post(h, '/requests', { unitId: unit.id, pickupAt: vn('2026-12-14T09:00:00'), dueAt: vn('2026-12-16T17:00:00') }, a)
    assert.equal(requested.status, 201)
    assert.equal((await post(h, '/admin/requests/' + requested.data.id + '/approve', {}, manager)).status, 200)
    const queued = await post(h, '/waitlist', { itemModelId: unit.item_model_id, pickupAt: vn('2026-12-16T14:00:00'), dueAt: vn('2026-12-16T17:00:00') }, b)
    assert.equal(queued.status, 201)
    assert.equal(queued.data.status, 'WAITING')
    const time = vn('2026-12-14T09:30:00')
    h.setNow(time)
    let recommend = () => h.request(query, { session: b })
    if (standalone) {
      const app = express()
      app.use('/api/v1', createRecommendations(h.pool, createAuth(h.pool), { clock: () => Date.parse(time) }))
      app.use(sendError)
      const server = app.listen(0, '127.0.0.1')
      await once(server, 'listening')
      t.after(() => new Promise(resolve => server.close(resolve)))
      recommend = async () => {
        const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1' + query, { headers: { Cookie: b.cookie } })
        return { status: response.status, data: await response.json() }
      }
    }
    const recommended = await recommend()
    assert.equal(recommended.status, 200)
    assert.deepEqual(recommended.data.items, [])
    // Inspect storage before another endpoint can run maintenance for us.
    assert.equal((await h.pool.query('SELECT status FROM borrow_requests WHERE id=$1', [requested.data.id])).rows[0].status, 'EXPIRED')
    assert.equal((await h.pool.query('SELECT status FROM waitlist_entries WHERE id=$1', [queued.data.id])).rows[0].status, 'OFFERED')
    const { rows: [hold] } = await h.pool.query(`SELECT s.id,s.status FROM reservations s
      JOIN waitlist_offers o ON o.reservation_id=s.id WHERE o.entry_id=$1`, [queued.data.id])
    assert.equal(hold.status, 'HELD')
    assert.deepEqual((await recommend()).data.items, [])
    assert.equal((await h.pool.query('SELECT status FROM reservations WHERE id=$1', [hold.id])).rows[0].status, 'HELD')
  })
}
