// Kiểm thử phần bổ sung tuần 7–8: báo hỏng, mượn theo bộ,
// gợi ý theo nhu cầu và thống kê nâng cao. Mỗi file kiểm thử dùng schema PostgreSQL riêng.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { harness } from '../test-support/harness.js'
import { once } from 'node:events'
import { after, before, test } from 'node:test'
import { createApp } from '../src/app.js'
import { hashPassword } from '../src/auth/password.js'
import { createPool } from '../src/db/db.js'
import { migrate } from '../src/db/migrate.js'
import { demoAccounts, seed } from '../src/db/seed.js'
import { seedDemo } from '../src/db/seed-demo.js'

const database = process.env.TEST_DATABASE_URL
if (!database) throw new Error('Đặt TEST_DATABASE_URL trước khi chạy kiểm thử API.')

const schema = 'test_' + randomBytes(8).toString('hex')
const connection = new URL(database)
connection.searchParams.set('options', '-c search_path=' + schema + ',public')
const password = 'test-' + randomBytes(16).toString('hex')
const adminPool = createPool(database)
const pool = createPool(connection.href)
let server
let origin
let manager
let studentA
let studentB
let studentC
let arduinoModel
let a01
let now = Date.parse('2026-12-14T08:00:00+07:00')

const at = value => { now = Date.parse(value + ':00+07:00') }
const vn = value => new Date(value + ':00+07:00').toISOString()

async function request(path, { session, method = 'GET', body, raw = false } = {}) {
  const headers = { Origin: origin }
  if (session) {
    headers.Cookie = session.cookie
    headers['X-CSRF-Token'] = session.csrfToken
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(origin + '/api/v1' + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (raw) return response
  return { status: response.status, data: response.status === 204 ? null : await response.json() }
}
const post = (path, session, body = {}) => request(path, { session, method: 'POST', body })

async function login(email) {
  const response = await fetch(origin + '/api/v1/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ email, password }),
  })
  assert.equal(response.status, 200)
  return { cookie: response.headers.get('set-cookie').split(';')[0], ...await response.json() }
}

function slot(pickup, due, unitId = 'A01') {
  return { unitId, pickupAt: vn(pickup), dueAt: vn(due) }
}
function availability(modelId, pickup, due, session = studentA) {
  return request('/items/' + modelId + '/availability?' + new URLSearchParams({ pickupAt: vn(pickup), dueAt: vn(due) }), { session })
}
function fullReport(lines, extra = {}) {
  return {
    condition: 'GOOD', photoIds: [], notes: '',
    lines: lines.map(line => ({ accessoryId: line.accessoryId, actualQuantity: line.expectedQuantity, damaged: false })),
    ...extra,
  }
}
async function approve(id) {
  const result = await post('/admin/requests/' + id + '/approve', manager)
  assert.equal(result.status, 200, JSON.stringify(result.data))
  return result.data
}
// Tạo đơn, duyệt và giao ngay trong khung nhận. Trả về lượt mượn và checklist.
async function lend(session, pickup, due, unitId = 'A01') {
  at(pickup.slice(0, 11) + '08:00')
  const created = await post('/requests', session, slot(pickup, due, unitId))
  assert.equal(created.status, 201, JSON.stringify(created.data))
  await approve(created.data.id)
  at(pickup)
  const path = '/admin/requests/' + created.data.id + '/checkout'
  const context = await request(path, { session: manager })
  const loan = await post(path, manager, fullReport(context.data.lines))
  assert.equal(loan.status, 201, JSON.stringify(loan.data))
  return { requestId: created.data.id, loan: loan.data, lines: context.data.lines }
}
async function setUnit(id, body) {
  const result = await request('/admin/units/' + id, { session: manager, method: 'PATCH', body })
  assert.equal(result.status, 200, JSON.stringify(result.data))
  return result.data
}
const photoPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCnsAAAAASUVORK5CYII=', 'base64',
)
async function upload(path, session) {
  const form = new FormData()
  form.append('file', new Blob([photoPng], { type: 'image/png' }), 'evidence.png')
  const response = await fetch(origin + '/api/v1' + path, {
    method: 'POST', headers: { Cookie: session.cookie, 'X-CSRF-Token': session.csrfToken, Origin: origin }, body: form,
  })
  return { status: response.status, data: await response.json() }
}

