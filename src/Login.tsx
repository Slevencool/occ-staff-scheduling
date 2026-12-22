import { useState } from 'react'
import { ApiError } from './api.ts'
import { navigate } from './nav.ts'
import { useSession } from './session.tsx'

const DEMOS = [
  { username: 'dorian', pin: '2468', name: 'Dorian Porada', role: 'Director of Tennis', initials: 'DP', tone: 'gold' },
  { username: 'camille', pin: '1357', name: 'Camille Ortiz', role: 'Tennis Controller', initials: 'CO', tone: 'gold' },
  { username: 'sofia', pin: '1111', name: 'Sofia Laurent', role: 'Teaching Pro', initials: 'SL', tone: '' },
  { username: 'james', pin: '2222', name: 'James Carter', role: 'Teaching Pro', initials: 'JC', tone: '' },
  { username: 'marcus', pin: '3333', name: 'Marcus Lee', role: 'Junior Coach', initials: 'ML', tone: 'navy' },
  { username: 'priya', pin: '4444', name: 'Priya Shah', role: 'Front Desk', initials: 'PS', tone: 'navy' },
  { username: 'ana', pin: '5555', name: 'Ana Rivera', role: 'Front Desk', initials: 'AR', tone: 'navy' },
]

export function Login() {
  const { login } = useSession()
  const [username, setUsername] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(nextUser = username, nextPin = pin) {
    setBusy(true)
    setError('')
    try {
      await login(nextUser, nextPin)
      navigate('/week')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not sign in.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="app">
      <header className="top">
        <div className="brandrow">
          <div className="wordmark">
            <span className="crest">OC</span>
            <span className="wm-text">
              <span>Oceanside Country Club</span>
              <span>Tennis · Staff</span>
            </span>
          </div>
        </div>
      </header>
      <main className="main flush">
        <div className="hero">
          <div className="eyebrow">Staff schedule</div>
          <h1>Sign in to your week</h1>
          <p>Username and PIN. Your session stays on this phone until you sign out.</p>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <div className="field">
            <label htmlFor="user">Username or email</label>
            <input id="user" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="pin">PIN</label>
            <input id="pin" type="password" inputMode="numeric" autoComplete="current-password" value={pin} onChange={(event) => setPin(event.target.value)} />
          </div>
          {error ? <p className="note">{error}</p> : null}
          <button className="btn primary block" type="submit" disabled={busy || !username || !pin}>
            Sign in
          </button>
        </form>
        <div className="field" style={{ marginTop: 22 }}>
          <div className="lbl">Demo accounts</div>
          <div className="demo-grid">
            {DEMOS.map((demo) => (
              <button
                key={demo.username}
                className="demo-card"
                type="button"
                disabled={busy}
                onClick={() => {
                  setUsername(demo.username)
                  setPin(demo.pin)
                  void submit(demo.username, demo.pin)
                }}
              >
                <span className={`mono ${demo.tone}`}>{demo.initials}</span>
                <span>
                  <b>{demo.name}</b>
                  <span>{demo.role}</span>
                </span>
                <em>
                  {demo.username} · {demo.pin}
                </em>
              </button>
            ))}
          </div>
        </div>
        <button className="linkish" type="button" onClick={() => navigate('/book')}>
          Book a lesson
        </button>
      </main>
    </div>
  )
}
