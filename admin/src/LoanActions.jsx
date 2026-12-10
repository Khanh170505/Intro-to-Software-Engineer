import { useState } from 'react'
import LoanInspection from './LoanInspection.jsx'

export function FineActions({ loan, mutate, replacementPending }) {
  const { penalty } = loan
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function save(path, body) {
    setError('')
    setBusy(true)
    try {
      await mutate('/admin/loans/' + loan.id + path, body)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      {replacementPending ?
        <form className="reject-form" onSubmit={event => {
          event.preventDefault()
          const fields = new FormData(event.currentTarget)
          save('/penalty', { replacementAmountVnd: Number(fields.get('amount')), basis: fields.get('basis') })
        }}>
          <label>Giá thay thế (đồng)<input name="amount" type="number" step="1" min="1" max="2147483647" required /></label>
          <label>Căn cứ giá thay thế<input name="basis" maxLength="500" required /></label>
          <button disabled={busy}>Lưu giá thay thế</button>
        </form> : !penalty.collectedAt &&
          <button type="button" className="secondary" disabled={busy} onClick={() => save('/penalty/collect', {})}>
            Xác nhận đã thu
          </button>}
    </>
  )
}

export function ReturnAction({ loan, user, onExpired, mutate, defaultOpen = false }) {
  const [editing, setEditing] = useState(defaultOpen)
  const previous = loan.inspections.find(record => record.kind === 'CHECKOUT')
  if (!previous || loan.closedAt) return null

  return (
    <>
      {editing ?
        <LoanInspection unitCode={loan.unitCode} initialCondition={previous.condition}
          checklist={previous.lines.map(line => ({ ...line, expectedQuantity: line.actualQuantity }))}
          user={user} onExpired={onExpired} onCancel={() => setEditing(false)} save={async body => {
            await mutate('/admin/loans/' + loan.id + '/return', body)
            setEditing(false)
          }} /> :
          <div><button type="button" onClick={() => setEditing(true)}>Mở biên bản trả</button></div>}
    </>
  )
}
