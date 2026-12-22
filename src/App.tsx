import { useEffect } from 'react'
import { Book } from './Book.tsx'
import { Admin } from './Admin.tsx'
import { Alerts } from './Alerts.tsx'
import { Availability } from './Availability.tsx'
import { Login } from './Login.tsx'
import { Manage } from './Manage.tsx'
import { usePath, navigate } from './nav.ts'
import { Outbox, Settings, StaffPage } from './Settings.tsx'
import { SessionProvider, useSession } from './session.tsx'
import { Week } from './Week.tsx'

function StaffRoutes() {
  const path = usePath()
  const pathname = path.split('?')[0]
  const { user, ready } = useSession()
  useEffect(() => {
    if (!ready) return
    if (!user && pathname !== '/login') navigate('/login')
    if (user && (pathname === '/login' || pathname === '/')) navigate('/week')
  }, [ready, user, pathname])
  if (!ready) {
    return (
      <div className="app">
        <main className="main flush"><p className="sub">Loading…</p></main>
      </div>
    )
  }
  if (!user) return <Login />
  if (pathname === '/alerts') return <Alerts />
  if (pathname === '/availability') return <Availability />
  if (pathname === '/admin') return user.role === 'admin' ? <Admin /> : <Week />
  if (pathname === '/settings') return <Settings />
  if (pathname === '/staff') return user.role === 'admin' ? <StaffPage /> : <Week />
  if (pathname === '/outbox') return user.role === 'admin' ? <Outbox /> : <Week />
  return <Week />
}

export function App() {
  const path = usePath()
  const pathname = path.split('?')[0]
  if (pathname === '/book' || pathname.startsWith('/book/')) {
    const slug = pathname.split('/')[2]
    return <Book slug={slug} />
  }
  if (pathname.startsWith('/manage-booking/')) {
    return <Manage token={decodeURIComponent(pathname.split('/')[2] || '')} />
  }
  return (
    <SessionProvider>
      <StaffRoutes />
    </SessionProvider>
  )
}
