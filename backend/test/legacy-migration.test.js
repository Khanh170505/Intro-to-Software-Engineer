import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { createPool } from '../src/db/db.js'
import { migrate } from '../src/db/migrate.js'
import { seed } from '../src/db/seed.js'

test('merging PR1 upgrades the teammate schema without losing policy, offers, renewals or incidents', async t => {
  const schema = 'legacy_' + randomBytes(8).toString('hex')
  const admin = createPool(process.env.TEST_DATABASE_URL)
  await admin.query('CREATE SCHEMA ' + schema)
  const url = new URL(process.env.TEST_DATABASE_URL)
  url.searchParams.set('options', '-c search_path=' + schema + ',public')
  const pool = createPool(url.href)
  let server
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    await pool.end()
    try { await admin.query('DROP SCHEMA ' + schema + ' CASCADE') } finally { await admin.end() }
  })
  await pool.query('CREATE TABLE schema_migrations(name text PRIMARY KEY)')
  for (const name of ['001_core.sql', '002_borrowing.sql', '003_loans.sql']) {
    await pool.query(await readFile(new URL('../migrations/' + name, import.meta.url), 'utf8'))
    await pool.query('INSERT INTO schema_migrations VALUES($1)', [name])
  }
  for (const name of ['004_waitlist_policy.sql', '005_repairs_kits_tags.sql']) {
    await pool.query(await readFile(new URL('./fixtures/legacy_' + name, import.meta.url), 'utf8'))
    await pool.query('INSERT INTO schema_migrations VALUES($1)', [name])
  }
  await seed(pool, { MANAGER: 'migration-test-only', STUDENT: 'migration-test-only' })
  await pool.query('UPDATE lending_policy SET max_active_items=3,max_loan_hours=96')
  const { rows: [unit] } = await pool.query("SELECT id,item_model_id FROM inventory_units WHERE code='A01'")
  const { rows: [part] } = await pool.query("INSERT INTO inventory_units(item_model_id,code) VALUES($1,'B-LEGACY') RETURNING id", [unit.item_model_id])
  await pool.query('INSERT INTO kit_components(kit_unit_id,component_unit_id) VALUES($1,$2)', [unit.id, part.id])
  const { rows: [partAccessory] } = await pool.query("INSERT INTO unit_accessories(unit_id,name,expected_quantity) VALUES($1,'Cáp cũ',1) RETURNING id", [part.id])
  const { rows: students } = await pool.query("SELECT id FROM users WHERE role='STUDENT' ORDER BY id")
  const { rows: [request] } = await pool.query(`INSERT INTO borrow_requests(student_id,unit_id,pickup_at,due_at,status,policy_snapshot)
    VALUES($1,$2,'2026-12-14T13:00+07','2026-12-15T13:00+07','CHECKED_OUT',$3) RETURNING id`,
  [students[0].id, unit.id, { maxActiveItems: 3, maxLoanHours: 96 }])
  const { rows: [loan] } = await pool.query(`INSERT INTO loans(request_id,unit_id,student_id,checked_out_at,due_at)
    VALUES($1,$2,$3,'2026-12-14T13:00+07','2026-12-15T13:00+07') RETURNING id`, [request.id, unit.id, students[0].id])
  await pool.query(`INSERT INTO reservations(unit_id,request_id,slot,status) VALUES($1,$2,tstzrange('2026-12-14T13:00+07','2026-12-15T13:00+07','[)'),'CONFIRMED')`, [unit.id, request.id])
  const { rows: [entry] } = await pool.query(`INSERT INTO waitlist_entries(student_id,item_model_id,pickup_at,due_at,status,created_at)
    VALUES($1,$2,'2026-12-16T16:00+07','2026-12-17T16:00+07','OFFERED','2026-12-14T10:00+07') RETURNING id`, [students[1].id, unit.item_model_id])
  const { rows: [reservation] } = await pool.query(`INSERT INTO reservations(unit_id,slot,status,expires_at)
    VALUES($1,tstzrange('2026-12-16T16:00+07','2026-12-17T16:00+07','[)'),'HELD','2026-12-15T16:00+07') RETURNING id`, [unit.id])
  const { rows: [offer] } = await pool.query(`INSERT INTO waitlist_offers(entry_id,unit_id,reservation_id,pickup_at,due_at,respond_by,created_at)
    VALUES($1,$2,$3,'2026-12-16T16:00+07','2026-12-17T16:00+07','2026-12-15T16:00+07','2026-12-14T10:00+07') RETURNING id`, [entry.id, unit.id, reservation.id])
  await pool.query(`INSERT INTO notifications(user_id,waitlist_offer_id,type,dedupe_key) VALUES($1,$2,'WAITLIST_OFFERED','legacy-offer')`, [students[1].id, offer.id])
  await pool.query(`INSERT INTO extension_requests(loan_id,student_id,previous_due_at,requested_due_at,created_at)
    VALUES($1,$2,'2026-12-15T13:00+07','2026-12-16T13:00+07','2026-12-14T14:00+07')`, [loan.id, students[0].id])
  await pool.query(`INSERT INTO incidents(unit_id,loan_id,reported_by,description,created_at)
    VALUES($1,$2,$3,'Existing incident','2026-12-14T14:00+07')`, [unit.id, loan.id, students[0].id])
  const manager = (await pool.query("SELECT id FROM users WHERE role='MANAGER' LIMIT 1")).rows[0]
  const { rows: [inspection] } = await pool.query(`INSERT INTO inspections(loan_id,kind,recorded_by,recorded_at,condition)
    VALUES($1,'CHECKOUT',$2,'2026-12-14T13:00+07','GOOD') RETURNING id`, [loan.id, manager.id])
  await pool.query(`INSERT INTO inspection_lines(inspection_id,accessory_id,accessory_name,expected_quantity,actual_quantity,damaged)
    VALUES($1,$2,'Thành phần B-LEGACY',1,1,false),($1,$3,'B-LEGACY · Cáp cũ',1,1,false)`, [inspection.id, 1000000000 + part.id, partAccessory.id])
  await pool.query('DELETE FROM unit_accessories WHERE id=$1', [partAccessory.id])
  for (let i = 0; i < 2; i++) await pool.query(`INSERT INTO waitlist_entries(student_id,item_model_id,pickup_at,due_at,status,created_at)
    VALUES($1,$2,'2026-12-18T10:00+07','2026-12-18T12:00+07','FULFILLED','2026-12-14T09:00+07')`, [students[0].id, unit.item_model_id])
  const applied = await migrate(pool)
  assert.equal(applied.includes('007_repairs_kits_tags.sql'), true)
  assert.deepEqual(await migrate(pool), [])
  assert.equal((await pool.query('SELECT max_active_loans FROM borrow_policies')).rows[0].max_active_loans, 3)
  assert.equal((await pool.query('SELECT policy_snapshot FROM borrow_requests')).rows[0].policy_snapshot.maxLoanHours, 96)
  assert.equal((await pool.query('SELECT status FROM waitlist_entries')).rows[0].status, 'OFFERED')
  assert.equal((await pool.query('SELECT reservation_id FROM waitlist_offers')).rows[0].reservation_id, reservation.id)
  const notice = (await pool.query("SELECT offer_id,payload FROM notifications WHERE dedupe_key='legacy-offer'")).rows[0]
  assert.equal(notice.offer_id, offer.id)
  assert.equal(notice.payload.unitCode, 'A01')
  assert.equal((await pool.query('SELECT loan_id FROM loan_renewals')).rows[0].loan_id, loan.id)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM incidents')).rows[0].n, 1)
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM waitlist_entries WHERE status='FULFILLED'")).rows[0].n, 2)
  const restoredLines = (await pool.query('SELECT * FROM inspection_lines WHERE inspection_id=$1 ORDER BY accessory_id DESC', [inspection.id])).rows
  assert.equal(restoredLines[0].component_unit_id, part.id)
  assert.equal(restoredLines[1].source_unit_id, part.id)
  const next = await pool.query(`INSERT INTO waitlist_entries(student_id,item_model_id,pickup_at,due_at)
    VALUES($1,$2,'2026-12-18T10:00+07','2026-12-18T12:00+07') RETURNING id`, [students[0].id, unit.item_model_id])
  assert.equal(next.rows[0].id > entry.id, true)
  const { createApp } = await import('../src/app.js')
  await new Promise(resolve => { server = createApp(pool, { clock: () => Date.parse('2026-12-14T14:00:00+07:00') }).listen(0, '127.0.0.1', resolve) })
  const origin = 'http://127.0.0.1:' + server.address().port
  const auth = await fetch(origin + '/api/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'quanly@campusshare.test', password: 'migration-test-only' }) })
  const account = await auth.json()
  const returned = await fetch(origin + '/api/v1/admin/loans/' + loan.id + '/return', { method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: auth.headers.get('set-cookie').split(';')[0], 'X-CSRF-Token': account.csrfToken },
    body: JSON.stringify({ condition: 'LOST', lines: [], notes: 'Mất bộ đã giao trước khi nâng cấp.' }),
  })
  assert.equal(returned.status, 200)
  assert.equal((await pool.query('SELECT condition FROM inventory_units WHERE id=$1', [part.id])).rows[0].condition, 'MISSING')
})
