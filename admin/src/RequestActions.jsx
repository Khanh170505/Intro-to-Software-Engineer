import { useState } from 'react'
import { CheckoutForm } from './LoanInspection.jsx'

export default function RequestActions({ row, user, mutate, onExpired, onCheckout }) {
  const [rejecting, setRejecting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [checkout, setCheckout] = useState(false)
  const [rebooking, setRebooking] = useState(false)

  async function act(action, body = {}) {
    setError('')
    setBusy(true)
    try {
      await mutate(row.id, action, body)
      setRejecting(false)
      setRebooking(false)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="request-actions">
      {error && <p className="error" role="alert">{error}</p>}
      {row.status === 'PENDING' && (rejecting ?
        <form className="reject-form" onSubmit={event => {
          event.preventDefault()
          act('reject', { reason: new FormData(event.currentTarget).get('reason') })
        }}>
          <label>Lý do từ chối<input name="reason" maxLength="500" required /></label>
          <div className="actions">
            <button disabled={busy}>Xác nhận từ chối</button>
            <button className="secondary" type="button" disabled={busy} onClick={() => setRejecting(false)}>Quay lại</button>
          </div>
        </form> : <div className="actions">
          <button type="button" disabled={busy} onClick={() => act('approve')}>Duyệt</button>
          <button className="secondary" type="button" disabled={busy} onClick={() => setRejecting(true)}>Từ chối</button>
        </div>)}
      {row.status === 'APPROVED' && (row.affected ?
        <div className="actions">
          <p className="muted">Thiết bị chưa sẵn sàng cho lịch này.</p>
          <button type="button" disabled={busy} onClick={() => act('resolve-unavailable')}>Đổi thiết bị hoặc hủy đơn</button>
        </div> : checkout ?
          <CheckoutForm requestId={row.id} user={user} onExpired={onExpired}
            onCancel={() => setCheckout(false)} onSaved={onCheckout} /> :
          <div><button type="button" onClick={() => setCheckout(true)}>Mở biên bản giao</button></div>)}
      {row.status === 'EXPIRED' && (rebooking ?
        <form className="reject-form" onSubmit={event => {
          event.preventDefault()
          act('rebook', { dueAt: new FormData(event.currentTarget).get('dueAt') + '+07:00' })
        }}>
          <label>Hạn trả mới (giờ Việt Nam)<input name="dueAt" type="datetime-local" required /></label>
          <div className="actions">
            <button disabled={busy}>Xác nhận lập đơn mới</button>
            <button className="secondary" type="button" onClick={() => setRebooking(false)} disabled={busy}>Quay lại</button>
          </div>
        </form> : <div><button className="secondary" type="button" onClick={() => setRebooking(true)}>Lập đơn tại quầy</button></div>)}
    </div>
  )
}
