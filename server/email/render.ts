import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const templateDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates')
const cache = new Map<string, string>()

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&#39;'
    }
  })
}

export function loadTemplate(name: string): string {
  const cached = cache.get(name)
  if (cached) return cached
  const file = path.join(templateDir, `${name}.html`)
  const html = fs.readFileSync(file, 'utf8')
  cache.set(name, html)
  return html
}

export function renderTemplate(name: string, vars: Record<string, string>): string {
  const html = loadTemplate(name)
  const rendered = html.replace(/\{\{([a-z_]+)\}\}/g, (_match, key: string) => {
    if (!(key in vars)) throw new Error(`Missing email variable {{${key}}} in ${name}`)
    return escapeHtml(vars[key] ?? '')
  })
  const leftover = rendered.match(/\{\{[a-z_]+\}\}/)
  if (leftover) throw new Error(`Unreplaced ${leftover[0]} in ${name}`)
  return rendered
}

export function subjectFor(name: string, vars: Record<string, string>): string {
  switch (name) {
    case 'booking-confirmation-member':
      return `Confirmed: Tennis Lesson with ${vars.pro_name} — ${vars.lesson_date} at ${vars.lesson_time}`
    case 'booking-confirmation-pro':
      return `New Lesson: ${vars.member_name} — ${vars.lesson_date} at ${vars.lesson_time} (${vars.court})`
    case 'lesson-reminder-pro':
      return `Reminder (${vars.reminder_window}): ${vars.member_name} at ${vars.lesson_time} · ${vars.court}`
    case 'lesson-reminder-member':
      return `Reminder (${vars.reminder_window}): Tennis Lesson with ${vars.pro_name} at ${vars.lesson_time}`
    case 'reschedule-confirmation':
      return `Rescheduled: Tennis Lesson now ${vars.new_date_time} (${vars.court})`
    case 'cancellation-confirmation':
      return `Cancelled: Tennis Lesson on ${vars.lesson_date} at ${vars.lesson_time}`
    default:
      return 'Oceanside Country Club Tennis'
  }
}

export function textFor(name: string, vars: Record<string, string>): string {
  const links = [
    vars.reschedule_url ? `Reschedule: ${vars.reschedule_url}` : '',
    vars.cancel_url ? `Cancel: ${vars.cancel_url}` : '',
    vars.add_to_calendar_url ? `Add to calendar: ${vars.add_to_calendar_url}` : '',
    vars.schedule_url ? `Schedule: ${vars.schedule_url}` : '',
    vars.book_lesson_url ? `Book a lesson: ${vars.book_lesson_url}` : '',
  ].filter(Boolean)
  const lines = [
    subjectFor(name, vars),
    '',
    ...links,
    '',
    `Member: ${vars.member_name || ''}`,
    `Pro: ${vars.pro_name || ''}`,
    vars.lesson_type ? `Lesson: ${vars.lesson_type}` : '',
    vars.lesson_date ? `Date: ${vars.lesson_date}` : '',
    vars.lesson_time ? `Time: ${vars.lesson_time}` : '',
    vars.old_date_time ? `Previously: ${vars.old_date_time}` : '',
    vars.new_date_time ? `Now: ${vars.new_date_time}` : '',
    vars.duration ? `Duration: ${vars.duration}` : '',
    vars.court ? `Court: ${vars.court}` : '',
    vars.notes ? `Notes: ${vars.notes}` : '',
    vars.reminder_window ? `Reminder: ${vars.reminder_window}` : '',
    vars.changed_by ? `Changed by: ${vars.changed_by}` : '',
    vars.booking_id ? `Reference: ${vars.booking_id}` : '',
    '',
    'Oceanside Country Club · Ormond Beach, Florida',
  ]
  return lines.filter((line) => line !== '').join('\n')
}
