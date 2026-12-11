import { useCallback, useEffect, useState } from 'react'
import { api } from './api.js'

export { useResource } from './use-resource.js'

// Gửi thay đổi với CSRF, trả lỗi hiển thị được.
export function useMutation(user, onExpired) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = useCallback(async (path, { method = 'POST', body = {} } = {}) => {
    setBusy(true)
    setError('')
    try {
      return await api(path, { method, body, csrfToken: user.csrfToken })
    } catch (failure) {
      if (failure.status === 401) onExpired?.()
      else setError(failure.message)
      return null
    } finally {
      setBusy(false)
    }
  }, [user, onExpired])
  return { run, busy, error, setError }
}

export function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}