before(async () => {
  await adminPool.query('CREATE SCHEMA ' + schema)
  const applied = await migrate(pool)
  assert.ok(['004_policies.sql', '005_waitlist.sql', '006_renewals.sql', '007_repairs_kits_tags.sql'].every(file => applied.includes(file)))
  await seed(pool, { MANAGER: password, STUDENT: password })
  await pool.query(
    "INSERT INTO users (email, display_name, role, password_hash) VALUES ('sinhvien.c@campusshare.test', 'Sinh viên C', 'STUDENT', $1)",
    [await hashPassword(password)],
  )
  server = createApp(pool, { clock: () => now }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
  manager = await login(demoAccounts[0].email)
  studentA = await login(demoAccounts[1].email)
  studentB = await login(demoAccounts[2].email)
  studentC = await login('sinhvien.c@campusshare.test')
  arduinoModel = (await request('/items', { session: studentA })).data.items[0]
  a01 = (await request('/items/' + arduinoModel.id, { session: studentA })).data.units[0]
})

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve))
  await pool.end()
  try {
    await adminPool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE')
  } finally {
    await adminPool.end()
  }
})

test('Báo hỏng khi đang mượn loại đồ khỏi lịch đặt, lưu lịch sử sửa chữa và mở lại khi sửa xong', async () => {
  const { loan, lines } = await lend(studentA, '2027-01-25T10:00', '2027-01-26T12:00')
  at('2027-01-25T14:00')
  const photo = await upload('/incident-photos', studentA)
  assert.equal(photo.status, 201)
  assert.equal((await post('/loans/' + loan.id + '/incidents', studentB, { description: 'x' })).status, 404)
  assert.equal((await post('/loans/' + loan.id + '/incidents', studentA, { description: '' })).status, 400)
  const reported = await post('/loans/' + loan.id + '/incidents', studentA, {
    description: 'Cảm biến không đọc được giá trị.', photoIds: [photo.data.photoId],
  })
  assert.equal(reported.status, 201)
  assert.equal(reported.data.status, 'OPEN')
  assert.equal(reported.data.maintenanceStatus, 'NEEDS_INSPECTION')
  assert.equal((await availability(arduinoModel.id, '2027-01-27T10:00', '2027-01-27T12:00')).data.units[0].status, 'UNAVAILABLE')
  const photoPath = '/inspection-photos/' + photo.data.photoId
  assert.equal((await request(photoPath, { session: studentA, raw: true })).status, 200)
  assert.equal((await request(photoPath, { session: studentB, raw: true })).status, 404)
  assert.equal((await request(photoPath, { session: manager, raw: true })).status, 200)
  assert.equal((await request('/incidents/me', { session: studentA })).data.items[0].id, reported.data.id)
  const action = (body) => post('/admin/incidents/' + reported.data.id + '/actions', manager, body)
  assert.equal((await action({ action: 'START_REPAIR' })).data.error.code, 'UNIT_ON_LOAN')
  assert.equal((await action({ action: 'NOTE', notes: 'Đã liên hệ sinh viên mang đồ về.' })).status, 200)
  at('2027-01-26T10:00')
  const returned = await post('/admin/loans/' + loan.id + '/return', manager, fullReport(lines))
  assert.equal(returned.status, 200)
  assert.equal(returned.data.unitStatus, 'NEEDS_INSPECTION')
  assert.equal((await action({ action: 'START_REPAIR', notes: 'Thay cảm biến.' })).data.maintenanceStatus, 'IN_REPAIR')
  assert.equal((await action({ action: 'COMPLETE', notes: 'Đã thay cảm biến mới.', costVnd: 45000 })).data.status, 'RESOLVED')
  assert.equal((await action({ action: 'NOTE', notes: 'sau khi đóng' })).status, 409)
  const history = await request('/admin/units/' + a01.id + '/history', { session: manager })
  assert.equal(history.data.maintenanceStatus, 'READY')
  assert.deepEqual(history.data.incidents[0].events.map(event => event.action), ['REPORTED', 'NOTE', 'START_REPAIR', 'COMPLETE'])
  assert.equal(history.data.incidents[0].events[3].costVnd, 45000)
  assert.equal((await availability(arduinoModel.id, '2027-01-27T10:00', '2027-01-27T12:00')).data.units[0].status, 'AVAILABLE')
  const managerReport = await post('/admin/units/' + a01.id + '/incidents', manager, { description: 'Vỏ hộp nứt.' })
  assert.equal(managerReport.status, 201)
  const off = await post('/admin/incidents/' + managerReport.data.id + '/actions', manager, { action: 'COMPLETE' })
  assert.equal(off.data.status, 'RESOLVED')
})

