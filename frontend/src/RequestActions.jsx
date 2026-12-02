import { useState } from 'react'

export default function RequestActions({ row, mutate }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!['PENDING', 'APPROVED'].includes(row.status)) return null

  async function cancel() {
    setBusy(true)
    setError('')
    try {
      await mutate(row.id, 'cancel', {})
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="request-actions">
      {error && <p className="error" role="alert">{error}</p>}
      <button className="secondary" type="button" disabled={busy} onClick={cancel}>Hủy yêu cầu</button>
    </div>
  )
}
