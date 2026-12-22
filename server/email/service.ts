import type { DatabaseSync } from 'node:sqlite'
import { newId } from '../auth.ts'
import { renderTemplate, subjectFor, textFor } from './render.ts'

export type EmailKind =
  | 'booking-confirmation-member'
  | 'booking-confirmation-pro'
  | 'lesson-reminder-pro'
  | 'lesson-reminder-member'
  | 'reschedule-confirmation'
  | 'cancellation-confirmation'

export type OutgoingEmail = {
  kind: EmailKind
  to: string
  replyTo?: string | null
  vars: Record<string, string>
  ics?: string | null
  bookingId?: string | null
}

function provider(): 'dev' | 'resend' | 'postmark' {
  const value = (process.env.EMAIL_PROVIDER || 'dev').toLowerCase()
  if (value === 'resend' || value === 'postmark') return value
  return 'dev'
}

function fromAddress(): string {
  return process.env.EMAIL_FROM || 'Oceanside Country Club Tennis <tennis@oceansidecountryclub.com>'
}

export async function sendEmail(db: DatabaseSync, email: OutgoingEmail): Promise<{ id: string; status: string }> {
  const subject = subjectFor(email.kind, email.vars)
  const html = renderTemplate(email.kind, email.vars)
  const text = textFor(email.kind, email.vars)
  const id = newId('mail')
  const chosen = provider()
  let status = chosen === 'dev' ? 'stored' : 'sent'
  let error: string | null = null
  const usedProvider = chosen

  if (chosen === 'resend') {
    const result = await deliverResend({ to: email.to, subject, html, text, replyTo: email.replyTo, ics: email.ics })
    status = result.ok ? 'sent' : 'failed'
    error = result.error
  } else if (chosen === 'postmark') {
    const result = await deliverPostmark({ to: email.to, subject, html, text, replyTo: email.replyTo, ics: email.ics })
    status = result.ok ? 'sent' : 'failed'
    error = result.error
  }

  db.prepare(`INSERT INTO email_outbox (
    id, created_at, provider, status, kind, to_email, reply_to, subject, html, text, ics, booking_id, error
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id,
    new Date().toISOString(),
    usedProvider,
    status,
    email.kind,
    email.to,
    email.replyTo ?? null,
    subject,
    html,
    text,
    email.ics ?? null,
    email.bookingId ?? null,
    error,
  )
  return { id, status }
}

async function deliverResend(input: {
  to: string
  subject: string
  html: string
  text: string
  replyTo?: string | null
  ics?: string | null
}): Promise<{ ok: boolean; error: string | null }> {
  const key = process.env.RESEND_API_KEY
  if (!key) return { ok: false, error: 'RESEND_API_KEY is not set' }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: fromAddress(),
      to: [input.to],
      subject: input.subject,
      html: input.html,
      text: input.text,
      reply_to: input.replyTo || undefined,
      attachments: input.ics
        ? [{ filename: 'oceanside-lesson.ics', content: Buffer.from(input.ics).toString('base64') }]
        : undefined,
    }),
  })
  if (!response.ok) return { ok: false, error: `Resend ${response.status}: ${(await response.text()).slice(0, 400)}` }
  return { ok: true, error: null }
}

async function deliverPostmark(input: {
  to: string
  subject: string
  html: string
  text: string
  replyTo?: string | null
  ics?: string | null
}): Promise<{ ok: boolean; error: string | null }> {
  const token = process.env.POSTMARK_SERVER_TOKEN
  if (!token) return { ok: false, error: 'POSTMARK_SERVER_TOKEN is not set' }
  const response = await fetch('https://api.postmarkapp.com/email', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Postmark-Server-Token': token,
    },
    body: JSON.stringify({
      From: fromAddress(),
      To: input.to,
      Subject: input.subject,
      HtmlBody: input.html,
      TextBody: input.text,
      ReplyTo: input.replyTo || undefined,
      MessageStream: 'outbound',
      Attachments: input.ics
        ? [{ Name: 'oceanside-lesson.ics', Content: Buffer.from(input.ics).toString('base64'), ContentType: 'text/calendar' }]
        : undefined,
    }),
  })
  if (!response.ok) return { ok: false, error: `Postmark ${response.status}: ${(await response.text()).slice(0, 400)}` }
  return { ok: true, error: null }
}
