import test from 'node:test'
import assert from 'node:assert/strict'
import { harness } from '../test-support/harness.js'
import { transaction } from '../src/db/db.js'
import { createPool } from '../src/db/db.js'
import { migrate } from '../src/db/migrate.js'
import { seed } from '../src/db/seed.js'
import { randomBytes } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { expireReservations } from '../src/borrowing/borrowing.js'

async function booking(h, student, manager) {
  const result = await h.request('/requests', { method: 'POST', session: student,
    body: { unitId: 'A01', pickupAt: '2026-12-15T13:00:00+07:00', dueAt: '2026-12-16T13:00:00+07:00' } })
  assert.equal(result.status, 201)
  const approved = await h.request('/admin/requests/' + result.data.id + '/approve', { method: 'POST', body: {}, session: manager })
  return { request: result.data, approved }
}

test('operations audit records the real actor, excludes secrets, rolls back with business changes and is manager-only', async t => {
  const h = await harness(t), manager = await h.login(0), student = await h.login(1)
  const made = await booking(h, student, manager)
  assert.equal(made.approved.status, 200)
  const history = await h.request('/admin/audit-events?pageSize=100', { session: manager })
  assert.equal(history.status, 200)
  assert.ok(history.data.items.some(row => row.entityType === 'borrow_requests' && row.actorId === student.id && row.action === 'INSERT'))
  assert.ok(history.data.items.some(row => row.entityType === 'borrow_requests' && row.actorId === manager.id && row.action === 'UPDATE'))
  assert.equal((await h.request('/admin/audit-events', { session: student })).status, 403)
  const serialized = JSON.stringify(history.data)
  assert.equal(serialized.includes(manager.csrfToken), false)
  assert.equal(serialized.includes('password_hash'), false)
  const before = (await h.pool.query('SELECT count(*)::int n FROM audit_events')).rows[0].n
  await assert.rejects(transaction(h.pool, async client => {
    await client.query("UPDATE inventory_units SET condition='WORN' WHERE code='A01'")
    throw new Error('rollback probe')
  }), /rollback probe/)
  assert.equal((await h.pool.query('SELECT count(*)::int n FROM audit_events')).rows[0].n, before)
})

test('operations outbox persists approval while delivery fails, survives a worker restart and prevents duplicate notifications', async t => {
  let fail = false
  const h = await harness(t, undefined, { wrapPool: pool => new Proxy(pool, { get(target, key) {
    if (key === 'connect') return async () => {
      const client = await target.connect()
      return new Proxy(client, { get(connection, name) {
        if (name === 'query') return async (sql, ...args) => {
          if (fail && /^\s*INSERT INTO notifications\b/i.test(typeof sql === 'string' ? sql : sql.text)) {
            const error = new Error('temporary delivery failure'); error.code = 'TEST_DELIVERY_FAILURE'; throw error
          }
          return client.query(sql, ...args)
        }
        const value = Reflect.get(connection, name)
        return typeof value === 'function' ? value.bind(connection) : value
      } })
    }
    const value = Reflect.get(target, key)
    return typeof value === 'function' ? value.bind(target) : value
  } }) })
  const manager = await h.login(0), student = await h.login(1)
  fail = true
  const made = await booking(h, student, manager)
  assert.equal(made.approved.status, 200, 'delivery failure must not cancel approval')
  const queued = (await h.pool.query('SELECT * FROM outbox_events')).rows
  assert.equal(queued.length, 1)
  assert.equal(queued[0].processed_at, null)
  assert.equal(queued[0].attempts, 1)
  assert.equal(queued[0].last_error, 'TEST_DELIVERY_FAILURE')
  assert.equal((await h.pool.query('SELECT count(*)::int n FROM notifications')).rows[0].n, 0)
  fail = false
  const { runOutbox } = await import('../src/operations/outbox.js')
  const due = Date.now() + 3600000
  await Promise.all([runOutbox(h.pool, due), runOutbox(h.pool, due)])
  await runOutbox(h.pool, due)
  const notices = await h.request('/notifications', { session: student })
  assert.equal(notices.data.items.filter(row => row.type === 'REQUEST_APPROVED').length, 1)
  const delivered = (await h.pool.query('SELECT * FROM outbox_events')).rows[0]
  assert.ok(delivered.processed_at)
  assert.equal(delivered.last_error, null)
})