test('Mượn theo bộ giữ lịch mọi thành phần, đối chiếu từng thành phần khi giao và trả', async () => {
  const category = (await request('/categories', { session: manager })).data.items[0]
  const sensorModel = await post('/admin/items', manager, { name: 'Cảm biến nhiệt', categoryId: category.id })
  const kitModel = await post('/admin/items', manager, { name: 'Bộ thực hành IoT', categoryId: category.id })
  const s01 = await post('/admin/items/' + sensorModel.data.id + '/units', manager, { code: 'S01', accessories: [{ name: 'Dây nối', expectedQuantity: 2 }] })
  const s02 = await post('/admin/items/' + sensorModel.data.id + '/units', manager, { code: 'S02' })
  const k01 = await post('/admin/items/' + kitModel.data.id + '/units', manager, { code: 'K01', accessories: [{ name: 'Hộp đựng', expectedQuantity: 1 }] })
  const components = '/admin/units/' + k01.data.id + '/components'
  assert.equal((await request(components, { session: manager, method: 'PUT', body: { codes: ['K01'] } })).status, 400)
  assert.equal((await request(components, { session: manager, method: 'PUT', body: { codes: ['NOPE'] } })).status, 400)
  const kit = await request(components, { session: manager, method: 'PUT', body: { codes: ['S01', 's02'] } })
  assert.equal(kit.status, 200)
  assert.deepEqual(kit.data.components.map(part => part.code), ['S01', 'S02'])
  assert.equal((await request('/admin/units/' + s01.data.id + '/components', { session: manager, method: 'PUT', body: { codes: ['S02'] } })).status, 400)
  const detail = await request('/items/' + sensorModel.data.id, { session: studentA })
  assert.deepEqual(detail.data.units[0].partOfKits, ['K01'])

  at('2027-02-01T08:00')
  assert.equal((await availability(kitModel.data.id, '2027-02-01T10:00', '2027-02-01T12:00')).data.units[0].status, 'AVAILABLE')
  const kitRequest = await post('/requests', studentA, slot('2027-02-01T10:00', '2027-02-01T12:00', 'K01'))
  assert.deepEqual(kitRequest.data.kitComponents, ['S01', 'S02'])
  const single = await post('/requests', studentB, slot('2027-02-01T11:00', '2027-02-01T12:00', 'S02'))
  assert.equal(single.status, 201)
  await approve(kitRequest.data.id)
  // Duyệt bộ giữ lịch cả S01 và S02 nên đơn lẻ trùng giờ cho S02 không duyệt được.
  assert.equal((await post('/admin/requests/' + single.data.id + '/approve', manager)).data.error.code, 'SCHEDULE_CONFLICT')
  const sensors = await availability(sensorModel.data.id, '2027-02-01T10:00', '2027-02-01T12:00')
  assert.deepEqual(sensors.data.units.map(unit => unit.status), ['RESERVED', 'RESERVED'])
  assert.equal((await post('/requests', studentB, slot('2027-02-01T10:00', '2027-02-01T11:00', 'S01'))).data.error.code, 'SCHEDULE_CONFLICT')
  assert.equal((await request(components, { session: manager, method: 'PUT', body: { codes: ['S01'] } })).data.error.code, 'KIT_IN_USE')

  at('2027-02-01T10:00')
  const checkoutPath = '/admin/requests/' + kitRequest.data.id + '/checkout'
  const context = await request(checkoutPath, { session: manager })
  assert.deepEqual(context.data.lines.map(line => line.name).sort(), ['Hộp đựng', 'Thành phần S01', 'S01 · Dây nối', 'Thành phần S02'].sort())
  const loan = await post(checkoutPath, manager, fullReport(context.data.lines))
  assert.equal(loan.status, 201, JSON.stringify(loan.data))
  assert.equal(loan.data.inspections[0].lines.length, 4)
  at('2027-02-01T11:30')
  const photo = await upload('/admin/inspection-photos', manager)
  const report = fullReport(context.data.lines, { photoIds: [photo.data.photoId] })
  report.lines.find(line => line.accessoryId === context.data.lines.find(line => line.name === 'Thành phần S02').accessoryId).actualQuantity = 0
  const returned = await post('/admin/loans/' + loan.data.id + '/return', manager, report)
  assert.equal(returned.status, 200)
  assert.equal(returned.data.penalty.replacementRequired, true)
  assert.equal(returned.data.inspections[1].lines.find(line => line.name === 'Thành phần S02').actualQuantity, 0)
  const { rows } = await pool.query("SELECT count(*)::int AS count FROM reservations WHERE status IN ('CONFIRMED', 'HELD') AND unit_id = ANY($1::int[])",
    [[s01.data.id, s02.data.id, k01.data.id]])
  assert.equal(rows[0].count, 0)
  // Thành phần chưa sẵn sàng thì cả bộ không còn lịch.
  await setUnit(s02.data.id, { maintenanceStatus: 'IN_REPAIR' })
  assert.equal((await availability(kitModel.data.id, '2027-02-02T10:00', '2027-02-02T12:00')).data.units[0].status, 'UNAVAILABLE')
  assert.equal((await post('/requests', studentA, slot('2027-02-02T10:00', '2027-02-02T12:00', 'K01'))).data.error.code, 'UNIT_UNAVAILABLE')
})

