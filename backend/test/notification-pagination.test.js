import assert from 'node:assert/strict'
import { test } from 'node:test'
import { harness } from '../test-support/harness.js'
import { listLoans } from '../src/loans/loan-store.js'

async function setup(t) {
  const h = await harness(t)
  h.manager = await h.login(0)
  h.student = await h.login(1)
  h.other = await h.login(2)
  h.studentId = h.student.id
  h.otherId = h.other.id
  h.unit = (await h.pool.query("SELECT * FROM inventory_units WHERE code='A01'")).rows[0]
  return h
}

async function requests(h, count = 25) {
  return (await h.pool.query(`INSERT INTO borrow_requests(student_id,unit_id,pickup_at,due_at,status)
    SELECT $1,$2,'2026-12-15T09:00:00+07:00'::timestamptz+n*interval '1 minute',
      '2026-12-16T09:00:00+07:00'::timestamptz+n*interval '1 minute',
      CASE WHEN n%2=0 THEN 'REJECTED' ELSE 'PENDING' END FROM generate_series(1,$3::int) n RETURNING id`,
  [h.studentId, h.unit.id, count])).rows
}

function metadata(result, { total, page = 1, pageSize = 20, length = Math.min(total, pageSize) }) {
  assert.equal(result.status, 200, JSON.stringify(result.data))
  assert.equal(result.data.total, total)
  assert.equal(result.data.page, page)
  assert.equal(result.data.pageSize, pageSize)
  assert.equal(result.data.items.length, length)
  assert.equal(typeof result.data.statusCounts, 'object')
  assert.equal(typeof result.data.unreadCount, 'number')
  assert.equal(typeof result.data.affectedCount, 'number')
}

test('request pagination preserves global owner counts and DONE filters across empty and later pages', async t => {
  const h = await setup(t)
  const rows = await requests(h)
  await h.pool.query(`INSERT INTO borrow_requests(student_id,unit_id,pickup_at,due_at,status)
    VALUES($1,$2,'2026-12-15T13:00:00+07:00','2026-12-16T13:00:00+07:00','CANCELLED')`, [h.otherId, h.unit.id])
  const page1 = await h.request('/requests/me', { session: h.student })
  metadata(page1, { total: 25 })
  assert.deepEqual(page1.data.statusCounts, { PENDING: 13, REJECTED: 12 })
  const page2 = await h.request('/requests/me?page=2&pageSize=20', { session: h.student })
  metadata(page2, { total: 25, page: 2, length: 5 })
  assert.deepEqual([...page1.data.items, ...page2.data.items].map(row => row.id), rows.map(row => row.id).reverse())
  const done = await h.request('/requests/me?filter=DONE&pageSize=5', { session: h.student })
  metadata(done, { total: 12, pageSize: 5 })
  assert.deepEqual(done.data.statusCounts, { PENDING: 13, REJECTED: 12 })
  assert.ok(done.data.items.every(row => row.status === 'REJECTED'))
  const empty = await h.request('/requests/me?page=99&pageSize=100', { session: h.student })
  metadata(empty, { total: 25, page: 99, pageSize: 100, length: 0 })
  const managed = await h.request('/admin/requests?status=ALL&sort=pickup&pageSize=100', { session: h.manager })
  metadata(managed, { total: 26, pageSize: 100 })
  assert.deepEqual(managed.data.statusCounts, { PENDING: 13, REJECTED: 12, CANCELLED: 1 })
  const sorted = managed.data.items.map(row => [+new Date(row.pickupAt), row.id])
  assert.deepEqual(sorted, [...sorted].sort((a, b) => a[0] - b[0] || a[1] - b[1]))
})

test('affected request count covers all pages and remains visible under a different status filter', async t => {
  const h = await setup(t)
  await requests(h)
  await h.pool.query("UPDATE borrow_requests SET status='APPROVED'")
  await h.pool.query("UPDATE inventory_units SET maintenance_status='NEEDS_INSPECTION' WHERE id=$1", [h.unit.id])
  const filtered = await h.request('/admin/requests?filter=PENDING&page=3&pageSize=10', { session: h.manager })
  metadata(filtered, { total: 0, page: 3, pageSize: 10 })
  assert.equal(filtered.data.affectedCount, 25)
  assert.deepEqual(filtered.data.statusCounts, { APPROVED: 25 })
})

