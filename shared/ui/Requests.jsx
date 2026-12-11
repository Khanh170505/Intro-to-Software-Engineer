import { useState } from 'react'
import { Bell, CalendarClock, ClipboardList, Layers, MapPin, RefreshCw, User, Users } from 'lucide-react'
import { api } from '../lib/api.js'
import { localDateTime, requestLabels } from '../lib/borrowing-labels.js'
import { useResource } from '../lib/use-resource.js'
import { Empty, Loading, PageTitle } from './common.jsx'
import Pagination from './Pagination.jsx'

const filters = { ALL: 'Tất cả', PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', CHECKED_OUT: 'Đang mượn', DONE: 'Đã kết thúc' }

function Notification({ item, onRead, busy }) {
  const labels = {
    REQUEST_APPROVED: 'đã được duyệt', REQUEST_REJECTED: 'đã bị từ chối',
    REQUEST_SUBSTITUTED: 'đã được đổi thiết bị', REQUEST_UNAVAILABLE: 'đã hủy do thiết bị chưa sẵn sàng',
    LOAN_CHECKED_OUT: 'đã giao thiết bị', LOAN_RETURNED: 'đã nhận trả thiết bị', LOAN_LOST: 'đã ghi nhận mất thiết bị',
    LOAN_DUE_SOON: 'sắp đến hạn trả', LOAN_OVERDUE: 'đã quá hạn trả',
    PENALTY_RECORDED: 'có khoản phạt mới', PENALTY_COLLECTED: 'đã ghi nhận thu tiền',
    WAITLIST_OFFERED: 'có lời mời mượn đồ, xem Hàng chờ để phản hồi',
    OFFER_EXPIRED: 'lời mời đã hết hạn', WAITLIST_OFFER_EXPIRED: 'lời mời đã hết hạn',
    WAITLIST_EXPIRED: 'đã hết cơ hội nhận lời mời', WAITLIST_ACCEPTED: 'đã nhận lời mời, chờ duyệt đơn',
    WAITLIST_OFFER_CANCELLED: 'lời mời đã được nhả',
    WAITLIST_CANCELLED: 'đã hủy mục hàng chờ', WAITLIST_DECLINED: 'đã từ chối lời mời',
    WAITLIST_REVOKED: 'lời mời không còn đủ điều kiện, xem Hàng chờ',
    RENEWAL_REQUESTED: 'đã gửi yêu cầu gia hạn', RENEWAL_APPROVED: 'đã được duyệt gia hạn',
    RENEWAL_REJECTED: 'đã bị từ chối gia hạn',
  }
  return (
    <li data-unread={!item.readAt}>
      <div className="section-title">
        <span className="pill" data-state={item.readAt ? 'RETURNED' : 'PENDING'}>{item.readAt ? 'Đã đọc' : 'Chưa đọc'}</span>
        <button type="button" className="ghost small" disabled={busy} onClick={() => onRead(item)}>
          {item.readAt ? 'Đánh dấu chưa đọc' : 'Đánh dấu đã đọc'}
        </button>
      </div>
      <strong>{item.requestId ? 'Yêu cầu #' + item.requestId : item.loanId ? 'Lượt mượn #' + item.loanId : 'Hàng chờ'} · {labels[item.type] ?? item.type}</strong>
      <p className="muted"><small>{localDateTime(item.createdAt)}</small></p>
      {['REQUEST_APPROVED', 'REQUEST_SUBSTITUTED'].includes(item.type) &&
        <p>Nhận {item.unitCode} tại {item.pickupLocation} lúc {localDateTime(item.pickupAt)}. Hạn trả {localDateTime(item.dueAt)}.</p>}
      {['REQUEST_REJECTED', 'REQUEST_UNAVAILABLE'].includes(item.type) && <p>{item.decisionReason}</p>}
      {['LOAN_CHECKED_OUT', 'LOAN_DUE_SOON', 'LOAN_OVERDUE'].includes(item.type) &&
        <p>Hạn trả {item.unitCode}: {localDateTime(item.currentDueAt)}.</p>}
      {item.type === 'WAITLIST_OFFERED' && <p>{item.unitCode && item.unitCode + ' · '}Nhận {localDateTime(item.offeredPickupAt ?? item.pickupAt)} · Trả {localDateTime(item.offeredDueAt ?? item.dueAt)}{item.replyBy && ' · Phản hồi trước ' + localDateTime(item.replyBy)}.</p>}
      {item.type === 'RENEWAL_APPROVED' && <p>Hạn trả mới: {localDateTime(item.newDueAt ?? item.dueAt ?? item.currentDueAt)}. Xem chi tiết tại Gia hạn.</p>}
      {item.type === 'RENEWAL_REJECTED' && <p>{item.reason ?? item.decisionReason} Xem chi tiết tại Gia hạn.</p>}
    </li>
  )
}

export default function Requests({ user, onExpired, manager = false, endpoint, Actions }) {
  const [notice, setNotice] = useState('')
  const [filter, setFilter] = useState(manager ? 'PENDING' : 'ALL')
  const [page, setPage] = useState(1)
  const [notificationPage, setNotificationPage] = useState(1)
  const [readBusy, setReadBusy] = useState(null)
  const [readError, setReadError] = useState('')
  const requests = useResource(endpoint + (manager ? '' : '/me') + '?' + new URLSearchParams({ filter, page, pageSize: 20 }), onExpired)
  const notifications = useResource(manager ? null : '/notifications?' + new URLSearchParams({ page: notificationPage, pageSize: 10 }), onExpired)
  const counts = requests.data?.statusCounts ?? {}
  const countFor = value => counts[value] ?? (value === 'ALL' ? ['PENDING', 'APPROVED', 'CHECKED_OUT', 'REJECTED', 'CANCELLED', 'EXPIRED', 'RETURNED'] :
    value === 'DONE' ? ['REJECTED', 'CANCELLED', 'EXPIRED', 'RETURNED'] : []).reduce((sum, status) => sum + (counts[status] ?? 0), 0)
  function reload() {
    requests.reload()
    notifications.reload()
  }

  async function markRead(item) {
    setReadBusy(item.id)
    setReadError('')
    try {
      await api('/notifications/' + item.id, { method: 'PATCH', body: { read: !item.readAt }, csrfToken: user.csrfToken })
      notifications.reload()
    } catch (error) {
      if (error.status === 401) onExpired()
      else setReadError(error.message)
    } finally { setReadBusy(null) }
  }

  async function mutate(id, action, body) {
    setNotice('')
    try {
      const updated = await api(endpoint + '/' + id + '/' + action, {
        method: 'POST', body, csrfToken: user.csrfToken,
      })
      setNotice('Yêu cầu #' + updated.id + ' · ' + requestLabels[updated.status])
      reload()
    } catch (error) {
      if (error.status === 401) onExpired()
      throw error
    }
  }

  return (
    <>
      <PageTitle eyebrow={manager ? 'Vận hành' : 'Của tôi'} title={manager ? 'Duyệt yêu cầu mượn' : 'Đơn mượn của tôi'}
        description={manager ? 'Duyệt, từ chối, giao thiết bị và xử lý lịch bị ảnh hưởng.' : 'Theo dõi trạng thái đơn, giờ nhận và thông báo từ quầy.'}>
        <button type="button" className="secondary" onClick={reload}><RefreshCw /> Tải lại</button>
      </PageTitle>
      {notice && <p className="notice" role="status">{notice}</p>}
      {requests.error && <p className="error" role="alert">{requests.error}</p>}
      {!requests.data ? !requests.error && <Loading label="Đang tải yêu cầu" /> :
        <div className="requests-layout">
          <section className="request-list" aria-label="Yêu cầu mượn">
            <div className="segmented" role="group" aria-label="Lọc theo trạng thái">
              {Object.entries(filters).map(([value, label]) => (
                <button type="button" key={value} aria-pressed={filter === value} onClick={() => { setFilter(value); setPage(1) }}>
                  {label} <small>{countFor(value)}</small>
                </button>
              ))}
            </div>
            {requests.loading && <p className="muted" role="status">Đang cập nhật yêu cầu…</p>}
            {!requests.loading && !requests.data.items.length && <Empty icon={ClipboardList}>Không có yêu cầu phù hợp.</Empty>}
            {!requests.loading && requests.data.items.map(row => (
              <article className="panel request-card" key={row.id}>
                <div className="section-title">
                  <h2>#{row.id} · {row.itemName} · {row.unitCode}</h2>
                  <span className="pill" data-state={row.status}>{requestLabels[row.status]}</span>
                </div>
                <div className="meta">
                  {manager && <span><User /> {row.studentName}</span>}
                  <span><CalendarClock /> {localDateTime(row.pickupAt)} → {localDateTime(row.dueAt)}</span>
                  {row.status === 'APPROVED' && <span><MapPin /> {row.pickupLocation} · trước {localDateTime(row.pickupDeadline)}</span>}
                  {row.waitlistOfferId && <span><Users /> Từ danh sách chờ</span>}
                  {!!row.kitComponents?.length && <span><Layers /> Bộ gồm {row.kitComponents.join(', ')}</span>}
                </div>
                {row.decisionReason && <p>Lý do: {row.decisionReason}</p>}
                {row.replacesRequestId && <p>Thay cho đơn #{row.replacesRequestId}.</p>}
                <Actions user={user} row={row} mutate={mutate} onExpired={onExpired}
                  onCheckout={() => {
                    setNotice('Đã xác nhận giao ' + row.unitCode + '.')
                    reload()
                  }} />
              </article>
            ))}
            {!requests.loading && !requests.error && <Pagination page={page} pageSize={requests.data.pageSize} total={requests.data.total} onPage={setPage} />}
          </section>
          {!manager && <aside className="panel notifications">
            <h2 className="row"><Bell size={18} /> Thông báo{notifications.data && <small>{notifications.data.unreadCount} chưa đọc</small>}</h2>
            {(notifications.error || readError) && <p className="error" role="alert">{notifications.error || readError} · Bấm Tải lại để thử lại thông báo.</p>}
            {notifications.loading ? <p role="status">Đang tải thông báo…</p> : notifications.data?.items.length ? <ul>
              {notifications.data.items.map(item => <Notification item={item} key={item.id} onRead={markRead} busy={readBusy !== null} />)}
            </ul> : !notifications.error && <p className="muted">Chưa có thông báo.</p>}
            {!notifications.loading && !notifications.error && notifications.data && <Pagination page={notificationPage} pageSize={notifications.data.pageSize} total={notifications.data.total} onPage={setNotificationPage} />}
          </aside>}
        </div>}
    </>
  )
}