test('Gợi ý theo nhu cầu chỉ hiện mẫu đồ còn lịch trong khoảng đã chọn', async () => {
  const tag = await post('/admin/tags', manager, { name: 'Thực hành IoT' })
  assert.equal(tag.status, 201)
  assert.equal((await post('/admin/tags', studentA, { name: 'x' })).status, 403)
  assert.equal((await post('/admin/tags', manager, { name: 'Thực hành IoT' })).status, 409)
  const assigned = await request('/admin/items/' + arduinoModel.id + '/tags', { session: manager, method: 'PUT', body: { tagIds: [tag.data.id] } })
  assert.deepEqual(assigned.data.tags.map(item => item.name), ['Thực hành IoT'])
  const tags = await request('/tags', { session: studentA })
  assert.equal(tags.data.items[0].itemCount, 1)
  const item = await request('/items/' + arduinoModel.id, { session: studentA })
  assert.equal(item.data.tags[0].name, 'Thực hành IoT')
  at('2027-02-08T08:00')
  const query = '/recommendations?' + new URLSearchParams({ tagId: tag.data.id, pickupAt: vn('2027-02-09T10:00'), dueAt: vn('2027-02-09T12:00') })
  const found = await request(query, { session: studentA })
  assert.equal(found.status, 200)
  assert.deepEqual(found.data.items.map(row => row.name), [arduinoModel.name])
  assert.deepEqual(found.data.items[0].units.map(unit => unit.code), ['A01'])
  const taken = await post('/requests', studentB, slot('2027-02-09T09:00', '2027-02-09T11:00'))
  await approve(taken.data.id)
  assert.deepEqual((await request(query, { session: studentA })).data.items, [])
  await post('/requests/' + taken.data.id + '/cancel', studentB)
  assert.equal((await request('/admin/policy', { session: manager, method: 'PATCH', body: { maxLoanHours: 24 } })).status, 200)
  const long = '/recommendations?' + new URLSearchParams({ tagId: tag.data.id, pickupAt: vn('2027-02-09T10:00'), dueAt: vn('2027-02-11T10:00') })
  assert.equal((await request(long, { session: studentA })).status, 400)
  assert.equal((await request('/admin/policy', { session: manager, method: 'PATCH', body: { maxLoanHours: 72 } })).status, 200)
})