test('notification read state is owner-only, CSRF protected, idempotent and counted across every page', async t => {
  const h = await setup(t)
  await h.pool.query(`INSERT INTO notifications(user_id,type,dedupe_key)
    SELECT $1,'TEST','mine:'||n FROM generate_series(1,25) n`, [h.studentId])
  await h.pool.query(`INSERT INTO notifications(user_id,type,dedupe_key)
    SELECT $1,'TEST','other:'||n FROM generate_series(1,3) n`, [h.otherId])
  const first = await h.request('/notifications', { session: h.student })
  metadata(first, { total: 25 })
  assert.equal(first.data.unreadCount, 25)
  assert.ok(first.data.items.every(row => row.readAt === null))
  const id = first.data.items[0].id
  const patch = (body, session = h.student, csrf = true) => h.request(`/notifications/${id}`, { method: 'PATCH', body, session, csrf })
  assert.equal((await patch({ read: true }, h.other)).status, 404)
  assert.equal((await patch({ read: true }, h.manager)).status, 403)
  assert.equal((await patch({ read: true }, h.student, false)).status, 403)
  const read = await patch({ read: true })
  assert.equal(read.status, 200)
  assert.ok(read.data.readAt)
  h.setNow('2026-12-14T08:31:00+07:00')
  assert.equal((await patch({ read: true })).data.readAt, read.data.readAt)
  const lastPage = await h.request('/notifications?page=2', { session: h.student })
  metadata(lastPage, { total: 25, page: 2, length: 5 })
  assert.equal(lastPage.data.unreadCount, 24)
  assert.equal((await patch({ read: false })).data.readAt, null)
  assert.equal((await h.request('/notifications?page=99', { session: h.student })).data.unreadCount, 25)
  for (const body of [{}, { read: 'true' }, { read: null }, []]) assert.equal((await patch(body)).status, 400)
  assert.equal((await h.request('/notifications/2147483647', { method: 'PATCH', body: { read: true }, session: h.student })).status, 404)
  assert.equal((await h.request(`/notifications/${id}`, { method: 'PATCH', body: { read: true } })).status, 401)
})

test('notification history orders by event time and uses id to break ties after delayed delivery', async t => {
  const h = await setup(t)
  const rows = (await h.pool.query(`INSERT INTO notifications(user_id,type,dedupe_key,created_at)
    VALUES($1,'NEW','new','2026-12-14T10:00:00+07:00'),
      ($1,'TIED','tied','2026-12-14T10:00:00+07:00'),
      ($1,'LATE_OLD','old','2026-12-14T09:00:00+07:00') RETURNING id`, [h.studentId])).rows
  const page = await h.request('/notifications?pageSize=2', { session: h.student })
  metadata(page, { total: 3, pageSize: 2 })
  assert.deepEqual(page.data.items.map(row => row.id), [rows[1].id, rows[0].id])
  const last = await h.request('/notifications?page=2&pageSize=2', { session: h.student })
  assert.deepEqual(last.data.items.map(row => row.id), [rows[2].id])
})

test('all main list routes validate page boundaries instead of silently ignoring malformed inputs', async t => {
  const h = await setup(t)
  const paths = [
    ['/requests/me', h.student], ['/admin/requests', h.manager], ['/notifications', h.student],
    ['/loans/me', h.student], ['/admin/loans', h.manager], ['/waitlist/me', h.student], ['/admin/waitlist', h.manager],
    ['/renewals/me', h.student], ['/admin/renewals', h.manager], ['/incidents/me', h.student], ['/admin/incidents', h.manager],
    ['/categories', h.student], ['/tags', h.student], ['/items', h.student],
  ]
  for (const [path, session] of paths) {
    for (const query of ['page=0', 'page=-1', 'page=1.5', 'page=abc', 'pageSize=0', 'pageSize=101', 'page=1&page=2']) {
      const result = await h.request(`${path}?${query}`, { session })
      assert.equal(result.status, 400, `${path}?${query}: ${JSON.stringify(result.data)}`)
    }
    const empty = await h.request(`${path}?page=999&pageSize=100`, { session })
    assert.equal(empty.status, 200, path)
    assert.deepEqual(empty.data.items, [], path)
    assert.equal(empty.data.page, 999, path)
    assert.equal(typeof empty.data.total, 'number', path)
  }
  assert.equal((await h.request('/requests/me?status=WRONG', { session: h.student })).status, 400)
  assert.equal((await h.request('/requests/me?filter=WRONG', { session: h.student })).status, 400)
  assert.equal((await h.request('/admin/loans?status=WRONG', { session: h.manager })).status, 400)
})

