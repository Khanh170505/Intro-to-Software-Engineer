import { useEffect, useRef, useState } from 'react'
import { Camera, CameraOff, Keyboard, PackageCheck, PackageOpen, ScanLine } from 'lucide-react'
import { api } from '../../shared/lib/api.js'
import { localDateTime } from '../../shared/lib/borrowing-labels.js'
import { maintenanceLabels } from '../../shared/lib/inventory-labels.js'
import { Empty, PageTitle, Pill } from '../../shared/ui/common.jsx'
import { CheckoutForm } from './LoanInspection.jsx'
import { ReturnAction } from './LoanActions.jsx'

// Quét mã QR bằng camera (BarcodeDetector) hoặc nhập mã tay. Kết quả mở đúng hồ sơ để quản lý tự xác nhận.
function CameraScanner({ onCode }) {
  const video = useRef(null)
  const [state, setState] = useState('idle')
  const supported = typeof window !== 'undefined' && 'BarcodeDetector' in window && navigator.mediaDevices?.getUserMedia

  useEffect(() => {
    if (state !== 'running') return
    let stream
    let timer
    let stopped = false
    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (stopped) return
        video.current.srcObject = stream
        await video.current.play()
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] })
        const tick = async () => {
          if (stopped) return
          try {
            const [found] = await detector.detect(video.current)
            if (found?.rawValue) {
              onCode(found.rawValue)
              setState('idle')
              return
            }
          } catch { /* bỏ qua khung lỗi */ }
          timer = setTimeout(tick, 350)
        }
        tick()
      } catch {
        setState('denied')
      }
    })()
    return () => {
      stopped = true
      clearTimeout(timer)
      stream?.getTracks().forEach(track => track.stop())
    }
  }, [state, onCode])

  return (
    <div className="stack">
      <div className="camera">
        {state === 'running' ? <><video ref={video} muted playsInline /><span className="reticle" aria-hidden="true" /></> :
          <div className="empty" style={{ color: 'inherit' }}>
            {supported ? <Camera /> : <CameraOff />}
            <p>{!supported ? 'Trình duyệt này chưa hỗ trợ quét QR bằng camera. Hãy nhập mã in trên thiết bị.' :
              state === 'denied' ? 'Không mở được camera. Kiểm tra quyền camera hoặc nhập mã tay.' : 'Bật camera và đưa mã QR vào khung.'}</p>
          </div>}
      </div>
      {supported && <button type="button" className={state === 'running' ? 'secondary' : ''}
        onClick={() => setState(state === 'running' ? 'idle' : 'running')}>
        {state === 'running' ? <><CameraOff /> Tắt camera</> : <><Camera /> Bật camera để quét</>}
      </button>}
    </div>
  )
}

export default function Scan({ user, onExpired }) {
  const [code, setCode] = useState('')
  const [result, setResult] = useState(null)
  const [loan, setLoan] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [checkout, setCheckout] = useState(null)

  async function lookup(value) {
    setError('')
    setNotice('')
    setCheckout(null)
    setCode(value)
    try {
      const found = await api('/admin/scan?code=' + encodeURIComponent(value))
      setResult(found)
      setLoan(found.openLoan ? (await api('/admin/loans')).items.find(item => item.id === found.openLoan.id) : null)
    } catch (failure) {
      setResult(null)
      if (failure.status === 401) onExpired()
      else setError(failure.message)
    }
  }

  async function mutate(endpoint, body) {
    await api(endpoint, { method: 'POST', body, csrfToken: user.csrfToken })
    await lookup(code)
    setNotice('Đã ghi nhận biên bản trả.')
  }

  return (
    <>
      <PageTitle eyebrow="Vận hành" title="Quét QR tại quầy" description="Quét mã trên thiết bị hoặc nhập mã như A01. Hệ thống mở lượt đang mượn để nhận trả, hoặc đơn đã duyệt để giao. Bạn vẫn xác nhận biên bản như bình thường." />
      <div className="scanner">
        <section className="panel stack">
          <CameraScanner onCode={lookup} />
          <form className="row" onSubmit={event => {
            event.preventDefault()
            lookup(new FormData(event.currentTarget).get('code'))
          }}>
            <label style={{ flex: 1 }}><span className="row"><Keyboard size={15} /> Nhập mã thiết bị</span>
              <input name="code" maxLength="120" required placeholder="A01" autoComplete="off" /></label>
            <button style={{ alignSelf: 'end' }}><ScanLine /> Mở hồ sơ</button>
          </form>
        </section>
        <section className="stack">
          {error && <p className="error" role="alert">{error}</p>}
          {notice && <p className="notice" role="status">{notice}</p>}
          {!result ? <Empty icon={ScanLine}>Kết quả quét sẽ hiện ở đây.</Empty> : <>
            <article className="panel stack">
              <div className="section-title">
                <div><span className="eyebrow">{result.unit.itemName}</span><h2>{result.unit.code}</h2></div>
                <Pill state={result.unit.maintenanceStatus}>{maintenanceLabels[result.unit.maintenanceStatus]}</Pill>
              </div>
            </article>
            {loan && <article className="panel request-card">
              <h3 className="row"><PackageOpen size={18} /> Đang được mượn · lượt #{loan.id}</h3>
              <p className="muted">{loan.studentName} · hạn trả {localDateTime(loan.dueAt)}</p>
              <ReturnAction loan={loan} user={user} onExpired={onExpired} mutate={mutate} />
            </article>}
            {result.approvedRequests.map(row => (
              <article className="panel request-card" key={row.id}>
                <h3 className="row"><PackageCheck size={18} /> Đơn đã duyệt #{row.id}</h3>
                <p className="muted">{row.studentName} · nhận {localDateTime(row.pickupAt)} → trả {localDateTime(row.dueAt)}</p>
                {row.inWindow ? (checkout === row.id ?
                  <CheckoutForm requestId={row.id} user={user} onExpired={onExpired} onCancel={() => setCheckout(null)}
                    onSaved={async () => { await lookup(code); setNotice('Đã xác nhận giao ' + result.unit.code + '.') }} /> :
                  <div><button type="button" onClick={() => setCheckout(row.id)}>Mở biên bản giao</button></div>) :
                  <small>Ngoài khung nhận (đến {localDateTime(row.pickupDeadline)}).</small>}
              </article>
            ))}
            {!loan && !result.approvedRequests.length && <p className="panel muted">Thiết bị đang ở kho và chưa có đơn đã duyệt.</p>}
          </>}
        </section>
      </div>
    </>
  )
}
