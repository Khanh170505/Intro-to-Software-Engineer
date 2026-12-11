import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { after, before, beforeEach, test } from 'node:test'
import { createApp } from '../src/app.js'
import { createPool } from '../src/db/db.js'
import { migrate } from '../src/db/migrate.js'
import { demoAccounts, seed } from '../src/db/seed.js'
import { runWaitlistMaintenance } from '../src/waitlist/waitlist.js'
import { photoPng } from '../test-support/image-fixtures.js'

const database = process.env.TEST_DATABASE_URL
if (!database) throw new Error('Set TEST_DATABASE_URL to run PostgreSQL kit integration tests.')
const schema = 'kits_' + randomBytes(8).toString('hex')
const connection = new URL(database)
connection.searchParams.set('options', '-c search_path=' + schema + ',public')
const adminPool = createPool(database), pool = createPool(connection.href)
const password = 'kit-' + randomBytes(12).toString('hex')
const pickupAt = '2026-12-15T09:00:00+07:00', dueAt = '2026-12-16T09:00:00+07:00'
let now, server, origin, manager, student, other, modelId, kit, part, second

async function api(path, method = 'GET', body, session = student) {
  const headers = session ? { Cookie: session.cookie, 'X-CSRF-Token': session.csrfToken } : {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(origin + '/api/v1' + path, { method, headers,
    body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: response.status, data: await response.json() }
}
async function login(email) {
  const response = await fetch(origin + '/api/v1/auth/login', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
  assert.equal(response.status, 200)
  return { cookie: response.headers.get('set-cookie').split(';')[0], ...await response.json() }
}
const post = (path, body = {}, session = student) => api(path, 'POST', body, session)
async function requestUnit(unit = kit, session = student, times = {}) {
  return post('/requests', { unitId: unit.id, pickupAt, dueAt, ...times }, session)
}
async function approve(id) {
  const result = await post('/admin/requests/' + id + '/approve', {}, manager)
  assert.equal(result.status, 200, JSON.stringify(result.data))
  return result.data
}
const report = lines => ({ condition: 'GOOD', lines: lines.map(line => ({
  accessoryId: line.accessoryId, actualQuantity: line.expectedQuantity, damaged: false,
})), photoIds: [] })
async function checkout() {
  const requested = await requestUnit()
  assert.equal(requested.status, 201, JSON.stringify(requested.data))
  await approve(requested.data.id)
  now = Date.parse(pickupAt)
  const path = '/admin/requests/' + requested.data.id + '/checkout'
  const context = await api(path, 'GET', undefined, manager)
  const result = await post(path, report(context.data.lines), manager)
  assert.equal(result.status, 201, JSON.stringify(result.data))
  return { loan: result.data, lines: context.data.lines }
}

before(async () => {
  await adminPool.query('CREATE SCHEMA ' + schema)
  await migrate(pool)
  await seed(pool, { MANAGER: password, STUDENT: password })
  server = createApp(pool, { clock: () => now }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
  manager = await login(demoAccounts[0].email)
  student = await login(demoAccounts[1].email)
  other = await login(demoAccounts[2].email)
})
beforeEach(async () => {
  now = Date.parse('2026-12-14T08:00:00+07:00')
  await pool.query('TRUNCATE item_models CASCADE')
  const category = (await pool.query('SELECT id FROM categories LIMIT 1')).rows[0].id
  modelId = (await pool.query("INSERT INTO item_models(name,category_id) VALUES ('Kit',$1) RETURNING id", [category])).rows[0].id
  const componentModel = (await pool.query("INSERT INTO item_models(name,category_id) VALUES ('Components',$1) RETURNING id", [category])).rows[0].id
  kit = (await pool.query("INSERT INTO inventory_units(item_model_id,code) VALUES ($1,'KIT') RETURNING id", [modelId])).rows[0]
  ;[part, second] = (await pool.query("INSERT INTO inventory_units(item_model_id,code) VALUES ($1,'PART-A'),($1,'PART-B') RETURNING id", [componentModel])).rows
  await pool.query("INSERT INTO unit_accessories(unit_id,name,expected_quantity) VALUES ($1,'Cable',1),($2,'Case',1)", [part.id, kit.id])
  const result = await api('/admin/units/' + kit.id + '/components', 'PUT', { codes: ['PART-A', 'PART-B'] }, manager)
  assert.equal(result.status, 200, JSON.stringify(result.data))
})
after(async () => {
  if (server) await new Promise(resolve => server.close(resolve))
  await pool.end()
  await adminPool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE')
  await adminPool.end()
})

test('kit DTO, permissions and no nested kits; configuration freezes while reserved', async () => {
  const detail = await api('/items/' + modelId)
  assert.deepEqual(detail.data.units[0].components.map(value => value.code), ['PART-A', 'PART-B'])
  assert.deepEqual(detail.data.tags, [])
  assert.equal((await api('/admin/units/' + kit.id + '/components', 'PUT', { codes: [] })).status, 403)
  assert.equal((await api('/admin/units/' + part.id + '/components', 'PUT', { codes: ['KIT'] }, manager)).status, 400)
  const requested = await requestUnit()
  await approve(requested.data.id)
  const freeze = await api('/admin/units/' + kit.id + '/components', 'PUT', { codes: [] }, manager)
  assert.equal(freeze.status, 409)
  assert.equal(freeze.data.error.code, 'KIT_IN_USE')
})

test('component readiness and future reservations block kit; simultaneous approvals cannot share a component', async () => {
  await pool.query("UPDATE inventory_units SET maintenance_status='IN_REPAIR' WHERE id=$1", [part.id])
  const unavailable = await requestUnit()
  assert.equal(unavailable.data.error.code, 'UNIT_UNAVAILABLE')
  const listing = await api('/items/' + modelId + '/availability?' + new URLSearchParams({ pickupAt, dueAt }))
  assert.equal(listing.data.units[0].status, 'UNAVAILABLE')
  await pool.query("UPDATE inventory_units SET maintenance_status='READY' WHERE id=$1", [part.id])
  const first = await requestUnit(), standalone = await requestUnit(part, other)
  const approvals = await Promise.all([post('/admin/requests/' + first.data.id + '/approve', {}, manager),
    post('/admin/requests/' + standalone.data.id + '/approve', {}, manager)])
  assert.deepEqual(approvals.map(value => value.status).sort(), [200, 409])
  const requested = await requestUnit()
  assert.equal(requested.status, 409)
  assert.equal(requested.data.error.code, 'SCHEDULE_CONFLICT')
})

test('parent reservation syncs children on renewals and releases without multiplying request DTOs', async () => {
  const { loan } = await checkout()
  const renewal = await post('/loans/' + loan.id + '/renewals', { dueAt: '2026-12-17T09:00:00+07:00' })
  assert.equal(renewal.status, 201, JSON.stringify(renewal.data))
  const approved = await post('/admin/renewals/' + renewal.data.id + '/approve', {}, manager)
  assert.equal(approved.status, 200, JSON.stringify(approved.data))
  const reservations = (await pool.query('SELECT upper(slot) AS due FROM reservations WHERE status=\'CONFIRMED\'')).rows
  assert.equal(reservations.length, 3)
  assert.equal(new Set(reservations.map(row => row.due.toISOString())).size, 1)
  const requests = await api('/requests/me')
  assert.equal(requests.data.items.length, 1)
  assert.deepEqual(requests.data.items[0].kitComponents, ['PART-A', 'PART-B'])
})

test('future standalone component booking blocks kit renewal approval atomically', async () => {
  const { loan } = await checkout()
  const renewal = await post('/loans/' + loan.id + '/renewals', { dueAt: '2026-12-17T09:00:00+07:00' })
  assert.equal(renewal.status, 201)
  const next = await requestUnit(part, other, { pickupAt: '2026-12-16T10:00:00+07:00', dueAt: '2026-12-17T10:00:00+07:00' })
  assert.equal(next.status, 201, JSON.stringify(next.data))
  await approve(next.data.id)
  const blocked = await post('/admin/renewals/' + renewal.data.id + '/approve', {}, manager)
  assert.equal(blocked.status, 409, JSON.stringify(blocked.data))
  assert.equal(blocked.data.error.code, 'SCHEDULE_CONFLICT')
  const original = (await pool.query('SELECT due_at FROM loans WHERE id=$1', [loan.id])).rows[0]
  assert.equal(original.due_at.toISOString(), new Date(dueAt).toISOString())
  assert.equal((await pool.query('SELECT status FROM loan_renewals WHERE id=$1', [renewal.data.id])).rows[0].status, 'PENDING')
})

test('overdue parent blocks standalone component and overdue component blocks kit after scheduled slot ends', async () => {
  await checkout()
  now = Date.parse('2026-12-17T08:00:00+07:00')
  const blocked = await requestUnit(part, other, { pickupAt: '2026-12-17T10:00:00+07:00', dueAt: '2026-12-18T10:00:00+07:00' })
  assert.equal(blocked.data.error.code, 'UNIT_UNAVAILABLE')
  await pool.query('UPDATE loans SET unit_id=$1', [part.id])
  const reverse = await requestUnit(kit, other, { pickupAt: '2026-12-17T10:00:00+07:00', dueAt: '2026-12-18T10:00:00+07:00' })
  assert.equal(reverse.data.error.code, 'UNIT_UNAVAILABLE')
})

test('checkout snapshots component presence/accessories; return blocks the missing physical unit and preserves good component', async () => {
  const { loan, lines } = await checkout()
  assert.equal(lines.length, 4)
  assert.equal(lines.filter(line => line.componentUnitId).length, 2)
  await pool.query('DELETE FROM unit_accessories WHERE unit_id=$1', [part.id])
  const snap = loan.inspections.find(value => value.kind === 'CHECKOUT').lines
  assert.equal(snap.length, 4)
  const body = report(snap)
  body.lines.find(line => line.accessoryId === snap.find(value => value.componentUnitId === part.id).accessoryId).actualQuantity = 0
  const photo = (await pool.query(`INSERT INTO inspection_photos(uploaded_by,media_type,content,uploaded_at)
    VALUES($1,'image/png',$2,$3) RETURNING id`, [manager.id ?? manager.user?.id,
    photoPng, new Date(now)])).rows[0]
  body.photoIds = [photo.id]
  const returned = await post('/admin/loans/' + loan.id + '/return', body, manager)
  assert.equal(returned.status, 200, JSON.stringify(returned.data))
  const units = (await pool.query('SELECT id,condition,maintenance_status FROM inventory_units WHERE id=ANY($1::int[]) ORDER BY id', [[part.id, second.id]])).rows
  assert.equal(units[0].condition, 'MISSING')
  assert.equal(units[0].maintenance_status, 'NEEDS_INSPECTION')
  assert.equal(units[1].maintenance_status, 'READY')
  assert.equal((await pool.query("SELECT 1 FROM reservations WHERE status<>'RELEASED'")).rowCount, 0)
})

test('damaged component accessory quarantines its owner; losing the kit marks every physical component missing', async () => {
  const { loan, lines } = await checkout()
  const body = report(lines)
  const accessory = lines.find(line => line.sourceUnitId === part.id && !line.componentUnitId)
  body.lines.find(line => line.accessoryId === accessory.accessoryId).damaged = true
  const photo = (await pool.query(`INSERT INTO inspection_photos(uploaded_by,media_type,content,uploaded_at)
    VALUES($1,'image/png',$2,$3) RETURNING id`, [manager.id ?? manager.user?.id,
    photoPng, new Date(now)])).rows[0]
  body.photoIds = [photo.id]
  assert.equal((await post('/admin/loans/' + loan.id + '/return', body, manager)).status, 200)
  assert.equal((await pool.query('SELECT maintenance_status FROM inventory_units WHERE id=$1', [part.id])).rows[0].maintenance_status, 'NEEDS_INSPECTION')
  assert.equal((await pool.query('SELECT maintenance_status FROM inventory_units WHERE id=$1', [second.id])).rows[0].maintenance_status, 'READY')
  await pool.query("UPDATE inventory_units SET condition='GOOD',maintenance_status='READY'")
  now = Date.parse('2026-12-14T08:00:00+07:00')
  const again = await checkout()
  const lost = await post('/admin/loans/' + again.loan.id + '/return', {
    condition: 'LOST', lines: [], photoIds: [], notes: 'Lost all physical components in transit.',
  }, manager)
  assert.equal(lost.status, 200, JSON.stringify(lost.data))
  assert.equal((await pool.query("SELECT 1 FROM inventory_units WHERE id=ANY($1::int[]) AND condition='MISSING'", [[part.id, second.id]])).rowCount, 2)
})

test('waitlist evaluates component readiness, holds every child, then revokes all holds if a component fails', async () => {
  await pool.query("UPDATE inventory_units SET maintenance_status='IN_REPAIR' WHERE id=$1", [part.id])
  const queued = await post('/waitlist', { itemModelId: modelId, pickupAt, dueAt })
  assert.equal(queued.status, 201, JSON.stringify(queued.data))
  await pool.query("UPDATE inventory_units SET maintenance_status='READY' WHERE id=$1", [part.id])
  await runWaitlistMaintenance(pool, now)
  const offered = await api('/waitlist/me')
  assert.equal(offered.data.items[0].status, 'OFFERED')
  assert.equal((await pool.query("SELECT 1 FROM reservations WHERE status='HELD'")).rowCount, 3)
  const accepted = await post('/waitlist/offers/' + offered.data.items[0].offer.id + '/respond', { decision: 'ACCEPT' })
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data))
  await pool.query("UPDATE inventory_units SET condition='DAMAGED' WHERE id=$1", [part.id])
  await runWaitlistMaintenance(pool, now)
  const revoked = await api('/waitlist/me')
  assert.equal(revoked.data.items[0].offer.status, 'REVOKED')
  assert.equal((await pool.query("SELECT 1 FROM reservations WHERE status='HELD'")).rowCount, 0)
})
