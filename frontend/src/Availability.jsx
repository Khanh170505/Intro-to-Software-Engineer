import { useState } from 'react'
import { api } from '../../shared/lib/api.js'
import { availabilityLabels } from '../../shared/lib/borrowing-labels.js'
import { useResource } from '../../shared/lib/use-resource.js'

export default function Availability({ itemId, user, onExpired, onRequests, onWaitlist }) {
  const { data: policy, error: policyError } = useResource('/policy', onExpired)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [joined, setJoined] = useState(false)

  function report(failure) {
    if (failure.status === 401) onExpired()
    else setError(failure.message)
  }

  async function check(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const query = new URLSearchParams({
      pickupAt: values.get('pickupAt') + '+07:00', dueAt: values.get('dueAt') + '+07:00',
    })
    setBusy(true)
    setResult(null)
    setError('')
    setNotice('')
    setJoined(false)
    try {
      setResult(await api('/items/' + itemId + '/availability?' + query))
    } catch (failure) {
      report(failure)
    } finally {
      setBusy(false)
    }
  }

  async function reserve(unit) {
    setBusy(true)
    setError('')
    setNotice('')
    setJoined(false)
    try {
      const request = await api('/requests', {
        method: 'POST', csrfToken: user.csrfToken,
        body: { unitId: unit.id, pickupAt: result.pickupAt, dueAt: result.dueAt },
      })
      setNotice('Đã gửi yêu cầu #' + request.id + ' cho ' + unit.code + '. Trạng thái: Chờ duyệt.')
      setResult(null)
    } catch (failure) {
      report(failure)
      if (failure.status === 409) setResult(null)
    } finally {
      setBusy(false)
    }
  }

  async function joinWaitlist() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await api('/waitlist', { method: 'POST', csrfToken: user.csrfToken,
        body: { itemModelId: itemId, pickupAt: result.pickupAt, dueAt: result.dueAt },
      })
      setJoined(true)
      setNotice('Đã đăng ký hàng chờ cho mẫu đồ và lịch này. Theo dõi lời mời và hạn phản hồi ở Hàng chờ.')
      setResult(null)
    } catch (failure) { report(failure) }
    finally { setBusy(false) }
  }

  return (
    <section className="unit availability">
      <h3>Kiểm tra lịch và gửi yêu cầu</h3>
      <p className="muted">Giờ Việt Nam · 09:00–18:00, thứ Hai đến thứ Sáu{policy && ' · Tối đa ' + policy.maxLoanHours + ' giờ · ' + policy.maxActiveLoans + ' lượt đồng thời'}</p>
      {policyError && <p className="error" role="alert">Chưa tải được chính sách: {policyError}</p>}
      <form className="availability-form" onSubmit={check} onChange={() => {
        setResult(null)
        setError('')
        setNotice('')
      }}>
        <div className="field-pair">
          <label>Ngày và giờ nhận<input name="pickupAt" type="datetime-local" disabled={busy} required /></label>
          <label>Ngày và giờ trả<input name="dueAt" type="datetime-local" disabled={busy} required /></label>
        </div>
        <button type="submit" className="secondary" disabled={busy}>{busy ? 'Đang xử lý…' : 'Kiểm tra lịch'}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <div className="notice flow-message" role="status">
        <span>{notice}</span><button type="button" className="secondary" onClick={joined ? onWaitlist : onRequests}>{joined ? 'Xem hàng chờ' : 'Xem đơn của tôi'}</button>
      </div>}
      {result && (result.units.length ?
        <ul className="availability-results">
          {result.units.map(unit => (
            <li key={unit.id}>
              <strong>{unit.code}</strong> <span className="pill" data-state={unit.status}>{availabilityLabels[unit.status]}</span>
              {unit.status === 'AVAILABLE' && <button type="button" disabled={busy}
                onClick={() => reserve(unit)}>Gửi yêu cầu {unit.code}</button>}
            </li>
          ))}
        </ul> : <p className="muted">Mẫu này chưa có đơn vị thiết bị.</p>)}
      {result && !result.units.some(unit => unit.status === 'AVAILABLE') && <div className="offer-summary">
        <p>Không có bộ phù hợp với lịch này. Đăng ký hàng chờ để được mời khi có lịch phù hợp.</p>
        <button type="button" disabled={busy} onClick={joinWaitlist}>{busy ? 'Đang đăng ký…' : 'Đăng ký hàng chờ cho lịch này'}</button>
      </div>}
    </section>
  )
}
