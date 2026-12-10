// Kiểm thử các hạng mục tuần 5–8: danh sách chờ, gia hạn, quy định, QR, báo hỏng, mượn theo bộ,
// gợi ý theo nhu cầu và thống kê nâng cao. Mỗi file kiểm thử dùng schema PostgreSQL riêng.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { after, before, test } from 'node:test'
import { createApp } from '../src/app.js'
import { hashPassword } from '../src/auth/password.js'
import { createPool } from '../src/db/db.js'
import { migrate } from '../src/db/migrate.js'
import { demoAccounts, seed } from '../src/db/seed.js'
import { runLoanMaintenance } from '../src/loans/loan-maintenance.js'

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
const iso = value => new Date(value).toISOString()

async function request(path, { session, method = 'GET', body, raw = false } = {}) {
  const headers = {}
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
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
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
async function waitlist(session) {
  const result = await request('/waitlist/me', { session })
  assert.equal(result.status, 200)
  return result.data.items
}
async function notices(session) {
  return (await request('/notifications', { session })).data.items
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
    method: 'POST', headers: { Cookie: session.cookie, 'X-CSRF-Token': session.csrfToken }, body: form,
  })
  return { status: response.status, data: await response.json() }
}

before(async () => {
  await adminPool.query('CREATE SCHEMA ' + schema)
  const applied = await migrate(pool)
  assert.ok(['004_waitlist_policy.sql', '005_repairs_kits_tags.sql'].every(file => applied.includes(file)))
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

test('Kịch bản nghiệm thu A01: B hết hạn phản hồi thì chuyển lượt cho C, C nhận và được duyệt', async () => {
  // A mượn A01 từ thứ Hai đến thứ Tư 17:00.
  const { loan, lines } = await lend(studentA, '2026-12-14T10:00', '2026-12-16T17:00')
  at('2026-12-14T11:00')
  // Còn đơn vị trống thì phải gửi yêu cầu trực tiếp, không đăng ký chờ.
  const tooEarly = await post('/waitlist', studentB, { itemId: arduinoModel.id, pickupAt: vn('2026-12-17T10:00'), dueAt: vn('2026-12-17T12:00') })
  assert.equal(tooEarly.data.error.code, 'UNITS_AVAILABLE')
  assert.equal((await availability(arduinoModel.id, '2026-12-16T16:00', '2026-12-16T18:00', studentB)).data.units[0].status, 'RESERVED')
  const b = await post('/waitlist', studentB, { itemId: arduinoModel.id, pickupAt: vn('2026-12-16T16:00'), dueAt: vn('2026-12-16T18:00') })
  assert.equal(b.status, 201, JSON.stringify(b.data))
  assert.equal(b.data.status, 'ACTIVE')
  assert.equal(b.data.position, 1)
  const duplicate = await post('/waitlist', studentB, { itemId: arduinoModel.id, pickupAt: vn('2026-12-16T16:00'), dueAt: vn('2026-12-16T18:00') })
  assert.equal(duplicate.status, 409)
  at('2026-12-14T11:05')
  const c = await post('/waitlist', studentC, { itemId: arduinoModel.id, pickupAt: vn('2026-12-16T16:30'), dueAt: vn('2026-12-16T18:00') })
  assert.equal(c.status, 201)
  assert.equal(c.data.position, 2)
  assert.equal((await availability(arduinoModel.id, '2026-12-16T16:00', '2026-12-16T18:00', studentB)).data.waitlistEntryId, b.data.id)
  assert.equal((await post('/waitlist/offers/1/respond', studentB, { accept: true })).status, 404)

  // A trả sớm thứ Ba 15:00, đủ phụ kiện. B nhận lời mời, hạn phản hồi thứ Ba 16:00.
  at('2026-12-15T15:00')
  const returned = await post('/admin/loans/' + loan.id + '/return', manager, fullReport(lines))
  assert.equal(returned.status, 200)
  const [bEntry] = await waitlist(studentB)
  assert.equal(bEntry.status, 'OFFERED')
  assert.equal(iso(bEntry.offer.respondBy), vn('2026-12-15T16:00'))
  assert.equal(bEntry.offer.unitCode, 'A01')
  assert.equal(bEntry.offer.shifted, false)
  assert.equal((await notices(studentB))[0].type, 'WAITLIST_OFFERED')
  assert.equal((await waitlist(studentC))[0].status, 'ACTIVE')
  assert.equal((await waitlist(studentC))[0].position, 1)
  // Lời mời giữ chỗ tạm nên người khác không đặt được A01 trong khoảng đó.
  assert.equal((await post('/requests', studentA, slot('2026-12-16T16:00', '2026-12-16T17:00'))).data.error.code, 'SCHEDULE_CONFLICT')
  assert.equal((await post('/waitlist/offers/' + bEntry.offer.id + '/respond', studentC, { accept: true })).status, 404)

  // B không phản hồi trước 16:00 thứ Ba: hệ thống thu hồi giữ chỗ và mời C (phản hồi trước 16:30 thứ Ba).
  at('2026-12-15T16:00')
  assert.equal(await runLoanMaintenance(pool, now), 0)
  assert.equal((await waitlist(studentB))[0].status, 'EXPIRED')
  assert.equal((await notices(studentB))[0].type, 'WAITLIST_OFFER_EXPIRED')
  const late = await post('/waitlist/offers/' + bEntry.offer.id + '/respond', studentB, { accept: true })
  assert.equal(late.data.error.code, 'OFFER_CLOSED')
  const [cEntry] = await waitlist(studentC)
  assert.equal(cEntry.status, 'OFFERED')
  assert.equal(iso(cEntry.offer.respondBy), vn('2026-12-15T16:30'))

  // C chấp nhận đúng hạn: tạo đơn Chờ duyệt gắn với giữ chỗ. Quản lý duyệt, khung đến lấy 60 phút.
  at('2026-12-15T16:20')
  const accepted = await post('/waitlist/offers/' + cEntry.offer.id + '/respond', studentC, { accept: true })
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data))
  assert.equal(accepted.data.request.status, 'PENDING')
  assert.equal(accepted.data.request.waitlistOfferId, cEntry.offer.id)
  assert.equal((await waitlist(studentC))[0].status, 'FULFILLED')
  const approved = await approve(accepted.data.request.id)
  assert.equal(approved.status, 'APPROVED')
  assert.equal(approved.pickupDeadline, vn('2026-12-16T17:30'))
  const { rows } = await pool.query("SELECT count(*)::int AS count FROM reservations WHERE unit_id = $1 AND status IN ('CONFIRMED', 'HELD')", [a01.id])
  assert.equal(rows[0].count, 1)
  // Chạy lại tác vụ không sinh lời mời hoặc thông báo trùng.
  await runLoanMaintenance(pool, now)
  const offers = (await notices(studentC)).filter(item => item.type === 'WAITLIST_OFFERED')
  assert.equal(offers.length, 1)
  assert.equal((await post('/requests/' + accepted.data.request.id + '/cancel', studentC)).data.status, 'CANCELLED')
})

