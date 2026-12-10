import assert from 'node:assert/strict'
import { randomBytes, createHash } from 'node:crypto'
import { once } from 'node:events'
import { before, beforeEach, after, test } from 'node:test'
import express from 'express'
import { createPool } from '../src/db/db.js'
import { migrate } from '../src/db/migrate.js'
import { createAuth } from '../src/auth/auth.js'
import { sendError } from '../src/http.js'
import { createWaitlist, runWaitlistMaintenance } from '../src/waitlist/waitlist.js'

const database = process.env.TEST_DATABASE_URL
if (!database) throw new Error('Đặt TEST_DATABASE_URL trước khi chạy kiểm thử hàng chờ.')
const schema = 'waitlist_' + randomBytes(8).toString('hex')
const connection = new URL(database)
connection.searchParams.set('options', '-c search_path=' + schema + ',public')
const admin = createPool(database)
const pool = createPool(connection.href)
let server, origin
let now = Date.parse('2026-12-07T08:30:00+07:00')

before(async () => {
  await admin.query('CREATE SCHEMA ' + schema)
  await migrate(pool)
  assert.deepEqual(await migrate(pool), [])
  const app = express()
  app.use(express.json())
  app.use(createWaitlist(pool, createAuth(pool), { clock: () => now }))
  app.use(sendError)
  server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
})
after(async () => {
  if (server) await new Promise(resolve => server.close(resolve))
  await pool.end()
  try { await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE') } finally { await admin.end() }
})
beforeEach(async () => {
  await pool.query('TRUNCATE categories CASCADE')
  await pool.query('DELETE FROM sessions')
  await pool.query('DELETE FROM users')
})

async function account(role = 'STUDENT') {
  const key = randomBytes(16).toString('hex')
  const { rows: [user] } = await pool.query(`INSERT INTO users(email,display_name,password_hash,role)
    VALUES($1,$2,'unused',$3) RETURNING id`, [key + '@test.local', key, role])
  const token = randomBytes(32).toString('hex')
  const csrf = randomBytes(32).toString('hex')
  await pool.query(`INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at)
    VALUES($1,$2,$3,CURRENT_TIMESTAMP + interval '1 hour')`, [createHash('sha256').update(token).digest('hex'), user.id, csrf])
  return { ...user, cookie: 'campusshare_session=' + token, csrf }
}
async function api(path, user, body, csrf = true) {
  const response = await fetch(origin + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Cookie: user?.cookie ?? '', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(csrf && user ? { 'X-CSRF-Token': user.csrf } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, data: await response.json() }
}
async function fixture({ pickupAt = '2026-12-10T10:00:00+07:00', dueAt = '2026-12-10T12:00:00+07:00', units = 1 } = {}) {
  now = Date.parse('2026-12-07T08:30:00+07:00')
  const a = await account(), b = await account(), manager = await account('MANAGER')
  const key = randomBytes(6).toString('hex')
  const { rows: [category] } = await pool.query('INSERT INTO categories(slug,name) VALUES($1,$1) RETURNING id', [key])
  const { rows: [model] } = await pool.query('INSERT INTO item_models(category_id,name) VALUES($1,$2) RETURNING id', [category.id, key])
  const savedUnits = []
  const reservations = []
  for (let i = 0; i < units; i++) {
    const { rows: [unit] } = await pool.query('INSERT INTO inventory_units(item_model_id,code) VALUES($1,$2) RETURNING id,code', [model.id, 'W' + key.toUpperCase() + i])
    const { rows: [reservation] } = await pool.query(`INSERT INTO reservations(unit_id,slot,status,expires_at)
      VALUES($1,tstzrange($2,$3,'[)'),'CONFIRMED',$3) RETURNING id`, [unit.id, pickupAt, dueAt])
    savedUnits.push(unit)
    reservations.push(reservation.id)
  }
  return { a, b, manager, model, units: savedUnits, reservations, body: { itemModelId: model.id, pickupAt, dueAt } }
}
const join = (f, user = f.a) => api('/waitlist', user, f.body)
const release = f => pool.query("UPDATE reservations SET status='RELEASED' WHERE id=ANY($1::int[])", [f.reservations])
async function entry(user, id) {
  const result = await api('/waitlist/me', user)
  assert.equal(result.status, 200)
  return result.data.items.find(row => row.id === id)
}

test('join requires unavailable inventory, prevents duplicate active entries and enforces roles/CSRF', async () => {
  const f = await fixture()
  assert.equal((await api('/waitlist', f.a, f.body, false)).status, 403)
  assert.equal((await join(f, f.manager)).status, 403)
  const first = await join(f)
  assert.equal(first.status, 201)
  assert.equal(first.data.status, 'WAITING')
  assert.equal((await join(f)).status, 409)
  assert.equal((await api('/admin/waitlist', f.a)).status, 403)
  assert.equal((await api('/admin/waitlist', f.manager)).status, 200)
  await release(f)
  const other = await account()
  // Existing queue takes inventory first; use another fixture to test an actually available unit.
  const ready = await fixture()
  await release(ready)
  assert.equal((await join(ready, other)).status, 409)
})

test('FIFO hold is durable, concurrent maintenance creates one offer, expiry reaches next student with one-day shift', async () => {
  const f = await fixture()
  const first = (await join(f)).data
  const second = (await join(f, f.b)).data
  await release(f)
  await Promise.all([runWaitlistMaintenance(pool, now), runWaitlistMaintenance(pool, now)])
  const offered = await entry(f.a, first.id)
  assert.equal(offered.status, 'OFFERED')
  assert.equal((await entry(f.b, second.id)).status, 'WAITING')
  assert.equal(+new Date(offered.offer.replyBy), +new Date(f.body.pickupAt) - 86400000)
  const { rows: [{ count }] } = await pool.query("SELECT count(*)::int count FROM waitlist_offers WHERE entry_id=$1", [first.id])
  assert.equal(count, 1)
  now = +new Date(offered.offer.replyBy)
  await runWaitlistMaintenance(pool, now)
  assert.equal((await entry(f.a, first.id)).status, 'EXPIRED')
  const next = await entry(f.b, second.id)
  assert.equal(next.status, 'OFFERED')
  assert.equal(new Date(next.offer.pickupAt).toISOString(), '2026-12-11T03:00:00.000Z')
})

test('offer acceptance is owner-only and creates a PENDING request on the same held reservation', async () => {
  const f = await fixture()
  const first = (await join(f)).data
  await release(f)
  await runWaitlistMaintenance(pool, now)
  const offered = await entry(f.a, first.id)
  const route = '/waitlist/offers/' + offered.offer.id + '/respond'
  assert.equal((await api(route, f.b, { decision: 'ACCEPT' })).status, 404)
  assert.equal((await api('/waitlist/' + first.id + '/cancel', f.b, {})).status, 404)
  const accepted = await api(route, f.a, { decision: 'ACCEPT' })
  assert.equal(accepted.status, 200)
  assert.ok(accepted.data.requestId)
  const { rows: [row] } = await pool.query(`SELECT s.status,s.request_id,r.status request_status,s.expires_at,
    r.pickup_at FROM reservations s JOIN borrow_requests r ON r.id=s.request_id WHERE s.request_id=$1`, [accepted.data.requestId])
  assert.equal(row.status, 'HELD')
  assert.equal(row.request_status, 'PENDING')
  assert.equal(+row.expires_at, +row.pickup_at)
  assert.equal((await api(route, f.a, { decision: 'ACCEPT' })).status, 409)
  now = +row.pickup_at
  await runWaitlistMaintenance(pool, now)
  assert.equal((await pool.query('SELECT status FROM borrow_requests WHERE id=$1', [accepted.data.requestId])).rows[0].status, 'EXPIRED')
})

test('Friday shifts exactly once to Monday and declines release for the next compatible user', async () => {
  const f = await fixture({ pickupAt: '2026-12-11T10:00:00+07:00', dueAt: '2026-12-11T12:00:00+07:00' })
  const first = (await join(f)).data
  const second = (await join(f, f.b)).data
  now = Date.parse('2026-12-10T11:00:00+07:00')
  await release(f)
  await runWaitlistMaintenance(pool, now)
  const offered = await entry(f.a, first.id)
  assert.equal(new Date(offered.offer.pickupAt).toISOString(), '2026-12-14T03:00:00.000Z')
  assert.equal((await api('/waitlist/offers/' + offered.offer.id + '/respond', f.a, { decision: 'DECLINE' })).status, 200)
  assert.equal((await entry(f.b, second.id)).status, 'OFFERED')
})

test('inspection blocks offers; invalidating an offered unit revokes its hold and selects another READY unit', async () => {
  const f = await fixture({ units: 2 })
  const first = (await join(f)).data
  await release(f)
  await pool.query("UPDATE inventory_units SET maintenance_status='NEEDS_INSPECTION' WHERE id=ANY($1::int[])", [f.units.map(unit => unit.id)])
  await runWaitlistMaintenance(pool, now)
  assert.equal((await entry(f.a, first.id)).status, 'WAITING')
  await pool.query("UPDATE inventory_units SET maintenance_status='READY' WHERE id=$1", [f.units[0].id])
  await runWaitlistMaintenance(pool, now)
  const offered = await entry(f.a, first.id)
  await pool.query("UPDATE inventory_units SET maintenance_status=CASE WHEN id=$1 THEN 'NEEDS_INSPECTION' ELSE 'READY' END WHERE id=ANY($2::int[])", [f.units[0].id, f.units.map(unit => unit.id)])
  await runWaitlistMaintenance(pool, now)
  const next = await entry(f.a, first.id)
  assert.notEqual(next.offer.id, offered.offer.id)
  assert.equal(next.offer.unitCode, f.units[1].code)
  assert.equal((await pool.query('SELECT status FROM waitlist_offers WHERE id=$1', [offered.offer.id])).rows[0].status, 'REVOKED')
  await runWaitlistMaintenance(pool, now)
  assert.equal((await entry(f.a, first.id)).offer.id, next.offer.id)
})

test('account inactivation revokes hold, then queue progresses and never repeatedly reoffers inactive users', async () => {
  const f = await fixture()
  const first = (await join(f)).data
  const second = (await join(f, f.b)).data
  await release(f)
  await runWaitlistMaintenance(pool, now)
  await pool.query('UPDATE users SET active=false WHERE id=$1', [f.a.id])
  await runWaitlistMaintenance(pool, now)
  await runWaitlistMaintenance(pool, now)
  const { rows: [row] } = await pool.query('SELECT status FROM waitlist_entries WHERE id=$1', [first.id])
  assert.equal(row.status, 'WAITING')
  assert.equal((await entry(f.b, second.id)).status, 'OFFERED')
  const { rows: [{ count }] } = await pool.query('SELECT count(*)::int count FROM waitlist_offers WHERE entry_id=$1', [first.id])
  assert.equal(count, 1)
})

test('a shifted range whose return endpoint falls on weekend expires without skipping another desk day', async () => {
  const f = await fixture({ pickupAt: '2026-12-10T10:00:00+07:00', dueAt: '2026-12-11T12:00:00+07:00' })
  const first = (await join(f)).data
  now = Date.parse('2026-12-09T11:00:00+07:00')
  await release(f)
  await runWaitlistMaintenance(pool, now)
  assert.equal((await entry(f.a, first.id)).status, 'EXPIRED')
})

test('live offers reserve account capacity and accepted request rejection releases the same hold', async () => {
  const f = await fixture()
  const g = await fixture()
  const h = await fixture()
  const first = (await join(f)).data
  const second = (await join(g, f.a)).data
  const third = (await join(h, f.a)).data
  await release(f)
  await release(g)
  await release(h)
  await runWaitlistMaintenance(pool, now)
  assert.equal((await entry(f.a, first.id)).status, 'OFFERED')
  assert.equal((await entry(f.a, second.id)).status, 'OFFERED')
  assert.equal((await entry(f.a, third.id)).status, 'WAITING')
  const offered = await entry(f.a, first.id)
  const accepted = await api('/waitlist/offers/' + offered.offer.id + '/respond', f.a, { decision: 'ACCEPT' })
  assert.equal(accepted.status, 200)
  await pool.query("UPDATE borrow_requests SET status='REJECTED' WHERE id=$1", [accepted.data.requestId])
  await runWaitlistMaintenance(pool, now)
  assert.equal((await entry(f.a, first.id)).status, 'CANCELLED')
  assert.equal((await entry(f.a, third.id)).status, 'OFFERED')
  const { rows: [reservation] } = await pool.query('SELECT status FROM reservations WHERE request_id=$1', [accepted.data.requestId])
  assert.equal(reservation.status, 'RELEASED')
})

test('declining or cancelling cannot bypass deadline; cancellation releases an accepted pending request', async () => {
  const f = await fixture()
  const first = (await join(f)).data
  await release(f)
  await runWaitlistMaintenance(pool, now)
  const offered = await entry(f.a, first.id)
  now = +new Date(offered.offer.replyBy)
  assert.equal((await api('/waitlist/offers/' + offered.offer.id + '/respond', f.a, { decision: 'ACCEPT' })).status, 409)
  assert.equal((await entry(f.a, first.id)).status, 'EXPIRED')
  const g = await fixture()
  const next = (await join(g)).data
  await release(g)
  await runWaitlistMaintenance(pool, now)
  const nextOffer = await entry(g.a, next.id)
  const accepted = await api('/waitlist/offers/' + nextOffer.offer.id + '/respond', g.a, { decision: 'ACCEPT' })
  assert.equal(accepted.status, 200)
  assert.equal((await api('/waitlist/' + next.id + '/cancel', g.a, {})).status, 200)
  assert.equal((await pool.query('SELECT status FROM borrow_requests WHERE id=$1', [accepted.data.requestId])).rows[0].status, 'CANCELLED')
  assert.equal((await pool.query('SELECT status FROM reservations WHERE request_id=$1', [accepted.data.requestId])).rows[0].status, 'RELEASED')
})

test('an earlier incompatible slot does not block the next compatible FIFO entry', async () => {
  const f = await fixture()
  const later = { ...f.body, pickupAt: '2026-12-10T14:00:00+07:00', dueAt: '2026-12-10T16:00:00+07:00' }
  const { rows: [blocker] } = await pool.query(`INSERT INTO reservations(unit_id,slot,status)
    VALUES($1,tstzrange($2,$3,'[)'),'CONFIRMED') RETURNING id`, [f.units[0].id, later.pickupAt, later.dueAt])
  const first = (await join(f)).data
  const second = await api('/waitlist', f.b, later)
  assert.equal(second.status, 201)
  await pool.query("UPDATE reservations SET status='RELEASED' WHERE id=$1", [blocker.id])
  await runWaitlistMaintenance(pool, now)
  assert.equal((await entry(f.a, first.id)).status, 'WAITING')
  assert.equal((await entry(f.b, second.data.id)).status, 'OFFERED')
})
