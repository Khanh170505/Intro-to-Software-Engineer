import { Router } from 'express'
import multer from 'multer'
import sharp from 'sharp'
import { crc32 } from 'node:zlib'
import { HttpError, invalid, notFound, positiveInt } from '../http.js'

const maxSize = 5 * 1024 * 1024
// Decode every frame, with at most 16 million pixels across the whole image.
// 8-bit RGBA output is at most 64 MB; native decode time is capped at 3 seconds
// (sharp's timeout excludes time waiting for an available worker thread).
const maxPixels = 16_000_000
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxSize, files: 1, fields: 0 },
}).single('file')

function imageType(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png'
  if (bytes.length >= 3 && bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg'
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

function completePng(bytes) {
  // libpng can decode pixels without IEND, or ignore a damaged trailing chunk.
  // Walk bounded chunks and verify their CRCs as well as requiring a terminal IEND.
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(offset)
    const end = offset + 12 + size
    if (end > bytes.length) return false
    if (crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return false
    const type = bytes.toString('ascii', offset + 4, offset + 8)
    // libpng ignores APNG frames; reject that subtype instead of storing pixels we
    // cannot fully validate. Animated WebP is decoded in full below.
    if (['acTL', 'fcTL', 'fdAT'].includes(type)) return false
    if (type === 'IEND') return size === 0 && end === bytes.length
    offset = end
  }
  return false
}

export function createInspectionPhotos(pool, auth, options = {}) {
  const router = Router()
  const clock = options.clock ?? Date.now

  const receive = [
    (request, response, next) => {
      if (!request.is('multipart/form-data')) {
        throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Tải ảnh bằng multipart/form-data.')
      }
      upload(request, response, error => {
        if (error && error.name !== 'MulterError') {
          next(new HttpError(400, 'VALIDATION_ERROR', 'Dữ liệu tải ảnh không hợp lệ.'))
        } else next(error)
      })
    },
    async (request, response) => {
      if (!request.file) invalid('Chọn một tệp ảnh.')
      const type = imageType(request.file.buffer)
      if (!type || type !== request.file.mimetype) {
        throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP đúng định dạng.')
      }
      try {
        if (type === 'image/png' && !completePng(request.file.buffer)) throw new Error('Incomplete PNG')
        // Metadata/signatures alone do not prove the compressed pixels are valid.
        // Raw output forces a complete decode, including later animated WebP frames.
        await sharp(request.file.buffer, {
          failOn: 'warning', limitInputPixels: maxPixels, limitInputChannels: 4,
          animated: true, sequentialRead: true,
        }).timeout({ seconds: 3 }).raw({ depth: 'uchar' }).toBuffer()
      } catch {
        throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Ảnh phải là JPEG, PNG tĩnh hoặc WebP hoàn chỉnh, không hỏng, tối đa 16 triệu điểm ảnh và giải mã trong 3 giây.')
      }
      const { rows: [photo] } = await pool.query(
        'INSERT INTO inspection_photos (uploaded_by, media_type, content, uploaded_at) VALUES ($1, $2, $3, $4) RETURNING id',
        [request.auth.id, type, request.file.buffer, new Date(clock())],
      )
      response.status(201).json({ photoId: photo.id })
    },
  ]
  router.post('/admin/inspection-photos', auth.requireSession, auth.requireManager, auth.requirePhotoCsrf, ...receive)
  // Sinh viên đang mượn tải ảnh để đính kèm khi báo hỏng.
  router.post('/incident-photos', auth.requireSession, auth.requirePhotoCsrf, ...receive)

  router.get('/inspection-photos/:id', auth.requireSession, async (request, response) => {
    const { rows: [photo] } = await pool.query(
      `SELECT p.media_type, p.content FROM inspection_photos p
       LEFT JOIN inspections i ON i.id = p.inspection_id LEFT JOIN loans l ON l.id = i.loan_id
       LEFT JOIN incidents d ON d.id = p.incident_id LEFT JOIN loans dl ON dl.id = d.loan_id
       WHERE p.id = $1 AND (p.inspection_id IS NOT NULL OR p.incident_id IS NOT NULL)
         AND ($2::boolean OR l.student_id = $3 OR d.reported_by = $3 OR dl.student_id = $3)`,
      [positiveInt(request.params.id), request.auth.role === 'MANAGER', request.auth.id],
    )
    if (!photo) notFound('Không tìm thấy ảnh giao nhận.')
    response.set({
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    }).type(photo.media_type).send(photo.content)
  })

  return router
}
