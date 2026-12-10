import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../shared/lib/api.js'
import { localDateTime } from '../../shared/lib/borrowing-labels.js'
import { CheckoutForm } from './LoanInspection.jsx'
import { ReturnAction } from './LoanActions.jsx'

export function parseUnitCode(value) {
  const code = String(value).trim().toUpperCase().replace(/^CAMPUSSHARE:/, '')
  if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code)) throw new Error('QR không hợp lệ. Chỉ dùng mã thiết bị hoặc CAMPUSSHARE:<mã>; không nhận đường dẫn web.')
  return code
}

export function QrBadge({ code }) {
  const [image, setImage] = useState('')
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    let cancelled = false
    setImage('')
    setError('')
    import('qrcode').then(module => (module.default ?? module).toDataURL('CAMPUSSHARE:' + code, {
      width: 320, margin: 4, errorCorrectionLevel: 'M',
    })).then(value => { if (!cancelled) setImage(value) }).catch(() => {
      if (!cancelled) setError('Không tạo được ảnh QR. Vui lòng đóng và thử lại.')
    })
    return () => { cancelled = true }
  }, [code, open])
  return <div className="qr-badge">
    <button type="button" className="secondary" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? 'Đóng QR' : 'Hiển thị / tải QR'} · {code}</button>
    {open && <div className="qr-print">
      {error ? <p className="error" role="alert">{error}</p> : !image ? <p role="status">Đang tạo QR…</p> : <>
        <img src={image} width="256" height="256" alt={'Mã QR công khai cho thiết bị ' + code} />
        <strong>{code}</strong><small>CAMPUSSHARE:{code}</small>
        <a className="download-link" href={image} download={'CampusShare-' + code + '.png'}>Tải ảnh QR để in</a>
      </>}
    </div>}
  </div>
}

function Camera({ onRead, onError }) {
  const video = useRef(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let stopped = false
    let stream
    let controls
    async function start() {
      try {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('Camera cần HTTPS hoặc localhost và trình duyệt hỗ trợ. Bạn có thể nhập mã bên dưới.')
        const { BrowserQRCodeReader } = await import('@zxing/browser')
        if (stopped) return
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
        if (stopped) { stream.getTracks().forEach(track => track.stop()); return }
        controls = await new BrowserQRCodeReader().decodeFromStream(stream, video.current, result => {
          if (!result || stopped) return
          stopped = true
          controls?.stop()
          stream?.getTracks().forEach(track => track.stop())
          onRead(result.getText())
        })
        if (stopped) controls.stop()
        else setReady(true)
      } catch (failure) {
        stream?.getTracks().forEach(track => track.stop())
        if (!stopped) onError(failure.name === 'NotAllowedError' ? 'Chưa được cấp quyền camera. Hãy cho phép camera hoặc nhập mã bên dưới.' : failure.name === 'NotFoundError' ? 'Không tìm thấy camera. Hãy nhập mã thiết bị bên dưới.' : failure.message || 'Không mở được camera. Hãy nhập mã bên dưới.')
      }
    }
    start()
    return () => {
      stopped = true
      controls?.stop()
      stream?.getTracks().forEach(track => track.stop())
    }
  }, [onRead, onError])
  return <div className="qr-camera"><video ref={video} muted playsInline aria-label="Camera quét mã QR" /><p role="status">{ready ? 'Đưa mã QR thiết bị vào khung hình.' : 'Đang mở camera…'}</p></div>
}

