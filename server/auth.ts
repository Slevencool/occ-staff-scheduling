import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Request, Response } from 'express'
import { HttpError } from './http.ts'

const SCRYPT = { N: 8192, r: 8, p: 1 } as const

export type StaffUser = {
  id: string
  name: string
  email: string
  username: string
  role: 'admin' | 'pro' | 'coach' | 'front_desk'
  title: string
  initials: string
  slug: string | null
  phone: string | null
  credentials: string | null
  specialties: string
  mono_tone: string
  court_preference: string | null
  active: number
  sort_order: number
  notify_booking: string
  notify_reminder_24h: string
  notify_reminder_2h: string
  notify_change: string
}

export function secret(): string {
  return process.env.SESSION_SECRET || 'oceanside-dev-session-secret-change-me'
}

export function hashPin(pin: string, salt = randomBytes(16).toString('hex')): { hash: string; salt: string } {
  const hash = scryptSync(pin, salt, 32, SCRYPT).toString('hex')
  return { hash, salt }
}

export function verifyPin(pin: string, hash: string, salt: string): boolean {
  const got = scryptSync(pin, salt, 32, SCRYPT)
  const exp = Buffer.from(hash, 'hex')
  if (got.length !== exp.length) return false
  return timingSafeEqual(got, exp)
}

export function newId(prefix = ''): string {
  const id = randomBytes(12).toString('hex')
  return prefix ? `${prefix}_${id}` : id
}

export function signPayload(payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const sig = createHmac('sha256', secret()).update(body).digest('base64url')
  return `${body}.${sig}`
}

export function readPayload<T>(token: string): T | null {
  const [body, sig] = token.split('.')
  if (!body || !sig) return null
  const expected = createHmac('sha256', secret()).update(body).digest('base64url')
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T
  } catch {
    return null
  }
}

export function bookingToken(bookingId: string, actor: 'member' | 'pro'): string {
  const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 180
  return signPayload({ bid: bookingId, act: actor, exp })
}

export function readBookingToken(token: string): { bid: string; act: 'member' | 'pro' } | null {
  const data = readPayload<{ bid?: string; act?: string; exp?: number }>(token)
  if (!data?.bid || (data.act !== 'member' && data.act !== 'pro')) return null
  if (data.exp && data.exp < Math.floor(Date.now() / 1000)) return null
  return { bid: data.bid, act: data.act }
}

export function publicUser(user: StaffUser) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    username: user.username,
    role: user.role,
    title: user.title,
    initials: user.initials,
    slug: user.slug,
    phone: user.phone,
    credentials: user.credentials,
    specialties: JSON.parse(user.specialties || '[]') as string[],
    monoTone: user.mono_tone,
    courtPreference: user.court_preference,
    active: Boolean(user.active),
    notifications: {
      booking: user.notify_booking,
      reminder24h: user.notify_reminder_24h,
      reminder2h: user.notify_reminder_2h,
      changes: user.notify_change,
    },
  }
}

export function createSession(db: DatabaseSync, userId: string): string {
  const token = randomBytes(32).toString('hex')
  const expires = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString()
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires)
  return token
}

export function setSessionCookie(res: Response, token: string): void {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  res.setHeader(
    'Set-Cookie',
    `occ_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}${secure}`,
  )
}

export function clearSessionCookie(res: Response): void {
  res.setHeader('Set-Cookie', 'occ_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0')
}

function cookie(req: Request, name: string): string | null {
  const raw = req.headers.cookie || ''
  for (const part of raw.split(';')) {
    const [k, ...rest] = part.trim().split('=')
    if (k === name) return decodeURIComponent(rest.join('='))
  }
  return null
}

export function userFromRequest(db: DatabaseSync, req: Request): StaffUser | null {
  const header = req.headers.authorization || ''
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : null
  const token = bearer || cookie(req, 'occ_session')
  if (!token) return null
  const row = db
    .prepare(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > ? AND u.active = 1`,
    )
    .get(token, new Date().toISOString()) as StaffUser | undefined
  return row || null
}

export function requireUser(db: DatabaseSync, req: Request): StaffUser {
  const user = userFromRequest(db, req)
  if (!user) throw new HttpError(401, 'Sign in to continue.', 'unauthorized')
  return user
}

export function requireAdmin(db: DatabaseSync, req: Request): StaffUser {
  const user = requireUser(db, req)
  if (user.role !== 'admin') throw new HttpError(403, 'Only the Director or Tennis Controller can do that.', 'forbidden')
  return user
}
