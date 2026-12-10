import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { after, before, beforeEach, test } from 'node:test'
import express from 'express'
import { createAuth } from '../src/auth/auth.js'
import { createPool } from '../src/db/db.js'
import { migrate } from '../src/db/migrate.js'
import { demoAccounts, seed } from '../src/db/seed.js'
import { sendError } from '../src/http.js'
import { borrowingRange, pickupDeadline } from '../src/borrowing/borrowing-policy.js'
import { getLoan, requireNoOverdue } from '../src/loans/loan-store.js'

const database = process.env.TEST_DATABASE_URL
if (!database) throw new Error('Đặt TEST_DATABASE_URL trước khi chạy kiểm thử API.')
const schema = 'policy_renewals_' + randomBytes(8).toString('hex')
const connection = new URL(database)
connection.searchParams.set('options', '-c search_path=' + schema + ',public')
const adminPool = createPool(database)
const pool = createPool(connection.href)
const password = 'policy-' + randomBytes(12).toString('hex')
let now = Date.parse('2026-12-07T14:00:00+07:00')
let server, origin, manager, student, other, studentId, managerId, modelId
let serial = 0
async function api(path, { session = student, method = 'GET', body, csrf = true } = {}) {
  const headers = {}
  if (session) {
    headers.Cookie = session.cookie
    if (csrf) headers['X-CSRF-Token'] = session.csrfToken
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(origin + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: response.status, data: await response.json() }
}
async function login(email) {
  const response = await fetch(origin + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
  assert.equal(response.status, 200)
  return { cookie: response.headers.get('set-cookie').split(';')[0], ...await response.json() }
}
async function fixture() {
  const { rows: [unit] } = await pool.query('INSERT INTO inventory_units(item_model_id, code) VALUES ($1,$2) RETURNING id', [modelId, 'REN-' + ++serial])
  const { rows: [request] } = await pool.query(`INSERT INTO borrow_requests(student_id,unit_id,pickup_at,due_at,status,policy_snapshot)
    VALUES ($1,$2,'2026-12-07T13:00:00+07:00','2026-12-08T13:00:00+07:00','CHECKED_OUT',$3) RETURNING id`, [studentId, unit.id, { version: 1, maxLoanHours: 72 }])
  await pool.query(`INSERT INTO reservations(unit_id,request_id,slot,status) VALUES ($1,$2,tstzrange('2026-12-07T13:00:00+07:00','2026-12-08T13:00:00+07:00','[)'),'CONFIRMED')`, [unit.id, request.id])
  const { rows: [loan] } = await pool.query(`INSERT INTO loans(request_id,unit_id,student_id,checked_out_at,due_at)
    VALUES ($1,$2,$3,'2026-12-07T13:10:00+07:00','2026-12-08T13:00:00+07:00') RETURNING id`, [request.id, unit.id, studentId])
  return { loanId: loan.id, requestId: request.id, unitId: unit.id }
}
const renew = (id, dueAt = '2026-12-09T13:00:00+07:00', options = {}) => api('/loans/' + id + '/renewals', { method: 'POST', body: { dueAt }, ...options })
const approve = id => api('/admin/renewals/' + id + '/approve', { session: manager, method: 'POST', body: {} })
const patch = body => api('/admin/policy', { session: manager, method: 'PATCH', body })

test('REN-01 renewal duration is measured from actual checkout, including pickup delay', async () => {
  const f = await fixture()
  await patch({ maxLoanHours: 3 })
  await pool.query("UPDATE borrow_requests SET due_at='2026-12-07T15:00:00+07:00' WHERE id=$1", [f.requestId])
  await pool.query("UPDATE loans SET checked_out_at='2026-12-07T13:20:00+07:00',due_at='2026-12-07T15:00:00+07:00' WHERE id=$1", [f.loanId])
  await pool.query("UPDATE reservations SET slot=tstzrange('2026-12-07T13:00:00+07:00','2026-12-07T15:00:00+07:00','[)') WHERE request_id=$1", [f.requestId])
  const result = await renew(f.loanId, '2026-12-07T16:10:00+07:00')
  assert.equal(result.status, 201)
  const decision = await approve(result.data.id)
  assert.equal(decision.status, 200)
  assert.equal(new Date((await getLoan(pool, f.loanId, now)).dueAt).toISOString(), '2026-12-07T09:10:00.000Z')
})

before(async () => {
  await adminPool.query('CREATE SCHEMA ' + schema)
  await migrate(pool)
  assert.deepEqual(await migrate(pool), [])
  await seed(pool, { MANAGER: password, STUDENT: password })
  const { rows } = await pool.query('SELECT id, role, email FROM users ORDER BY id')
  managerId = rows.find(row => row.role === 'MANAGER').id
  studentId = rows.find(row => row.email === demoAccounts[1].email).id
  modelId = (await pool.query('SELECT id FROM item_models LIMIT 1')).rows[0].id
  const { createPolicy } = await import('../src/policy/policy.js')
  const { createRenewals } = await import('../src/renewals/renewals.js')
  const app = express()
  app.use(express.json())
  const auth = createAuth(pool, { clock: () => now })
  app.use('/auth', auth.router)
  app.use(createPolicy(pool, auth, { clock: () => now, pickupLocation: 'Quầy thử' }))
  app.use(createRenewals(pool, auth, { clock: () => now }))
  app.use(sendError)
  server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
  manager = await login(demoAccounts[0].email)
  student = await login(demoAccounts[1].email)
  other = await login(demoAccounts[2].email)
})
beforeEach(async () => {
  now = Date.parse('2026-12-07T14:00:00+07:00')
  await patch({ maxActiveLoans: 2, maxLoanHours: 72, maxRenewals: 1, blockOverdue: true, pickupLocation: 'Quầy thử' })
})
after(async () => {
  if (server) await new Promise(resolve => server.close(resolve))
  await pool.end()
  try { await adminPool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE') } finally { await adminPool.end() }
})

test('POL-01 policy authentication, manager role, CSRF, bounded types and version', async () => {
  assert.equal((await api('/policy', { session: null })).status, 401)
  const initial = (await api('/policy')).data
  assert.equal(initial.maxActiveLoans, 2)
  assert.equal((await api('/admin/policy', { method: 'PATCH', body: { maxRenewals: 2 } })).status, 403)
  assert.equal((await api('/admin/policy', { session: manager, method: 'PATCH', body: { maxRenewals: 2 }, csrf: false })).status, 403)
  for (const body of [{ maxActiveLoans: 0 }, { maxActiveLoans: 21 }, { maxLoanHours: 721 }, { maxLoanHours: '12' }, { maxRenewals: -1 }, { maxRenewals: 11 }, { blockOverdue: 'false' }, { pickupLocation: ' ' }, { pickupLocation: 'x'.repeat(201) }, { unknown: true }, {}]) assert.equal((await patch(body)).status, 400)
  const updated = await patch({ maxLoanHours: 120, maxRenewals: 2, blockOverdue: false })
  assert.equal(updated.status, 200)
  assert.equal(updated.data.version, initial.version + 1)
  assert.equal(updated.data.pickupLocation, initial.pickupLocation)
  assert.equal(updated.data.blockOverdue, false)
  assert.equal((await patch({ maxLoanHours: 120 })).data.version, updated.data.version)
})

test('POL-02 configured duration and overdue behavior, 60 minute waitlist pickup window', async () => {
  const input = { pickupAt: '2026-12-07T13:00:00+07:00', dueAt: '2026-12-11T13:00:00+07:00' }
  assert.throws(() => borrowingRange(input, Date.parse('2026-12-07T08:00:00+07:00')))
  assert.equal(+borrowingRange(input, Date.parse('2026-12-07T08:00:00+07:00'), { maxLoanHours: 120 }).due, Date.parse(input.dueAt))
  assert.equal(+pickupDeadline(new Date(input.pickupAt), new Date(input.dueAt), true), Date.parse('2026-12-07T14:00:00+07:00'))
  const f = await fixture()
  await pool.query("UPDATE loans SET due_at = '2026-12-07T13:30:00+07:00' WHERE id=$1", [f.loanId])
  await assert.rejects(requireNoOverdue(pool, studentId, now), { code: 'ACCOUNT_OVERDUE' })
  await requireNoOverdue(pool, studentId, now, { blockOverdue: false })
  await pool.query('UPDATE loans SET closed_at=$2,returned_at=$2,outcome=$3 WHERE id=$1', [f.loanId, new Date(now), 'RETURNED'])
})

test('REN-01 approve atomically extends loan request reservation, records snapshot and notifies once', async () => {
  const f = await fixture()
  const created = await renew(f.loanId)
  assert.equal(created.status, 201)
  assert.equal(created.data.status, 'PENDING')
  assert.equal((await renew(f.loanId)).status, 409)
  assert.equal((await api('/renewals/me', { session: other })).data.items.some(row => row.id === created.data.id), false)
  await patch({ maxLoanHours: 96 })
  const approved = await approve(created.data.id)
  assert.equal(approved.status, 200)
  assert.equal(approved.data.status, 'APPROVED')
  const { rows: [row] } = await pool.query(`SELECT l.due_at, r.due_at AS request_due, upper(s.slot) AS reservation_due, r.policy_snapshot,
    e.policy_snapshot AS renewal_policy, e.decided_by FROM loans l JOIN borrow_requests r ON r.id=l.request_id
    JOIN reservations s ON s.request_id=r.id JOIN loan_renewals e ON e.loan_id=l.id WHERE l.id=$1`, [f.loanId])
  for (const date of [row.due_at,row.request_due,row.reservation_due]) assert.equal(+date, Date.parse('2026-12-09T13:00:00+07:00'))
  assert.equal(row.policy_snapshot.maxLoanHours, 72)
  assert.equal(row.renewal_policy.maxLoanHours, 96)
  assert.equal(row.decided_by, managerId)
  const dto = await getLoan(pool, f.loanId, now)
  assert.equal(dto.renewalCount, 1)
  assert.equal(dto.policySnapshot.maxLoanHours, 72)
  assert.equal((await approve(created.data.id)).status, 409)
  assert.equal((await renew(f.loanId, '2026-12-10T13:00:00+07:00')).status, 409)
  assert.equal((await pool.query("SELECT count(*)::int n FROM notifications WHERE request_id=$1 AND type='RENEWAL_APPROVED'", [f.requestId])).rows[0].n, 1)
})

test('REN-01 rejects invalid times ownership roles CSRF and disallowed policy', async () => {
  const f = await fixture()
  assert.equal((await renew(f.loanId, undefined, { session: other })).status, 404)
  assert.equal((await renew(f.loanId, undefined, { session: manager })).status, 403)
  assert.equal((await renew(f.loanId, undefined, { csrf: false })).status, 403)
  for (const date of ['2026-12-08T13:00:00+07:00','2026-12-12T13:00:00+07:00','2026-12-09T19:00:00+07:00','2026-12-10T13:10:01+07:00']) assert.ok([400,409].includes((await renew(f.loanId,date)).status))
  await patch({ maxRenewals: 0 })
  assert.equal((await renew(f.loanId)).status, 409)
  await patch({ maxRenewals: 1, maxLoanHours: 36 })
  assert.equal((await renew(f.loanId)).status, 409)
})

test('REN-01 HELD/CONFIRMED future reservations block creation and approval with rollback', async () => {
  for (const status of ['HELD','CONFIRMED']) {
    const f = await fixture()
    const created = await renew(f.loanId)
    assert.equal(created.status, 201)
    const { rows: [hold] } = await pool.query(`INSERT INTO reservations(unit_id,slot,status) VALUES ($1,tstzrange('2026-12-08T15:00:00+07:00','2026-12-09T14:00:00+07:00','[)'),$2) RETURNING id`,[f.unitId,status])
    assert.equal((await approve(created.data.id)).status,409)
    assert.equal((await getLoan(pool,f.loanId,now)).renewalCount,0)
    assert.equal(+new Date((await getLoan(pool,f.loanId,now)).dueAt),Date.parse('2026-12-08T13:00:00+07:00'))
    const rejection = await api('/admin/renewals/'+created.data.id+'/reject',{session:manager,method:'POST',body:{reason:'Lịch kế tiếp'}})
    assert.equal(rejection.status,200)
    assert.equal(rejection.data.reason,'Lịch kế tiếp')
    assert.equal((await renew(f.loanId)).status,409)
    await pool.query("UPDATE reservations SET status='RELEASED' WHERE id=$1",[hold.id])
    assert.equal((await renew(f.loanId)).status,201)
  }
})

test('REN-01 current policy, return and overdue rechecked on decision; rejection requires reason', async () => {
  for (const change of ['policy','return','overdue']) {
    const f = await fixture()
    const created = await renew(f.loanId)
    assert.equal(created.status,201)
    assert.equal((await api('/admin/renewals/'+created.data.id+'/reject',{session:manager,method:'POST',body:{reason:''}})).status,400)
    if(change==='policy') await patch({maxRenewals:0})
    if(change==='return') await pool.query("UPDATE loans SET closed_at=$2,returned_at=$2,outcome='RETURNED' WHERE id=$1",[f.loanId,new Date(now)])
    if(change==='overdue') now=Date.parse('2026-12-08T13:00:00.001+07:00')
    assert.equal((await approve(created.data.id)).status,409)
    const {rows:[row]}=await pool.query('SELECT status FROM loan_renewals WHERE id=$1',[created.data.id])
    assert.equal(row.status,'PENDING')
    now=Date.parse('2026-12-07T14:00:00+07:00')
    await patch({maxRenewals:1})
  }
})

test('REN-01 simultaneous duplicate and decisions serialize without partial updates',async()=>{
  const f=await fixture()
  const attempts=await Promise.all([renew(f.loanId),renew(f.loanId)])
  assert.deepEqual(attempts.map(row=>row.status).sort(),[201,409])
  const id=attempts.find(row=>row.status===201).data.id
  const decisions=await Promise.all([approve(id),approve(id)])
  assert.deepEqual(decisions.map(row=>row.status).sort(),[200,409])
  assert.equal((await getLoan(pool,f.loanId,now)).renewalCount,1)
})

test('REN-01 managers can reject after student becomes inactive or unit needs inspection', async () => {
  const f = await fixture()
  const created = await renew(f.loanId)
  assert.equal(created.status, 201)
  await pool.query("UPDATE inventory_units SET maintenance_status='NEEDS_INSPECTION' WHERE id=$1", [f.unitId])
  await pool.query('UPDATE users SET active=false WHERE id=$1', [studentId])
  try {
    const rejected = await api('/admin/renewals/' + created.data.id + '/reject', { session: manager, method: 'POST', body: { reason: 'Thiết bị cần kiểm tra' } })
    assert.equal(rejected.status, 200)
    assert.equal(rejected.data.status, 'REJECTED')
  } finally {
    await pool.query('UPDATE users SET active=true WHERE id=$1', [studentId])
  }
})
