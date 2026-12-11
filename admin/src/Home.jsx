import { AlarmClock, ClipboardCheck, PackageCheck, ScanLine, TriangleAlert, Users, Wrench } from 'lucide-react'
import { localDateTime, requestLabels } from '../../shared/lib/borrowing-labels.js'
import { useResource } from '../../shared/lib/hooks.js'
import Hero3D from '../../shared/ui/Hero3D.jsx'
import { Empty, Pill, Stat } from '../../shared/ui/common.jsx'

export default function Home({ user, onExpired, goTo }) {
  const dashboardResource = useResource('/admin/dashboard', onExpired)
  const dashboard = dashboardResource.data
  const requestsResource = useResource('/admin/requests', onExpired)
  const requests = requestsResource.data
  const renewalsResource = useResource('/admin/renewals', onExpired)
  const renewals = renewalsResource.data
  const incidentsResource = useResource('/admin/incidents?open=true', onExpired)
  const incidents = incidentsResource.data
  const waitlistResource = useResource('/admin/waitlist', onExpired)
  const waitlist = waitlistResource.data
  const overdueResource = useResource('/admin/reports/overdue', onExpired)
  const overdue = overdueResource.data
  const resources = [dashboardResource, requestsResource, renewalsResource, incidentsResource, waitlistResource, overdueResource]
  const summary = dashboard?.summary
  const pending = requests?.items.filter(row => row.status === 'PENDING') ?? []
  const upcoming = requests?.items.filter(row => row.status === 'APPROVED').sort((a, b) => new Date(a.pickupAt) - new Date(b.pickupAt)) ?? []
  const affected = upcoming.filter(row => row.affected)

  return (
    <>
      <section className="hero">
        <Hero3D />
        <span className="eyebrow" style={{ color: '#9be8c7' }}>Xin chào, {user.displayName}</span>
        <h1>Bảng điều khiển kho</h1>
        <p>Đơn chờ duyệt, lượt sắp đến hạn, đồ hỏng và lịch bị ảnh hưởng ở cùng một nơi.</p>
        <div className="actions">
          <button type="button" onClick={() => goTo('qr')}><ScanLine /> Quét QR tại quầy</button>
          <button type="button" className="secondary" onClick={() => goTo('requests')}><ClipboardCheck /> Duyệt yêu cầu</button>
        </div>
      </section>
      {resources.some(resource => resource.error) && <div className="error flow-message" role="alert"><span>Chưa tải được một phần tổng quan: {resources.find(resource => resource.error).error}</span><button type="button" className="secondary small" onClick={() => resources.forEach(resource => resource.reload())}>Thử lại</button></div>}
      {affected.length > 0 && <p className="warning"><TriangleAlert size={18} /> {affected.length} lịch đã duyệt bị ảnh hưởng do thiết bị chưa sẵn sàng. Mở Duyệt yêu cầu để đổi thiết bị hoặc hủy có thông báo.</p>}
      <div className="bento">
        <div className="span-3"><Stat icon={ClipboardCheck} tone="info" label="Đơn chờ duyệt" value={requests ? pending.length : undefined} onClick={() => goTo('requests')} /></div>
        <div className="span-3"><Stat icon={PackageCheck} label="Đang mượn" value={summary?.open} onClick={() => goTo('loans')} /></div>
        <div className="span-3"><Stat icon={AlarmClock} tone="warn" label="Sắp đến hạn (24 giờ)" value={summary?.dueSoon} onClick={() => goTo('loans')} /></div>
        <div className="span-3"><Stat icon={TriangleAlert} tone="danger" label="Quá hạn" value={summary?.overdue} onClick={() => goTo('loans')} /></div>
        <div className="span-4"><Stat icon={AlarmClock} tone="violet" label="Yêu cầu gia hạn" value={renewals?.items.filter(row => row.status === 'PENDING').length} onClick={() => goTo('renewals')} /></div>
        <div className="span-4"><Stat icon={Wrench} tone="danger" label="Đồ hỏng cần xử lý" value={incidents?.items.length} onClick={() => goTo('repairs')} /></div>
        <div className="span-4"><Stat icon={Users} tone="info" label="Sinh viên đang chờ" value={waitlist?.items.filter(entry => ['WAITING', 'OFFERED'].includes(entry.status)).length} onClick={() => goTo('waitlist')} /></div>
        <section className="panel stack span-7">
          <div className="section-title"><h2>Lịch nhận sắp tới</h2><button type="button" className="ghost small" onClick={() => goTo('requests')}>Xem tất cả</button></div>
          {!upcoming.length ? <Empty>Chưa có đơn đã duyệt.</Empty> : <ul className="list">
            {upcoming.slice(0, 6).map(row => <li key={row.id}>
              <span className="grow"><strong>{row.unitCode}</strong> · {row.studentName}<br /><small>{localDateTime(row.pickupAt)} → {localDateTime(row.dueAt)}</small></span>
              {row.affected ? <Pill state="UNAVAILABLE">Bị ảnh hưởng</Pill> : <Pill state={row.status}>{requestLabels[row.status]}</Pill>}
            </li>)}
          </ul>}
        </section>
        <section className="panel stack span-5">
          <div className="section-title"><h2>Quá hạn</h2></div>
          {!overdue?.items.length ? <Empty icon={PackageCheck}>Không có lượt quá hạn.</Empty> : <ul className="list">
            {overdue.items.slice(0, 6).map(loan => <li key={loan.id}>
              <span className="grow"><strong>{loan.unitCode}</strong> · {loan.studentName}<br /><small>Hạn {localDateTime(loan.dueAt)}</small></span>
              <Pill state="OVERDUE">Quá hạn</Pill>
            </li>)}
          </ul>}
        </section>
      </div>
    </>
  )
}
