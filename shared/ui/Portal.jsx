import { useCallback, useEffect, useState } from 'react'
import { Boxes, CalendarClock, LogOut, Moon, ShieldCheck, Sun, Undo2 } from 'lucide-react'
import { api } from '../lib/api.js'
import Hero3D from './Hero3D.jsx'

function initialTheme() {
  const saved = localStorage.getItem('campusshare-theme')
  if (saved === 'dark' || saved === 'light') return saved
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function useTheme() {
  const [theme, setTheme] = useState(initialTheme)
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  const toggle = () => setTheme(current => {
    const next = current === 'dark' ? 'light' : 'dark'
    localStorage.setItem('campusshare-theme', next)
    return next
  })
  return [theme, toggle]
}

function ThemeButton({ theme, toggle }) {
  return (
    <button type="button" className="ghost small" onClick={toggle} aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}>
      {theme === 'dark' ? <Sun /> : <Moon />}
    </button>
  )
}

export function BrandMark() {
  return <span className="brand-mark" aria-hidden="true"><Boxes /></span>
}

function Login({ onLogin, initialError, title, subtitle, theme, toggleTheme }) {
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
        <Hero3D />
        <div className="brand"><BrandMark /><span className="wordmark">CampusShare</span></div>
        <div className="stack">
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
        <ul className="feature-list">
          <li><CalendarClock /> Lịch theo giờ Việt Nam</li>
          <li><ShieldCheck /> Biên bản giao trả có ảnh</li>
          <li><Undo2 /> Danh sách chờ tự chuyển lượt</li>
        </ul>
      </section>
      <section className="login-side">
        <form className="login-form" onSubmit={submit}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="eyebrow">Đăng nhập</span>
            <ThemeButton theme={theme} toggle={toggleTheme} />
          </div>
          <h2>Chào mừng trở lại</h2>
          <p className="muted">Dùng tài khoản do CLB cấp để tiếp tục.</p>
          {error && <p className="error" role="alert">{error}</p>}
          <label>Email<input type="email" name="email" autoComplete="username" maxLength="254" required placeholder="ten@campusshare.test" /></label>
          <label>Mật khẩu<input type="password" name="password" autoComplete="current-password" maxLength="128" required /></label>
          <button disabled={busy}>{busy ? 'Đang đăng nhập…' : 'Đăng nhập'}</button>
        </form>
      </section>
    </main>
  )
}

function NavButtons({ sections, current, onSelect }) {
  return sections.map(item => {
    const Icon = item.icon
    return (
      <button type="button" className="nav-item" key={item.id} aria-current={current === item.id ? 'page' : undefined}
        onClick={() => onSelect(item.id)}>
        {Icon && <Icon aria-hidden="true" />}<span>{item.label}</span>
      </button>
    )
  })
}

export default function Portal({ title, subtitle, roleLabel, sections }) {
  const [user, setUser] = useState(null)
  const [starting, setStarting] = useState(true)
  const [error, setError] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const [section, setSection] = useState(sections[0].id)
  const [theme, toggleTheme] = useTheme()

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

  const goTo = useCallback(id => {
    setSection(id)
    window.scrollTo({ top: 0 })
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
  }} initialError={error} title={title} subtitle={subtitle} theme={theme} toggleTheme={toggleTheme} />
  const current = sections.find(item => item.id === section) ?? sections[0]
  const groups = [...new Set(sections.map(item => item.group ?? ''))]
  const initials = user.displayName.split(/\s+/).map(word => word[0]).slice(-2).join('').toUpperCase()

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><BrandMark /><div><span className="wordmark">CampusShare</span><small>{roleLabel}</small></div></div>
        <nav className="nav" aria-label="Màn hình">
          {groups.map(group => (
            <div className="nav-group" key={group}>
              {group && <span className="nav-label">{group}</span>}
              <NavButtons sections={sections.filter(item => (item.group ?? '') === group)} current={current.id} onSelect={goTo} />
            </div>
          ))}
        </nav>
        <div className="account-card">
          <span className="avatar" aria-hidden="true">{initials}</span>
          <div className="who"><strong>{user.displayName}</strong><small>{roleLabel}</small></div>
          <ThemeButton theme={theme} toggle={toggleTheme} />
          <button type="button" className="ghost small" onClick={logout} disabled={signingOut} aria-label="Đăng xuất"><LogOut /></button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div className="row">
            <div className="brand"><BrandMark /><span className="wordmark">CampusShare</span></div>
            <div className="row">
              <ThemeButton theme={theme} toggle={toggleTheme} />
              <button type="button" className="secondary small" onClick={logout} disabled={signingOut}><LogOut /> Đăng xuất</button>
            </div>
          </div>
          <nav className="tabs" aria-label="Màn hình">
            <NavButtons sections={sections} current={current.id} onSelect={goTo} />
          </nav>
        </header>
        <main className="workspace">
          {error && <p className="error" role="alert">{error}</p>}
          {current.render({ user, onExpired: expireSession, goTo })}
        </main>
      </div>
    </div>
  )
}
