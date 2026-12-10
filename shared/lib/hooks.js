import { useCallback, useEffect, useState } from 'react'
import { api } from './api.js'

// Tải một tài nguyên API, tự xử lý hết phiên và cho phép tải lại.
export function useResource(path, onExpired) {
  const [state, setState] = useState({ key: null })
  const [revision, setRevision] = useState(0)
  const key = path ? path + '#' + revision : null

  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    api(path, { signal: controller.signal }).then(data => setState({ key, data })).catch(error => {
      if (error.name === 'AbortError') return
      if (error.status === 401) onExpired?.()
      else setState({ key, error: error.message })
    })
    return () => controller.abort()
  }, [path, key, onExpired])

  const reload = useCallback(() => setRevision(value => value + 1), [])
  const loading = state.key !== key
  return { data: state.data, error: loading ? '' : state.error, loading: loading && !state.data, reload }
}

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
