import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createApp } from '../src/app.js'
import { createPool } from '../src/db/db.js'
import { migrate } from '../src/db/migrate.js'
import { seed, demoAccounts } from '../src/db/seed.js'

export async function harness(t, initialTime = '2026-12-14T08:30:00+07:00', options = {}) {
  const database = process.env.TEST_DATABASE_URL
  if (!database) throw new Error('TEST_DATABASE_URL is required')
  const schema = 'upgrade_' + randomBytes(8).toString('hex')
  const admin = createPool(database)
  await admin.query('CREATE SCHEMA ' + schema)
  const connection = new URL(database)
  connection.searchParams.set('options', '-c search_path=' + schema + ',public')
  const pool = createPool(connection.href)
  let server
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    await pool.end()
    try { await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE') }
    finally { await admin.end() }
  })
  await migrate(pool)
  const password = 'test-' + randomBytes(16).toString('hex')
  await seed(pool, { MANAGER: password, STUDENT: password })
  let now = Date.parse(initialTime)
  server = createApp(options.wrapPool ? options.wrapPool(pool) : pool, { clock: () => now }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  async function request(path, { method = 'GET', body, session, csrf = true } = {}) {
    const headers = { Origin: origin }
    if (session) {
      headers.Cookie = session.cookie
      if (csrf) headers['X-CSRF-Token'] = session.csrfToken
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const response = await fetch(origin + '/api/v1' + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: response.status, data: response.status === 204 ? null : await response.json(), headers: response.headers }
  }
  async function login(index) {
    const result = await request('/auth/login', {
      method: 'POST', body: { email: demoAccounts[index].email, password },
    })
    if (result.status !== 200) throw new Error('Login failed: ' + JSON.stringify(result.data))
    return { ...result.data, cookie: result.headers.get('set-cookie').split(';')[0] }
  }
  return { pool, request, login, setNow: value => { now = Date.parse(value) } }
}
