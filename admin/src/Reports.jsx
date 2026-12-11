import { useState } from 'react'
import { BarChart3, CalendarRange, Clock3, PackageX, TriangleAlert } from 'lucide-react'
import { useResource } from '../../shared/lib/hooks.js'
import { Empty, Loading, PageTitle } from '../../shared/ui/common.jsx'

const today = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)
const daysAgo = days => new Date(Date.now() + 7 * 3600 * 1000 - days * 86400000).toISOString().slice(0, 10)

function Bars({ rows, label, value, unit = '' }) {
  const max = Math.max(1, ...rows.map(value))
  return <div className="bars">{rows.map(row => (
    <div className="bar" key={label(row)}>
      <span>{label(row)}</span>
      <span className="track"><span className="fill" style={{ display: 'block', width: (value(row) / max * 100) + '%' }} /></span>
      <span>{value(row)}{unit}</span>
    </div>
  ))}</div>
}

export default function Reports({ onExpired }) {
  const [range, setRange] = useState({ from: daysAgo(29), to: today() })
  const { data, error, loading, reload } = useResource('/admin/reports/advanced?' + new URLSearchParams(range), onExpired)
  const rate = data?.onTimeRate.rate
  return (
    <>
      <PageTitle eyebrow="Quản trị" title="Thống kê nâng cao" description="Mỗi chỉ số hiển thị phạm vi ngày và cách tính. Ngày tính theo giờ Việt Nam.">
        <form className="row" onSubmit={event => {
          event.preventDefault()
          setRange(Object.fromEntries(new FormData(event.currentTarget)))
        }}>
          <label>Từ ngày<input type="date" name="from" defaultValue={range.from} required /></label>
          <label>Đến ngày<input type="date" name="to" defaultValue={range.to} required /></label>
          <button style={{ alignSelf: 'end' }}><CalendarRange /> Xem</button>
        </form>
      </PageTitle>
      {error && <div className="error flow-message" role="alert"><span>{error}</span><button type="button" className="secondary small" onClick={reload}>Thử lại</button></div>}
      {loading ? <Loading /> : data && <div className="bento">
        <section className="panel stack span-4">
          <h2 className="row"><Clock3 size={18} /> Tỷ lệ trả đúng hạn</h2>
          <div className="row" style={{ gap: '1.2rem' }}>
            <div className="ring" style={{ '--value': rate == null ? 0 : Math.round(rate * 100) }}>
              <div>{rate == null ? '–' : Math.round(rate * 100) + '%'}</div>
            </div>
            <p>{data.onTimeRate.onTime}/{data.onTimeRate.returned} lượt đã trả đúng hạn</p>
          </div>
          <p className="definition">{data.onTimeRate.definition}</p>
        </section>
        <section className="panel stack span-8">
          <h2 className="row"><BarChart3 size={18} /> Lượt giao theo ngày</h2>
          <div className="spark" role="img" aria-label="Biểu đồ số lượt giao theo ngày">
            {data.dailyLoans.items.map(day => {
              const max = Math.max(1, ...data.dailyLoans.items.map(item => item.loans))
              return <span key={day.day} title={day.day + ': ' + day.loans + ' lượt'} data-zero={day.loans === 0}
                style={{ height: Math.max(4, day.loans / max * 100) + '%' }} />
            })}
          </div>
          <p className="definition">{data.range.from} đến {data.range.to} · {data.dailyLoans.definition}</p>
        </section>
        <section className="panel stack span-7">
          <h2>Sử dụng theo mẫu đồ</h2>
          {data.usageByItem.items.length ? <Bars rows={data.usageByItem.items} label={row => row.name} value={row => row.loans} unit=" lượt" /> : <Empty>Chưa có dữ liệu.</Empty>}
          <ul className="list">{data.usageByItem.items.filter(row => row.loans || row.usageHours).map(row =>
            <li key={row.id}><span className="grow">{row.name}</span><small>{row.usageHours} giờ sử dụng</small></li>)}</ul>
          <p className="definition">{data.usageByItem.definition}</p>
        </section>
        <section className="panel stack span-5">
          <h2 className="row"><PackageX size={18} /> Nhu cầu chưa đáp ứng</h2>
          <p className="stat"><span className="stat-value">{data.unmetDemand.total}</span></p>
          <ul className="list">
            <li><span className="grow">Đăng ký chờ khi hết đồ</span><strong>{data.unmetDemand.waitlisted}</strong></li>
            <li><span className="grow">… trong đó không được phục vụ</span><strong>{data.unmetDemand.waitlistUnserved}</strong></li>
            <li><span className="grow">Đơn bị từ chối</span><strong>{data.unmetDemand.rejected}</strong></li>
            <li><span className="grow">Đơn hủy vì không có đồ thay thế</span><strong>{data.unmetDemand.cancelledUnavailable}</strong></li>
          </ul>
          <p className="definition">{data.unmetDemand.definition}</p>
        </section>
        <section className="panel stack span-12">
          <h2 className="row"><TriangleAlert size={18} /> Sự cố theo thiết bị</h2>
          {data.incidentsByUnit.items.length ? <Bars rows={data.incidentsByUnit.items} label={row => row.code + ' · ' + row.itemName} value={row => row.incidents} /> :
            <p className="muted">Không có sự cố trong khoảng này.</p>}
          <p className="definition">{data.incidentsByUnit.definition}</p>
        </section>
      </div>}
    </>
  )
}