test('Trả thiếu cáp đưa A01 sang Cần kiểm tra; hàng chờ chỉ tiếp tục khi quản lý xác nhận sẵn sàng', async () => {
  const { loan, lines } = await lend(studentA, '2026-12-21T10:00', '2026-12-23T17:00')
  at('2026-12-21T11:00')
  const entry = await post('/waitlist', studentB, { itemId: arduinoModel.id, pickupAt: vn('2026-12-23T16:00'), dueAt: vn('2026-12-23T18:00') })
  assert.equal(entry.status, 201)
  at('2026-12-22T15:00')
  const photo = await upload('/admin/inspection-photos', manager)
  const cable = lines.find(line => line.name === 'Cáp USB')
  const report = fullReport(lines, { photoIds: [photo.data.photoId], notes: 'Thiếu cáp USB.' })
  report.lines.find(line => line.accessoryId === cable.accessoryId).actualQuantity = 0
  const returned = await post('/admin/loans/' + loan.id + '/return', manager, report)
  assert.equal(returned.data.unitStatus, 'NEEDS_INSPECTION')
  assert.equal((await waitlist(studentB))[0].status, 'ACTIVE')

  // Quản lý xác nhận đủ điều kiện: hàng chờ tiếp tục và B nhận lời mời.
  await setUnit(a01.id, { maintenanceStatus: 'READY', condition: 'GOOD' })
  let [bEntry] = await waitlist(studentB)
  assert.equal(bEntry.status, 'OFFERED')
  // Đồ hỏng trong lúc đang mời: lời mời mất hiệu lực, mục chờ giữ nguyên vị trí rồi được mời lại khi sửa xong.
  await setUnit(a01.id, { maintenanceStatus: 'IN_REPAIR' })
  ;[bEntry] = await waitlist(studentB)
  assert.equal(bEntry.status, 'ACTIVE')
  assert.equal(bEntry.offer.status, 'REVOKED')
  assert.ok((await notices(studentB)).some(item => item.type === 'WAITLIST_OFFER_REVOKED'))
  await setUnit(a01.id, { maintenanceStatus: 'READY' })
  ;[bEntry] = await waitlist(studentB)
  assert.equal(bEntry.status, 'OFFERED')
  const declined = await post('/waitlist/offers/' + bEntry.offer.id + '/respond', studentB, { accept: false })
  assert.equal(declined.data.status, 'DECLINED')
  assert.equal((await availability(arduinoModel.id, '2026-12-23T16:00', '2026-12-23T18:00')).data.units[0].status, 'AVAILABLE')
})

