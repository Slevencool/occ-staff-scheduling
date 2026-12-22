import { fmtTimeAmPm, fmtDowShort, fmtAdminRange } from '../shared/time.ts'

export type Role = 'admin' | 'pro' | 'coach' | 'front_desk'

export type Viewer = { id: string; role: Role }

export type BlockView = {
  id: string
  date: string
  startMin: number
  endMin: number
  title: string
  location: string
  kind: string
  role: string
  visibility: string
  status: string
  assigneeIds: string[]
  source: string
  locksLessons: boolean
}

export type Interval = { startMin: number; endMin: number; label?: string }

export function overlaps(a0: number, a1: number, b0: number, b1: number): boolean {
  return a0 < b1 && a1 > b0
}

export function canViewBlock(user: Viewer, block: BlockView, scope: 'mine' | 'court' = 'mine'): boolean {
  if (block.status === 'cancelled' && !block.assigneeIds.includes(user.id)) return false
  if (block.assigneeIds.includes(user.id)) return true
  if (block.visibility === 'role' && block.role === user.role) return true
  if (scope === 'court' && user.role === 'front_desk') {
    if (block.role === 'front_desk') return true
    if (block.visibility === 'facility' && block.kind !== 'lesson') return true
  }
  if (user.role === 'admin' && scope === 'court') return true
  return false
}

export function summaryLabel(block: { kind: string; title: string }): string {
  if (block.kind === 'lesson') return 'Lesson'
  const parts = block.title.split('·')
  return parts[parts.length - 1].trim()
}

export function adminDaySummary(blocks: { startMin: number; endMin: number; kind: string; title: string }[]): string {
  if (!blocks.length) return 'Day off'
  const morning = blocks.filter((b) => b.startMin < 13 * 60)
  const use = morning.length ? morning : blocks
  const start = Math.min(...use.map((b) => b.startMin))
  const end = Math.max(...use.map((b) => b.endMin))
  const labels: string[] = []
  for (const b of use) {
    const label = summaryLabel(b)
    if (!labels.includes(label)) labels.push(label)
  }
  return `${fmtAdminRange(start, end)} · ${labels.join(', ')}`
}

export function diffLines(before: BlockView[], after: BlockView[], user: Viewer): string[] {
  const scope = 'mine' as const
  const prev = before.filter((b) => canViewBlock(user, b, scope) && b.status !== 'cancelled')
  const next = after.filter((b) => canViewBlock(user, b, scope) && b.status !== 'cancelled')
  const prevMap = new Map(prev.map((b) => [b.id, b]))
  const nextMap = new Map(next.map((b) => [b.id, b]))
  const lines: string[] = []
  for (const block of next) {
    const old = prevMap.get(block.id)
    if (!old) {
      lines.push(`New shift added: ${fmtDowShort(block.date)} ${fmtTimeAmPm(block.startMin)}`)
      continue
    }
    const movedCourt = old.location !== block.location
    const movedTime = old.startMin !== block.startMin || old.endMin !== block.endMin
    const retitled = old.title !== block.title
    if (!movedCourt && !movedTime && !retitled) continue
    if (movedCourt && !movedTime) {
      lines.push(
        `${fmtDowShort(block.date)} ${fmtTimeAmPm(block.startMin)} ${block.title} moved to ${block.location}`,
      )
      continue
    }
    if (movedTime) {
      lines.push(
        `${fmtDowShort(block.date)} ${fmtTimeAmPm(old.startMin)} ${old.title} moved to ${fmtTimeAmPm(block.startMin)}`,
      )
      continue
    }
    lines.push(`${fmtDowShort(block.date)} ${fmtTimeAmPm(block.startMin)} ${block.title} updated`)
  }
  for (const block of prev) {
    if (!nextMap.has(block.id)) {
      lines.push(`Removed: ${fmtDowShort(block.date)} ${fmtTimeAmPm(block.startMin)} ${block.title}`)
    }
  }
  return lines
}

export function subtractInterval(windows: Interval[], block: Interval): Interval[] {
  const out: Interval[] = []
  for (const w of windows) {
    if (block.endMin <= w.startMin || block.startMin >= w.endMin) {
      out.push(w)
      continue
    }
    if (block.startMin > w.startMin) out.push({ startMin: w.startMin, endMin: Math.min(block.startMin, w.endMin) })
    if (block.endMin < w.endMin) out.push({ startMin: Math.max(block.endMin, w.startMin), endMin: w.endMin })
  }
  return out.filter((w) => w.endMin > w.startMin)
}

export function mergeWindows(windows: Interval[]): Interval[] {
  const sorted = [...windows].sort((a, b) => a.startMin - b.startMin)
  const out: Interval[] = []
  for (const w of sorted) {
    const last = out[out.length - 1]
    if (last && w.startMin <= last.endMin) last.endMin = Math.max(last.endMin, w.endMin)
    else out.push({ ...w })
  }
  return out
}

export function windowsFromHours(openStarts: number[]): Interval[] {
  return mergeWindows(openStarts.map((startMin) => ({ startMin, endMin: startMin + 60 })))
}

export function applyOverrides(windows: Interval[], overrides: { kind: string; startMin: number; endMin: number }[]): Interval[] {
  let next = windows
  for (const o of overrides) {
    if (o.kind === 'blackout') next = subtractInterval(next, o)
    else next = mergeWindows([...next, { startMin: o.startMin, endMin: o.endMin }])
  }
  return next
}

export function computeOpenSlots(opts: {
  durationMin: number
  bufferMin?: number
  openWindows: Interval[]
  locks: Interval[]
  bookings: Interval[]
  stepMin?: number
}): number[] {
  const buffer = opts.bufferMin ?? 0
  const step = opts.stepMin ?? 30
  let windows = opts.openWindows
  for (const lock of opts.locks) windows = subtractInterval(windows, lock)
  for (const booking of opts.bookings) {
    windows = subtractInterval(windows, { startMin: booking.startMin, endMin: booking.endMin + buffer })
  }
  const starts: number[] = []
  for (const w of windows) {
    const first = Math.ceil(w.startMin / step) * step
    for (let t = first; t + opts.durationMin <= w.endMin; t += step) starts.push(t)
  }
  return starts
}

export type GridCell = {
  startMin: number
  endMin: number
  state: 'open' | 'closed' | 'locked' | 'booked' | 'conflict'
  label: string
  lockLabel?: string
}

export function gridCells(opts: {
  starts: number[]
  openStarts: number[]
  locks: { startMin: number; endMin: number; label: string }[]
  bookings: { startMin: number; endMin: number; label: string }[]
}): GridCell[] {
  return opts.starts.map((startMin) => {
    const endMin = startMin + 60
    const booking = opts.bookings.find((b) => overlaps(startMin, endMin, b.startMin, b.endMin))
    const lock = opts.locks.find((l) => overlaps(startMin, endMin, l.startMin, l.endMin))
    if (booking && lock) {
      return { startMin, endMin, state: 'conflict', label: booking.label, lockLabel: lock.label }
    }
    if (booking) return { startMin, endMin, state: 'booked', label: booking.label }
    if (lock) return { startMin, endMin, state: 'locked', label: lock.label }
    if (opts.openStarts.includes(startMin)) return { startMin, endMin, state: 'open', label: '' }
    return { startMin, endMin, state: 'closed', label: '' }
  })
}

export function affectedUserIds(before: BlockView[], after: BlockView[], staff: Viewer[]): string[] {
  return staff.filter((user) => diffLines(before, after, user).length > 0).map((user) => user.id)
}
