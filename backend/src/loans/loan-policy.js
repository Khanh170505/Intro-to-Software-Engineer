import { invalid, object, positiveInt, text } from '../http.js'

export const dayMs = 24 * 60 * 60 * 1000
const graceMs = 30 * 60 * 1000

export function lateFeeVnd(due, returned, lost) {
  if (lost) return 0
  const late = Math.max(0, returned - due - graceMs)
  return Math.min(30000, Math.ceil(late / dayMs) * 5000)
}

export function inspectionInput(input, expected, checkout) {
  const {
    condition, lines, notes = '', photoIds = [], suspectedFault = false, functionalTest = false,
  } = object(input)
  const validConditions = checkout ? ['GOOD', 'WORN'] : ['GOOD', 'WORN', 'DAMAGED', 'LOST']
  if (!validConditions.includes(condition)) {
    invalid(checkout ? 'Chỉ giao thiết bị còn hoạt động tốt.' : 'Tình trạng thiết bị không hợp lệ.')
  }
  if (typeof suspectedFault !== 'boolean' || typeof functionalTest !== 'boolean') invalid('Kết quả kiểm tra hoạt động không hợp lệ.')
  if (checkout && suspectedFault && !functionalTest) invalid('Thử hoạt động khi thiết bị có dấu hiệu lỗi.')
  const description = text(notes, 'Ghi chú', 2000, false)
  const lost = condition === 'LOST'
  if (lost && !description) invalid('Ghi mô tả vụ việc khi mất cả bộ.')
  if (!Array.isArray(lines) || (lost ? lines.length !== 0 : lines.length !== expected.length)) {
    invalid('Đối chiếu đầy đủ checklist phụ kiện.')
  }
  const submitted = new Map()
  for (const entry of lines) {
    const { accessoryId, actualQuantity, damaged = false } = object(entry)
    const id = positiveInt(accessoryId, 'Mã phụ kiện')
    if (submitted.has(id) || !Number.isInteger(actualQuantity) || actualQuantity < 0 || typeof damaged !== 'boolean') {
      invalid('Dữ liệu phụ kiện không hợp lệ.')
    }
    submitted.set(id, { actualQuantity, damaged })
  }
  const verified = lost ? [] : expected.map(entry => {
    const value = submitted.get(entry.accessoryId)
    if (!value || value.actualQuantity > entry.expectedQuantity) invalid('Kiểm tra số lượng và phụ kiện trong biên bản.')
    return { ...entry, ...value }
  })

  const missing = verified.some(entry => entry.actualQuantity < entry.expectedQuantity)
  const damaged = condition === 'DAMAGED' || verified.some(entry => entry.damaged)
  if (checkout && (missing || damaged)) invalid('Kiểm tra đủ phụ kiện nguyên vẹn trước khi giao.')
  if (!Array.isArray(photoIds) || photoIds.length > 3) invalid('Mỗi biên bản có thể gắn tối đa 3 ảnh.')
  const photos = photoIds.map(id => positiveInt(id, 'Mã ảnh'))
  if (photos.length !== new Set(photos).size) invalid('Danh sách ảnh bị trùng.')
  if (!lost && (missing || damaged) && !photos.length) invalid('Đính kèm ảnh khi thiếu phụ kiện hoặc có hư hỏng.')

  return { condition, lines: verified, notes: description, photos, functionalTest, lost, missing, damaged }
}
