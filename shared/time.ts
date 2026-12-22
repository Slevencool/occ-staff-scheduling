export const TZ = 'America/New_York'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function pad(n: number): string {
  return n.toString().padStart(2, '0')
}

export function weekday(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

export function mondayOf(iso: string): string {
  const dow = weekday(iso)
  const delta = dow === 0 ? -6 : 1 - dow
  return addDays(iso, delta)
}

export function nyParts(date: Date): { date: string; time: string; abbr: string } {
  const dateFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const timeFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    hour: 'numeric',
    minute: '2-digit',
  })
  const zoneFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'short' })
  const abbr = zoneFmt.formatToParts(date).find((p) => p.type === 'timeZoneName')?.value || 'ET'
  return { date: dateFmt.format(date), time: timeFmt.format(date), abbr }
}

export function todayISO(now = new Date()): string {
  return nyParts(now).date
}

export function formatWeekLabel(monday: string): string {
  const end = addDays(monday, 6)
  const [, m1, d1] = monday.split('-').map(Number)
  const [, m2, d2] = end.split('-').map(Number)
  if (m1 === m2) return `${MONTHS[m1 - 1]} ${d1}–${d2}`
  return `${MONTHS[m1 - 1]} ${d1}–${MONTHS[m2 - 1]} ${d2}`
}

export function fmtDowShort(iso: string): string {
  return WEEKDAYS[weekday(iso)]
}

export function fmtDayHeading(iso: string): string {
  const [, m, d] = iso.split('-').map(Number)
  return `${WEEKDAYS[weekday(iso)]}, ${MONTHS[m - 1]} ${d}`
}

export function fmtLongDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return `${WEEKDAYS_LONG[weekday(iso)]}, ${MONTHS[m - 1]} ${d}, ${y}`
}

export function fmtTimeShort(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${pad(m)}`
}

export function fmtTimeAmPm(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  const ap = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${pad(m)} ${ap}`
}

export function fmtClockRange(start: number, end: number): string {
  return `${fmtTimeShort(start)} – ${fmtTimeShort(end)}`
}

export function fmtAdminRange(start: number, end: number): string {
  return `${fmtTimeShort(start)}–${fmtTimeShort(end)}`
}

export function lessonTimeLabel(date: string, startMin: number, now = new Date()): string {
  const instant = zonedToUtc(date, startMin)
  const abbr = nyParts(instant.getTime() ? instant : now).abbr
  return `${fmtTimeAmPm(startMin)} ${abbr}`
}

export function dateTimePhrase(date: string, startMin: number): string {
  const [, m, d] = date.split('-').map(Number)
  const instant = zonedToUtc(date, startMin)
  const abbr = nyParts(instant).abbr
  return `${WEEKDAYS[weekday(date)]}, ${MONTHS[m - 1]} ${d} · ${fmtTimeAmPm(startMin)} ${abbr}`
}

export function relativeLabel(instantIso: string, now = new Date()): string {
  const then = new Date(instantIso)
  const today = todayISO(now)
  const that = nyParts(then).date
  if (that === today) return nyParts(then).time
  if (that === addDays(today, -1)) return 'Yesterday'
  const [y1, m1, d1] = today.split('-').map(Number)
  const [y2, m2, d2] = that.split('-').map(Number)
  const diff = Math.round((Date.UTC(y1, m1 - 1, d1) - Date.UTC(y2, m2 - 1, d2)) / 86400000)
  if (diff >= 0 && diff < 7) return WEEKDAYS[weekday(that)]
  return `${MONTHS[m2 - 1]} ${d2}`
}

export function zonedToUtc(iso: string, minutes: number): Date {
  const [y, mo, d] = iso.split('-').map(Number)
  const hh = Math.floor(minutes / 60)
  const mm = minutes % 60
  const guess = new Date(Date.UTC(y, mo - 1, d, hh, mm, 0))
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  const parts = Object.fromEntries(dtf.formatToParts(guess).map((p) => [p.type, p.value]))
  const asUTC = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  )
  const offset = asUTC - guess.getTime()
  return new Date(guess.getTime() - offset)
}

export function hoursLabel(mins: number): string {
  const h = mins / 60
  if (Number.isInteger(h)) return `${h}h`
  const rounded = Math.round(h * 10) / 10
  return `${rounded}h`
}

export const GRID_STARTS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17].map((h) => h * 60)
