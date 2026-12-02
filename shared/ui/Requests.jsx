import { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { localDateTime, requestLabels } from '../lib/borrowing-labels.js'

function Notification({ item }) {
  const labels = {
    REQUEST_APPROVED: 'đã được duyệt', REQUEST_REJECTED: 'đã bị từ chối',
    REQUEST_SUBSTITUTED: 'đã được đổi thiết bị', REQUEST_UNAVAILABLE: 'đã hủy do thiết bị chưa sẵn sàng',
    LOAN_CHECKED_OUT: 'đã giao thiết bị', LOAN_RETURNED: 'đã nhận trả thiết bị', LOAN_LOST: 'đã ghi nhận mất thiết bị',
    LOAN_DUE_SOON: 'sắp đến hạn trả', LOAN_OVERDUE: 'đã quá hạn trả',
    PENALTY_RECORDED: 'có khoản phạt mới', PENALTY_COLLECTED: 'đã ghi nhận thu tiền',
  }
  return (
    <li>
      <strong>Yêu cầu #{item.requestId} {labels[item.type]}</strong>
      {['REQUEST_APPROVED', 'REQUEST_SUBSTITUTED'].includes(item.type) &&
        <p>Nhận {item.unitCode} tại {item.pickupLocation} lúc {localDateTime(item.pickupAt)}. Hạn trả {localDateTime(item.dueAt)}.</p>}
      {['REQUEST_REJECTED', 'REQUEST_UNAVAILABLE'].includes(item.type) && <p>{item.decisionReason}</p>}
      {['LOAN_CHECKED_OUT', 'LOAN_DUE_SOON', 'LOAN_OVERDUE'].includes(item.type) &&
        <p>Hạn trả {item.unitCode}: {localDateTime(item.currentDueAt)}.</p>}
    </li>
  )
}

export default function Requests({ user, onExpired, manager = false, endpoint, Actions }) {
  const [data, setData] = useState(null)
  const [revision, setRevision] = useState(0)
  const [notice, setNotice] = useState('')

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
      <div className="page-title">
        <h1>{manager ? 'Duyệt yêu cầu mượn' : 'Đơn mượn của tôi'}</h1>
        <button type="button" className="secondary" onClick={() => setRevision(value => value + 1)}>Tải lại</button>
      </div>
      {notice && <p className="notice" role="status">{notice}</p>}
      {!data ? <p role="status">Đang tải yêu cầu…</p> : data.error ?
        <p className="error" role="alert">{data.error}</p> :
        <div className="requests-layout">
          <section className="request-list" aria-label="Yêu cầu mượn">
            {!data.requests.length && <p className="panel muted">Chưa có yêu cầu mượn.</p>}
            {data.requests.map(row => (
              <article className="panel request-card" key={row.id}>
                <div className="section-title">
                  <h2>#{row.id} · {row.itemName} · {row.unitCode}</h2>
                  <span className="pill" data-state={row.status}>{requestLabels[row.status]}</span>
                </div>
                {manager && <p className="muted">Người mượn: {row.studentName}</p>}
                <p>Nhận: {localDateTime(row.pickupAt)} · Trả: {localDateTime(row.dueAt)}</p>
                {row.status === 'APPROVED' && <p>Nhận tại {row.pickupLocation} trước {localDateTime(row.pickupDeadline)}.</p>}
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
            <h2>Thông báo</h2>
            {data.notifications.length ? <ul>
              {data.notifications.map(item => <Notification item={item} key={item.id} />)}
            </ul> : <p className="muted">Chưa có thông báo.</p>}
          </aside>}
        </div>}
    </>
  )
}