test('Thống kê nâng cao có phạm vi ngày, định nghĩa và số liệu nhất quán', async () => {
  at('2027-02-10T12:00')
  const report = await request('/admin/reports/advanced?from=2026-12-01&to=2027-02-10', { session: manager })
  assert.equal(report.status, 200)
  assert.deepEqual(report.data.range, { from: '2026-12-01', to: '2027-02-10', timezone: 'Asia/Ho_Chi_Minh' })
  for (const key of ['usageByItem', 'onTimeRate', 'unmetDemand', 'incidentsByUnit', 'dailyLoans']) {
    assert.ok(report.data[key].definition.length > 20, key)
  }
  const arduino = report.data.usageByItem.items.find(row => row.name === arduinoModel.name)
  const { rows: [loans] } = await pool.query('SELECT count(*)::int AS count FROM loans WHERE unit_id = $1', [a01.id])
  assert.equal(arduino.loans, loans.count)
  assert.ok(arduino.usageHours > 0)
  const { returned, onTime, rate } = report.data.onTimeRate
  assert.ok(returned >= 2)
  assert.equal(rate, onTime / returned)
  assert.equal(report.data.unmetDemand.waitlisted, 0)
  assert.equal(report.data.unmetDemand.total, 0)
  assert.equal(report.data.incidentsByUnit.items.find(row => row.code === 'A01').incidents, 2)
  assert.equal(report.data.dailyLoans.items.length, 72)
  assert.equal(report.data.dailyLoans.items.reduce((sum, row) => sum + row.loans, 0),
    report.data.usageByItem.items.reduce((sum, row) => sum + row.loans, 0))
  assert.equal((await request('/admin/reports/advanced?from=2027-02-30', { session: manager })).status, 400)
  assert.equal((await request('/admin/reports/advanced?from=2027-02-10&to=2027-01-01', { session: manager })).status, 400)
  assert.equal((await request('/admin/reports/advanced', { session: studentA })).status, 403)
})


test('Ảnh báo hỏng chặn gắn ảnh của người khác và rollback cả báo hỏng', async () => {
  const { loan, lines } = await lend(studentA, '2027-02-15T10:00', '2027-02-16T12:00')
  at('2027-02-15T11:00')
  const photo = await upload('/incident-photos', studentB)
  assert.equal(photo.status, 201)
  const before = (await pool.query('SELECT count(*)::int AS count FROM incidents')).rows[0].count
  const denied = await post('/loans/' + loan.id + '/incidents', studentA, {
    description: 'Ảnh thuộc tài khoản B', photoIds: [photo.data.photoId],
  })
  assert.equal(denied.status, 400)
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM incidents')).rows[0].count, before)
  assert.equal((await pool.query('SELECT incident_id FROM inspection_photos WHERE id = $1', [photo.data.photoId])).rows[0].incident_id, null)
  assert.equal((await post('/admin/loans/' + loan.id + '/return', manager, fullReport(lines))).status, 200)
})

test('Báo hỏng từ sinh viên thu hồi giữ chỗ chờ đang có ngay sau khi lưu', async () => {
  const { loan, lines } = await lend(studentA, '2027-02-22T10:00', '2027-02-23T12:00')
  at('2027-02-22T11:00')
  const requestB = await post('/requests', studentB, slot('2027-02-23T14:00', '2027-02-23T16:00'))
  assert.equal(requestB.status, 201)
  await approve(requestB.data.id)
  const queued = await post('/waitlist', studentC, {
    itemModelId: arduinoModel.id, pickupAt: vn('2027-02-23T14:00'), dueAt: vn('2027-02-23T16:00'),
  })
  assert.equal(queued.status, 201, JSON.stringify(queued.data))
  assert.equal((await post('/requests/' + requestB.data.id + '/cancel', studentB)).status, 200)
  const offer = (await pool.query('SELECT * FROM waitlist_offers WHERE entry_id = $1', [queued.data.id])).rows[0]
  assert.equal(offer.status, 'OFFERED')
  const reported = await post('/loans/' + loan.id + '/incidents', studentA, { description: 'Thiết bị gặp sự cố.' })
  assert.equal(reported.status, 201)
  // Query storage directly so this assertion cannot be satisfied by GET /waitlist maintenance.
  assert.equal((await pool.query('SELECT status FROM waitlist_offers WHERE id = $1', [offer.id])).rows[0].status, 'REVOKED')
  assert.equal((await pool.query('SELECT status FROM reservations WHERE id = $1', [offer.reservation_id])).rows[0].status, 'RELEASED')
  assert.equal((await post('/admin/loans/' + loan.id + '/return', manager, fullReport(lines))).status, 200)
  assert.equal((await post('/admin/incidents/' + reported.data.id + '/actions', manager, { action: 'COMPLETE' })).status, 200)
  assert.equal((await post('/waitlist/' + queued.data.id + '/cancel', studentC)).status, 200)
})

