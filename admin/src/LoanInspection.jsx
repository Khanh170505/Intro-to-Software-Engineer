import { useEffect, useRef, useState } from 'react'
import { api } from '../../shared/lib/api.js'
import { localDateTime } from '../../shared/lib/borrowing-labels.js'

export default function LoanInspection({ checkout, unitCode, checklist, initialCondition, user, onExpired, onCancel, save }) {
  const [condition, setCondition] = useState(initialCondition ?? 'GOOD')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const uploaded = useRef(new Map())
  const lost = condition === 'LOST'

  async function submit(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const photos = values.getAll('photos').filter(file => file.size > 0)
    if (photos.length > 3 || photos.some(file => file.size > 5 * 1024 * 1024)) {
      setError('Chọn tối đa 3 ảnh, mỗi ảnh tối đa 5 MB.')
      return
    }
    const lines = lost ? [] : checklist.map(line => ({
      accessoryId: line.accessoryId, actualQuantity: Number(values.get('qty-' + line.accessoryId)),
      damaged: values.has('damage-' + line.accessoryId),
    }))
    if (!checkout && !lost && !photos.length && (condition === 'DAMAGED' ||
      lines.some((line, index) => line.damaged || line.actualQuantity < checklist[index].expectedQuantity))) {
      setError('Đính kèm ảnh khi thiếu phụ kiện hoặc có hư hỏng.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const photoIds = []
      for (const [index, file] of photos.entries()) {
        if (!uploaded.current.has(index)) {
          const body = new FormData()
          body.append('file', file)
          const result = await api('/admin/inspection-photos', { method: 'POST', body, csrfToken: user.csrfToken })
          uploaded.current.set(index, result.photoId)
        }
        photoIds.push(uploaded.current.get(index))
      }
      await save({
        condition, lines, photoIds, notes: String(values.get('notes') ?? ''),
        suspectedFault: values.has('suspectedFault'), functionalTest: values.has('functionalTest'),
      })
    } catch (failure) {
      if (failure.status === 401) onExpired()
      else setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="inspection-form" onSubmit={submit}>
      <h3>{checkout ? 'Biên bản giao' : 'Biên bản trả'} · {unitCode}</h3>
      {error && <p className="error" role="alert">{error}</p>}
      <label>Tình trạng thiết bị
        <select name="condition" value={condition} onChange={event => setCondition(event.target.value)} disabled={busy}>
          <option value="GOOD">Tốt</option><option value="WORN">Có dấu hiệu sử dụng</option>
          {!checkout && <><option value="DAMAGED">Hư hỏng</option><option value="LOST">Mất cả bộ</option></>}
        </select>
      </label>
      {!lost && <fieldset disabled={busy}>
        <legend>Checklist {checkout ? 'lúc giao' : 'đối chiếu với lúc giao'}</legend>
        {!checklist.length && <p className="muted">Thiết bị này không kèm phụ kiện.</p>}
        {checklist.map(line => (
          <div className="inspection-line" key={line.accessoryId}>
            <label>{line.name}
              <input aria-label={'Số lượng ' + line.name} type="number" min="0" max={line.expectedQuantity}
                name={'qty-' + line.accessoryId} defaultValue={line.expectedQuantity} required />
            </label>
            <span className="muted">Dự kiến {line.expectedQuantity}</span>
            {!checkout && <label className="check"><input type="checkbox" name={'damage-' + line.accessoryId} /> Hư hỏng</label>}
          </div>
        ))}
        <label className="check"><input type="checkbox" required /> Đã đối chiếu số lượng và tình trạng</label>
      </fieldset>}
      {checkout && <div className="field-pair">
        <label className="check"><input type="checkbox" name="suspectedFault" /> Có dấu hiệu lỗi</label>
        <label className="check"><input type="checkbox" name="functionalTest" /> Đã thử hoạt động</label>
      </div>}
      <label>{lost ? 'Mô tả vụ việc' : 'Ghi chú'}
        <textarea name="notes" rows="2" maxLength="2000" disabled={busy} required={lost} />
      </label>
      <label>Ảnh giao nhận
        <input type="file" name="photos" accept="image/jpeg,image/png,image/webp"
          multiple disabled={busy} onChange={() => uploaded.current.clear()} />
      </label>
      <small>JPEG, PNG tĩnh hoặc WebP · tối đa 3 ảnh, 5 MB mỗi ảnh và 16 triệu điểm ảnh sau giải nén.</small>
      <div className="actions">
        <button disabled={busy}>{busy ? 'Đang lưu…' : checkout ? 'Xác nhận giao' : 'Xác nhận trả'}</button>
        <button className="secondary" type="button" onClick={onCancel} disabled={busy}>Đóng biên bản</button>
      </div>
    </form>
  )
}

export function CheckoutForm({ requestId, user, onExpired, onCancel, onSaved }) {
  const [context, setContext] = useState(null)
  const [error, setError] = useState('')
  const endpoint = '/admin/requests/' + requestId + '/checkout'

  useEffect(() => {
    const controller = new AbortController()
    api(endpoint, { signal: controller.signal }).then(setContext).catch(failure => {
      if (failure.name === 'AbortError') return
      if (failure.status === 401) onExpired()
      else setError(failure.message)
    })
    return () => controller.abort()
  }, [endpoint, onExpired])

  if (error) return <div className="actions"><p className="error" role="alert">{error}</p>
    <button className="secondary" type="button" onClick={onCancel}>Đóng biên bản</button></div>
  if (!context) return <p role="status">Đang tải biên bản giao…</p>
  return (
    <>
      <p className="muted">Khung nhận: {localDateTime(context.pickupAt)} đến {localDateTime(context.pickupDeadline)}.</p>
      <LoanInspection checkout unitCode={context.unitCode} checklist={context.lines} initialCondition={context.condition}
        user={user} onExpired={onExpired} onCancel={onCancel} save={async body => {
          await api(endpoint, { method: 'POST', csrfToken: user.csrfToken, body })
          onSaved()
        }} />
    </>
  )
}
