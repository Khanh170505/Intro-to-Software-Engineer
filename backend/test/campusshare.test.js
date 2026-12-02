import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { after, before, test } from 'node:test'
import { createApp } from '../src/app.js'
import { createPool } from '../src/db/db.js'
import { migrate } from '../src/db/migrate.js'
import { demoAccounts, seed } from '../src/db/seed.js'
import { runLoanMaintenance } from '../src/loans/loan-maintenance.js'
import { lateFeeVnd } from '../src/loans/loan-policy.js'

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
let student
let model
let arduino
let now = Date.parse('2026-12-07T08:30:00+07:00')

async function request(path, { session, method = 'GET', body, csrf = true, originHeader, prefix = '/api/v1' } = {}) {
  const headers = {}
  if (session) {
    headers.Cookie = session.cookie
    if (csrf) headers['X-CSRF-Token'] = session.csrfToken
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (originHeader) headers.Origin = originHeader
  const response = await fetch(origin + prefix + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, headers: response.headers, data: response.status === 204 ? null : await response.json() }
}

async function login(email) {
  const result = await request('/auth/login', { method: 'POST', body: { email, password }, originHeader: origin })
  assert.equal(result.status, 200)
  assert.match(result.headers.get('set-cookie'), /HttpOnly/)
  assert.match(result.headers.get('set-cookie'), /SameSite=Lax/)
  return { cookie: result.headers.get('set-cookie').split(';')[0], ...result.data }
}

before(async () => {
  await adminPool.query('CREATE SCHEMA ' + schema)
  const applied = await migrate(pool)
  assert.ok(['001_core.sql', '002_borrowing.sql', '003_loans.sql'].every(file => applied.includes(file)))
  assert.deepEqual(await migrate(pool), [])
  const passwords = { MANAGER: password, STUDENT: password }
  await seed(pool, passwords)
  await seed(pool, passwords)
  server = createApp(pool, { clock: () => now }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
  manager = await login(demoAccounts[0].email)
  student = await login(demoAccounts[1].email)
  const catalog = await request('/items', { session: student })
  assert.equal(catalog.status, 200)
  model = catalog.data.items[0]
  const detail = await request('/items/' + model.id, { session: student })
  arduino = detail.data.units[0]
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

test('migration lặp và seed lặp giữ đúng tài khoản, A01 và phụ kiện', async () => {
  const { rows: [counts] } = await pool.query(`SELECT (SELECT count(*)::int FROM users) AS users,
    (SELECT count(*)::int FROM inventory_units WHERE code = 'A01') AS units,
    (SELECT count(*)::int FROM unit_accessories) AS accessories`)
  assert.deepEqual(counts, { users: 3, units: 1, accessories: 3 })
  assert.equal(arduino.code, 'A01')
  assert.deepEqual(arduino.accessories.map(entry => entry.name), ['Bo mạch Arduino', 'Cáp USB', 'Cảm biến'])
})

test('Phiên đăng nhập, cookie và từ chối xác thực sai', async () => {
  const me = await request('/auth/me', { session: student })
  assert.equal(me.status, 200)
  assert.equal(me.data.role, 'STUDENT')
  assert.equal(me.data.displayName, 'Sinh viên A')
  assert.equal((await request('/auth/me')).status, 401)
  const wrong = await request('/auth/login', {
    method: 'POST', body: { email: demoAccounts[1].email, password: 'wrong' },
  })
  assert.equal(wrong.status, 401)
  assert.equal(wrong.data.error.code, 'INVALID_CREDENTIALS')
})

test('Tra cứu theo tên, mã, loại, tình trạng và phân trang', async () => {
  const category = (await request('/categories', { session: student })).data.items[0]
  assert.equal(category.name, 'Điện tử')
  for (const query of ['q=A01', 'q=' + encodeURIComponent(model.name), 'categoryId=' + category.id, 'condition=GOOD']) {
    const { status, data } = await request('/items?' + query, { session: student })
    assert.equal(status, 200)
    assert.equal(data.items[0].id, model.id)
    assert.equal(data.total, 1)
  }
  const page = await request('/items?page=2&pageSize=1', { session: student })
  assert.deepEqual(page.data, { items: [], total: 1, page: 2, pageSize: 1 })
  assert.equal((await request('/items/999999', { session: student })).status, 404)
  assert.equal((await request('/health')).status, 200)
})

test('Phân quyền API trước khi ghi, kèm kiểm tra CSRF và Origin', async () => {
  const path = '/admin/units/' + arduino.id
  const body = { maintenanceStatus: 'ARCHIVED' }
  assert.equal((await request(path, { method: 'PATCH', body })).status, 401)
  const denied = await request(path, { session: student, method: 'PATCH', body })
  assert.equal(denied.status, 403)
  assert.equal(denied.data.error.code, 'FORBIDDEN')
  const csrf = await request(path, { session: manager, method: 'PATCH', body, csrf: false })
  assert.equal(csrf.data.error.code, 'INVALID_CSRF_TOKEN')
  const crossSite = await request(path, { session: manager, method: 'PATCH', body, originHeader: 'https://other.example' })
  assert.equal(crossSite.data.error.code, 'INVALID_ORIGIN')
  const detail = await request('/items/' + model.id, { session: student })
  assert.equal(detail.data.units[0].maintenanceStatus, 'READY')
})

test('Quản lý tạo mẫu, thêm đơn vị, sửa phụ kiện và chặn trùng mã', async () => {
  const addedModel = await request('/admin/items', {
    session: manager, method: 'POST', body: { name: 'Bộ đo thử', categoryId: model.categoryId, guide: 'Dùng tại quầy.' },
  })
  assert.equal(addedModel.status, 201)
  const units = '/admin/items/' + addedModel.data.id + '/units'
  const input = { code: 'W2-01', accessories: [{ name: 'Dây đo', expectedQuantity: 1 }] }
  const added = await request(units, { session: manager, method: 'POST', body: input })
  assert.equal(added.status, 201)
  const duplicate = await request(units, { session: manager, method: 'POST', body: { ...input, code: 'w2-01' } })
  assert.equal(duplicate.status, 409)
  const invalid = await request('/admin/units/' + added.data.id, {
    session: manager, method: 'PATCH', body: { condition: 'DAMAGED', accessories: [{ name: 'Dây đo', expectedQuantity: -1 }] },
  })
  assert.equal(invalid.status, 400)
  const beforeUpdate = await request('/items/' + addedModel.data.id, { session: student })
  assert.equal(beforeUpdate.data.units[0].condition, 'GOOD')
  const updated = await request('/admin/units/' + added.data.id, {
    session: manager, method: 'PATCH', body: { maintenanceStatus: 'NEEDS_INSPECTION', accessories: [{ name: 'Dây đo', expectedQuantity: 2 }] },
  })
  assert.equal(updated.status, 200)
  assert.equal(updated.data.accessories[0].id, added.data.accessories[0].id)
  const detail = await request('/items/' + addedModel.data.id, { session: student })
  assert.equal(detail.data.units[0].maintenanceStatus, 'NEEDS_INSPECTION')
  assert.equal(detail.data.units[0].accessories[0].expectedQuantity, 2)
})

test('Đăng xuất hủy phiên phía máy chủ', async () => {
  const account = await login(demoAccounts[2].email)
  const logout = await request('/auth/logout', { session: account, method: 'POST', body: {} })
  assert.equal(logout.status, 204)
  assert.equal((await request('/auth/me', { session: account })).status, 401)
})

const arduinoSlot = {
  unitId: 'A01',
  pickupAt: '2026-12-07T13:00:00+07:00',
  dueAt: '2026-12-07T16:00:00+07:00',
}

function availability(slot, session = student) {
  return request('/items/' + model.id + '/availability?' + new URLSearchParams({
    pickupAt: slot.pickupAt, dueAt: slot.dueAt,
  }), { session })
}

function submit(slot, session = student) {
  return request('/requests', { method: 'POST', session, body: slot })
}

function decide(id, action = 'approve', body = {}, session = manager) {
  return request('/admin/requests/' + id + '/' + action, { method: 'POST', session, body })
}

function cancel(id, session = student) {
  return request('/requests/' + id + '/cancel', { method: 'POST', session, body: {} })
}

test('Lịch dùng giờ Việt Nam, từ chối cuối tuần, ngày không hợp lệ và quá 72 giờ', async () => {
  assert.equal((await availability(arduinoSlot)).data.units[0].status, 'AVAILABLE')
  for (const slot of [
    { ...arduinoSlot, pickupAt: '2026-12-07T01:59:00Z' },
    { ...arduinoSlot, dueAt: '2026-12-07T18:00:00.001+07:00' },
    { ...arduinoSlot, pickupAt: '2026-12-12T13:00:00+07:00', dueAt: '2026-12-12T16:00:00+07:00' },
    { ...arduinoSlot, dueAt: '2026-12-10T13:01:00+07:00' },
    { ...arduinoSlot, dueAt: '2026-12-07T19:00:00' },
    { ...arduinoSlot, pickupAt: '2027-02-30T13:00:00+07:00', dueAt: '2027-03-03T13:00:00+07:00' },
  ]) {
    assert.equal((await availability(slot)).status, 400)
  }
  assert.equal((await availability({ ...arduinoSlot, dueAt: '2026-12-10T13:00:00+07:00' })).status, 200)
  assert.equal((await submit(arduinoSlot, manager)).status, 403)
})

test('Hai lượt duyệt đồng thời chỉ giữ một chỗ và hủy sẽ giải phóng lịch', async () => {
  const another = await login(demoAccounts[2].email)
  const [first, second] = await Promise.all([submit(arduinoSlot), submit(arduinoSlot, another)])
  assert.deepEqual([first.status, second.status], [201, 201])
  assert.equal(first.data.status, 'PENDING')
  assert.equal(second.data.status, 'PENDING')
  assert.equal((await availability(arduinoSlot)).data.units[0].status, 'AVAILABLE')
  const duplicate = await submit(arduinoSlot)
  assert.equal(duplicate.status, 409)
  assert.equal(duplicate.data.error.code, 'DUPLICATE_REQUEST')
  assert.equal((await decide(first.data.id, 'approve', {}, student)).status, 403)
  assert.equal((await cancel(first.data.id, another)).status, 404)
  assert.equal((await request('/admin/requests', { session: student })).status, 403)
  const adminList = await request('/admin/requests?status=PENDING', { session: manager })
  assert.deepEqual(adminList.data.items.map(row => row.studentName).sort(), ['Sinh viên A', 'Sinh viên B'])

  const decisions = await Promise.all([decide(first.data.id), decide(second.data.id)])
  assert.deepEqual(decisions.map(value => value.status).sort(), [200, 409])
  const winningIndex = decisions.findIndex(value => value.status === 200)
  const owner = [student, another][winningIndex]
  const loser = [another, student][winningIndex]
  const approved = decisions[winningIndex].data
  assert.equal(decisions[1 - winningIndex].data.error.code, 'SCHEDULE_CONFLICT')
  assert.equal((await availability(arduinoSlot)).data.units[0].status, 'RESERVED')
  assert.equal((await availability({ ...arduinoSlot, pickupAt: arduinoSlot.dueAt,
    dueAt: '2026-12-07T17:00:00+07:00' })).data.units[0].status, 'AVAILABLE')

  const { rows: [counts] } = await pool.query("SELECT count(*)::int FROM reservations WHERE status = 'CONFIRMED'")
  assert.equal(counts.count, 1)
  const own = await request('/requests/me', { session: owner })
  assert.deepEqual(own.data.items.map(row => row.id), [approved.id])
  const messages = await request('/notifications', { session: owner })
  assert.equal(messages.data.items[0].type, 'REQUEST_APPROVED')
  assert.equal(messages.data.items[0].pickupLocation, 'Quầy kho CLB')
  assert.equal((await request('/notifications', { session: loser })).data.items.length, 0)
  assert.equal((await cancel(approved.id, owner)).data.status, 'CANCELLED')
  assert.equal((await availability(arduinoSlot)).data.units[0].status, 'AVAILABLE')
  const waiting = [second, first][winningIndex].data.id
  const rejected = await decide(waiting, 'reject', { reason: 'Cần chọn khoảng giờ khác.' })
  assert.equal(rejected.data.decisionReason, 'Cần chọn khoảng giờ khác.')
  assert.equal((await request('/notifications', { session: loser })).data.items[0].type, 'REQUEST_REJECTED')
})

test('Giữ tối đa hai đơn, giải phóng khi quá giờ tới lấy và từ chối duyệt quá giờ', async () => {
  const slot = (pickupAt, dueAt) => ({ unitId: arduino.id, pickupAt, dueAt })
  const first = await submit(slot('2026-12-08T13:00:00+07:00', '2026-12-08T15:00:00+07:00'))
  const second = await submit(slot('2026-12-08T15:00:00+07:00', '2026-12-08T16:00:00+07:00'))
  const third = await submit(slot('2026-12-08T16:00:00+07:00', '2026-12-08T17:00:00+07:00'))
  assert.deepEqual([first.status, second.status, third.status], [201, 201, 201])
  assert.equal((await decide(first.data.id)).data.pickupDeadline, '2026-12-08T06:30:00.000Z')
  assert.equal((await decide(second.data.id)).status, 200)
  assert.equal((await decide(third.data.id)).data.error.code, 'BORROW_LIMIT')
  const originalClock = now
  try {
    now = Date.parse('2026-12-08T13:30:00+07:00')
    assert.equal((await availability(slot('2026-12-08T13:31:00+07:00', '2026-12-08T15:00:00+07:00'))).data.units[0].status, 'AVAILABLE')
    const own = await request('/requests/me', { session: student })
    assert.equal(own.data.items.find(row => row.id === first.data.id).status, 'EXPIRED')
    assert.equal((await decide(third.data.id)).status, 200)
    const past = await submit(slot('2026-12-08T17:30:00+07:00', '2026-12-08T18:00:00+07:00'))
    now = Date.parse('2026-12-08T17:45:00+07:00')
    assert.equal((await decide(past.data.id)).data.error.code, 'PICKUP_PASSED')
  } finally {
    now = originalClock
  }
})

function setTime(input) {
  now = Date.parse(input + ':00+07:00')
}
function loanSlot(day, from = '13:00', to = '16:00', unitId = arduino.id) {
  return { unitId, pickupAt: '2026-12-' + day + 'T' + from + ':00+07:00', dueAt: '2026-12-' + day + 'T' + to + ':00+07:00' }
}
function inspection(checklist, options = {}) {
  return {
    condition: 'GOOD', lines: checklist.map(line => ({
      accessoryId: line.accessoryId, actualQuantity: line.expectedQuantity, damaged: false,
    })), photoIds: [], notes: '', ...options,
  }
}
async function newLoan(day, owner = student) {
  setTime('2026-12-' + day + 'T10:00')
  const created = await submit(loanSlot(day), owner)
  assert.equal(created.status, 201)
  const id = created.data.id
  assert.equal((await decide(id)).status, 200)
  const path = '/admin/requests/' + id + '/checkout'
  const context = await request(path, { session: manager })
  assert.equal(context.status, 200)
  return { id, path, lines: context.data.lines }
}
async function openLoan(day, owner = student) {
  const created = await newLoan(day, owner)
  setTime('2026-12-' + day + 'T13:00')
  const result = await request(created.path, { session: manager, method: 'POST', body: inspection(created.lines) })
  assert.equal(result.status, 201)
  return { ...created, loan: result.data }
}
const photoPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCnsAAAAASUVORK5CYII=', 'base64',
)
async function uploadPhoto(bytes, mediaType, session = manager) {
  const form = new FormData()
  form.append('file', new Blob([bytes], { type: mediaType }), 'evidence.png')
  const response = await fetch(origin + '/api/v1/admin/inspection-photos', {
    method: 'POST', headers: { Cookie: session.cookie, 'X-CSRF-Token': session.csrfToken }, body: form,
  })
  return { status: response.status, data: await response.json() }
}
function readPhoto(id, user) {
  return fetch(origin + '/api/v1/inspection-photos/' + id, { headers: { Cookie: user.cookie } })
}

test('Giao và trả đủ qua PostgreSQL, chống giao hoặc trả lặp và giải phóng lịch', async () => {
  const opened = await newLoan('09')
  const report = inspection(opened.lines)
  const post = (session, body = report) => request(opened.path, { session, method: 'POST', body })
  assert.equal((await post(student)).status, 403)
  assert.equal((await post(manager)).data.error.code, 'PICKUP_WINDOW')
  setTime('2026-12-09T13:00')
  assert.equal((await post(manager, { ...report, suspectedFault: true })).status, 400)
  assert.equal((await post(manager, { ...report, lines: [] })).status, 400)
  const sent = await Promise.all([post(manager), post(manager)])
  assert.deepEqual(sent.map(item => item.status).sort(), [201, 409])
  const loan = sent.find(item => item.status === 201).data
  assert.equal(loan.inspections[0].kind, 'CHECKOUT')
  assert.equal(loan.status, 'DUE_SOON')
  assert.equal((await request('/requests/me', { session: student })).data.items.find(row => row.id === opened.id).status, 'CHECKED_OUT')
  assert.equal((await cancel(opened.id)).status, 409)
  const returnPath = '/admin/loans/' + loan.id + '/return'
  setTime('2026-12-09T14:00')
  const returned = await request(returnPath, { session: manager, method: 'POST', body: report })
  assert.equal(returned.status, 200)
  assert.equal(returned.data.unitStatus, 'READY')
  assert.equal(returned.data.outcome, 'RETURNED')
  assert.equal(returned.data.penalty, null)
  assert.equal(returned.data.inspections.length, 2)
  assert.equal((await request(returnPath, { session: manager, method: 'POST', body: report })).status, 409)
  assert.equal((await availability(loanSlot('09', '14:10', '15:00'))).data.units[0].status, 'AVAILABLE')
})

test('Nhắc hạn không trùng, ảnh trả thiếu riêng tư và phạt được ghi nhận', async () => {
  const other = await login(demoAccounts[2].email)
  const { id, loan, lines } = await openLoan('10')
  assert.equal(await runLoanMaintenance(pool, now), 1)
  assert.equal(await runLoanMaintenance(pool, now), 0)
  setTime('2026-12-10T16:31')
  assert.equal(await runLoanMaintenance(pool, now), 1)
  assert.equal(await runLoanMaintenance(pool, now), 0)
  const { data: notices } = await request('/notifications', { session: student })
  const kinds = notices.items.filter(note => note.requestId === id).map(note => note.type)
  assert.equal(kinds.filter(kind => kind === 'LOAN_OVERDUE').length, 1)
  assert.equal(kinds.filter(kind => kind === 'LOAN_DUE_SOON').length, 1)
  assert.equal((await request('/admin/reports/overdue', { session: manager })).data.items[0].id, loan.id)
  assert.equal((await request('/loans/me', { session: other })).data.items.some(row => row.id === loan.id), false)
  assert.equal((await submit(loanSlot('11'))).data.error.code, 'ACCOUNT_OVERDUE')
  assert.equal((await availability(loanSlot('11'), other)).data.units[0].status, 'UNAVAILABLE')
  assert.equal((await uploadPhoto(photoPng, 'image/png', other)).status, 403)
  assert.equal((await uploadPhoto(Buffer.from('<svg></svg>'), 'image/png')).status, 415)
  assert.equal((await uploadPhoto(Buffer.alloc(5 * 1024 * 1024 + 1), 'image/png')).status, 413)
  const photo = await uploadPhoto(photoPng, 'image/png')
  assert.equal(photo.status, 201)
  const photoId = photo.data.photoId
  assert.equal((await readPhoto(photoId, student)).status, 404)

  // The return report must use the saved checkout snapshot even if the catalog was edited in the meantime.
  const inventory = '/admin/units/' + arduino.id
  const modified = await request(inventory, { session: manager, method: 'PATCH',
    body: { accessories: [{ name: 'Phụ kiện thay đổi trong danh mục', expectedQuantity: 1 }] } })
  assert.equal(modified.status, 200)
  const incomplete = inspection(lines)
  incomplete.lines.find(line => line.accessoryId === lines.find(line => line.name === 'Cáp USB').accessoryId).actualQuantity = 0
  const path = '/admin/loans/' + loan.id
  const record = body => request(path + '/return', { session: manager, method: 'POST', body })
  assert.equal((await record(incomplete)).status, 400)
  assert.equal((await record({ ...incomplete, photoIds: [photoId + 100] })).status, 400)
  assert.equal((await request('/loans/me', { session: student })).data.items[0].status, 'OVERDUE')
  const returned = await record({ ...incomplete, photoIds: [photoId] })
  assert.equal(returned.status, 200)
  assert.equal(returned.data.unitStatus, 'NEEDS_INSPECTION')
  assert.equal(returned.data.penalty.lateAmountVnd, 5000)
  assert.equal(returned.data.penalty.replacementRequired, true)
  assert.equal(returned.data.inspections[1].lines.find(line => line.name === 'Cáp USB').actualQuantity, 0)
  const allowed = await readPhoto(photoId, student)
  assert.equal(allowed.status, 200)
  assert.equal(allowed.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await allowed.arrayBuffer()), photoPng)
  assert.equal((await readPhoto(photoId, other)).status, 404)
  assert.equal((await request(path + '/penalty/collect', { session: manager, method: 'POST', body: {} })).status, 409)
  const charge = await request(path + '/penalty', { session: manager, method: 'POST',
    body: { replacementAmountVnd: 20000, basis: 'Báo giá cáp USB để đối chiếu.' } })
  assert.equal(charge.status, 200)
  assert.equal(charge.data.penalty.replacementAmountVnd, 20000)
  const collected = await request(path + '/penalty/collect', { session: manager, method: 'POST', body: {} })
  assert.equal(collected.status, 200)
  assert.equal(collected.data.penalty.collectedBy, 'Quản lý kho')
  assert.equal((await request(path + '/penalty/collect', { session: manager, method: 'POST', body: {} })).status, 409)
  assert.equal((await availability(loanSlot('11'))).data.units[0].status, 'UNAVAILABLE')
  assert.equal((await request(inventory, { session: manager, method: 'PATCH', body: {
    maintenanceStatus: 'READY', condition: 'GOOD',
    accessories: [{ name: 'Bo mạch Arduino', expectedQuantity: 1 }, { name: 'Cáp USB', expectedQuantity: 1 }, { name: 'Cảm biến', expectedQuantity: 1 }],
  } })).status, 200)
})

test('Mất cả bộ cần mô tả, giữ trạng thái không khả dụng và chỉ ghi giá thay thế', async () => {
  const { loan } = await openLoan('11')
  setTime('2026-12-11T17:00')
  const path = '/admin/loans/' + loan.id + '/return'
  assert.equal((await request(path, { session: manager, method: 'POST',
    body: { condition: 'LOST', lines: [] } })).status, 400)
  const reported = await request(path, { session: manager, method: 'POST',
    body: { condition: 'LOST', lines: [], notes: 'Sinh viên xác nhận mất cả bộ tại quầy.' } })
  assert.equal(reported.status, 200)
  assert.equal(reported.data.outcome, 'LOST')
  assert.equal(reported.data.returnedAt, null)
  assert.equal(reported.data.penalty.lateAmountVnd, 0)
  assert.equal(reported.data.penalty.replacementRequired, true)
  assert.equal((await request('/admin/units/' + arduino.id, { session: manager, method: 'PATCH',
    body: { maintenanceStatus: 'READY', condition: 'GOOD' } })).status, 200)
  const summary = await request('/admin/dashboard', { session: manager })
  assert.equal(summary.data.summary.open, 0)
  assert.equal(summary.data.summary.lost, 1)
})

test('Đến muộn lập hồ sơ mới; kho không sẵn thì thay bộ hoặc hủy kèm thông báo', async () => {
  setTime('2026-12-14T10:00')
  const made = await submit(loanSlot('14'))
  await decide(made.data.id)
  setTime('2026-12-14T13:31')
  const rebooked = await decide(made.data.id, 'rebook', { dueAt: '2026-12-14T16:00:00+07:00' })
  assert.equal(rebooked.status, 201)
  assert.equal(rebooked.data.replacesRequestId, made.data.id)
  assert.equal(rebooked.data.status, 'APPROVED')
  assert.equal((await request('/requests/me', { session: student })).data.items.find(row => row.id === made.data.id).status, 'CANCELLED')
  const replacement = await request('/admin/items/' + model.id + '/units', { session: manager, method: 'POST', body: { code: 'A02' } })
  assert.equal(replacement.status, 201)
  async function setStatus(id, maintenanceStatus) {
    return request('/admin/units/' + id, { session: manager, method: 'PATCH', body: { maintenanceStatus } })
  }
  await setStatus(arduino.id, 'NEEDS_INSPECTION')
  const replaced = await decide(rebooked.data.id, 'resolve-unavailable')
  assert.equal(replaced.data.unitCode, 'A02')
  await setStatus(replacement.data.id, 'IN_REPAIR')
  const cancelled = await decide(replaced.data.id, 'resolve-unavailable')
  assert.equal(cancelled.data.status, 'CANCELLED')
  assert.match(cancelled.data.decisionReason, /không có bộ thay thế/)
})

test('Phạt chậm đúng ngưỡng 30 phút và tối đa 30.000 đồng', () => {
  const due = Date.parse('2026-12-09T16:00:00+07:00')
  const minute = 60 * 1000
  assert.equal(lateFeeVnd(due, due + 30 * minute, false), 0)
  assert.equal(lateFeeVnd(due, due + 31 * minute, false), 5000)
  assert.equal(lateFeeVnd(due, due + (30 + 24 * 60) * minute, false), 5000)
  assert.equal(lateFeeVnd(due, due + (31 + 24 * 60) * minute, false), 10000)
  assert.equal(lateFeeVnd(due, due + 7 * 24 * 60 * minute, false), 30000)
})

test('Cổng sinh viên và admin áp đúng vai trò và cô lập phiên trên cùng hostname', async () => {
  const studentPrefix = '/student-api/v1'
  const adminPrefix = '/admin-api/v1'
  const signIn = (prefix, email) => request('/auth/login', {
    prefix, method: 'POST', originHeader: origin, body: { email, password },
  })

  const wrongPortal = await signIn(adminPrefix, demoAccounts[1].email)
  assert.equal(wrongPortal.status, 403)
  assert.equal(wrongPortal.headers.get('set-cookie'), null)
  assert.equal((await signIn(studentPrefix, demoAccounts[0].email)).status, 403)

  const studentLogin = await signIn(studentPrefix, demoAccounts[1].email)
  const adminLogin = await signIn(adminPrefix, demoAccounts[0].email)
  assert.equal(studentLogin.status, 200)
  assert.equal(adminLogin.status, 200)
  assert.match(studentLogin.headers.get('set-cookie'), /^campusshare_student_session=.+; Path=\/student-api\/v1;/)
  assert.match(adminLogin.headers.get('set-cookie'), /^campusshare_admin_session=.+; Path=\/admin-api\/v1;/)

  const sessions = {
    student: { ...studentLogin.data, cookie: studentLogin.headers.get('set-cookie').split(';')[0] },
    admin: { ...adminLogin.data, cookie: adminLogin.headers.get('set-cookie').split(';')[0] },
  }
  const who = (prefix, session) => request('/auth/me', { prefix, session })
  assert.equal((await who(studentPrefix, sessions.student)).data.role, 'STUDENT')
  assert.equal((await who(adminPrefix, sessions.admin)).data.role, 'MANAGER')
  assert.equal((await who(adminPrefix, sessions.student)).status, 401)
  assert.equal((await who(studentPrefix, sessions.admin)).status, 401)
  const swapped = { cookie: sessions.student.cookie.replace('campusshare_student_', 'campusshare_admin_') }
  assert.equal((await who(adminPrefix, swapped)).status, 403)
  assert.equal((await request('/admin/requests', { prefix: studentPrefix, session: sessions.student })).status, 403)

  assert.equal((await request('/auth/logout', { prefix: adminPrefix, session: sessions.admin, method: 'POST', body: {} })).status, 204)
  assert.equal((await who(adminPrefix, sessions.admin)).status, 401)
  assert.equal((await who(studentPrefix, sessions.student)).status, 200)
  assert.equal((await who('/api/v1', student)).status, 200)
})
