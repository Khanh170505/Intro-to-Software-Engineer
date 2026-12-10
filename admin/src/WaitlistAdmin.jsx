import { CalendarClock, RefreshCw, User, Users } from 'lucide-react'
import { localDateTime, offerLabels, waitlistLabels } from '../../shared/lib/borrowing-labels.js'
import { useResource } from '../../shared/lib/hooks.js'
import { Countdown, Empty, Loading, PageTitle, Pill } from '../../shared/ui/common.jsx'

export default function WaitlistAdmin({ onExpired }) {
  const { data, error, loading, reload } = useResource('/admin/waitlist', onExpired)
  return (
    <>
      <PageTitle eyebrow="Vận hành" title="Danh sách chờ" description="Hệ thống tự mời người đăng ký sớm nhất có khoảng phù hợp khi thiết bị được trả, lịch bị hủy, lời mời hết hạn hoặc sửa chữa hoàn tất. Đơn từ lời mời xuất hiện ở mục Duyệt yêu cầu.">
        <button type="button" className="secondary" onClick={reload}><RefreshCw /> Xét lại hàng chờ</button>
      </PageTitle>
      {error && <p className="error" role="alert">{error}</p>}
      {loading ? <Loading /> : !data?.items.length ? <Empty icon={Users}>Chưa có sinh viên đăng ký chờ.</Empty> :
        <section className="panel">
          <ul className="list">
            {data.items.map(entry => (
              <li key={entry.id}>
                <span className="grow">
                  <strong>{entry.itemName}</strong>{entry.status === 'ACTIVE' && <small> · vị trí {entry.position}</small>}<br />
                  <small className="row" style={{ gap: '.8rem' }}><span><User size={13} /> {entry.studentName}</span>
                    <span><CalendarClock size={13} /> {localDateTime(entry.pickupAt)} → {localDateTime(entry.dueAt)}</span></small>
                  {entry.offer && <small>Lời mời {entry.offer.unitCode}: {offerLabels[entry.offer.status]}
                    {entry.offer.status === 'OFFERED' && <> · <Countdown until={entry.offer.respondBy} /></>}
                    {entry.offer.shifted && ' · lịch đề xuất dời ngày'}</small>}
                </span>
                <Pill state={entry.status}>{waitlistLabels[entry.status]}</Pill>
              </li>
            ))}
          </ul>
        </section>}
    </>
  )
}
