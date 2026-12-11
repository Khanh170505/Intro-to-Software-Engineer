import assert from 'node:assert/strict'
import { test } from 'node:test'
import { harness } from '../test-support/harness.js'
import { photoPng } from '../test-support/image-fixtures.js'

test('loan DTO includes its reported incidents and photos for student, manager and QR consumers', async t => {
  const h = await harness(t)
  const manager = await h.login(0), student = await h.login(1), other = await h.login(2)
  const post = (path, body, session = manager) => h.request(path, { method: 'POST', body, session })
  const requested = await post('/requests', {
    unitId: 'A01', pickupAt: '2026-12-14T09:00:00+07:00', dueAt: '2026-12-15T09:00:00+07:00',
  }, student)
  assert.equal(requested.status, 201)
  assert.equal((await post(`/admin/requests/${requested.data.id}/approve`, {})).status, 200)
  h.setNow('2026-12-14T09:00:00+07:00')
  const path = `/admin/requests/${requested.data.id}/checkout`
  const checklist = await h.request(path, { session: manager })
  const checked = await post(path, { condition: 'GOOD', photoIds: [], lines: checklist.data.lines.map(line => ({
    accessoryId: line.accessoryId, actualQuantity: line.expectedQuantity, damaged: false,
  })) })
  assert.equal(checked.status, 201)
  const loanId = checked.data.id
  const { rows: [photo] } = await h.pool.query(`INSERT INTO inspection_photos(uploaded_by,media_type,content,uploaded_at)
    SELECT student_id,'image/png',$2,'2026-12-14T09:00:00+07:00' FROM loans WHERE id=$1 RETURNING id`,
  [loanId, photoPng])
  const description = 'Cáp USB không cấp điện cho thiết bị.'
  const reported = await post(`/loans/${loanId}/incidents`, { description, photoIds: [photo.id] }, student)
  assert.equal(reported.status, 201, JSON.stringify(reported.data))

  const mine = await h.request('/loans/me', { session: student })
  assert.ok(Array.isArray(mine.data.items[0].incidents), 'student loan DTO must include incident history')
  const expected = { id: reported.data.id, description, status: 'OPEN', photoIds: [photo.id] }
  const history = loan => loan.incidents.map(({ id, description, status, photoIds }) => ({ id, description, status, photoIds }))
  assert.deepEqual(history(mine.data.items[0]), [expected])
  const managed = await h.request('/admin/loans', { session: manager })
  assert.deepEqual(history(managed.data.items.find(loan => loan.id === loanId)), [expected])
  const qr = await h.request('/admin/qr/A01', { session: manager })
  assert.deepEqual(history(qr.data.loans[0]), [expected])
  assert.deepEqual((await h.request('/loans/me', { session: other })).data.items, [])
})
