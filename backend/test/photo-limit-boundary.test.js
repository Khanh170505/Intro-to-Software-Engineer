import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import sharp from 'sharp'
import { harness } from '../test-support/harness.js'
import { photoJpeg } from '../test-support/image-fixtures.js'
import { createApp } from '../src/app.js'

function exactSizeJpeg(size) {
  // Legal APP15 segments carry inert application data before the real image.
  const segments = [photoJpeg.subarray(0, 2)]
  let remaining = size - photoJpeg.length
  while (remaining) {
    let length = Math.min(65537, remaining)
    if (remaining - length > 0 && remaining - length < 4) length -= 4
    const segment = Buffer.alloc(length)
    segment[0] = 0xff; segment[1] = 0xef
    segment.writeUInt16BE(length - 2, 2)
    segments.push(segment)
    remaining -= length
  }
  segments.push(photoJpeg.subarray(2))
  return Buffer.concat(segments)
}

test('photo byte limit accepts a valid image exactly 5 MiB and rejects one byte over', async t => {
  const h = await harness(t), manager = await h.login(0)
  const server = createApp(h.pool).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const atLimit = exactSizeJpeg(5 * 1024 * 1024)
  await sharp(atLimit, { failOn: 'warning' }).raw().toBuffer()
  async function upload(bytes) {
    const form = new FormData()
    form.append('file', new Blob([bytes], { type: 'image/jpeg' }), 'boundary.jpg')
    return fetch('http://127.0.0.1:' + server.address().port + '/api/v1/admin/inspection-photos', {
      method: 'POST', headers: { Cookie: manager.cookie, 'X-CSRF-Token': manager.csrfToken }, body: form,
    })
  }
  assert.equal((await upload(atLimit)).status, 201)
  assert.equal((await upload(Buffer.concat([atLimit, Buffer.from([0])]))).status, 413)
})