test('operations queue is atomic with business rollback and processed dedupe keys cannot deliver again', async t => {
  const h = await harness(t), student = await h.login(1)
  const { queueNotification, runOutbox } = await import('../src/operations/outbox.js')
  const entry = (await h.pool.query(`INSERT INTO waitlist_entries(student_id,item_model_id,pickup_at,due_at)
    SELECT $1,id,'2026-12-15T13:00+07','2026-12-16T13:00+07' FROM item_models LIMIT 1 RETURNING id`, [student.id])).rows[0]
  const event = { userId: student.id, entryId: entry.id, type: 'WAITLIST_CANCELLED', dedupeKey: 'atomic-probe' }
  await assert.rejects(transaction(h.pool, async client => { await queueNotification(client, event); throw new Error('rollback') }), /rollback/)
  assert.equal((await h.pool.query('SELECT count(*)::int n FROM outbox_events')).rows[0].n, 0)
  assert.equal((await h.pool.query('SELECT count(*)::int n FROM notifications')).rows[0].n, 0)
  await transaction(h.pool, client => queueNotification(client, event))
  await transaction(h.pool, client => queueNotification(client, event))
  await runOutbox(h.pool)
  assert.equal((await h.pool.query('SELECT count(*)::int n FROM notifications')).rows[0].n, 1)
  assert.equal((await h.pool.query('SELECT count(*)::int n FROM outbox_events')).rows[0].n, 1)
})

test('operations manager may inspect and retry delivery, students and invalid CSRF cannot', async t => {
  const h = await harness(t), manager = await h.login(0), student = await h.login(1)
  const made = await booking(h, student, manager); assert.equal(made.approved.status, 200)
  const list = await h.request('/admin/outbox-events?pageSize=1', { session: manager })
  assert.equal(list.status, 200)
  assert.equal(list.data.total, 1)
  assert.equal(list.data.items.length, 1)
  assert.equal('payload' in list.data.items[0], false)
  assert.equal((await h.request('/admin/outbox-events', { session: student })).status, 403)
  const path = '/admin/outbox-events/' + list.data.items[0].id + '/retry'
  assert.equal((await h.request(path, { method: 'POST', body: {}, session: student })).status, 403)
  assert.equal((await h.request(path, { method: 'POST', body: {}, session: manager, csrf: false })).status, 403)
  const retried = await h.request(path, { method: 'POST', body: {}, session: manager })
  assert.equal(retried.status, 200)
  assert.equal((await h.pool.query('SELECT count(*)::int n FROM notifications')).rows[0].n, 1)
})

test('operations isolates a real PostgreSQL delivery error and an authorized immediate retry succeeds', async t => {
  const h = await harness(t), manager = await h.login(0), student = await h.login(1)
  await h.pool.query(`CREATE FUNCTION delivery_outage() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'test delivery outage' USING ERRCODE='P0001'; END $$;
    CREATE TRIGGER delivery_outage BEFORE INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION delivery_outage()`)
  const made = await booking(h, student, manager)
  assert.equal(made.approved.status, 200)
  const event = (await h.pool.query('SELECT * FROM outbox_events')).rows[0]
  assert.equal(event.last_error, 'P0001')
  assert.equal(event.processed_at, null)
  assert.equal((await h.pool.query('SELECT status FROM borrow_requests WHERE id=$1', [made.request.id])).rows[0].status, 'APPROVED')
  await h.pool.query('DROP TRIGGER delivery_outage ON notifications')
  const retried = await h.request('/admin/outbox-events/' + event.id + '/retry', { method: 'POST', body: {}, session: manager })
  assert.equal(retried.status, 200)
  assert.ok(retried.data.processedAt)
  assert.equal(retried.data.attempts, 2)
  const audit = await h.request('/admin/audit-events?action=RETRY', { session: manager })
  assert.equal(audit.data.items[0].actorId, manager.id)
})

test('operations audits a penalty whose primary key is loan_id', async t => {
  const h = await harness(t), manager = await h.login(0), student = await h.login(1)
  const made = await booking(h, student, manager); assert.equal(made.approved.status, 200)
  h.setNow('2026-12-15T13:10:00+07:00')
  const context = await h.request('/admin/requests/' + made.request.id + '/checkout', { session: manager })
  const body = { condition: 'GOOD', lines: context.data.lines.map(line => ({ accessoryId: line.accessoryId, actualQuantity: line.expectedQuantity })) }
  const checked = await h.request('/admin/requests/' + made.request.id + '/checkout', { method: 'POST', body, session: manager })
  assert.equal(checked.status, 201)
  h.setNow('2026-12-16T13:31:00+07:00')
  const returned = await h.request('/admin/loans/' + checked.data.id + '/return', { method: 'POST', body, session: manager })
  assert.equal(returned.status, 200)
  const audit = await h.request('/admin/audit-events?entityType=penalties', { session: manager })
  assert.equal(audit.data.items.length, 1)
  assert.equal(audit.data.items[0].entityId, String(checked.data.id))
  assert.equal(audit.data.items[0].actorId, manager.id)
})

