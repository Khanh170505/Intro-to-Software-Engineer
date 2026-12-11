import express, { Router } from 'express'
import { createAuth, createLoginLimiter } from './auth/auth.js'
import { createBorrowing, expireReservations } from './borrowing/borrowing.js'
import { createCatalog } from './catalog.js'
import { createInspectionPhotos } from './loans/inspection-photos.js'
import { createLoans } from './loans/loans.js'
import { createPickupRecovery } from './borrowing/pickup-recovery.js'
import { HttpError, sendError } from './http.js'
import { createQr } from './qr.js'
import { createPolicy } from './policy/policy.js'
import { createRenewals } from './renewals/renewals.js'
import { createWaitlist, runWaitlistMaintenance } from './waitlist/waitlist.js'
import { createIncidents } from './incidents.js'
import { createRecommendations } from './recommendations.js'
import { createReports } from './reports.js'
import { actorContext } from './operations/context.js'
import { createOperations } from './operations/routes.js'

function createApi(pool, options) {
  const clock = options.clock ?? Date.now
  options = { ...options, afterRelease: async () => {
    await expireReservations(pool, clock())
    await runWaitlistMaintenance(pool, clock)
  } }
  const router = Router()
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
  router.use(createPolicy(pool, auth, options))
  router.use(createRenewals(pool, auth, options))
  router.use(createWaitlist(pool, auth, options))
  router.use(createQr(pool, auth, options))
  router.use(createIncidents(pool, auth, options))
  router.use(createRecommendations(pool, auth, options))
  router.use(createReports(pool, auth, options))
  router.use(createOperations(pool, auth, options))
  router.use(createBorrowing(pool, auth, options))
  router.use(createInspectionPhotos(pool, auth, options))
  router.use(createLoans(pool, auth, options))
  router.use(createPickupRecovery(pool, auth, options))
  router.use('/admin', admin)
  router.use(catalog)
  return router
}

export function createApp(pool, options = {}) {
  const app = express()
  app.disable('x-powered-by')
  app.use(actorContext)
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
