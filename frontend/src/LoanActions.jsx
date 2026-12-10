import { useState } from 'react'
import { AlarmClockPlus, TriangleAlert } from 'lucide-react'
import { api } from '../../shared/lib/api.js'
import { vnInput, vnLocalValue } from '../../shared/lib/borrowing-labels.js'
import { useMutation } from '../../shared/lib/hooks.js'

// Sinh viên gửi yêu cầu gia hạn hoặc báo hỏng cho lượt mượn đang mở.
export default function StudentLoanActions({ loan, user, onExpired, reload }) {
  const [mode, setMode] = useState(null)
  const [notice, setNotice] = useState('')
  const { run, busy, error, setError } = useMutation(user, onExpired)
  if (loan.closedAt) return null
  const pending = loan.extensions?.some(item => item.status === 'PENDING')
  const overdue = loan.status === 'OVERDUE'

  async function extend(event) {
    event.preventDefault()
    const dueAt = vnInput(new FormData(event.currentTarget).get('dueAt'))
    if (await run('/loans/' + loan.id + '/extensions', { body: { dueAt } })) {
      setMode(null)
      setNotice('Đã gửi yêu cầu gia hạn. Quản lý sẽ kiểm tra lịch kế tiếp trước khi duyệt.')
      reload()
    }
  }

  async function reportIssue(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const files = values.getAll('photos').filter(file => file.size > 0)
    if (files.length > 3 || files.some(file => file.size > 5 * 1024 * 1024)) {
      setError('Chọn tối đa 3 ảnh, mỗi ảnh tối đa 5 MB.')
      return
    }
    const photoIds = []
    try {
      for (const file of files) {
        const body = new FormData()
        body.append('file', file)
        photoIds.push((await api('/incident-photos', { method: 'POST', body, csrfToken: user.csrfToken })).photoId)
      }
    } catch (failure) {
      if (failure.status === 401) onExpired()
      else setError(failure.message)
      return
    }
    if (await run('/loans/' + loan.id + '/incidents', { body: { description: values.get('description'), photoIds } })) {
      setMode(null)
      setNotice('Đã gửi báo hỏng. Thiết bị tạm ngừng nhận lịch mới cho đến khi quản lý kiểm tra.')
      reload()
    }
  }

  return (
    <div className="stack">
      {notice && <p className="notice" role="status">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {mode === 'extend' && <form className="subpanel" onSubmit={extend}>
        <label>Hạn trả mới (giờ Việt Nam)
          <input type="datetime-local" name="dueAt" required defaultValue={vnLocalValue(+new Date(loan.dueAt) + 24 * 3600 * 1000)} />
        </label>
        <small>Hạn mới phải trong giờ quầy mở. Hệ thống kiểm tra lịch kế tiếp, số lần và số giờ gia hạn theo quy định.</small>
        <div className="actions">
          <button disabled={busy}>Gửi yêu cầu gia hạn</button>
          <button type="button" className="secondary" onClick={() => setMode(null)}>Đóng</button>
        </div>
      </form>}
      {mode === 'incident' && <form className="subpanel" onSubmit={reportIssue}>
        <label>Mô tả hư hỏng<textarea name="description" rows="3" maxLength="2000" required placeholder="Ví dụ: cảm biến không đọc được giá trị" /></label>
        <label>Ảnh minh họa (tùy chọn)<input type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple /></label>
        <small>JPEG, PNG hoặc WebP · tối đa 3 ảnh, 5 MB mỗi ảnh.</small>
        <div className="actions">
          <button disabled={busy}>Gửi báo hỏng</button>
          <button type="button" className="secondary" onClick={() => setMode(null)}>Đóng</button>
        </div>
      </form>}
      {!mode && <div className="actions">
        {!overdue && !pending && <button type="button" className="secondary small" onClick={() => setMode('extend')}><AlarmClockPlus /> Xin gia hạn</button>}
        {pending && <small>Đang chờ duyệt gia hạn.</small>}
        <button type="button" className="ghost small" onClick={() => setMode('incident')}><TriangleAlert /> Báo hỏng</button>
      </div>}
    </div>
  )
}
