import { useState } from 'react'
import { BellPlus, CalendarSearch, Send } from 'lucide-react'
import { api } from '../../shared/lib/api.js'
import { availabilityLabels, vnInput } from '../../shared/lib/borrowing-labels.js'
import { useResource } from '../../shared/lib/hooks.js'

export default function Availability({ itemId, user, onExpired, onRequests }) {
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)
  const { data: policy } = useResource('/policy', onExpired)

  function report(failure) {
    if (failure.status === 401) onExpired()
    else setError(failure.message)
  }

  async function check(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const query = new URLSearchParams({ pickupAt: vnInput(values.get('pickupAt')), dueAt: vnInput(values.get('dueAt')) })
    setBusy(true)
    setResult(null)
    setError('')
    setNotice(null)
    try {
      setResult(await api('/items/' + itemId + '/availability?' + query))
    } catch (failure) {
      report(failure)
    } finally {
      setBusy(false)
    }
  }

  async function send(path, body, message) {
    setBusy(true)
    setError('')
    setNotice(null)
    try {
      const saved = await api(path, { method: 'POST', csrfToken: user.csrfToken, body })
      setNotice(message(saved))
      setResult(null)
    } catch (failure) {
      report(failure)
      if (failure.status === 409) setResult(null)
    } finally {
      setBusy(false)
    }
  }

  const reserve = unit => send('/requests', { unitId: unit.id, pickupAt: result.pickupAt, dueAt: result.dueAt },
    saved => ({ text: 'Đã gửi yêu cầu #' + saved.id + ' cho ' + unit.code + '. Trạng thái: Chờ duyệt.', target: 'requests' }))
  const join = () => send('/waitlist', { itemId, pickupAt: result.pickupAt, dueAt: result.dueAt },
    saved => ({ text: 'Đã đăng ký chờ, bạn đang ở vị trí ' + saved.position + '. Hệ thống sẽ gửi lời mời khi có thiết bị phù hợp.', target: 'waitlist' }))
  const noneAvailable = result && result.units.length && !result.units.some(unit => unit.status === 'AVAILABLE')

  return (
    <section className="unit availability">
      <h3 className="row"><CalendarSearch size={18} /> Kiểm tra lịch và gửi yêu cầu</h3>
      <p className="muted">Giờ Việt Nam · 09:00–18:00, thứ Hai đến thứ Sáu · Tối đa {policy?.maxLoanHours ?? 72} giờ mỗi lượt ·
        Tối đa {policy?.maxActiveItems ?? 2} món đang giữ hoặc đang mượn</p>
      <form className="availability-form" onSubmit={check} onChange={() => {
        setResult(null)
        setError('')
        setNotice(null)
      }}>
        <div className="field-pair">
          <label>Ngày và giờ nhận<input name="pickupAt" type="datetime-local" disabled={busy} required /></label>
          <label>Ngày và giờ trả<input name="dueAt" type="datetime-local" disabled={busy} required /></label>
        </div>
        <button type="submit" className="secondary" disabled={busy}><CalendarSearch /> {busy ? 'Đang xử lý…' : 'Kiểm tra lịch'}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <div className="notice flow-message" role="status">
        <span>{notice.text}</span>
        <button type="button" className="secondary small" onClick={() => onRequests(notice.target)}>
          {notice.target === 'waitlist' ? 'Xem danh sách chờ' : 'Xem đơn của tôi'}
        </button>
      </div>}
      {result && (result.units.length ?
        <ul className="availability-results">
          {result.units.map(unit => (
            <li key={unit.id}>
              <strong>{unit.code}</strong> <span className="pill" data-state={unit.status}>{availabilityLabels[unit.status]}</span>
              {unit.status === 'AVAILABLE' && <button type="button" className="small" disabled={busy}
                onClick={() => reserve(unit)}><Send /> Gửi yêu cầu {unit.code}</button>}
            </li>
          ))}
        </ul> : <p className="muted">Mẫu này chưa có đơn vị thiết bị.</p>)}
      {noneAvailable && (result.waitlistEntryId ?
        <p className="notice">Bạn đã đăng ký chờ cho khoảng giờ này.</p> :
        <div className="warning flow-message">
          <span>Không còn đơn vị trống. Đăng ký chờ để được mời khi có người trả sớm hoặc hủy lịch.</span>
          <button type="button" className="small" disabled={busy} onClick={join}><BellPlus /> Đăng ký chờ</button>
        </div>)}
    </section>
  )
}