export default function Qr({ user, onExpired }) {
  const [value, setValue] = useState('')
  const [scanning, setScanning] = useState(false)
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [selected, setSelected] = useState(null)
  const pending = useRef(null)
  useEffect(() => () => pending.current?.abort(), [])
  const lookup = useCallback(async raw => {
    pending.current?.abort()
    setScanning(false)
    setSelected(null)
    setResult(null)
    setError('')
    setNotice('')
    let code
    try { code = parseUnitCode(raw) } catch (failure) { setError(failure.message); setBusy(false); return }
    setValue(code)
    setBusy(true)
    const controller = new AbortController()
    pending.current = controller
    try {
      const found = await api('/admin/qr/' + encodeURIComponent(code), { signal: controller.signal })
      if (!controller.signal.aborted) setResult(found)
    } catch (failure) {
      if (failure.name === 'AbortError') return
      if (failure.status === 401) onExpired()
      else setError(failure.message)
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }, [onExpired])
  const cameraError = useCallback(message => { setError(message); setScanning(false) }, [])
  async function returned(endpoint, body) {
    try {
      await api(endpoint, { method: 'POST', body, csrfToken: user.csrfToken })
      await lookup(result.unit.code)
      setNotice('Đã xác nhận trả thiết bị.')
    } catch (failure) {
      if (failure.status === 401) onExpired()
      throw failure
    }
  }
  return <>
    <div className="page-title"><h1>Quét QR giao – trả</h1></div>
    <section className="panel qr-tools">
      <p>Quét hoặc nhập mã để tìm đơn đã duyệt và lượt đang mượn. Chọn hồ sơ, kiểm tra checklist rồi xác nhận giao hoặc trả.</p>
      <div className="actions"><button type="button" className="secondary" disabled={busy} onClick={() => {
        setError('')
        if (!scanning) setResult(null)
        setScanning(active => !active)
        setSelected(null)
      }}>{scanning ? 'Tắt camera' : 'Quét bằng camera'}</button></div>
      {scanning && <Camera onRead={lookup} onError={cameraError} />}
      <form className="qr-lookup" onSubmit={event => { event.preventDefault(); lookup(value) }}>
        <label>Mã thiết bị hoặc nội dung QR<input value={value} onChange={event => setValue(event.target.value)} placeholder="A01 hoặc CAMPUSSHARE:A01" maxLength="200" autoComplete="off" required /></label>
        <button disabled={busy}>{busy ? 'Đang tìm…' : 'Tìm hồ sơ'}</button>
      </form>
      <small>Camera hoạt động trên HTTPS/localhost. Nếu không có camera hoặc không cấp quyền, hãy nhập mã. QR chỉ chứa mã công khai.</small>
    </section>
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {result && <section className="panel qr-tools">
      <h2>{result.unit.itemName} · {result.unit.code}</h2>
      <QrBadge code={result.unit.code} />
      {!result.requests.length && !result.loans.length && <p className="muted">Không có đơn đã duyệt hoặc lượt đang mượn cho thiết bị này.</p>}
      {!!result.requests.length && <><h3>Đơn đã duyệt · chọn để giao</h3>{result.requests.map(row => <article className="unit" key={row.id}>
        <p><strong>Đơn #{row.id} · {row.studentName}</strong></p>
        <p>Nhận {localDateTime(row.pickupAt)} · Trả {localDateTime(row.dueAt)}</p>
        {row.affected ? <p className="error">Thiết bị chưa sẵn sàng; xử lý đổi bộ ở màn hình Duyệt yêu cầu.</p> : <button type="button" className="secondary" onClick={() => setSelected({ kind: 'checkout', id: row.id })}>Mở biên bản giao đơn #{row.id}</button>}
        {selected?.kind === 'checkout' && selected.id === row.id && <CheckoutForm key={row.id} requestId={row.id} user={user} onExpired={onExpired} onCancel={() => setSelected(null)} onSaved={async () => {
          await lookup(result.unit.code)
          setNotice('Đã xác nhận giao thiết bị.')
        }} />}
      </article>)}</>}
      {!!result.loans.length && <><h3>Lượt chưa đóng · chọn để trả</h3>{result.loans.map(loan => <article className="unit" key={loan.id}>
        <p><strong>Lượt #{loan.id} · {loan.studentName}</strong></p><p>Hạn trả {localDateTime(loan.dueAt)}</p>
        <button type="button" className="secondary" onClick={() => setSelected({ kind: 'return', id: loan.id })}>Mở biên bản trả lượt #{loan.id}</button>
        {selected?.kind === 'return' && selected.id === loan.id && <ReturnAction key={loan.id} defaultOpen loan={loan} user={user} onExpired={onExpired} mutate={returned} />}
      </article>)}</>}
    </section>}
  </>
}
