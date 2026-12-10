import { useState } from 'react'
import { History, Layers, Printer, QrCode, Tags, TriangleAlert } from 'lucide-react'
import { apiUrl } from '../../shared/lib/api.js'
import { incidentLabels, localDateTime, repairActionLabels } from '../../shared/lib/borrowing-labels.js'
import { useMutation, useResource } from '../../shared/lib/hooks.js'
import { Pill } from '../../shared/ui/common.jsx'

// Gắn nhãn nhu cầu học tập cho mẫu đồ để sinh viên nhận gợi ý.
export function ModelTools({ item, user, onExpired, onChanged }) {
  const { data: tags, reload } = useResource('/tags', onExpired)
  const { run, busy, error } = useMutation(user, onExpired)
  const [open, setOpen] = useState(false)
  const selected = new Set(item.tags?.map(tag => tag.id))

  async function save(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const ids = values.getAll('tag').map(Number)
    const name = String(values.get('newTag') ?? '').trim()
    if (name) {
      const created = await run('/admin/tags', { body: { name } })
      if (!created) return
      ids.push(created.id)
    }
    if (await run('/admin/items/' + item.id + '/tags', { method: 'PUT', body: { tagIds: ids } })) {
      setOpen(false)
      reload()
      onChanged()
    }
  }

  if (!open) return <div><button type="button" className="ghost small" onClick={() => setOpen(true)}><Tags /> Nhãn nhu cầu</button></div>
  return (
    <form className="subpanel" onSubmit={save}>
      <strong className="row"><Tags size={16} /> Nhãn nhu cầu cho {item.name}</strong>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="tags">
        {tags?.items.map(tag => <label className="check tag" key={tag.id}>
          <input type="checkbox" name="tag" value={tag.id} defaultChecked={selected.has(tag.id)} /> {tag.name}
        </label>)}
      </div>
      <label>Thêm nhãn mới<input name="newTag" maxLength="60" placeholder="Ví dụ: Quay thuyết trình" /></label>
      <div className="actions">
        <button disabled={busy}>Lưu nhãn</button>
        <button type="button" className="secondary" onClick={() => setOpen(false)}>Đóng</button>
      </div>
    </form>
  )
}

function UnitHistory({ unit, onExpired }) {
  const { data, error } = useResource('/admin/units/' + unit.id + '/history', onExpired)
  if (error) return <p className="error">{error}</p>
  if (!data) return <p className="muted" role="status">Đang tải lịch sử…</p>
  return (
    <div className="stack">
      <small>{data.loanCount} lượt mượn · {data.incidents.length} báo hỏng</small>
      {data.incidents.map(incident => (
        <div className="stack" key={incident.id}>
          <div className="row"><strong>#{incident.id}</strong><Pill state={incident.status === 'OPEN' ? 'NEEDS_INSPECTION' : incident.status}>{incidentLabels[incident.status]}</Pill></div>
          <ol className="timeline">
            {incident.events.map(event => <li key={event.id}>
              <strong>{repairActionLabels[event.action]}</strong>
              <small>{localDateTime(event.recordedAt)} · {event.recordedBy}{event.costVnd != null ? ' · ' + event.costVnd.toLocaleString('vi-VN') + 'đ' : ''}</small>
              {event.notes && <span>{event.notes}</span>}
            </li>)}
          </ol>
        </div>
      ))}
    </div>
  )
}

// Công cụ cho từng đơn vị: mã QR, thành phần bộ, báo hỏng và lịch sử sửa chữa.
export function UnitTools({ unit, user, onExpired, onChanged }) {
  const [panel, setPanel] = useState(null)
  const { run, busy, error } = useMutation(user, onExpired)
  const qr = apiUrl('/admin/units/' + unit.id + '/qr.svg')
  const toggle = name => setPanel(current => current === name ? null : name)

  async function saveComponents(event) {
    event.preventDefault()
    const codes = String(new FormData(event.currentTarget).get('codes')).split(/[\s,;]+/).filter(Boolean)
    if (await run('/admin/units/' + unit.id + '/components', { method: 'PUT', body: { codes } })) {
      setPanel(null)
      onChanged()
    }
  }
  async function report(event) {
    event.preventDefault()
    const description = new FormData(event.currentTarget).get('description')
    if (await run('/admin/units/' + unit.id + '/incidents', { body: { description } })) {
      setPanel(null)
      onChanged()
    }
  }

  return (
    <div className="stack">
      <div className="actions">
        <button type="button" className="ghost small" onClick={() => toggle('qr')}><QrCode /> QR</button>
        <button type="button" className="ghost small" onClick={() => toggle('kit')}><Layers /> Thành phần</button>
        <button type="button" className="ghost small" onClick={() => toggle('incident')}><TriangleAlert /> Báo hỏng</button>
        <button type="button" className="ghost small" onClick={() => toggle('history')}><History /> Lịch sử</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {panel === 'qr' && <div className="subpanel">
        <img className="qr" src={qr} alt={'Mã QR của ' + unit.code} width="112" height="112" />
        <small>Dán mã lên thiết bị. Quét ở mục Quét QR để mở đúng hồ sơ giao hoặc trả.</small>
        <a className="button secondary small" href={qr} target="_blank" rel="noreferrer"><Printer /> Mở để in</a>
      </div>}
      {panel === 'kit' && <form className="subpanel" onSubmit={saveComponents}>
        <label>Mã các thành phần (cách nhau bằng dấu phẩy)
          <input name="codes" defaultValue={unit.components?.map(part => part.code).join(', ')} placeholder="Ví dụ: S01, S02" />
        </label>
        <small>Khi duyệt, hệ thống giữ lịch cho cả bộ và từng thành phần. Biên bản giao và trả đối chiếu từng thành phần. Để trống để bỏ bộ.</small>
        <button disabled={busy} style={{ justifySelf: 'start' }}>Lưu thành phần</button>
      </form>}
      {panel === 'incident' && <form className="subpanel" onSubmit={report}>
        <label>Mô tả hư hỏng<textarea name="description" rows="2" maxLength="2000" required /></label>
        <small>Thiết bị chuyển sang Cần kiểm tra và bị loại khỏi kết quả đặt mới.</small>
        <button disabled={busy} style={{ justifySelf: 'start' }}>Ghi báo hỏng</button>
      </form>}
      {panel === 'history' && <div className="subpanel"><UnitHistory unit={unit} onExpired={onExpired} /></div>}
    </div>
  )
}
