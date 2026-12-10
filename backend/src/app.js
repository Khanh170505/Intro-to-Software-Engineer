import express, { Router } from 'express'
import { createAuth, createLoginLimiter } from './auth/auth.js'
import { createBorrowing } from './borrowing/borrowing.js'
import { createCatalog } from './catalog.js'
import { createInspectionPhotos } from './loans/inspection-photos.js'
import { createLoans } from './loans/loans.js'
import { createPickupRecovery } from './borrowing/pickup-recovery.js'
import { HttpError, sendError } from './http.js'
import { createIncidents } from './incidents.js'
import { createExtensions } from './loans/extensions.js'
import { createPolicy } from './policy.js'
import { createRecommendations } from './recommendations.js'
import { createReports } from './reports.js'
import { createScan } from './scan.js'
import { createWaitlist, reviewWaitlist } from './waitlist/waitlist.js'

function createApi(pool, base) {
  const router = Router()
  const clock = base.clock ?? Date.now
  // Sau khi lịch được giải phóng hoặc thiết bị sẵn sàng lại, xét danh sách chờ ngay.
  const afterRelease = async () => {
    try {
      await reviewWaitlist(pool, clock())
    } catch (error) {
      console.error('Chưa xét được danh sách chờ:', error.code ?? error.name)
    }
  }
  const options = { ...base, afterRelease }
  const auth = createAuth(pool, options)
  const { catalog, admin } = createCatalog(pool, auth, options)
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  }, express.json({ limit: '32kb' }))

  router.get('/health', async (_request, response) => {
    try {
      await pool.query('SELECT 1')
      response.json({ status: 'ok' })
    } catch {
      throw new HttpError(503, 'DATABASE_UNAVAILABLE', 'PostgreSQL chưa sẵn sàng.')
    }
  })
  router.use('/auth', auth.router)
  router.use(createBorrowing(pool, auth, options))
  router.use(createInspectionPhotos(pool, auth, options))
  router.use(createLoans(pool, auth, options))
  router.use(createPickupRecovery(pool, auth, options))
  router.use(createWaitlist(pool, auth, options))
  router.use(createExtensions(pool, auth, options))
  router.use(createIncidents(pool, auth, options))
  router.use(createPolicy(pool, auth, options))
  router.use(createScan(pool, auth, options))
  router.use(createRecommendations(pool, auth, options))
  router.use(createReports(pool, auth, options))
  router.use('/admin', admin)
  router.use(catalog)
  return router
}

export function createApp(pool, options = {}) {
  const app = express()
  app.disable('x-powered-by')
  if (options.trustProxy) app.set('trust proxy', options.trustProxy)

  const common = { ...options, loginLimiter: createLoginLimiter() }
  app.use('/api/v1', createApi(pool, common))
  app.use('/student-api/v1', createApi(pool, {
    ...common, appOrigin: options.studentOrigin, role: 'STUDENT',
    cookieName: 'campusshare_student_session', cookiePath: '/student-api/v1',
  }))
  app.use('/admin-api/v1', createApi(pool, {
    ...common, appOrigin: options.adminOrigin, role: 'MANAGER',
    cookieName: 'campusshare_admin_session', cookiePath: '/admin-api/v1',
  }))
  app.use((_request, _response, next) => next(new HttpError(404, 'NOT_FOUND', 'Không tìm thấy đường dẫn API.')))
  app.use(sendError)
  return app
}
