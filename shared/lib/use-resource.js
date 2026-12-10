import { useCallback, useEffect, useState } from 'react'
import { api } from './api.js'

export function useResource(path, onExpired, interval = 0) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const reload = useCallback(() => setRevision(value => value + 1), [])
  useEffect(() => {
    if (!interval) return
    const timer = setInterval(reload, interval)
    return () => clearInterval(timer)
  }, [interval, reload])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    api(path, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setData(value)
    }).catch(failure => {
      if (failure.name === 'AbortError') return
      if (failure.status === 401) onExpired()
      else setError(failure.message)
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [path, onExpired, revision])
  return { data, error, loading, reload }
}
