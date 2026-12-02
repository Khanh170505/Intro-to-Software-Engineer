import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt)
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const key = await derive(password, salt, 64, options)
  return [salt, key.toString('hex')].join(':')
}

export async function verifyPassword(password, stored) {
  // Run the same key derivation for unknown accounts.
  const [salt, saved] = (stored ?? '0'.repeat(32) + ':' + '0'.repeat(128)).split(':')
  const actual = await derive(password, salt, 64, options)
  const expected = Buffer.from(saved, 'hex')
  return Boolean(stored && expected.length === actual.length && timingSafeEqual(expected, actual))
}
