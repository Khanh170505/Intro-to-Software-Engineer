import { createApp } from './app.js'
import { createPool } from './db/db.js'
import { runLoanMaintenance } from './loans/loan-maintenance.js'

const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || 3000)
const secureCookies = process.env.COOKIE_SECURE === undefined
  ? process.env.NODE_ENV === 'production'
  : process.env.COOKIE_SECURE === 'true'

if (process.env.NODE_ENV === 'production' && !secureCookies) {
  throw new Error('Môi trường production yêu cầu COOKIE_SECURE=true và HTTPS.')
}
const pool = createPool()
const app = createApp(pool, {
  secureCookies,
  appOrigin: process.env.APP_ORIGIN,
  studentOrigin: process.env.STUDENT_APP_ORIGIN,
  adminOrigin: process.env.ADMIN_APP_ORIGIN,
  pickupLocation: process.env.PICKUP_LOCATION?.trim() || undefined,
  trustProxy: process.env.TRUST_PROXY_HOPS ? Number(process.env.TRUST_PROXY_HOPS) : false,
})
const server = app.listen(port, host, () => {
  console.log(`CampusShare đang chạy tại http://${host}:${server.address().port}`)
})
let maintenance = Promise.resolve()
let running = false
function tick() {
  if (running) return
  running = true
  maintenance = runLoanMaintenance(pool).catch(error => {
    console.error('Tác vụ giao nhận chưa chạy được:', error.code ?? error.name)
  }).finally(() => { running = false })
}
tick()
const timer = setInterval(tick, 60_000)
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    clearInterval(timer)
    server.close(async () => {
      await maintenance
      await pool.end()
    })
  })
}