test('operations migration upgrades version 7 without rewriting history and reruns safely', async t => {
  const schema = 'operations_migration_' + randomBytes(8).toString('hex')
  const admin = createPool(process.env.TEST_DATABASE_URL)
  await admin.query('CREATE SCHEMA ' + schema)
  const connection = new URL(process.env.TEST_DATABASE_URL)
  connection.searchParams.set('options', '-c search_path=' + schema + ',public')
  const pool = createPool(connection.href)
  t.after(async () => { await pool.end(); await admin.query('DROP SCHEMA ' + schema + ' CASCADE'); await admin.end() })
  await pool.query('CREATE TABLE schema_migrations(name text PRIMARY KEY)')
  const directory = new URL('../migrations/', import.meta.url)
  for (const name of (await readdir(directory)).filter(name => /^00[1-7]_.*\.sql$/.test(name)).sort()) {
    await pool.query(await readFile(new URL(name, directory), 'utf8'))
    await pool.query('INSERT INTO schema_migrations VALUES($1)', [name])
  }
  await seed(pool, { MANAGER: 'migration-only-password', STUDENT: 'migration-only-password' })
  const entry = (await pool.query(`INSERT INTO borrow_requests(student_id,unit_id,pickup_at,due_at)
    SELECT (SELECT id FROM users WHERE role='STUDENT' ORDER BY id LIMIT 1),id,
      '2026-12-15T13:00+07','2026-12-16T13:00+07' FROM inventory_units WHERE code='A01' RETURNING *`)).rows[0]
  await pool.query(`INSERT INTO notifications(user_id,request_id,type,dedupe_key,created_at)
    VALUES($1,$2,'REQUEST_APPROVED','legacy-approved','2026-12-10T09:00+07')`, [entry.student_id, entry.id])
  const before = (await pool.query('SELECT * FROM notifications')).rows[0]
  assert.deepEqual(await migrate(pool), ['008_operations.sql'])
  assert.deepEqual(await migrate(pool), [])
  const after = (await pool.query('SELECT * FROM notifications')).rows[0]
  assert.equal(after.read_at, null)
  delete after.read_at
  assert.deepEqual(after, before)
  assert.equal((await pool.query('SELECT count(*)::int n FROM outbox_events')).rows[0].n, 0)
  assert.equal((await pool.query('SELECT count(*)::int n FROM audit_events')).rows[0].n, 0)
  await pool.query("UPDATE inventory_units SET condition='WORN' WHERE code='A01'")
  assert.equal((await pool.query('SELECT actor_id FROM audit_events')).rows[0].actor_id, null)
})

test('automatic queue maintenance is attributed to system rather than the student whose read triggered it', async t => {
  const h = await harness(t), reader = await h.login(1), waiting = await h.login(2)
  const entry = (await h.pool.query(`INSERT INTO waitlist_entries(student_id,item_model_id,pickup_at,due_at)
    SELECT $1,id,'2026-12-15T13:00+07','2026-12-16T13:00+07' FROM item_models LIMIT 1 RETURNING id`, [waiting.id])).rows[0]
  assert.equal((await h.request('/waitlist/me', { session: reader })).status, 200)
  const generated = (await h.pool.query(`SELECT actor_id FROM audit_events WHERE
    (entity_type='waitlist_entries' AND entity_id=$1 AND action='UPDATE') OR entity_type='waitlist_offers'`, [String(entry.id)])).rows
  assert.ok(generated.length >= 2)
  assert.ok(generated.every(row => row.actor_id === null), JSON.stringify(generated))
})

test('HTTP expiry entry point waits for the shared scheduler before mutating a reservation', async t => {
  const h = await harness(t), manager = await h.login(0), student = await h.login(1)
  const created = await h.request('/requests', { method: 'POST', session: student,
    body: { unitId: 'A01', pickupAt: '2026-12-14T09:00+07:00', dueAt: '2026-12-14T17:00+07:00' } })
  assert.equal((await h.request('/admin/requests/' + created.data.id + '/approve', { method: 'POST', body: {}, session: manager })).status, 200)
  const blocker = await h.pool.connect()
  await blocker.query('BEGIN')
  await blocker.query('SELECT pg_advisory_xact_lock(hashtext(current_schema()),55005)')
  let pid, finished = false
  const observed = new Proxy(h.pool, { get(target, name) {
    if (name === 'connect') return async () => {
      const client = await target.connect()
      pid = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
      return client
    }
    const value = Reflect.get(target, name)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  const expired = expireReservations(observed, Date.parse('2026-12-14T09:31+07:00'))
    .then(() => { finished = true; return null }, error => { finished = true; return error })
  try {
    let waiting = false
    const deadline = Date.now() + 5000
    while (!finished && Date.now() < deadline) {
      if (pid) waiting = (await h.pool.query("SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND wait_event='advisory'", [pid])).rowCount > 0
      if (waiting) break
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.ok(waiting, 'Expiry must wait for the scheduler before changing requests/reservations')
    assert.equal((await h.pool.query('SELECT status FROM borrow_requests WHERE id=$1', [created.data.id])).rows[0].status, 'APPROVED')
  } finally {
    await blocker.query('ROLLBACK'); blocker.release()
    assert.equal(await expired, null)
  }
  assert.equal((await h.pool.query('SELECT status FROM borrow_requests WHERE id=$1', [created.data.id])).rows[0].status, 'EXPIRED')
})