test('Qua mốc phản hồi của lịch gốc thì đề xuất dời một ngày quầy mở; đơn từ lời mời hết hạn nếu chưa duyệt', async () => {
  at('2026-12-28T08:00')
  const held = await post('/requests', studentA, slot('2026-12-29T10:00', '2026-12-29T12:00'))
  await approve(held.data.id)
  at('2026-12-28T09:30')
  const entry = await post('/waitlist', studentB, { itemId: arduinoModel.id, pickupAt: vn('2026-12-29T11:00'), dueAt: vn('2026-12-29T12:00') })
  assert.equal(entry.status, 201)
  // Sau 11:00 thứ Hai (24 giờ trước giờ nhận) A mới hủy: lịch gốc đã qua mốc phản hồi.
  at('2026-12-28T11:30')
  assert.equal((await post('/requests/' + held.data.id + '/cancel', studentA)).data.status, 'CANCELLED')
  const [offered] = await waitlist(studentB)
  assert.equal(offered.status, 'OFFERED')
  assert.equal(offered.offer.shifted, true)
  assert.equal(iso(offered.offer.pickupAt), vn('2026-12-30T11:00'))
  assert.equal(iso(offered.offer.dueAt), vn('2026-12-30T12:00'))
  assert.equal(iso(offered.offer.respondBy), vn('2026-12-29T11:00'))
  assert.equal((await notices(studentB))[0].type, 'WAITLIST_OFFER_SHIFTED')
  const accepted = await post('/waitlist/offers/' + offered.offer.id + '/respond', studentB, { accept: true })
  assert.equal(accepted.status, 200)
  // Quản lý không duyệt trước giờ nhận: đơn hết hạn cùng lượt giữ.
  at('2026-12-30T11:00')
  await runLoanMaintenance(pool, now)
  const mine = (await request('/requests/me', { session: studentB })).data.items.find(row => row.id === accepted.data.request.id)
  assert.equal(mine.status, 'EXPIRED')
  assert.equal((await post('/admin/requests/' + mine.id + '/approve', manager)).data.error.code, 'STATE_CONFLICT')
  assert.equal((await availability(arduinoModel.id, '2026-12-30T11:30', '2026-12-30T12:00')).data.units[0].status, 'AVAILABLE')
  // Hủy mục chờ của chính mình, không hủy được của người khác.
  at('2026-12-30T12:00')
  const other = await post('/waitlist', studentC, { itemId: arduinoModel.id, pickupAt: vn('2027-01-04T10:00'), dueAt: vn('2027-01-04T12:00') })
  assert.equal(other.data.error.code, 'UNITS_AVAILABLE')
})

