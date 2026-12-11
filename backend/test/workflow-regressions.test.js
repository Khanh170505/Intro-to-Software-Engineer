import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { harness } from '../test-support/harness.js'

const range = { pickupAt: '2026-12-15T13:00:00+07:00', dueAt: '2026-12-16T13:00:00+07:00' }
const deferred = () => {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

async function setup(t, options) {
  const h = await harness(t, undefined, options)
  h.manager = await h.login(0)
  h.student = await h.login(1)
  h.post = (path, body = {}, session = h.manager) => h.request(path, { method: 'POST', body, session })
  h.patch = (id, body) => h.request(`/admin/units/${id}`, { method: 'PATCH', body, session: h.manager })
  h.unit = (await h.pool.query("SELECT * FROM inventory_units WHERE code='A01'")).rows[0]
  return h
}

async function sharedKits(h) {
  const partModel = (await h.pool.query(`INSERT INTO item_models(category_id,name)
    SELECT category_id,'Replacement parts' FROM item_models WHERE id=$1 RETURNING id`, [h.unit.item_model_id])).rows[0].id
  const units = (await h.pool.query(`INSERT INTO inventory_units(item_model_id,code)
    VALUES($1,'KIT-B'),($2,'P1'),($2,'P2'),($2,'P3') RETURNING id,code`, [h.unit.item_model_id, partModel])).rows
  const replacement = units.find(unit => unit.code === 'KIT-B')
  for (const [id, codes] of [[h.unit.id, ['P1', 'P2']], [replacement.id, ['P1', 'P3']]]) {
    const result = await h.request(`/admin/units/${id}/components`, { method: 'PUT', body: { codes }, session: h.manager })
    assert.equal(result.status, 200, JSON.stringify(result.data))
  }
  const requested = await h.post('/requests', { unitId: h.unit.id, ...range }, h.student)
  assert.equal(requested.status, 201)
  assert.equal((await h.post(`/admin/requests/${requested.data.id}/approve`)).status, 200)
  assert.equal((await h.patch(h.unit.id, { condition: 'DAMAGED', maintenanceStatus: 'NEEDS_INSPECTION' })).status, 200)
  return { replacement, units, requestId: requested.data.id }
}

test('substitution transfers its own root and child holds to a kit sharing a healthy component', async t => {
  const h = await setup(t)
  const { requestId, replacement, units } = await sharedKits(h)
  const result = await h.post(`/admin/requests/${requestId}/resolve-unavailable`)
  assert.equal(result.status, 200)
  assert.equal(result.data.status, 'APPROVED')
  assert.equal(result.data.unitId, replacement.id)
  const root = (await h.pool.query('SELECT * FROM reservations WHERE request_id=$1', [requestId])).rows[0]
  assert.equal(root.unit_id, replacement.id)
  assert.equal(root.status, 'CONFIRMED')
  const children = (await h.pool.query(`SELECT u.code,s.status,s.slot=s2.slot AS same_slot
    FROM reservations s JOIN reservations s2 ON s2.id=s.parent_reservation_id
    JOIN inventory_units u ON u.id=s.unit_id WHERE s.parent_reservation_id=$1 ORDER BY u.code`, [root.id])).rows
  assert.deepEqual(children, [
    { code: 'P1', status: 'CONFIRMED', same_slot: true },
    { code: 'P3', status: 'CONFIRMED', same_slot: true },
  ])
  assert.equal((await h.pool.query("SELECT 1 FROM reservations WHERE unit_id=$1 AND status IN ('CONFIRMED','HELD')",
    [units.find(unit => unit.code === 'P2').id])).rowCount, 0)
})

test('substitution preserves a foreign hold on the replacement component', async t => {
  const h = await setup(t)
  const { requestId, units } = await sharedKits(h)
  const foreign = (await h.pool.query(`INSERT INTO reservations(unit_id,slot,status,expires_at)
    VALUES($1,tstzrange($2,$3,'[)'),'HELD',$4) RETURNING *`,
  [units.find(unit => unit.code === 'P3').id, range.pickupAt, range.dueAt, '2026-12-15T12:00:00+07:00'])).rows[0]
  const result = await h.post(`/admin/requests/${requestId}/resolve-unavailable`)
  assert.equal(result.status, 200)
  assert.equal(result.data.status, 'CANCELLED')
  assert.deepEqual((await h.pool.query('SELECT * FROM reservations WHERE id=$1', [foreign.id])).rows[0], foreign)
  assert.equal((await h.pool.query(`SELECT 1 FROM reservations WHERE (request_id=$1 OR parent_reservation_id IN
    (SELECT id FROM reservations WHERE request_id=$1)) AND status<>'RELEASED'`, [requestId])).rowCount, 0)
})

test('substitution and a concurrent foreign approval cannot both reserve the replacement component', async t => {
  const h = await setup(t)
  const { requestId, units } = await sharedKits(h)
  const other = await h.login(2)
  const part = units.find(unit => unit.code === 'P3')
  const foreign = await h.post('/requests', { unitId: part.id, ...range }, other)
  assert.equal(foreign.status, 201)
  const [substitution, approval] = await Promise.all([
    h.post(`/admin/requests/${requestId}/resolve-unavailable`),
    h.post(`/admin/requests/${foreign.data.id}/approve`),
  ])
  assert.equal(substitution.status, 200)
  if (substitution.data.status === 'APPROVED') {
    assert.equal(approval.status, 409)
    assert.equal(approval.data.error.code, 'SCHEDULE_CONFLICT')
  } else {
    assert.equal(substitution.data.status, 'CANCELLED')
    assert.equal(approval.status, 200)
  }
  const owners = (await h.pool.query(`SELECT COALESCE(s.request_id,parent.request_id) AS request_id
    FROM reservations s LEFT JOIN reservations parent ON parent.id=s.parent_reservation_id
    WHERE s.unit_id=$1 AND s.status IN ('CONFIRMED','HELD')`, [part.id])).rows
  assert.deepEqual(owners, [{ request_id: substitution.data.status === 'APPROVED' ? requestId : foreign.data.id }])
})

test('failed kit reservation transfer rolls back the request, root, children and notification together', async t => {
  const h = await setup(t)
  const { requestId, replacement } = await sharedKits(h)
  const snapshot = async () => ({
    requests: (await h.pool.query('SELECT * FROM borrow_requests ORDER BY id')).rows,
    reservations: (await h.pool.query('SELECT * FROM reservations ORDER BY id')).rows,
    notifications: (await h.pool.query('SELECT * FROM notifications ORDER BY id')).rows,
  })
  const before = await snapshot()
  await h.pool.query(`CREATE FUNCTION reject_replacement() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.unit_id=${replacement.id} AND NEW.parent_reservation_id IS NULL
      THEN RAISE EXCEPTION 'Injected reservation transfer failure'; END IF; RETURN NEW; END $$`)
  await h.pool.query('CREATE TRIGGER reject_replacement BEFORE UPDATE ON reservations FOR EACH ROW EXECUTE FUNCTION reject_replacement()')
  const result = await h.post(`/admin/requests/${requestId}/resolve-unavailable`)
  assert.equal(result.status, 500)
  assert.deepEqual(await snapshot(), before)
})

test('inventory READY edit refuses unresolved incidents without changing code, condition or accessories', async t => {
  const h = await setup(t)
  const first = await h.post(`/admin/units/${h.unit.id}/incidents`, { description: 'First unresolved fault' })
  const second = await h.post(`/admin/units/${h.unit.id}/incidents`, { description: 'Second unresolved fault' })
  assert.equal(first.status, 201)
  assert.equal(second.status, 201)
  for (const stage of ['OPEN', 'IN_REPAIR']) {
    if (stage === 'IN_REPAIR') assert.equal((await h.post(`/admin/incidents/${first.data.id}/actions`, { action: 'START_REPAIR' })).status, 200)
    const before = await h.pool.query('SELECT * FROM inventory_units WHERE id=$1', [h.unit.id])
    const beforeAccessories = await h.pool.query('SELECT * FROM unit_accessories WHERE unit_id=$1 ORDER BY id', [h.unit.id])
    const edited = await h.patch(h.unit.id, { code: 'BYPASSED', condition: 'GOOD', maintenanceStatus: 'READY', accessories: [] })
    assert.equal(edited.status, 409, stage)
    assert.equal(edited.data.error.code, 'UNRESOLVED_INCIDENTS')
    assert.deepEqual((await h.pool.query('SELECT * FROM inventory_units WHERE id=$1', [h.unit.id])).rows, before.rows)
    assert.deepEqual((await h.pool.query('SELECT * FROM unit_accessories WHERE unit_id=$1 ORDER BY id', [h.unit.id])).rows, beforeAccessories.rows)
  }
  assert.equal((await h.post(`/admin/incidents/${first.data.id}/actions`, { action: 'COMPLETE' })).status, 200)
  assert.equal((await h.patch(h.unit.id, { maintenanceStatus: 'READY' })).status, 409)
  assert.equal((await h.post(`/admin/incidents/${second.data.id}/actions`, { action: 'COMPLETE' })).status, 200)
  assert.equal((await h.patch(h.unit.id, { condition: 'GOOD', maintenanceStatus: 'READY' })).status, 200)
  const state = (await h.pool.query('SELECT maintenance_status,condition FROM inventory_units WHERE id=$1', [h.unit.id])).rows[0]
  assert.deepEqual(state, { maintenance_status: 'READY', condition: 'GOOD' })
  assert.equal((await h.pool.query("SELECT 1 FROM incidents WHERE status IN ('OPEN','IN_REPAIR')")).rowCount, 0)
})

async function checkout(h) {
  const requested = await h.post('/requests', { unitId: h.unit.id, pickupAt: '2026-12-14T09:00:00+07:00', dueAt: '2026-12-15T09:00:00+07:00' }, h.student)
  assert.equal(requested.status, 201)
  assert.equal((await h.post(`/admin/requests/${requested.data.id}/approve`)).status, 200)
  h.setNow('2026-12-14T09:00:00+07:00')
  const path = `/admin/requests/${requested.data.id}/checkout`
  const checklist = await h.request(path, { session: h.manager })
  const body = { condition: 'GOOD', lines: checklist.data.lines.map(line => ({
    accessoryId: line.accessoryId, actualQuantity: line.expectedQuantity, damaged: false,
  })) }
  const checked = await h.post(path, body)
  assert.equal(checked.status, 201)
  return { loanId: checked.data.id, body }
}

for (const mutation of ['manager report', 'student report', 'repair action']) {
  test(`${mutation} owns the scheduler before acquiring any row lock`, async t => {
    let armed = false
    const atRows = deferred(), resume = deferred()
    const h = await setup(t, { wrapPool(pool) {
      return { query: (...args) => pool.query(...args), connect: async () => {
        const client = await pool.connect()
        return { release: () => client.release(), async query(sql, ...args) {
          if (armed && /FOR (?:NO KEY )?UPDATE/.test(sql)) {
            armed = false
            atRows.resolve()
            await resume.promise
          }
          return client.query(sql, ...args)
        } }
      } }
    } })
    const { loanId } = await checkout(h)
    const incident = await h.post(`/admin/units/${h.unit.id}/incidents`, { description: 'Existing fault' })
    const [path, body, session] = mutation === 'manager report'
      ? [`/admin/units/${h.unit.id}/incidents`, { description: 'Manager fault' }, h.manager]
      : mutation === 'student report' ? [`/loans/${loanId}/incidents`, { description: 'Student fault' }, h.student]
        : [`/admin/incidents/${incident.data.id}/actions`, { action: 'NOTE', notes: 'Checking fault' }, h.manager]
    armed = true
    const pending = h.post(path, body, session)
    await atRows.promise
    const observer = await h.pool.connect()
    let acquired
    try {
      await observer.query('BEGIN')
      acquired = (await observer.query('SELECT pg_try_advisory_xact_lock(hashtext(current_schema()),55005) AS acquired')).rows[0].acquired
    } finally {
      await observer.query('ROLLBACK')
      observer.release()
      resume.resolve()
    }
    const saved = await pending
    assert.equal(acquired, false, 'all incident writers coordinate with scheduling before row locks')
    assert.equal(saved.status, mutation === 'repair action' ? 200 : 201)
  })
}

test('concurrent manager incident report and return both commit without deadlock or lost state', async t => {
  let armed = false
  const atUnit = deferred(), resumeReport = deferred(), atLoan = deferred()
  const errors = []
  const h = await setup(t, { wrapPool(pool) {
    return { query: (...args) => pool.query(...args), connect: async () => {
      const client = await pool.connect()
      await client.query('SET statement_timeout=5000')
      return { release: () => client.release(), async query(sql, ...args) {
        let result
        try { result = await client.query(sql, ...args) }
        catch (error) { errors.push(error.code); throw error }
        if (armed && sql === 'SELECT id FROM inventory_units WHERE id = $1 FOR NO KEY UPDATE') {
          atUnit.resolve()
          await resumeReport.promise
        }
        if (armed && sql === 'SELECT * FROM loans WHERE id = $1 FOR UPDATE') atLoan.resolve()
        return result
      } }
    } }
  } })
  const { loanId, body } = await checkout(h)
  armed = true
  const reporting = h.post(`/admin/units/${h.unit.id}/incidents`, { description: 'Fault reported while receiving return' })
  await atUnit.promise
  const returning = h.post(`/admin/loans/${loanId}/return`, body)
  let schedulerWait = false
  try {
    // With the fix, return waits on the report's scheduler lock. The old code
    // acquires the loan instead; releasing the report then reproduces 40P01.
    for (let attempt = 0; attempt < 100; attempt++) {
      const waiting = await h.pool.query(`SELECT 1 FROM pg_locks waiting JOIN pg_locks owner
        ON waiting.locktype=owner.locktype AND waiting.classid=owner.classid AND waiting.objid=owner.objid
        AND waiting.objsubid=owner.objsubid AND waiting.database=owner.database
        WHERE waiting.locktype='advisory' AND NOT waiting.granted AND owner.granted
          AND waiting.classid=hashtext(current_schema())::oid AND waiting.objid=55005::oid`)
      if (waiting.rowCount) { schedulerWait = true; break }
      if (await Promise.race([atLoan.promise.then(() => true), delay(20, false)])) break
    }
  } finally { resumeReport.resolve() }
  const [reported, returned] = await Promise.all([reporting, returning])
  armed = false
  assert.equal(reported.status, 201, JSON.stringify({ result: reported.data, errors }))
  assert.equal(returned.status, 200, JSON.stringify({ result: returned.data, errors }))
  assert.equal(schedulerWait, true, 'return waits at scheduler instead of taking loan while report owns unit')
  assert.deepEqual(errors, [])
  const loan = (await h.pool.query('SELECT closed_at,outcome FROM loans WHERE id=$1', [loanId])).rows[0]
  assert.ok(loan.closed_at)
  assert.equal(loan.outcome, 'RETURNED')
  const incidents = (await h.pool.query('SELECT id,loan_id,status FROM incidents WHERE unit_id=$1', [h.unit.id])).rows
  assert.deepEqual(incidents, [{ id: reported.data.id, loan_id: loanId, status: 'OPEN' }])
  assert.equal((await h.pool.query('SELECT maintenance_status FROM inventory_units WHERE id=$1', [h.unit.id])).rows[0].maintenance_status, 'NEEDS_INSPECTION')
  assert.equal((await h.pool.query("SELECT 1 FROM inspections WHERE loan_id=$1 AND kind='RETURN'", [loanId])).rowCount, 1)
})
