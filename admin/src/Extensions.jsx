import { useState } from 'react'
import { AlarmClock, CalendarClock, RefreshCw, User } from 'lucide-react'
import { extensionLabels, localDateTime } from '../../shared/lib/borrowing-labels.js'
import { useMutation, useResource } from '../../shared/lib/hooks.js'
import { Empty, Loading, PageTitle, Pill } from '../../shared/ui/common.jsx'

function Decision({ row, user, onExpired, done }) {
  const { run, busy, error } = useMutation(user, onExpired)
  const [rejecting, setRejecting] = useState(false)
  const act = async (action, body) => { if (await run('/admin/extensions/' + row.id + '/' + action, { body })) done() }
  return (
    <div className="stack">
      {error && <p className="error" role="alert">{error}</p>}
      {rejecting ? <form className="reject-form" onSubmit={event => {
        event.preventDefault()
        act('reject', { reason: new FormData(event.currentTarget).get('reason') })
      }}>
        <label>Lý do từ chối<input name="reason" maxLength="500" required /></label>
        <div className="actions"><button disabled={busy}>Xác nhận từ chối</button>
          <button type="button" className="secondary" onClick={() => setRejecting(false)}>Quay lại</button></div>
      </form> : <div className="actions">
        <button type="button" disabled={busy} onClick={() => act('approve', {})}>Duyệt gia hạn</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => setRejecting(true)}>Từ chối</button>
      </div>}
    </div>
  )
}

export default function Extensions({ user, onExpired }) {
  const [status, setStatus] = useState('PENDING')
  const { data, error, loading, reload } = useResource('/admin/extensions' + (status ? '?status=' + status : ''), onExpired)
  return (
    <>
      <PageTitle eyebrow="Vận hành" title="Yêu cầu gia hạn" description="Khi duyệt, hệ thống kiểm tra lại lịch kế tiếp, số lần và số giờ gia hạn rồi cập nhật hạn trả cùng lịch giữ trong một giao dịch.">
        <button type="button" className="secondary" onClick={reload}><RefreshCw /> Tải lại</button>
      </PageTitle>
      <div className="segmented" role="group" aria-label="Lọc">
        {[['PENDING', 'Chờ duyệt'], ['APPROVED', 'Đã duyệt'], ['REJECTED', 'Đã từ chối'], ['', 'Tất cả']].map(([value, label]) =>
          <button type="button" key={value} aria-pressed={status === value} onClick={() => setStatus(value)}>{label}</button>)}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {loading ? <Loading /> : !data?.items.length ? <Empty icon={AlarmClock}>Không có yêu cầu gia hạn.</Empty> :
        <section className="request-list">
          {data.items.map(row => (
            <article className="panel request-card" key={row.id}>
              <div className="section-title">
                <h2>Lượt #{row.loanId} · {row.itemName} · {row.unitCode}</h2>
                <Pill state={row.status}>{extensionLabels[row.status]}</Pill>
              </div>
              <div className="meta">
                <span><User /> {row.studentName}</span>
                <span><CalendarClock /> {localDateTime(row.previousDueAt)} → <strong>{localDateTime(row.requestedDueAt)}</strong></span>
                <span>Gửi {localDateTime(row.createdAt)}</span>
              </div>
              {row.decisionReason && <p>Lý do: {row.decisionReason}</p>}
              {row.status === 'PENDING' && <Decision row={row} user={user} onExpired={onExpired} done={reload} />}
            </article>
          ))}
        </section>}
    </>
  )
}