test('Quy định mượn cấu hình được, chặn thao tác với thông báo rõ và lưu giá trị lúc duyệt', async () => {
  at('2027-01-04T08:00')
  const defaults = await request('/policy', { session: studentA })
  assert.equal(defaults.data.maxActiveItems, 2)
  assert.equal(defaults.data.maxLoanHours, 72)
  assert.equal((await request('/admin/policy', { session: studentA, method: 'PATCH', body: { maxLoanHours: 24 } })).status, 403)
  assert.equal((await request('/admin/policy', { session: manager, method: 'PATCH', body: { maxLoanHours: 0 } })).status, 400)
  const changed = await request('/admin/policy', { session: manager, method: 'PATCH', body: { maxLoanHours: 24, maxActiveItems: 1 } })
  assert.equal(changed.status, 200)
  assert.equal(changed.data.maxLoanHours, 24)
  const tooLong = await post('/requests', studentA, slot('2027-01-05T10:00', '2027-01-06T11:00'))
  assert.equal(tooLong.status, 400)
  assert.match(tooLong.data.error.message, /24 giờ/)
  const first = await post('/requests', studentA, slot('2027-01-05T10:00', '2027-01-05T12:00'))
  const second = await post('/requests', studentA, slot('2027-01-05T13:00', '2027-01-05T15:00'))
  await approve(first.data.id)
  const limited = await post('/admin/requests/' + second.data.id + '/approve', manager)
  assert.equal(limited.data.error.code, 'BORROW_LIMIT')
  assert.match(limited.data.error.message, /1 món/)
  const { rows: [snapshot] } = await pool.query('SELECT policy_snapshot FROM borrow_requests WHERE id = $1', [first.data.id])
  assert.equal(snapshot.policy_snapshot.maxActiveItems, 1)
  assert.equal(snapshot.policy_snapshot.maxLoanHours, 24)
  await request('/admin/policy', { session: manager, method: 'PATCH', body: { maxLoanHours: 72, maxActiveItems: 2 } })
  await post('/requests/' + first.data.id + '/cancel', studentA)
  await post('/requests/' + second.data.id + '/cancel', studentA)
})

test('Gia hạn kiểm tra lịch kế tiếp, giới hạn số lần và cập nhật hạn trả cùng lịch trong một giao dịch', async () => {
  const { loan, requestId } = await lend(studentA, '2027-01-11T10:00', '2027-01-12T12:00')
  at('2027-01-11T10:30')
  // Lịch kế tiếp của B bắt đầu 15:00 thứ Ba.
  const next = await post('/requests', studentB, slot('2027-01-12T15:00', '2027-01-12T17:00'))
  await approve(next.data.id)
  const path = '/loans/' + loan.id + '/extensions'
  assert.equal((await post(path, studentB, { dueAt: vn('2027-01-12T14:00') })).status, 404)
  assert.equal((await post(path, studentA, { dueAt: vn('2027-01-12T11:00') })).status, 400)
  assert.equal((await post(path, studentA, { dueAt: vn('2027-01-15T12:00') })).status, 400)
  assert.equal((await post(path, studentA, { dueAt: vn('2027-01-12T16:00') })).data.error.code, 'SCHEDULE_CONFLICT')
  const asked = await post(path, studentA, { dueAt: vn('2027-01-12T15:00') })
  assert.equal(asked.status, 201, JSON.stringify(asked.data))
  assert.equal(asked.data.status, 'PENDING')
  assert.equal((await post(path, studentA, { dueAt: vn('2027-01-12T14:00') })).status, 409)
  const listed = await request('/admin/extensions?status=PENDING', { session: manager })
  assert.equal(listed.data.items[0].id, asked.data.id)
  const decided = await post('/admin/extensions/' + asked.data.id + '/approve', manager)
  assert.equal(decided.status, 200)
  assert.equal(decided.data.status, 'APPROVED')
  const mine = (await request('/loans/me', { session: studentA })).data.items.find(row => row.id === loan.id)
  assert.equal(mine.dueAt, vn('2027-01-12T15:00'))
  assert.equal(mine.extensions[0].status, 'APPROVED')
  const { rows: [reservation] } = await pool.query('SELECT upper(slot) AS upper FROM reservations WHERE request_id = $1', [requestId])
  assert.equal(reservation.upper.toISOString(), vn('2027-01-12T15:00'))
  assert.equal((await availability(arduinoModel.id, '2027-01-12T14:00', '2027-01-12T15:00')).data.units[0].status, 'RESERVED')
  assert.ok((await notices(studentA)).some(item => item.type === 'EXTENSION_APPROVED'))
  // Đã dùng hết 1 lần gia hạn theo quy định mặc định.
  await pool.query("UPDATE borrow_requests SET status = 'CANCELLED' WHERE id = $1", [next.data.id])
  await pool.query("UPDATE reservations SET status = 'RELEASED' WHERE request_id = $1", [next.data.id])
  assert.equal((await post(path, studentA, { dueAt: vn('2027-01-12T17:00') })).data.error.code, 'EXTENSION_LIMIT')
  // Từ chối gia hạn ghi lý do.
  await request('/admin/policy', { session: manager, method: 'PATCH', body: { maxExtensions: 2 } })
  const again = await post(path, studentA, { dueAt: vn('2027-01-12T17:00') })
  assert.equal(again.status, 201)
  assert.equal((await post('/admin/extensions/' + again.data.id + '/reject', manager, {})).status, 400)
  const rejected = await post('/admin/extensions/' + again.data.id + '/reject', manager, { reason: 'Cần bảo trì định kỳ.' })
  assert.equal(rejected.data.status, 'REJECTED')
  await request('/admin/policy', { session: manager, method: 'PATCH', body: { maxExtensions: 1 } })
  at('2027-01-12T14:00')
  const back = await request('/admin/requests/' + requestId + '/checkout', { session: manager })
  assert.equal(back.status, 409)
  const closing = await post('/admin/loans/' + loan.id + '/return', manager, fullReport(loan.inspections[0].lines))
  assert.equal(closing.status, 200)
  assert.equal(closing.data.penalty, null)
})

