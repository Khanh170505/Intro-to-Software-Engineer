export class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

export function invalid(message) {
  throw new HttpError(400, 'VALIDATION_ERROR', message)
}

export function notFound(message = 'Không tìm thấy dữ liệu.') {
  throw new HttpError(404, 'NOT_FOUND', message)
}

export function text(value, label, limit, required = true) {
  if (typeof value !== 'string' || value.length > limit || (required && !value.trim())) {
    invalid(label + ' không hợp lệ.')
  }
  return value.trim()
}

export function positiveInt(value, label = 'Mã định danh', max = 2147483647) {
  if (!['number', 'string'].includes(typeof value) || !/^[1-9]\d*$/.test(String(value))) {
    invalid(label + ' không hợp lệ.')
  }
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number > max) invalid(label + ' không hợp lệ.')
  return number
}

export function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Dữ liệu gửi lên phải là JSON object.')
  return value
}

export function sendError(error, _request, response, next) {
  if (response.headersSent) return next(error)

  if (error instanceof HttpError) {
    return response.status(error.status).json({ error: { code: error.code, message: error.message } })
  }
  if (error.type === 'entity.parse.failed') {
    return response.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Dữ liệu JSON không hợp lệ.' } })
  }
  if (error.type === 'entity.too.large') {
    return response.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Dữ liệu gửi lên vượt giới hạn.' } })
  }
  if (error.name === 'MulterError') {
    const tooLarge = error.code === 'LIMIT_FILE_SIZE'
    return response.status(tooLarge ? 413 : 400).json({
      error: { code: tooLarge ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_ERROR',
        message: tooLarge ? 'Ảnh tối đa 5 MB.' : 'Chỉ tải một ảnh cho mỗi yêu cầu.' },
    })
  }
  if (error.code === '23505') {
    if (error.constraint === 'loans_one_open_per_unit_idx') {
      return response.status(409).json({ error: { code: 'UNIT_UNAVAILABLE', message: 'Thiết bị vẫn đang được mượn.' } })
    }
    if (error.constraint === 'borrow_requests_active_duplicate_idx') {
      return response.status(409).json({ error: { code: 'DUPLICATE_REQUEST', message: 'Bạn đã có yêu cầu cho thiết bị trong khoảng giờ này.' } })
    }
    const message = error.constraint === 'inventory_units_code_key' ? 'Mã thiết bị đã tồn tại.' : 'Dữ liệu đã tồn tại.'
    return response.status(409).json({ error: { code: 'CONFLICT', message } })
  }
  if (error.code === '23P01' && error.constraint === 'reservations_no_overlap') {
    return response.status(409).json({ error: { code: 'SCHEDULE_CONFLICT', message: 'Thiết bị đã được giữ trong khoảng giờ đã chọn.' } })
  }
  if (error.code === '23503') {
    return response.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Bản ghi liên quan không tồn tại.' } })
  }
  console.error('Lỗi API:', error.code ?? error.name)
  return response.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể xử lý yêu cầu. Vui lòng thử lại.' } })
}
