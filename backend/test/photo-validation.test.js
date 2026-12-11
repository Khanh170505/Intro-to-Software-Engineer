import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import sharp from 'sharp'
import { createApp } from '../src/app.js'
import { harness } from '../test-support/harness.js'
import { photoPng, photoJpeg, photoWebp, animatedPhotoWebp, pngWithDimensions, pngWithCorruptPixels, pngWithAnimation } from '../test-support/image-fixtures.js'

test('inspection photo upload requires complete supported images within resource limits', async t => {
  const h = await harness(t)
  const manager = await h.login(0), student = await h.login(1)
  // Separate local listener exposes multipart fetch while reusing the isolated test schema.
  const server = createApp(h.pool, { clock: () => Date.parse('2026-12-14T08:30:00+07:00') }).listen(0, '127.0.0.1')
  t.after(() => new Promise(resolve => server.close(resolve)))
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  async function upload(bytes, type, { session = manager, csrf = true, path = '/admin/inspection-photos' } = {}) {
    const body = new FormData()
    body.append('file', new Blob([bytes], { type }), 'evidence')
    const headers = { Origin: origin }
    if (session) {
      headers.Cookie = session.cookie
      if (csrf) headers['X-CSRF-Token'] = session.csrfToken
    }
    const response = await fetch(origin + '/api/v1' + path, { method: 'POST', headers, body })
    return { status: response.status, data: await response.json() }
  }
  async function rejects(bytes, type, status = 415, options) {
    const before = (await h.pool.query('SELECT count(*)::int AS total FROM inspection_photos')).rows[0].total
    const result = await upload(bytes, type, options)
    assert.equal(result.status, status, JSON.stringify(result.data))
    assert.equal(result.data.error.code, status === 413 ? 'PAYLOAD_TOO_LARGE' : 'UNSUPPORTED_MEDIA_TYPE')
    assert.equal((await h.pool.query('SELECT count(*)::int AS total FROM inspection_photos')).rows[0].total, before)
  }

  const formats = [
    ['PNG', 'image/png', photoPng, 8],
    ['JPEG', 'image/jpeg', photoJpeg, 3],
    ['WebP', 'image/webp', photoWebp, 12],
  ]
  for (const [name, type, bytes, headerLength] of formats) {
    await t.test('stores genuine ' + name + ' with original bytes and owner', async () => {
      const result = await upload(bytes, type)
      assert.equal(result.status, 201, JSON.stringify(result.data))
      const stored = (await h.pool.query('SELECT media_type, content, uploaded_by FROM inspection_photos WHERE id=$1', [result.data.photoId])).rows[0]
      assert.equal(stored.media_type, type)
      assert.deepEqual(stored.content, bytes)
      assert.equal(stored.uploaded_by, manager.id)
      assert.equal((await h.request('/inspection-photos/' + result.data.photoId, { session: student })).status, 404)
    })
    await t.test('rejects signature-only ' + name, () => rejects(bytes.subarray(0, headerLength), type))
    await t.test('rejects truncated pixel data in ' + name, () => rejects(bytes.subarray(0, Math.floor(bytes.length * 0.75)), type))
    await t.test('rejects missing end bytes in ' + name, () => rejects(bytes.subarray(0, bytes.length - (name === 'PNG' ? 12 : 2)), type))
    await t.test('rejects mismatched MIME for ' + name, () => rejects(bytes, type === 'image/png' ? 'image/jpeg' : 'image/png'))
  }
  await t.test('rejects a PNG CRC error', async () => {
    const bytes = Buffer.from(photoPng)
    bytes[bytes.indexOf(Buffer.from('IDAT')) + 5] ^= 0xff
    await rejects(bytes, 'image/png')
  })
  await t.test('rejects corrupt PNG terminal chunk CRC', async () => {
    const bytes = Buffer.from(photoPng)
    bytes[bytes.length - 1] ^= 0xff
    await rejects(bytes, 'image/png')
  })
  await t.test('rejects a WebP container whose declared size is truncated', async () => {
    const bytes = Buffer.from(photoWebp)
    bytes.writeUInt32LE(bytes.length + 100, 4)
    await rejects(bytes, 'image/webp')
  })
  await t.test('rejects corrupt PNG pixels even with valid chunk CRC', () => rejects(pngWithCorruptPixels(), 'image/png'))
  await t.test('rejects APNG because the decoder only validates its default image', () => rejects(pngWithAnimation(), 'image/png'))
  await t.test('accepts genuine animated WebP', async () => {
    assert.equal((await sharp(animatedPhotoWebp).metadata()).pages, 2)
    assert.equal((await upload(animatedPhotoWebp, 'image/webp')).status, 201)
  })
  await t.test('decodes the second WebP frame rather than accepting only the first', async () => {
    const bytes = Buffer.from(animatedPhotoWebp)
    const frame = bytes.indexOf(Buffer.from('ANMF'), bytes.indexOf(Buffer.from('ANMF')) + 4)
    assert.ok(frame > 0)
    // Keep the container/frame headers intact; destroy the second frame's encoded pixels.
    bytes.fill(0, frame + 32, frame + 8 + bytes.readUInt32LE(frame + 4))
    await rejects(bytes, 'image/webp')
  })
  await t.test('rejects forged huge dimensions before allocating decoded pixels', () => rejects(pngWithDimensions(100000, 100000), 'image/png'))
  await t.test('rejects a genuinely compressed image above 16 million pixels', async () => {
    const bytes = await sharp({ create: { width: 4001, height: 4000, channels: 3, background: '#12a36b' } }).png().toBuffer()
    assert.ok(bytes.length < 5 * 1024 * 1024)
    await rejects(bytes, 'image/png')
  })
  await t.test('accepts exactly 16 million pixels', async () => {
    const bytes = await sharp({ create: { width: 4000, height: 4000, channels: 3, background: '#12a36b' } }).png().toBuffer()
    assert.equal((await upload(bytes, 'image/png')).status, 201)
  })
  await t.test('pixel budget counts every WebP frame', async () => {
    const pixels = Buffer.alloc(2001 * 8000 * 3, 32)
    pixels.fill(192, pixels.length / 2)
    const bytes = await sharp(pixels, { raw: { width: 2001, height: 8000, pageHeight: 4000, channels: 3 } })
      .webp({ lossless: true, delay: [100, 100], effort: 0 }).toBuffer()
    assert.equal((await sharp(bytes).metadata()).pages, 2)
    await rejects(bytes, 'image/webp')
  })
  await t.test('retains the 5 MiB file cap', () => rejects(Buffer.concat([photoPng, Buffer.alloc(5 * 1024 * 1024)]), 'image/png', 413))
  await t.test('incident route rejects the same malformed image', () => rejects(photoPng.subarray(0, 8), 'image/png', 415, { session: student, path: '/incident-photos' }))
  await t.test('student can upload genuine incident evidence', async () => {
    assert.equal((await upload(photoWebp, 'image/webp', { session: student, path: '/incident-photos' })).status, 201)
  })
  await t.test('keeps authentication, manager authorization and CSRF before decoding', async () => {
    assert.equal((await upload(photoPng, 'image/png', { session: null })).status, 401)
    assert.equal((await upload(photoPng, 'image/png', { session: student })).status, 403)
    assert.equal((await upload(photoPng, 'image/png', { csrf: false })).status, 403)
    assert.equal((await upload(photoPng, 'image/png', { session: student, path: '/incident-photos', csrf: false })).status, 403)
  })
})
