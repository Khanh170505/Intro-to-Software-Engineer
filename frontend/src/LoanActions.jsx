import { useRef, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { api } from '../../shared/lib/api.js'

export default function StudentLoanActions({ loan, user, onExpired, reload }) {
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const uploaded = useRef(new Map())
  if (loan.closedAt) return null

  async function reportIssue(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const files = values.getAll('photos').filter(file => file.size > 0)
    if (files.length > 3 || files.some(file => file.size > 5 * 1024 * 1024)) {
      setError('Chọn tối đa 3 ảnh, mỗi ảnh tối đa 5 MB.')
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const photoIds = []
      for (const file of files) {
        if (!uploaded.current.has(file)) {
          const body = new FormData()
          body.append('file', file)
          const result = await api('/incident-photos', { method: 'POST', body, csrfToken: user.csrfToken })
          uploaded.current.set(file, result.photoId)
        }
        photoIds.push(uploaded.current.get(file))
      }
      await api('/loans/' + loan.id + '/incidents', {
        method: 'POST', csrfToken: user.csrfToken,
        body: { description: values.get('description'), photoIds },
      })
      uploaded.current.clear()
      setEditing(false)
      setNotice('Đã gửi báo hỏng. Thiết bị tạm ngừng nhận lịch mới cho đến khi quản lý kiểm tra.')
      reload()
    } catch (failure) {
      if (failure.status === 401) onExpired()
      else setError(failure.message)
    } finally { setBusy(false) }
  }

  return <div className="stack">
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {editing ? <form className="subpanel" onSubmit={reportIssue}>
      <label>Mô tả hư hỏng<textarea name="description" rows="3" maxLength="2000" required disabled={busy} placeholder="Ví dụ: cảm biến không đọc được giá trị" /></label>
      <label>Ảnh minh họa (tùy chọn)<input type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={() => uploaded.current.clear()} /></label>
      <small>JPEG, PNG tĩnh hoặc WebP · tối đa 3 ảnh, 5 MB mỗi ảnh và 16 triệu điểm ảnh sau giải nén.</small>
      <div className="actions">
        <button disabled={busy}>{busy ? 'Đang gửi…' : 'Gửi báo hỏng'}</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => { setEditing(false); setError('') }}>Đóng</button>
      </div>
    </form> : <div><button type="button" className="ghost small" onClick={() => { setEditing(true); setNotice(''); setError('') }}><TriangleAlert /> Báo hỏng</button></div>}
  </div>
}
