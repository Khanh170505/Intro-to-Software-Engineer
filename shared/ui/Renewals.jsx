import { useState } from 'react'
import { api } from '../lib/api.js'
import { localDateTime } from '../lib/borrowing-labels.js'
import { useResource } from '../lib/use-resource.js'
import Pagination from './Pagination.jsx'

export function RenewalAction({ loan, user, onExpired, onSaved }) {
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  if (loan.closedAt || !['OPEN', 'DUE_SOON'].includes(loan.status) || new Date(loan.dueAt).getTime() <= Date.now()) return null
  return <div className="request-actions">
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {editing ? <form className="reject-form" onSubmit={async event => {
      event.preventDefault()
      const dueAt = new FormData(event.currentTarget).get('dueAt') + '+07:00'
      if (new Date(dueAt).getTime() <= new Date(loan.dueAt).getTime()) {
        setError('Hạn trả mới phải sau hạn trả hiện tại.')
        return
      }
      setBusy(true)
      setError('')
      try {
        await api('/loans/' + loan.id + '/renewals', { method: 'POST', csrfToken: user.csrfToken, body: { dueAt } })
        setEditing(false)
        setNotice('Đã gửi yêu cầu gia hạn. Hạn trả chỉ thay đổi sau khi được quản lý duyệt; xem ở màn hình Gia hạn.')
        onSaved?.()
      } catch (cause) {
        if (cause.status === 401) onExpired()
        else setError(cause.message)
      } finally { setBusy(false) }
    }}>
      <label>Hạn trả mới (giờ Việt Nam)<input type="datetime-local" name="dueAt" required disabled={busy} /></label>
      <p className="muted">09:00–18:00, thứ Hai đến thứ Sáu. Phải còn đủ thời lượng theo chính sách và không trùng lịch giữ kế tiếp.</p>
      <div className="actions"><button disabled={busy}>Gửi yêu cầu gia hạn</button><button type="button" className="secondary" disabled={busy} onClick={() => setEditing(false)}>Đóng</button></div>
    </form> : <div><button type="button" className="secondary" onClick={() => { setEditing(true); setNotice(''); setError('') }}>Yêu cầu gia hạn</button></div>}
  </div>
}

function RenewalDecision({ row, save, busy }) {
  const [rejecting, setRejecting] = useState(false)
  if (row.status !== 'PENDING') return null
  return rejecting ? <form className="reject-form" onSubmit={event => {
    event.preventDefault()
    save(row.id, 'reject', { reason: new FormData(event.currentTarget).get('reason') })
  }}><label>Lý do từ chối<input name="reason" maxLength="500" required disabled={busy} /></label>
    <div className="actions"><button disabled={busy}>Xác nhận từ chối</button><button type="button" className="secondary" disabled={busy} onClick={() => setRejecting(false)}>Quay lại</button></div>
  </form> : <div className="actions"><button type="button" disabled={busy} onClick={() => save(row.id, 'approve', {})}>Duyệt gia hạn</button><button type="button" className="secondary" disabled={busy} onClick={() => setRejecting(true)}>Từ chối</button></div>
}

export default function Renewals({ user, onExpired, manager = false }) {
  const [page, setPage] = useState(1)
  const { data, error, loading, reload } = useResource((manager ? '/admin/renewals' : '/renewals/me') + '?' + new URLSearchParams({ page, pageSize: 20 }), onExpired)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [notice, setNotice] = useState('')
  async function save(id, action, body) {
    setBusy(true)
    setFailure('')
    setNotice('')
    try {
      await api('/admin/renewals/' + id + '/' + action, { method: 'POST', csrfToken: user.csrfToken, body })
      setNotice(action === 'approve' ? 'Đã duyệt gia hạn và cập nhật hạn trả.' : 'Đã từ chối yêu cầu gia hạn.')
      reload()
    } catch (cause) {
      if (cause.status === 401) onExpired()
      else setFailure(cause.message)
      reload()
    } finally { setBusy(false) }
  }
  const labels = { PENDING: 'Chờ duyệt', APPROVED: 'Đã gia hạn', REJECTED: 'Đã từ chối', CANCELLED: 'Đã hủy' }
  return <>
    <div className="page-title"><h1>{manager ? 'Duyệt gia hạn' : 'Yêu cầu gia hạn của tôi'}</h1><button type="button" className="secondary" disabled={loading || busy} onClick={reload}>Tải lại</button></div>
    {!manager && <p className="help-copy">Gửi yêu cầu từ Lịch sử mượn. Tiếp tục tuân thủ hạn trả hiện tại cho đến khi quản lý duyệt.</p>}
    {(error || failure) && <p className="error" role="alert">{error || failure}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {loading && <p role="status">Đang tải yêu cầu gia hạn…</p>}
    <section className="request-list" aria-label="Yêu cầu gia hạn">
      {!loading && data?.items.length === 0 && <p className="panel muted">Chưa có yêu cầu gia hạn.</p>}
      {!loading && data?.items.map(row => <article className="panel request-card" key={row.id}>
        <div className="section-title"><h2>Gia hạn #{row.id} · {row.itemName} · {row.unitCode}</h2><span className="pill" data-state={row.status}>{labels[row.status] ?? row.status}</span></div>
        <p>Lượt mượn #{row.loanId}{manager && ' · ' + row.studentName}</p>
        <p>Hạn trả trước khi xét: {localDateTime(row.currentDueAt)}</p><p>Hạn trả đề nghị: <strong>{localDateTime(row.dueAt)}</strong></p>
        {row.reason && <p>Lý do: {row.reason}</p>}
        {manager && <RenewalDecision row={row} busy={busy || loading} save={save} />}
      </article>)}
      {!loading && !error && data && <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </section>
  </>
}