test('loan, renewal, waitlist and incident pages retain global counts while internal loan consumers remain complete', async t => {
  const h = await setup(t)
  const owned = await requests(h)
  await h.pool.query(`INSERT INTO loans(request_id,unit_id,student_id,checked_out_at,due_at,closed_at,returned_at,outcome)
    SELECT id,unit_id,student_id,'2026-12-14T09:00:00+07:00','2026-12-15T09:00:00+07:00',
      '2026-12-14T10:00:00+07:00','2026-12-14T10:00:00+07:00','RETURNED'
    FROM borrow_requests WHERE student_id=$1`, [h.studentId])
  await h.pool.query(`INSERT INTO loan_renewals(loan_id,current_due_at,due_at,status,decided_at,decided_by,reason)
    SELECT id,due_at,due_at+interval '1 day','REJECTED',CURRENT_TIMESTAMP,$1,'Declined' FROM loans`, [h.manager.id])
  await h.pool.query(`INSERT INTO waitlist_entries(student_id,item_model_id,pickup_at,due_at,status)
    SELECT $1,$2,'2026-12-15T09:00:00+07:00','2026-12-16T09:00:00+07:00','CANCELLED'
    FROM generate_series(1,25)`, [h.studentId, h.unit.item_model_id])
  await h.pool.query(`INSERT INTO incidents(unit_id,reported_by,description,created_at)
    SELECT $1,$2,'Pagination fault '||n,CURRENT_TIMESTAMP FROM generate_series(1,25) n`, [h.unit.id, h.studentId])
  const paths = [['/loans/me', h.student], ['/admin/loans', h.manager], ['/renewals/me', h.student],
    ['/admin/renewals', h.manager], ['/waitlist/me', h.student], ['/admin/waitlist', h.manager],
    ['/incidents/me', h.student], ['/admin/incidents?open=true', h.manager]]
  for (const [path, session] of paths) {
    const separator = path.includes('?') ? '&' : '?'
    const first = await h.request(path, { session })
    metadata(first, { total: 25 })
    const last = await h.request(path + separator + 'page=2', { session })
    metadata(last, { total: 25, page: 2, length: 5 })
    assert.equal(new Set([...first.data.items, ...last.data.items].map(row => row.id)).size, 25, path)
    assert.equal(Object.values(last.data.statusCounts).reduce((a, b) => a + b, 0), 25, path)
  }
  const filtered = await h.request('/admin/loans?status=OPEN', { session: h.manager })
  metadata(filtered, { total: 0 })
  assert.deepEqual(filtered.data.statusCounts, { RETURNED: 25 })
  assert.equal((await listLoans(h.pool, Date.parse('2026-12-14T10:00:00+07:00'))).length, owned.length)
  const report = await h.request('/admin/reports/loans?page=2&pageSize=10', { session: h.manager })
  metadata(report, { total: 25, page: 2, pageSize: 10 })
  assert.equal(report.data.summary.returned, 25)
  await h.pool.query(`INSERT INTO incidents(unit_id,reported_by,description,created_at)
    SELECT $1,$2,'Additional fault '||n,CURRENT_TIMESTAMP FROM generate_series(1,201) n`, [h.unit.id, h.studentId])
  const incidents = await h.request('/admin/incidents?open=true&page=3&pageSize=100', { session: h.manager })
  metadata(incidents, { total: 226, page: 3, pageSize: 100, length: 26 })
  assert.deepEqual(incidents.data.statusCounts, { OPEN: 226 })
})

test('catalogue, tags and recommendations page full matches with stable names and existing range metadata', async t => {
  const h = await setup(t)
  const tag = (await h.pool.query("INSERT INTO task_tags(name) VALUES('Pagination task') RETURNING id")).rows[0]
  const category = (await h.pool.query("INSERT INTO categories(slug,name) VALUES('pagination','Pagination category') RETURNING id")).rows[0]
  const models = (await h.pool.query(`INSERT INTO item_models(category_id,name)
    SELECT $1,'Name '||lpad(n::text,2,'0') FROM generate_series(1,25) n RETURNING id`, [category.id])).rows
  for (const model of models) {
    await h.pool.query('INSERT INTO inventory_units(item_model_id,code) VALUES($1,$2)', [model.id, `PAGE-${model.id}`])
    await h.pool.query('INSERT INTO item_model_tags(item_model_id,tag_id) VALUES($1,$2)', [model.id, tag.id])
  }
  await h.pool.query("INSERT INTO categories(slug,name) SELECT 'extra-'||n,'Extra category '||n FROM generate_series(1,25) n")
  await h.pool.query("INSERT INTO task_tags(name) SELECT 'Extra tag '||n FROM generate_series(1,25) n")
  for (const [path, table] of [['/categories', 'categories'], ['/tags', 'task_tags']]) {
    const total = (await h.pool.query(`SELECT count(*)::int AS total FROM ${table}`)).rows[0].total
    metadata(await h.request(path, { session: h.student }), { total })
  }
  const query = new URLSearchParams({ tagId: tag.id, pickupAt: '2026-12-15T13:00:00+07:00', dueAt: '2026-12-16T13:00:00+07:00' })
  const first = await h.request('/recommendations?' + query, { session: h.student })
  metadata(first, { total: 25 })
  const second = await h.request('/recommendations?' + query + '&page=2', { session: h.student })
  metadata(second, { total: 25, page: 2, length: 5 })
  assert.deepEqual([...first.data.items, ...second.data.items].map(row => row.id), models.map(row => row.id))
  assert.equal(second.data.tagId, tag.id)
  assert.ok(second.data.pickupAt)
  assert.ok(second.data.dueAt)
  assert.equal((await h.request('/recommendations?' + query + '&pageSize=101', { session: h.student })).status, 400)
  const items = await h.request('/items?categoryId=' + category.id, { session: h.student })
  metadata(items, { total: 25, pageSize: 20 })
})
