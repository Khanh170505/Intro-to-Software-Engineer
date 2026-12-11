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

export const waitlistLabels = {
  WAITING: 'Đang chờ', OFFERED: 'Có lời mời', ACCEPTED: 'Đã nhận lời mời', CANCELLED: 'Đã rời hàng chờ',
  DECLINED: 'Đã từ chối lời mời', EXPIRED: 'Hết hạn',
}

export const offerLabels = {
  OFFERED: 'Chờ phản hồi', ACCEPTED: 'Đã chấp nhận', DECLINED: 'Đã từ chối', EXPIRED: 'Quá hạn phản hồi', REVOKED: 'Mất hiệu lực',
}

export const extensionLabels = { PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Đã từ chối', CANCELLED: 'Đã hủy' }

export const incidentLabels = { OPEN: 'Mới báo', IN_REPAIR: 'Đang sửa', RESOLVED: 'Đã xử lý', WRITTEN_OFF: 'Ngừng sử dụng' }

export const repairActionLabels = {
  REPORTED: 'Báo hỏng', START_REPAIR: 'Bắt đầu sửa', NOTE: 'Ghi chú', COMPLETE: 'Sửa xong', WRITE_OFF: 'Ngừng sử dụng',
}

export const notificationLabels = {
  REQUEST_APPROVED: 'đã được duyệt', REQUEST_REJECTED: 'đã bị từ chối',
  REQUEST_SUBSTITUTED: 'đã được đổi thiết bị', REQUEST_UNAVAILABLE: 'đã hủy do thiết bị chưa sẵn sàng',
  LOAN_CHECKED_OUT: 'đã giao thiết bị', LOAN_RETURNED: 'đã nhận trả thiết bị', LOAN_LOST: 'đã ghi nhận mất thiết bị',
  LOAN_DUE_SOON: 'sắp đến hạn trả', LOAN_OVERDUE: 'đã quá hạn trả',
  PENALTY_RECORDED: 'có khoản phạt mới', PENALTY_COLLECTED: 'đã ghi nhận thu tiền',
  RENEWAL_REQUESTED: 'đã gửi yêu cầu gia hạn', RENEWAL_APPROVED: 'được duyệt gia hạn', RENEWAL_REJECTED: 'bị từ chối gia hạn',
  WAITLIST_EXPIRED: 'đã hết cơ hội nhận lời mời', WAITLIST_ACCEPTED: 'đã nhận lời mời, chờ duyệt đơn',
  WAITLIST_OFFER_CANCELLED: 'lời mời đã được nhả', WAITLIST_CANCELLED: 'đã hủy mục hàng chờ',
  WAITLIST_DECLINED: 'đã từ chối lời mời', WAITLIST_REVOKED: 'lời mời không còn đủ điều kiện',
  OFFER_EXPIRED: 'lời mời đã hết hạn',
  WAITLIST_OFFERED: 'Bạn có lời mời từ danh sách chờ', WAITLIST_OFFER_SHIFTED: 'Lời mời với lịch đề xuất mới',
  WAITLIST_OFFER_EXPIRED: 'Lời mời đã hết hạn phản hồi', WAITLIST_OFFER_REVOKED: 'Lời mời mất hiệu lực do thiết bị cần kiểm tra',
}

const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' })
export const vnd = value => money.format(value ?? 0)

// Chuyển giá trị datetime-local (giờ Việt Nam) sang chuỗi có múi giờ cho API.
export const vnInput = value => value + '+07:00'

// Giá trị mặc định cho ô datetime-local theo giờ Việt Nam.
export function vnLocalValue(date) {
  return new Date(+new Date(date) + 7 * 3600 * 1000).toISOString().slice(0, 16)
}
