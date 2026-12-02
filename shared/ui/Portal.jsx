import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api.js'

function Login({ onLogin, initialError, title }) {
  const [error, setError] = useState(initialError)
  const [busy, setBusy] = useState(false)

  async function submit(event) {
    event.preventDefault()
    const credentials = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    try {
      onLogin(await api('/auth/login', { method: 'POST', body: credentials }))
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="login-layout">
      <section className="login-intro">
        <span className="wordmark">CampusShare</span>
        <h1>{title}</h1>
      </section>
      <form className="panel login-form" onSubmit={submit}>
        <h2>Đăng nhập</h2>
        {error && <p className="error" role="alert">{error}</p>}
        <label>Email<input type="email" name="email" autoComplete="username" maxLength="254" required /></label>
        <label>Mật khẩu<input type="password" name="password" autoComplete="current-password" maxLength="128" required /></label>
        <button disabled={busy}>{busy ? 'Đang đăng nhập…' : 'Đăng nhập'}</button>
      </form>
    </main>
  )
}

export default function Portal({ title, roleLabel, sections }) {
  const [user, setUser] = useState(null)
  const [starting, setStarting] = useState(true)
  const [error, setError] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const [section, setSection] = useState(sections[0].id)

  useEffect(() => {
    const controller = new AbortController()
    api('/auth/me', { signal: controller.signal })
      .then(setUser)
      .catch(failure => {
        if (failure.name !== 'AbortError' && failure.status !== 401) setError(failure.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setStarting(false)
      })
    return () => controller.abort()
  }, [])

  const expireSession = useCallback(() => {
    setUser(null)
    setError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.')
  }, [])

  async function logout() {
    setSigningOut(true)
    setError('')
    try {
      await api('/auth/logout', { method: 'POST', body: {}, csrfToken: user.csrfToken })
      setUser(null)
    } catch (failure) {
      if (failure.status === 401) expireSession()
      else setError(failure.message)
    } finally {
      setSigningOut(false)
    }
  }

  if (starting) return <main className="bootstrap" role="status">Đang tải CampusShare…</main>
  if (!user) return <Login onLogin={account => {
    setSection(sections[0].id)
    setUser(account)
    setError('')
  }} initialError={error} title={title} />
  const current = sections.find(item => item.id === section) ?? sections[0]

  return (
    <>
      <header className="site-header">
        <div className="header-inner">
          <span className="wordmark">CampusShare</span>
          <nav className="app-nav" aria-label="Màn hình">
            {sections.map(item => (
              <button type="button" className="secondary" key={item.id}
                aria-current={section === item.id ? 'page' : undefined} onClick={() => setSection(item.id)}>
                {item.label}
              </button>
            ))}
          </nav>
          <div className="account">
            <span>{user.displayName} <small>{roleLabel}</small></span>
            <button type="button" className="secondary" onClick={logout} disabled={signingOut}>Đăng xuất</button>
          </div>
        </div>
      </header>
      <main className="workspace">
        {error && <p className="error" role="alert">{error}</p>}
        {current.render({ user, onExpired: expireSession, goTo: setSection })}
      </main>
    </>
  )
}