test('QR mở đúng hồ sơ giao hoặc trả, nhận cả mã nhập tay và chặn sinh viên', async () => {
  const qr = await request('/admin/units/' + a01.id + '/qr.svg', { session: manager, raw: true })
  assert.equal(qr.status, 200)
  assert.match(qr.headers.get('content-type'), /image\/svg\+xml/)
  assert.match(await qr.text(), /<svg/)
  assert.equal((await request('/admin/units/' + a01.id + '/qr.svg', { session: studentA, raw: true })).status, 403)
  at('2027-01-18T08:00')
  const made = await post('/requests', studentA, slot('2027-01-18T10:00', '2027-01-18T12:00'))
  await approve(made.data.id)
  at('2027-01-18T10:05')
  const scanned = await request('/admin/scan?code=' + encodeURIComponent('campusshare:unit:a01'), { session: manager })
  assert.equal(scanned.status, 200)
  assert.equal(scanned.data.unit.code, 'A01')
  assert.equal(scanned.data.openLoan, null)
  assert.equal(scanned.data.approvedRequests[0].id, made.data.id)
  assert.equal(scanned.data.approvedRequests[0].inWindow, true)
  const context = await request('/admin/requests/' + made.data.id + '/checkout', { session: manager })
  const loan = await post('/admin/requests/' + made.data.id + '/checkout', manager, fullReport(context.data.lines))
  const typed = await request('/admin/scan?code=A01', { session: manager })
  assert.equal(typed.data.openLoan.id, loan.data.id)
  assert.equal((await request('/admin/scan?code=' + encodeURIComponent('https://evil.test/x y'), { session: manager })).status, 400)
  assert.equal((await request('/admin/scan?code=ZZ99', { session: manager })).status, 404)
  assert.equal((await request('/admin/scan?code=A01', { session: studentA })).status, 403)
  at('2027-01-18T11:00')
  assert.equal((await post('/admin/loans/' + loan.data.id + '/return', manager, fullReport(context.data.lines))).status, 200)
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
  assert.deepEqual(context.data.lines.map(line => line.name), ['Hộp đựng', 'Thành phần S01', 'S01 · Dây nối', 'Thành phần S02'])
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
  assert.ok(returned >= 6)
  assert.equal(rate, onTime / returned)
  assert.ok(report.data.unmetDemand.waitlisted >= 4)
  assert.equal(report.data.incidentsByUnit.items.find(row => row.code === 'A01').incidents, 2)
  assert.equal(report.data.dailyLoans.items.length, 72)
  assert.equal(report.data.dailyLoans.items.reduce((sum, row) => sum + row.loans, 0),
    report.data.usageByItem.items.reduce((sum, row) => sum + row.loans, 0))
  assert.equal((await request('/admin/reports/advanced?from=2027-02-30', { session: manager })).status, 400)
  assert.equal((await request('/admin/reports/advanced?from=2027-02-10&to=2027-01-01', { session: manager })).status, 400)
  assert.equal((await request('/admin/reports/advanced', { session: studentA })).status, 403)
})