test('Nhiều báo hỏng giữ thiết bị ngoài lịch tới khi tất cả đóng, kể cả xử lý đồng thời', async () => {
  const make = () => post('/admin/units/' + a01.id + '/incidents', manager, { description: 'Cần kiểm tra thêm.' })
  const first = await make()
  const second = await make()
  assert.equal(first.status, 201)
  assert.equal(second.status, 201)
  const action = (id, name) => post('/admin/incidents/' + id + '/actions', manager, { action: name })
  assert.equal((await action(first.data.id, 'START_REPAIR')).status, 200)
  const oneDone = await action(second.data.id, 'COMPLETE')
  assert.equal(oneDone.data.maintenanceStatus, 'IN_REPAIR')
  assert.equal((await action(first.data.id, 'COMPLETE')).data.maintenanceStatus, 'READY')
  const third = await make()
  const fourth = await make()
  const completed = await Promise.all([action(third.data.id, 'COMPLETE'), action(fourth.data.id, 'COMPLETE')])
  assert.ok(completed.every(result => result.status === 200), JSON.stringify(completed))
  assert.equal((await request('/admin/units/' + a01.id + '/history', { session: manager })).data.maintenanceStatus, 'READY')
  const fifth = await make()
  const sixth = await make()
  assert.equal((await action(fifth.data.id, 'WRITE_OFF')).status, 400) // reason required
  const off = await post('/admin/incidents/' + fifth.data.id + '/actions', manager, { action: 'WRITE_OFF', notes: 'Không sửa được.' })
  assert.equal(off.data.maintenanceStatus, 'ARCHIVED')
  assert.equal((await action(sixth.data.id, 'COMPLETE')).data.maintenanceStatus, 'ARCHIVED')
})

