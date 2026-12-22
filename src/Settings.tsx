import { useEffect, useState } from 'react'
import { api } from './api.ts'
import { navigate } from './nav.ts'
import { Shell } from './Shell.tsx'
import { useSession } from './session.tsx'
import type { Channel, User } from './types.ts'
import { PrefCard, PushCard } from './ui.tsx'

export function Settings() {
  const { user, setUser, logout, showToast } = useSession()
  const [pushReady, setPushReady] = useState(localStorage.getItem('occ_push') === '1')
  const [court, setCourt] = useState(user?.courtPreference || '')
  const [buffer, setBuffer] = useState('0')
  if (!user) return null
  async function save(key: 'booking' | 'reminder24h' | 'reminder2h' | 'changes', value: Channel) {
    const body = await api<{ user: User }>('/api/me/notifications', { method: 'PATCH', body: JSON.stringify({ [key]: value }) })
    setUser(body.user)
  }
  return (
    <Shell view="settings">
      <div className="view">
        <div className="head">
          <div>
            <h1>Settings</h1>
            <p className="sub">{user.name} · {user.title}</p>
          </div>
        </div>
        <PushCard variant="settings" onReady={() => setPushReady(true)} />
        <PrefCard values={user.notifications} pushReady={pushReady} onChange={(key, value) => void save(key, value)} onEnabled={() => setPushReady(true)} />
        {user.slug ? (
          <div className="pref-card">
            <div className="lbl">Booking link</div>
            <p className="note">/book/{user.slug}</p>
            <div className="field">
              <label htmlFor="court">Preferred court</label>
              <input id="court" value={court} onChange={(event) => setCourt(event.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="buffer">Buffer between lessons (minutes)</label>
              <input id="buffer" inputMode="numeric" value={buffer} onChange={(event) => setBuffer(event.target.value)} />
            </div>
            <button
              className="btn ghost"
              type="button"
              onClick={() =>
                void api(`/api/pros/${user.id}/booking-profile`, {
                  method: 'PATCH',
                  body: JSON.stringify({ courtPreference: court, bufferMin: Number(buffer) || 0 }),
                }).then(() => showToast('Booking profile saved'))
              }
            >
              Save booking profile
            </button>
          </div>
        ) : null}
        {user.role === 'admin' ? (
          <div className="setup">
            <button className="btn ghost block" type="button" onClick={() => navigate('/staff')}>Staff</button>
            <button className="btn ghost block" type="button" onClick={() => navigate('/outbox')}>Email outbox</button>
            <button
              className="btn ghost block"
              type="button"
              onClick={() =>
                void api<{ token: string; user: User }>('/api/admin/reset-sample', { method: 'POST' }).then((body) => {
                  localStorage.setItem('occ_token', body.token)
                  setUser(body.user)
                  showToast('Sample week restored')
                  navigate('/admin')
                })
              }
            >
              Reset sample week
            </button>
          </div>
        ) : null}
        <div className="setup">
          <button
            className="btn ghost block"
            type="button"
            onClick={() => void logout().then(() => navigate('/login'))}
          >
            Sign out
          </button>
        </div>
      </div>
    </Shell>
  )
}

export function StaffPage() {
  const { showToast } = useSession()
  const [staff, setStaff] = useState<User[] | null>(null)
  const [form, setForm] = useState({ name: '', username: '', email: '', role: 'pro', pin: '', title: 'Teaching Pro' })
  const [edit, setEdit] = useState<User | null>(null)
  async function load() {
    const body = await api<{ staff: User[] }>('/api/staff')
    setStaff(body.staff)
  }
  useEffect(() => {
    void load()
  }, [])
  return (
    <Shell view="admin">
      <div className="view">
        <div className="head">
          <div>
            <h1>Staff</h1>
            <p className="sub">Add, edit, or disable a login. Resetting a PIN signs them out.</p>
          </div>
        </div>
        <form
          className="pref-card"
          onSubmit={(event) => {
            event.preventDefault()
            void api('/api/staff', { method: 'POST', body: JSON.stringify(form) }).then(() => {
              setForm({ name: '', username: '', email: '', role: 'pro', pin: '', title: 'Teaching Pro' })
              showToast('Staff member added')
              return load()
            })
          }}
        >
          <div className="lbl">New staff</div>
          <div className="field"><label>Name</label><input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></div>
          <div className="two">
            <div className="field"><label>Username</label><input value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} /></div>
            <div className="field"><label>PIN</label><input value={form.pin} onChange={(event) => setForm({ ...form, pin: event.target.value })} /></div>
          </div>
          <div className="field"><label>Email</label><input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></div>
          <div className="two">
            <div className="field">
              <label>Role</label>
              <select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}>
                <option value="pro">Pro</option>
                <option value="coach">Coach</option>
                <option value="front_desk">Front Desk</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div className="field"><label>Title</label><input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></div>
          </div>
          <button className="btn primary" type="submit">Add staff</button>
        </form>
        <div className="staff-list" style={{ marginTop: 14 }}>
          {(staff || []).map((person) => (
            <button key={person.id} className="trow" type="button" onClick={() => setEdit(person)}>
              <span className={`mono ${person.monoTone === 'gold' ? 'gold' : person.monoTone === 'navy' ? 'navy' : ''}`}>{person.initials}</span>
              <span>
                <span className="n">{person.name} <span className="roletag">{person.role}</span></span>
                <span className="d">{person.username} · {person.active ? 'Active' : 'Disabled'}</span>
              </span>
            </button>
          ))}
        </div>
        {edit ? (
          <form
            className="pref-card"
            onSubmit={(event) => {
              event.preventDefault()
              void api(`/api/staff/${edit.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ name: edit.name, email: edit.email, title: edit.title, role: edit.role, active: edit.active }),
              }).then(() => {
                showToast('Staff updated')
                setEdit(null)
                return load()
              })
            }}
          >
            <div className="lbl">Edit {edit.name}</div>
            <div className="field"><label>Name</label><input value={edit.name} onChange={(event) => setEdit({ ...edit, name: event.target.value })} /></div>
            <div className="field"><label>Email</label><input value={edit.email} onChange={(event) => setEdit({ ...edit, email: event.target.value })} /></div>
            <div className="field"><label>Title</label><input value={edit.title} onChange={(event) => setEdit({ ...edit, title: event.target.value })} /></div>
            <div className="field">
              <label>Role</label>
              <select value={edit.role} onChange={(event) => setEdit({ ...edit, role: event.target.value as User['role'] })}>
                <option value="pro">Pro</option>
                <option value="coach">Coach</option>
                <option value="front_desk">Front Desk</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <label className="note"><input type="checkbox" checked={edit.active} onChange={(event) => setEdit({ ...edit, active: event.target.checked })} /> Active</label>
            <div className="two" style={{ marginTop: 10 }}>
              <button className="btn primary" type="submit">Save</button>
              <button
                className="btn ghost"
                type="button"
                onClick={() => {
                  const pin = window.prompt('New PIN (at least 4 characters)')
                  if (!pin) return
                  void api(`/api/staff/${edit.id}/reset-pin`, { method: 'POST', body: JSON.stringify({ pin }) }).then(() => showToast('PIN reset'))
                }}
              >
                Reset PIN
              </button>
            </div>
          </form>
        ) : null}
      </div>
    </Shell>
  )
}

export function Outbox() {
  const [rows, setRows] = useState<{ id: string; subject: string; to_email: string; status: string; kind: string }[] | null>(null)
  const [html, setHtml] = useState('')
  const [subject, setSubject] = useState('')
  useEffect(() => {
    void api<{ messages: { id: string; subject: string; to_email: string; status: string; kind: string }[] }>('/api/admin/outbox').then((body) => setRows(body.messages))
  }, [])
  return (
    <Shell view="admin">
      <div className="view">
        <div className="head">
          <div>
            <h1>Email outbox</h1>
            <p className="sub">Dev provider stores each message here. Live Resend or Postmark sends the same HTML.</p>
          </div>
        </div>
        <div className="staff-list">
          {(rows || []).map((row) => (
            <button
              key={row.id}
              className="outbox-item"
              type="button"
              onClick={() =>
                void api<{ message: { html: string; subject: string } }>(`/api/admin/outbox/${row.id}`).then((body) => {
                  setHtml(body.message.html)
                  setSubject(body.message.subject)
                })
              }
            >
              <b>{row.subject}</b>
              <span>{row.to_email} · {row.kind} · {row.status}</span>
            </button>
          ))}
          {rows && !rows.length ? <div className="empty"><b>No mail yet</b>Book a lesson to preview a confirmation.</div> : null}
        </div>
        {html ? (
          <div style={{ marginTop: 14 }}>
            <div className="lbl">{subject}</div>
            <iframe className="mail-frame" title="Email preview" srcDoc={html} />
          </div>
        ) : null}
      </div>
    </Shell>
  )
}
