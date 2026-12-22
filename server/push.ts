import fs from 'node:fs'
import path from 'node:path'
import * as webpush from 'web-push'
import type { DatabaseSync } from 'node:sqlite'
import { dataDir } from './db.ts'
import { newId } from './auth.ts'

let ready = false
let publicKey = ''

export function appUrl(pathname: string): string {
  const base = (process.env.APP_URL || `http://127.0.0.1:${process.env.PORT || 8787}`).replace(/\/$/, '')
  if (/^https?:\/\//.test(pathname)) return pathname
  return `${base}${pathname.startsWith('/') ? pathname : `/${pathname}`}`
}

export function ensureVapid(): { publicKey: string } {
  if (ready) return { publicKey }
  let pub = process.env.VAPID_PUBLIC_KEY || ''
  let priv = process.env.VAPID_PRIVATE_KEY || ''
  const file = path.join(dataDir(), 'vapid.json')
  if (!pub || !priv) {
    if (fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { publicKey: string; privateKey: string }
      pub = saved.publicKey
      priv = saved.privateKey
    } else {
      const keys = webpush.generateVAPIDKeys()
      pub = keys.publicKey
      priv = keys.privateKey
      fs.mkdirSync(dataDir(), { recursive: true })
      fs.writeFileSync(file, JSON.stringify({ publicKey: pub, privateKey: priv }, null, 2))
    }
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:tennis@oceansidecountryclub.com', pub, priv)
  publicKey = pub
  ready = true
  return { publicKey }
}

export type PushPayload = { title: string; body: string; url: string; tag?: string }

type SubRow = {
  id: string
  endpoint: string
  p256dh: string
  auth: string
  user_id: string | null
  member_email: string | null
  booking_id: string | null
}

export async function sendPush(db: DatabaseSync, sub: SubRow, payload: PushPayload, bookingId?: string | null): Promise<void> {
  ensureVapid()
  let status = 'sent'
  const logOnly = process.env.PUSH_MODE === 'log' || sub.endpoint.includes('push.test')
  if (!logOnly) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60 * 12 },
      )
    } catch (error) {
      status = 'failed'
      const code = (error as { statusCode?: number }).statusCode
      if (code === 404 || code === 410) db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id)
    }
  } else {
    status = 'logged'
  }
  db.prepare(`INSERT INTO push_log (id, created_at, user_id, member_email, booking_id, title, body, url, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    newId('push'),
    new Date().toISOString(),
    sub.user_id,
    sub.member_email,
    bookingId ?? sub.booking_id,
    payload.title,
    payload.body,
    payload.url,
    status,
  )
}

export function subscriptionsForUser(db: DatabaseSync, userId: string): SubRow[] {
  return db.prepare('SELECT * FROM push_subscriptions WHERE user_id = ?').all(userId) as SubRow[]
}

export function subscriptionsForMember(db: DatabaseSync, email: string | null, bookingId: string): SubRow[] {
  if (!email) {
    return db.prepare('SELECT * FROM push_subscriptions WHERE booking_id = ?').all(bookingId) as SubRow[]
  }
  return db
    .prepare('SELECT * FROM push_subscriptions WHERE lower(member_email) = lower(?) OR booking_id = ?')
    .all(email, bookingId) as SubRow[]
}
