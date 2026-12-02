export const requestLabels = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Đã từ chối',
  CANCELLED: 'Đã hủy',
  EXPIRED: 'Hết hạn nhận',
  CHECKED_OUT: 'Đang mượn',
  RETURNED: 'Đã trả',
}

export const availabilityLabels = {
  AVAILABLE: 'Còn lịch',
  RESERVED: 'Đã được giữ',
  UNAVAILABLE: 'Chưa sẵn sàng',
}

const format = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short',
})

export const localDateTime = value => value ? format.format(new Date(value)) : ''
