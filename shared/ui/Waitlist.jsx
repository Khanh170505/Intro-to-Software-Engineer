import { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { localDateTime, requestLabels } from '../lib/borrowing-labels.js'
import { useResource } from '../lib/use-resource.js'
import Pagination from './Pagination.jsx'

const labels = { WAITING: 'Đang chờ', OFFERED: 'Có lời mời', ACCEPTED: 'Đã nhận lời', DECLINED: 'Đã từ chối', CANCELLED: 'Đã hủy', EXPIRED: 'Đã hết cơ hội', FULFILLED: 'Đã tạo đơn', INELIGIBLE: 'Không đủ điều kiện', PENDING: 'Đang giữ chỗ', ACTIVE: 'Đang giữ chỗ', INVALIDATED: 'Đã nhả giữ chỗ', REVOKED: 'Lời mời không còn đủ điều kiện' }

export default function Waitlist({ user, onExpired, manager = false, goTo }) {
  const [page, setPage] = useState(1)
  const { data, error, loading, reload } = useResource((manager ? '/admin/waitlist' : '/waitlist/me') + '?' + new URLSearchParams({ page, pageSize: 20 }), onExpired, 60000)
  const [busy, setBusy] = useState(null)
  const [failure, setFailure] = useState('')
  const [notice, setNotice] = useState('')
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  async function act(row, decision) {
    setBusy(row.id)
    setFailure('')
    setNotice('')
    try {
      const result = await api(decision === 'CANCEL' ? '/waitlist/' + row.id + '/cancel' : '/waitlist/offers/' + row.offer.id + '/respond', {
        method: 'POST', csrfToken: user.csrfToken, body: decision === 'CANCEL' ? {} : { decision },
      })
      setNotice(decision === 'ACCEPT' ? 'Đã nhận lời mời' + (result.requestId ? ', tạo đơn #' + result.requestId : '') + '. Đơn cần được quản lý duyệt trước khi nhận đồ.' : decision === 'DECLINE' ? 'Đã từ chối lời mời và nhả giữ chỗ.' : 'Đã hủy mục hàng chờ.')
      reload()
    } catch (cause) {
      if (cause.status === 401) onExpired()
      else setFailure(cause.message)
      reload()
    } finally { setBusy(null) }
  }
  return <>
    <div className="page-title"><h1>{manager ? 'Hàng chờ mượn đồ' : 'Hàng chờ của tôi'}</h1><button type="button" className="secondary" disabled={loading || busy !== null} onClick={reload}>Tải lại</button></div>
    <p className="help-copy">Hệ thống xét lịch phù hợp theo thứ tự đăng ký. Lời mời ghi rõ lịch được giữ và hạn phản hồi; lịch có thể khác đăng ký ban đầu.</p>
    {(error || failure) && <p className="error" role="alert">{error || failure}</p>}
    {notice && <div className="notice flow-message" role="status"><span>{notice}</span>{!manager && <button type="button" className="secondary" onClick={() => goTo('requests')}>Xem đơn của tôi</button>}</div>}
    {loading && <p role="status">Đang cập nhật hàng chờ…</p>}
    <section className="request-list" aria-label="Danh sách hàng chờ">
      {!loading && data?.items.length === 0 && <p className="panel muted">Chưa có mục trong hàng chờ.{!manager && ' Vào danh mục, kiểm tra lịch và đăng ký khi không có bộ phù hợp.'}</p>}
      {!loading && data?.items.map(row => {
        const offer = row.offer
        const liveOffer = offer && ['OFFERED', 'PENDING', 'ACTIVE'].includes(offer.status) && ['OFFERED', 'WAITING'].includes(row.status)
        const expired = offer && now >= new Date(offer.replyBy).getTime()
        return <article className="panel request-card" key={row.id}>
          <div className="section-title"><h2>#{row.id} · {row.itemName}</h2><span className="pill" data-state={row.status}>{labels[row.status] ?? row.status}</span></div>
          {manager && <p>Người đăng ký: {row.studentName}</p>}
          <p>Đăng ký nhận {localDateTime(row.pickupAt)} · Trả {localDateTime(row.dueAt)}</p>
          {row.requestId && <p>Đã tạo đơn #{row.requestId}{row.requestStatus && ' · ' + (requestLabels[row.requestStatus] ?? row.requestStatus)}. Theo dõi trạng thái tại {manager ? 'Duyệt yêu cầu' : 'Đơn của tôi'}.</p>}
          {offer && <section className="offer-summary">
            <h3>Lời mời · {offer.unitCode}</h3>
            <p>Nhận theo lời mời: <strong>{localDateTime(offer.pickupAt)}</strong></p>
            <p>Trả theo lời mời: <strong>{localDateTime(offer.dueAt)}</strong></p>
            <p>Phản hồi trước: <strong>{localDateTime(offer.replyBy)}</strong> (giờ Việt Nam)</p>
            <p className="muted">{liveOffer && expired ? 'Đã qua hạn phản hồi. Đang chờ hệ thống cập nhật.' : labels[offer.status] ?? offer.status}</p>
            {!manager && liveOffer && <div className="actions">
              <button type="button" disabled={busy !== null || expired || loading} onClick={() => act(row, 'ACCEPT')}>Chấp nhận lịch được mời</button>
              <button type="button" className="secondary" disabled={busy !== null || expired || loading} onClick={() => act(row, 'DECLINE')}>Từ chối lời mời</button>
            </div>}
          </section>}
          {!manager && (['WAITING', 'OFFERED'].includes(row.status) || (row.status === 'ACCEPTED' && ['PENDING', 'APPROVED'].includes(row.requestStatus))) && <div><button type="button" className="secondary" disabled={busy !== null || loading} onClick={() => act(row, 'CANCEL')}>{busy === row.id ? 'Đang xử lý…' : row.status === 'ACCEPTED' ? 'Hủy đăng ký và đơn từ lời mời' : 'Hủy đăng ký hàng chờ'}</button></div>}
        </article>
      })}
      {!loading && !error && data && <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </section>
  </>
}
