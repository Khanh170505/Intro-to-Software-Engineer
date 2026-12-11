import { Router } from 'express'
import { invalid } from './http.js'

const dayMs = 24 * 60 * 60 * 1000
const graceMinutes = 30

function vnDate(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) invalid(label + ' phải có dạng YYYY-MM-DD.')
  const date = new Date(value + 'T00:00:00+07:00')
  if (!Number.isFinite(+date) || new Date(+date + 7 * 3600 * 1000).toISOString().slice(0, 10) !== value) invalid(label + ' không hợp lệ.')
  return date
}

const isoDay = date => new Date(+date + 7 * 3600 * 1000).toISOString().slice(0, 10)

export function reportRange(query, now) {
  const today = isoDay(new Date(now))
  const to = vnDate(query.to ?? today, 'Ngày kết thúc')
  const from = vnDate(query.from ?? isoDay(new Date(+to - 29 * dayMs)), 'Ngày bắt đầu')
  if (from > to) invalid('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.')
  if (+to - +from >= 366 * dayMs) invalid('Mỗi báo cáo tối đa 366 ngày.')
  return { from, end: new Date(+to + dayMs), fromDay: isoDay(from), toDay: isoDay(to) }
}

export function createReports(pool, auth, options = {}) {
  const router = Router()
  const clock = options.clock ?? Date.now

  // Thống kê nâng cao: mỗi chỉ số trả kèm phạm vi ngày và cách tính.
  router.get('/admin/reports/advanced', auth.requireSession, auth.requireManager, async (request, response) => {
    const now = clock()
    const { from, end, fromDay, toDay } = reportRange(request.query, now)
    const params = [from, end]
    const [usage, onTime, unmet, incidents, daily] = await Promise.all([
      pool.query(
        `SELECT m.id, m.name, count(l.id) FILTER (WHERE l.checked_out_at >= $1 AND l.checked_out_at < $2)::int AS loans,
           COALESCE(round(sum(GREATEST(extract(epoch FROM (LEAST(COALESCE(l.closed_at, $3), $2, $3) - GREATEST(l.checked_out_at, $1))) / 3600, 0))
             FILTER (WHERE l.id IS NOT NULL)::numeric, 1), 0)::float AS "usageHours"
         FROM item_models m LEFT JOIN inventory_units u ON u.item_model_id = m.id
         LEFT JOIN loans l ON l.unit_id = u.id AND l.checked_out_at < $2::timestamptz AND l.checked_out_at <= $3::timestamptz AND COALESCE(l.closed_at, $3) >= $1
         GROUP BY m.id ORDER BY loans DESC, m.name`, [from, end, new Date(now)],
      ),
      pool.query(
        `SELECT count(*)::int AS returned,
           count(*) FILTER (WHERE returned_at <= due_at + make_interval(mins => ${graceMinutes}))::int AS "onTime"
         FROM loans WHERE outcome = 'RETURNED' AND returned_at >= $1 AND returned_at < $2`, params,
      ),
      pool.query(
        `SELECT
           (SELECT count(*)::int FROM waitlist_entries WHERE created_at >= $1 AND created_at < $2) AS "waitlisted",
           (SELECT count(*)::int FROM waitlist_entries WHERE created_at >= $1 AND created_at < $2
             AND status = 'EXPIRED') AS "waitlistUnserved",
           (SELECT count(*)::int FROM borrow_requests WHERE status = 'REJECTED' AND decided_at >= $1 AND decided_at < $2) AS rejected,
           (SELECT count(DISTINCT request_id)::int FROM notifications WHERE type = 'REQUEST_UNAVAILABLE' AND created_at >= $1 AND created_at < $2) AS "cancelledUnavailable"`,
        params,
      ),
      pool.query(
        `SELECT u.code, m.name AS "itemName", count(d.id)::int AS incidents
         FROM incidents d JOIN inventory_units u ON u.id = d.unit_id JOIN item_models m ON m.id = u.item_model_id
         WHERE d.created_at >= $1 AND d.created_at < $2 GROUP BY u.id, m.name ORDER BY incidents DESC, u.code`, params,
      ),
      pool.query(
        `SELECT to_char(day AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day,
           (SELECT count(*)::int FROM loans l WHERE l.checked_out_at >= day AND l.checked_out_at < day + interval '1 day') AS loans
         FROM generate_series($1::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh', ($2::timestamptz - interval '1 day') AT TIME ZONE 'Asia/Ho_Chi_Minh', interval '1 day') AS local_day,
           LATERAL (SELECT local_day AT TIME ZONE 'Asia/Ho_Chi_Minh' AS day) d
         ORDER BY day`, params,
      ),
    ])
    const returned = onTime.rows[0].returned
    const demand = unmet.rows[0]
    response.json({
      range: { from: fromDay, to: toDay, timezone: 'Asia/Ho_Chi_Minh' },
      usageByItem: {
        definition: 'Số lượt có giờ giao trong khoảng; giờ sử dụng tính phần giao nhau của mọi lượt với khoảng báo cáo, gồm lượt giao trước ngày bắt đầu, tính tối đa đến hiện tại.',
        items: usage.rows,
      },
      onTimeRate: {
        definition: `Số lượt trả đúng hạn (trả trước hạn hoặc trong ${graceMinutes} phút miễn phạt) chia số lượt đã trả có giờ trả trong khoảng. Không tính lượt ghi mất.`,
        returned, onTime: onTime.rows[0].onTime, rate: returned ? onTime.rows[0].onTime / returned : null,
      },
      unmetDemand: {
        definition: 'Tổng mục chờ được tạo trong khoảng đã hết hạn chưa được phục vụ, cộng số đơn riêng biệt bị hệ thống hủy trong khoảng vì thiết bị chưa sẵn sàng và không có bộ thay thế. Không cộng mục đã được phục vụ, đang chờ, tự hủy, từ chối lời mời hay đơn bị quản lý từ chối; các số waitlisted và rejected chỉ là thông tin đối chiếu.',
        ...demand, total: demand.waitlistUnserved + demand.cancelledUnavailable,
      },
      incidentsByUnit: {
        definition: 'Số báo hỏng được tạo trong khoảng, nhóm theo đơn vị thiết bị.',
        items: incidents.rows,
      },
      dailyLoans: {
        definition: 'Số lượt giao theo từng ngày (giờ Việt Nam).',
        items: daily.rows,
      },
    })
  })

  return router
}
