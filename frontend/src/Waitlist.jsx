import { useState } from 'react'
import { CalendarClock, CheckCircle2, Hourglass, RefreshCw, Shuffle, Users, XCircle } from 'lucide-react'
import { localDateTime, offerLabels, waitlistLabels } from '../../shared/lib/borrowing-labels.js'
import { useMutation, useResource } from '../../shared/lib/hooks.js'
import { Countdown, Empty, Loading, PageTitle, Pill } from '../../shared/ui/common.jsx'

function Offer({ entry, respond, busy }) {
  const { offer } = entry
  return (
    <div className="subpanel offer-card">
      <div className="section-title">
        <strong className="row"><Hourglass size={16} /> Lời mời giữ {offer.unitCode}</strong>
        <Countdown until={offer.respondBy} />
      </div>
      {offer.shifted && <p className="warning"><Shuffle size={16} /> Lịch gốc đã qua mốc phản hồi nên hệ thống đề xuất dời sang ngày quầy mở kế tiếp, giữ nguyên thời lượng.</p>}
      <p>Nhận {localDateTime(offer.pickupAt)} · Trả {localDateTime(offer.dueAt)}</p>
      <small>Phản hồi trước {localDateTime(offer.respondBy)}. Khi chấp nhận, đơn chuyển sang Chờ duyệt và lịch được giữ đến giờ nhận. Khung đến lấy của đơn từ lời mời dài hơn đơn thường.</small>
      <div className="actions">
        <button type="button" disabled={busy} onClick={() => respond(offer.id, true)}><CheckCircle2 /> Chấp nhận</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => respond(offer.id, false)}><XCircle /> Từ chối</button>
      </div>
    </div>
  )
}

export default function Waitlist({ user, onExpired, goTo }) {
  const { data, error, loading, reload } = useResource('/waitlist/me', onExpired)
  const { run, busy, error: actionError } = useMutation(user, onExpired)
  const [notice, setNotice] = useState('')

  async function respond(id, accept) {
    const result = await run('/waitlist/offers/' + id + '/respond', { body: { accept } })
    if (result) setNotice(accept ? 'Đã chấp nhận lời mời. Đơn #' + result.request.id + ' đang chờ quản lý duyệt.' : 'Đã từ chối lời mời.')
    reload()
  }
  async function leave(id) {
    if (await run('/waitlist/' + id + '/cancel')) setNotice('Đã rời hàng chờ.')
    reload()
  }

  return (
    <>
      <PageTitle eyebrow="Của tôi" title="Danh sách chờ" description="Khi thiết bị được trả sớm hoặc lịch bị hủy, người đăng ký sớm nhất có khoảng phù hợp sẽ được mời trước.">
        <button type="button" className="secondary" onClick={reload}><RefreshCw /> Tải lại</button>
      </PageTitle>
      {notice && <div className="notice flow-message" role="status"><span>{notice}</span>
        <button type="button" className="secondary small" onClick={() => goTo('requests')}>Xem đơn của tôi</button></div>}
      {(error || actionError) && <p className="error" role="alert">{error || actionError}</p>}
      {loading ? <Loading /> : !data?.items.length ?
        <Empty icon={Users}>Bạn chưa đăng ký chờ. Khi kiểm tra lịch mà không còn thiết bị trống, chọn Đăng ký chờ.</Empty> :
        <section className="request-list">
          {data.items.map(entry => (
            <article className="panel request-card" key={entry.id}>
              <div className="section-title">
                <h2>{entry.itemName}</h2>
                <Pill state={entry.status}>{waitlistLabels[entry.status]}</Pill>
              </div>
              <div className="meta">
                <span><CalendarClock /> {localDateTime(entry.pickupAt)} → {localDateTime(entry.dueAt)}</span>
                {entry.status === 'ACTIVE' && <span><Users /> Vị trí {entry.position}</span>}
                <span>Đăng ký {localDateTime(entry.createdAt)}</span>
              </div>
              {entry.status === 'OFFERED' && entry.offer?.status === 'OFFERED' && <Offer entry={entry} respond={respond} busy={busy} />}
              {entry.offer && entry.offer.status !== 'OFFERED' &&
                <small>Lời mời gần nhất ({entry.offer.unitCode}): {offerLabels[entry.offer.status]}
                  {entry.offer.requestId ? ' · Đơn #' + entry.offer.requestId : ''}</small>}
              {['ACTIVE', 'OFFERED'].includes(entry.status) &&
                <div><button type="button" className="ghost small" disabled={busy} onClick={() => leave(entry.id)}>Rời hàng chờ</button></div>}
            </article>
          ))}
        </section>}
    </>
  )
}
