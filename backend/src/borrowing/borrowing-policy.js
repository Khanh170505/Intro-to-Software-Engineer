import { invalid, object } from '../http.js'

const hourMs = 60 * 60 * 1000
const openingMs = 9 * hourMs
const closingMs = 18 * hourMs
const pickupWindowMs = 30 * 60 * 1000
const dateTimePattern = /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/
const vietnamTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23',
})

function dateTime(value, label) {
  if (typeof value !== 'string' || !dateTimePattern.test(value)) invalid(label + ' phải có ngày, giờ và múi giờ.')
  const day = new Date(value.slice(0, 10) + 'T00:00:00Z')
  const date = new Date(value)
  if (!Number.isFinite(+date) || !Number.isFinite(+day) || day.toISOString().slice(0, 10) !== value.slice(0, 10)) {
    invalid(label + ' không hợp lệ.')
  }
  return date
}

function deskTime(date) {
  const parts = Object.fromEntries(vietnamTime.formatToParts(date).map(({ type, value }) => [type, value]))
  const time = ((Number(parts.hour) * 60 + Number(parts.minute)) * 60 + Number(parts.second)) * 1000 + date.getUTCMilliseconds()
  return { time, weekday: parts.weekday !== 'Sat' && parts.weekday !== 'Sun' }
}

export function borrowingRange(input, now, policy = {}) {
  const { pickupAt, dueAt } = object(input)
  const pickup = dateTime(pickupAt, 'Giờ nhận')
  const due = dateTime(dueAt, 'Giờ trả')
  if (+pickup <= now || due <= pickup) invalid('Chọn giờ nhận trong tương lai và giờ trả sau giờ nhận.')
  const maxHours = policy.maxLoanHours ?? 72
  if (due - pickup > maxHours * hourMs) invalid('Mỗi lượt mượn tối đa ' + maxHours + ' giờ.')
  const start = deskTime(pickup)
  const end = deskTime(due)
  if (!start.weekday || !end.weekday || start.time < openingMs || start.time >= closingMs ||
      end.time < openingMs || end.time > closingMs) {
    invalid('Chọn giờ nhận và trả trong giờ quầy mở 09:00–18:00 từ thứ Hai đến thứ Sáu.')
  }
  return { pickup, due }
}

export function pickupDeadline(pickup, due, fromWaitlist = false) {
  const close = +pickup + closingMs - deskTime(pickup).time
  return new Date(Math.min(close, +pickup + (fromWaitlist ? 2 * pickupWindowMs : pickupWindowMs), +due))
}

export function isBorrowable(unit) {
  return unit.maintenance_status === 'READY' && ['GOOD', 'WORN'].includes(unit.condition)
}

export function requireOpenDesk(now) {
  const { time, weekday } = deskTime(new Date(now))
  if (!weekday || time < openingMs || time > closingMs) {
    invalid('Chỉ xác nhận giao, trả hoặc thu tiền trong giờ mở quầy.')
  }
}
