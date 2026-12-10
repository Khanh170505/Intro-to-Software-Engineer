import { useEffect, useState } from 'react'
import { Bell, CalendarClock, ClipboardList, Layers, MapPin, RefreshCw, User, Users } from 'lucide-react'
import { api } from '../lib/api.js'
import { localDateTime, notificationLabels, requestLabels } from '../lib/borrowing-labels.js'
import { Empty, Loading, PageTitle } from './common.jsx'

const filters = { ALL: 'Tất cả', PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', CHECKED_OUT: 'Đang mượn', DONE: 'Đã kết thúc' }

function Notification({ item }) {
  const label = notificationLabels[item.type] ?? item.type
  const offer = item.type.startsWith('WAITLIST_')
  return (
    <li>
      <strong>{offer ? label + ' · ' + item.unitCode : 'Yêu cầu #' + item.requestId + ' ' + label}</strong>
      {['REQUEST_APPROVED', 'REQUEST_SUBSTITUTED'].includes(item.type) &&
        <span>Nhận {item.unitCode} tại {item.pickupLocation} lúc {localDateTime(item.pickupAt)}. Hạn trả {localDateTime(item.dueAt)}.</span>}
      {['REQUEST_REJECTED', 'REQUEST_UNAVAILABLE'].includes(item.type) && <span>{item.decisionReason}</span>}
      {['LOAN_CHECKED_OUT', 'LOAN_DUE_SOON', 'LOAN_OVERDUE', 'EXTENSION_APPROVED'].includes(item.type) &&
        <span>Hạn trả {item.unitCode}: {localDateTime(item.currentDueAt)}.</span>}
      {['WAITLIST_OFFERED', 'WAITLIST_OFFER_SHIFTED'].includes(item.type) &&
        <span>Nhận {localDateTime(item.pickupAt)}, trả {localDateTime(item.dueAt)}. Phản hồi trước {localDateTime(item.respondBy)} trong mục Danh sách chờ.</span>}
      <small>{localDateTime(item.createdAt)}</small>
    </li>
  )
}

function matches(row, filter) {
  if (filter === 'ALL') return true
  if (filter === 'DONE') return ['REJECTED', 'CANCELLED', 'EXPIRED', 'RETURNED'].includes(row.status)
  return row.status === filter
}

export default function Requests({ user, onExpired, manager = false, endpoint, Actions }) {
  const [data, setData] = useState(null)
  const [revision, setRevision] = useState(0)
  const [notice, setNotice] = useState('')
  const [filter, setFilter] = useState(manager ? 'PENDING' : 'ALL')

  useEffect(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal }
    Promise.all([
      api(endpoint + (manager ? '' : '/me'), options),
      manager ? Promise.resolve({ items: [] }) : api('/notifications', options),
    ]).then(([requests, notifications]) => {
      setData({ requests: requests.items, notifications: notifications.items })
    }).catch(error => {
      if (error.name === 'AbortError') return
      if (error.status === 401) onExpired()
      else setData({ error: error.message })
    })
    return () => controller.abort()
  }, [endpoint, manager, revision, onExpired])

  async function mutate(id, action, body) {
    setNotice('')
    try {
      const updated = await api(endpoint + '/' + id + '/' + action, {
        method: 'POST', body, csrfToken: user.csrfToken,
      })
      setData(current => ({
        ...current,
        requests: current.requests.map(row => row.id === updated.id ? { ...row, ...updated } : row),
      }))
      setNotice('Yêu cầu #' + updated.id + ' · ' + requestLabels[updated.status])
      setRevision(value => value + 1)
    } catch (error) {
      if (error.status === 401) onExpired()
      throw error
    }
  }

  return (
    <>
      <PageTitle eyebrow={manager ? 'Vận hành' : 'Của tôi'} title={manager ? 'Duyệt yêu cầu mượn' : 'Đơn mượn của tôi'}
        description={manager ? 'Duyệt, từ chối, giao thiết bị và xử lý lịch bị ảnh hưởng.' : 'Theo dõi trạng thái đơn, giờ nhận và thông báo từ quầy.'}>
        <button type="button" className="secondary" onClick={() => setRevision(value => value + 1)}><RefreshCw /> Tải lại</button>
      </PageTitle>
      {notice && <p className="notice" role="status">{notice}</p>}
      {!data ? <Loading label="Đang tải yêu cầu" /> : data.error ?
        <p className="error" role="alert">{data.error}</p> :
        <div className="requests-layout">
          <section className="request-list" aria-label="Yêu cầu mượn">
            <div className="segmented" role="group" aria-label="Lọc theo trạng thái">
              {Object.entries(filters).map(([value, label]) => (
                <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
                  {label} <small>{data.requests.filter(row => matches(row, value)).length}</small>
                </button>
              ))}
            </div>
            {!data.requests.filter(row => matches(row, filter)).length && <Empty icon={ClipboardList}>Không có yêu cầu phù hợp.</Empty>}
            {data.requests.filter(row => matches(row, filter)).map(row => (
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
                    setRevision(value => value + 1)
                  }} />
              </article>
            ))}
          </section>
          {!manager && <aside className="panel notifications">
            <h2 className="row"><Bell size={18} /> Thông báo</h2>
            {data.notifications.length ? <ul>
              {data.notifications.map(item => <Notification item={item} key={item.id} />)}
            </ul> : <p className="muted">Chưa có thông báo.</p>}
          </aside>}
        </div>}
    </>
  )
}
