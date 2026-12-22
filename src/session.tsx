import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from './api.ts'
import { drain, idbGet, idbSet, enqueue } from './offline.ts'
import type { AlertItem, Schedule, User } from './types.ts'

type Session = {
  user: User | null
  ready: boolean
  online: boolean
  cached: boolean
  schedule: Schedule | null
  alerts: AlertItem[]
  unread: number
  toast: string | null
  login: (username: string, pin: string) => Promise<void>
  logout: () => Promise<void>
  refresh: () => Promise<void>
  setUser: (user: User) => void
  showToast: (message: string) => void
  ackAlert: (id: string) => Promise<void>
  ackAll: () => Promise<void>
  ackShift: (blockId: string) => Promise<void>
}

const Ctx = createContext<Session | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(false)
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  const [cached, setCached] = useState(false)
  const [schedule, setSchedule] = useState<Schedule | null>(null)
  const [alerts, setAlerts] = useState<AlertItem[]>([])
  const [unread, setUnread] = useState(0)
  const [toast, setToast] = useState<string | null>(null)

  const showToast = useCallback((message: string) => {
    setToast(message)
    window.setTimeout(() => setToast((current) => (current === message ? null : current)), 2800)
  }, [])

  const refresh = useCallback(async () => {
    if (!localStorage.getItem('occ_token')) return
    try {
      const [sched, inbox] = await Promise.all([
        api<Schedule>('/api/schedule'),
        api<{ alerts: AlertItem[]; unread: number }>('/api/alerts'),
      ])
      setSchedule(sched)
      setAlerts(inbox.alerts)
      setUnread(inbox.unread)
      setCached(false)
      await idbSet('schedule', sched)
      await idbSet('alerts', inbox)
      await drain(async (item) => {
        const job = item as { type: string; id?: string; path?: string; body?: unknown }
        if (job.type === 'ack-alert' && job.id) await api(`/api/alerts/${job.id}/ack`, { method: 'POST' })
        else if (job.type === 'ack-all') await api('/api/alerts/ack-all', { method: 'POST' })
        else if (job.type === 'ack-shift' && job.id) await api('/api/schedule/ack', { method: 'POST', body: JSON.stringify({ blockId: job.id }) })
        else if (job.type === 'put' && job.path) await api(job.path, { method: 'PUT', body: JSON.stringify(job.body) })
      })
    } catch {
      const sched = await idbGet<Schedule>('schedule')
      const inbox = await idbGet<{ alerts: AlertItem[]; unread: number }>('alerts')
      if (sched) setSchedule(sched)
      if (inbox) {
        setAlerts(inbox.alerts)
        setUnread(inbox.unread)
      }
      setCached(true)
    }
  }, [])

  useEffect(() => {
    const token = localStorage.getItem('occ_token')
    if (!token) {
      setReady(true)
      return
    }
    api<{ user: User }>('/api/auth/me')
      .then((body) => setUser(body.user))
      .catch(() => localStorage.removeItem('occ_token'))
      .finally(() => setReady(true))
  }, [])

  useEffect(() => {
    if (user) void refresh()
  }, [user, refresh])

  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])

  useEffect(() => {
    if (!user) return
    const tick = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    const id = window.setInterval(tick, 25000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [user, refresh])

  const login = useCallback(async (username: string, pin: string) => {
    const body = await api<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, pin }),
    })
    localStorage.setItem('occ_token', body.token)
    setUser(body.user)
  }, [])

  const logout = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' })
    } catch {
      /* already signed out */
    }
    localStorage.removeItem('occ_token')
    setUser(null)
    setSchedule(null)
    setAlerts([])
    setUnread(0)
  }, [])

  const ackAlert = useCallback(
    async (id: string) => {
      setAlerts((prev) => prev.map((alert) => (alert.id === id ? { ...alert, acked: true } : alert)))
      setUnread((count) => Math.max(0, count - 1))
      try {
        if (!navigator.onLine) throw new Error('offline')
        await api(`/api/alerts/${id}/ack`, { method: 'POST' })
        showToast('Acknowledged — Dorian can see your receipt')
      } catch {
        await enqueue({ type: 'ack-alert', id })
        showToast('Saved on this device · syncs when online')
      }
    },
    [showToast],
  )

  const ackAll = useCallback(async () => {
    setAlerts((prev) => prev.map((alert) => ({ ...alert, acked: true })))
    setUnread(0)
    try {
      if (!navigator.onLine) throw new Error('offline')
      await api('/api/alerts/ack-all', { method: 'POST' })
      showToast('Acknowledged — Dorian can see your receipt')
    } catch {
      await enqueue({ type: 'ack-all' })
      showToast('Saved on this device · syncs when online')
    }
  }, [showToast])

  const ackShift = useCallback(async (blockId: string) => {
    try {
      if (!navigator.onLine) throw new Error('offline')
      await api('/api/schedule/ack', { method: 'POST', body: JSON.stringify({ blockId }) })
    } catch {
      await enqueue({ type: 'ack-shift', id: blockId })
    }
    setSchedule((prev) =>
      prev ? { ...prev, blocks: prev.blocks.map((block) => (block.id === blockId ? { ...block, acked: true } : block)) } : prev,
    )
  }, [])

  const value = useMemo(
    () => ({
      user,
      ready,
      online,
      cached,
      schedule,
      alerts,
      unread,
      toast,
      login,
      logout,
      refresh,
      setUser,
      showToast,
      ackAlert,
      ackAll,
      ackShift,
    }),
    [user, ready, online, cached, schedule, alerts, unread, toast, login, logout, refresh, showToast, ackAlert, ackAll, ackShift],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSession(): Session {
  const value = useContext(Ctx)
  if (!value) throw new Error('Session missing')
  return value
}