test('Thống kê tính giờ của lượt giao trước kỳ, nhãn ngày Việt Nam và loại nhu cầu đã phục vụ', async () => {
  const { rows: [student] } = await pool.query("SELECT id FROM users WHERE email = $1", [demoAccounts[1].email])
  const { rows: [requestRow] } = await pool.query(
    `INSERT INTO borrow_requests (student_id, unit_id, pickup_at, due_at, status)
     VALUES ($1, $2, $3, $4, 'RETURNED') RETURNING id`,
    [student.id, a01.id, vn('2027-03-01T10:00'), vn('2027-03-03T12:00')],
  )
  await pool.query(
    `INSERT INTO loans (request_id, unit_id, student_id, checked_out_at, due_at, returned_at, closed_at, outcome)
     VALUES ($1, $2, $3, $4, $5, $6, $6, 'RETURNED')`,
    [requestRow.id, a01.id, student.id, vn('2027-03-01T10:00'), vn('2027-03-03T12:00'), vn('2027-03-02T10:00')],
  )
  for (const [index, status] of ['WAITING', 'OFFERED', 'ACCEPTED', 'CANCELLED', 'DECLINED', 'EXPIRED'].entries()) {
    await pool.query(
      `INSERT INTO waitlist_entries (student_id, item_model_id, pickup_at, due_at, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [student.id, arduinoModel.id, vn('2027-03-04T10:0' + index), vn('2027-03-04T12:00'), status, vn('2027-03-02T09:00')],
    )
  }
  await pool.query(
    `INSERT INTO notifications (user_id, request_id, type, dedupe_key, created_at) VALUES
      ($1, $2, 'REQUEST_UNAVAILABLE', 'metric-unavailable-one', $3),
      ($1, $2, 'REQUEST_UNAVAILABLE', 'metric-unavailable-two', $3)`,
    [student.id, requestRow.id, vn('2027-03-02T09:00')],
  )
  await pool.query(
    `INSERT INTO borrow_requests (student_id, unit_id, pickup_at, due_at, status, decided_at)
     VALUES ($1, $2, $3, $4, 'REJECTED', $5)`,
    [student.id, a01.id, vn('2027-03-04T10:00'), vn('2027-03-04T12:00'), vn('2027-03-02T09:00')],
  )
  at('2027-03-03T12:00')
  const report = await request('/admin/reports/advanced?from=2027-03-02&to=2027-03-02', { session: manager })
  assert.equal(report.status, 200, JSON.stringify(report.data))
  const item = report.data.usageByItem.items.find(row => row.id === arduinoModel.id)
  assert.equal(item.loans, 0)
  assert.equal(item.usageHours, 10)
  assert.deepEqual(report.data.dailyLoans.items, [{ day: '2027-03-02', loans: 0 }])
  assert.equal(report.data.unmetDemand.waitlisted, 6)
  assert.equal(report.data.unmetDemand.waitlistUnserved, 1)
  assert.equal(report.data.unmetDemand.rejected, 1)
  assert.equal(report.data.unmetDemand.cancelledUnavailable, 1)
  assert.equal(report.data.unmetDemand.total, 2)
  assert.equal((await request('/admin/reports/advanced?from=2027-01-01&to=2028-01-02', { session: manager })).status, 400)
})

test('Seed demo chạy lại giữ nguyên cấu hình bộ đang bận và dữ liệu quản lý đã sửa', async () => {
  await seedDemo(pool, password)
  const { rows: [kit] } = await pool.query("SELECT id FROM inventory_units WHERE code = 'K01'")
  assert.ok(kit)
  const { rows: [model] } = await pool.query("SELECT id FROM item_models WHERE name = 'Bộ thực hành IoT'")
  await pool.query('UPDATE item_models SET guide = $2 WHERE id = $1', [model.id, 'Hướng dẫn đã chỉnh bởi quản lý.'])
  const before = (await pool.query('SELECT * FROM kit_components WHERE kit_unit_id = $1 ORDER BY component_unit_id', [kit.id])).rows
  await pool.query(
    `INSERT INTO reservations (unit_id, slot, status) VALUES ($1, tstzrange($2, $3, '[)'), 'HELD')`,
    [kit.id, vn('2027-04-01T10:00'), vn('2027-04-01T12:00')],
  )
  await seedDemo(pool, password)
  assert.deepEqual((await pool.query('SELECT * FROM kit_components WHERE kit_unit_id = $1 ORDER BY component_unit_id', [kit.id])).rows, before)
  assert.equal((await pool.query('SELECT guide FROM item_models WHERE id = $1', [model.id])).rows[0].guide, 'Hướng dẫn đã chỉnh bởi quản lý.')
  assert.equal((await pool.query("SELECT count(*)::int AS count FROM users WHERE email = 'sinhvien.c@campusshare.test'")).rows[0].count, 1)
})


test('Migration 007 chạy trên schema đã có bổ sung giữ nguyên dữ liệu hiện hữu', async () => {
  const counts = async () => (await pool.query(`SELECT
    (SELECT count(*)::int FROM incidents) AS incidents,
    (SELECT count(*)::int FROM repair_events) AS repairs,
    (SELECT count(*)::int FROM loans) AS loans,
    (SELECT count(*)::int FROM reservations) AS reservations,
    (SELECT count(*)::int FROM kit_components) AS components`)).rows[0]
  const before = await counts()
  await pool.query(await readFile(new URL('../migrations/007_repairs_kits_tags.sql', import.meta.url), 'utf8'))
  assert.deepEqual(await counts(), before)
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM borrow_policies')).rows[0].count, 1)
})

test('Seed bộ mới trì hoãn gắn thành phần đang có lịch và chỉ thêm khi lịch đã nhả', async t => {
  const isolated = await harness(t)
  await seedDemo(isolated.pool, password)
  const { rows: [kit] } = await isolated.pool.query("SELECT id FROM inventory_units WHERE code = 'K01'")
  await isolated.pool.query('DELETE FROM kit_components WHERE kit_unit_id = $1', [kit.id])
  await isolated.pool.query('DELETE FROM inventory_units WHERE id = $1', [kit.id])
  await isolated.pool.query(
    `INSERT INTO reservations (unit_id, slot, status)
     SELECT id, tstzrange($1, $2, '[)'), 'HELD' FROM inventory_units WHERE code = 'S01'`,
    [vn('2027-04-01T10:00'), vn('2027-04-01T12:00')],
  )
  await seedDemo(isolated.pool, password)
  assert.equal((await isolated.pool.query("SELECT count(*)::int AS count FROM inventory_units WHERE code = 'K01'")).rows[0].count, 0)
  assert.equal((await isolated.pool.query("SELECT count(*)::int AS count FROM reservations WHERE status = 'HELD'")).rows[0].count, 1)
  await isolated.pool.query("UPDATE reservations SET status = 'RELEASED'")
  await seedDemo(isolated.pool, password)
  assert.equal((await isolated.pool.query('SELECT count(*)::int AS count FROM kit_components')).rows[0].count, 2)
})
