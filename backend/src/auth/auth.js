import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { HttpError, invalid, object, text } from '../http.js'
import { verifyPassword } from './password.js'
import { setActor } from '../operations/context.js'

const sessionMs = 8 * 60 * 60 * 1000
const tokenPattern = /^[a-f0-9]{64}$/
const digest = token => createHash('sha256').update(token).digest('hex')
const token = () => randomBytes(32).toString('hex')
const publicUser = ({ id, displayName, role }) => ({ id, displayName, role })

function cookieToken(request, cookieName) {
  const entries = (request.get('cookie') || '').split(';')
  const match = entries.find(entry => entry.trimStart().startsWith(cookieName + '='))
  const value = match?.trim().slice(cookieName.length + 1)
  return tokenPattern.test(value ?? '') ? value : null
}

function requireSameOrigin(request, appOrigin, secureCookies) {
  const origin = request.get('origin')
  const expected = appOrigin || (secureCookies ? 'https://' : 'http://') + request.get('host')
  if (origin && origin !== expected) {
    throw new HttpError(403, 'INVALID_ORIGIN', 'Nguồn yêu cầu không hợp lệ.')
  }
}

function requireJsonMutation(request, appOrigin, secureCookies) {
  if (!request.is('application/json')) {
    throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Gửi dữ liệu với Content-Type application/json.')
  }
  requireSameOrigin(request, appOrigin, secureCookies)
}

export function createLoginLimiter() {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 15,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'LOGIN_RATE_LIMIT', message: 'Thử đăng nhập quá nhiều lần. Vui lòng thử lại sau.' } },
  })
}

export function createAuth(pool, {
  secureCookies = false, appOrigin, role,
  cookieName = 'campusshare_session', cookiePath = '/', loginLimiter = createLoginLimiter(),
} = {}) {
  const router = Router()
  const cookie = { httpOnly: true, sameSite: 'lax', secure: secureCookies, path: cookiePath }
  const unauthorized = () => new HttpError(401, 'UNAUTHENTICATED', 'Bạn cần đăng nhập.')

  function requirePortalRole(user) {
    if (role && user.role !== role) {
      const portal = role === 'MANAGER' ? 'quản lý' : 'sinh viên'
      throw new HttpError(403, 'FORBIDDEN', 'Cổng này dành cho tài khoản ' + portal + '.')
    }
  }

  async function requireSession(request, _response, next) {
    const value = cookieToken(request, cookieName)
    if (!value) throw unauthorized()
    const hash = digest(value)
    const { rows } = await pool.query(
      `SELECT u.id, u.display_name AS "displayName", u.role, s.csrf_token AS "csrfToken"
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > CURRENT_TIMESTAMP AND u.active`,
      [hash],
    )
    if (!rows.length) throw unauthorized()
    requirePortalRole(rows[0])
    request.auth = { ...rows[0], hash }
    setActor(request.auth.id)
    next()
  }

  function requireManager(request, _response, next) {
    if (request.auth.role !== 'MANAGER') {
      throw new HttpError(403, 'FORBIDDEN', 'Chỉ quản lý kho có thể thực hiện thao tác này.')
    }
    next()
  }

  function checkCsrf(request) {
    const supplied = request.get('x-csrf-token') ?? ''
    if (!tokenPattern.test(supplied) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(request.auth.csrfToken))) {
      throw new HttpError(403, 'INVALID_CSRF_TOKEN', 'Phiên xác nhận đã hết hạn. Tải lại trang rồi thử lại.')
    }
  }

  function requireCsrf(request, _response, next) {
    requireJsonMutation(request, appOrigin, secureCookies)
    checkCsrf(request)
    next()
  }

  function requirePhotoCsrf(request, _response, next) {
    requireSameOrigin(request, appOrigin, secureCookies)
    checkCsrf(request)
    next()
  }

  router.post('/login', loginLimiter, async (request, response) => {
    requireJsonMutation(request, appOrigin, secureCookies)
    const { email, password } = object(request.body)
    const address = text(email, 'Email', 254).toLowerCase()
    if (typeof password !== 'string' || !password.length || password.length > 128) invalid('Mật khẩu không hợp lệ.')

    const { rows: [user] } = await pool.query(
      'SELECT id, display_name AS "displayName", role, password_hash FROM users WHERE email = $1 AND active',
      [address],
    )
    if (!await verifyPassword(password, user?.password_hash)) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email hoặc mật khẩu không đúng.')
    }

    requirePortalRole(user)
    const session = token()
    const csrfToken = token()
    const previous = cookieToken(request, cookieName)
    await pool.query(
      `WITH removed AS (DELETE FROM sessions WHERE token_hash = $1 OR expires_at <= CURRENT_TIMESTAMP)
       INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at) VALUES ($2, $3, $4, $5)`,
      [previous ? digest(previous) : null, digest(session), user.id, csrfToken, new Date(Date.now() + sessionMs)],
    )
    response.cookie(cookieName, session, { ...cookie, maxAge: sessionMs })
    response.json({ ...publicUser(user), csrfToken })
  })

  router.get('/me', requireSession, (request, response) => {
    response.json({ ...publicUser(request.auth), csrfToken: request.auth.csrfToken })
  })

  router.post('/logout', requireSession, requireCsrf, async (request, response) => {
    await pool.query('DELETE FROM sessions WHERE token_hash = $1', [request.auth.hash])
    response.clearCookie(cookieName, cookie).sendStatus(204)
  })

  return { router, requireSession, requireManager, requireCsrf, requirePhotoCsrf }
}
