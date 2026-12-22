import { describe, expect, it } from 'vitest'
import {
  canViewBlock,
  computeOpenSlots,
  diffLines,
  gridCells,
  type BlockView,
  type Viewer,
} from '../server/logic.ts'

function block(partial: Partial<BlockView> & Pick<BlockView, 'id' | 'date' | 'startMin' | 'title'>): BlockView {
  return {
    endMin: partial.startMin + 60,
    location: 'Court 1',
    kind: 'program',
    role: 'pro',
    visibility: 'facility',
    status: 'scheduled',
    assigneeIds: ['usr_sofia'],
    source: 'club',
    locksLessons: true,
    ...partial,
  }
}

const sofia: Viewer = { id: 'usr_sofia', role: 'pro' }
const priya: Viewer = { id: 'usr_priya', role: 'front_desk' }

describe('schedule visibility and diffs', () => {
  it('keeps private lessons off the front desk court sheet', () => {
    const lesson = block({
      id: 'lesson',
      date: '2026-12-17',
      startMin: 11 * 60,
      title: 'Private · R. Alvarez',
      kind: 'lesson',
      visibility: 'assigned',
      locksLessons: false,
      source: 'booking',
    })
    const clinic = block({ id: 'drill', date: '2026-12-17', startMin: 8 * 60, endMin: 10 * 60, title: 'Adult Drill' })
    expect(canViewBlock(sofia, lesson, 'mine')).toBe(true)
    expect(canViewBlock(priya, lesson, 'court')).toBe(false)
    expect(canViewBlock(priya, lesson, 'mine')).toBe(false)
    expect(canViewBlock(priya, clinic, 'court')).toBe(true)
    expect(canViewBlock(priya, clinic, 'mine')).toBe(false)
  })

  it('describes court moves, time moves, additions, and removals', () => {
    const movedCourt = diffLines(
      [block({ id: 'ro', date: '2026-12-14', startMin: 15 * 60, endMin: 17 * 60, title: 'Red/Orange Clinic', location: 'Courts 3–4' })],
      [block({ id: 'ro', date: '2026-12-14', startMin: 15 * 60, endMin: 17 * 60, title: 'Red/Orange Clinic', location: 'Courts 7–8' })],
      sofia,
    )
    expect(movedCourt).toEqual(['Mon 3:00 PM Red/Orange Clinic moved to Courts 7–8'])

    const movedTime = diffLines(
      [block({ id: 'mp', date: '2026-12-17', startMin: 15 * 60 + 30, endMin: 18 * 60, title: 'Junior Match Play', location: 'Courts 5–8' })],
      [block({ id: 'mp', date: '2026-12-17', startMin: 16 * 60, endMin: 18 * 60, title: 'Junior Match Play', location: 'Courts 5–8' })],
      sofia,
    )
    expect(movedTime).toEqual(['Thu 3:30 PM Junior Match Play moved to 4:00 PM'])

    const added = diffLines(
      [],
      [block({ id: 'new', date: '2026-12-19', startMin: 9 * 60, title: 'Junior Academy', assigneeIds: ['usr_sofia'] })],
      sofia,
    )
    expect(added).toEqual(['New shift added: Sat 9:00 AM'])

    const removed = diffLines(
      [block({ id: 'old', date: '2026-12-19', startMin: 9 * 60, title: 'Junior Academy' })],
      [],
      sofia,
    )
    expect(removed).toEqual(['Removed: Sat 9:00 AM Junior Academy'])
  })
})

describe('open slots', () => {
  it('drops club programming and booked hours, including a buffer', () => {
    const slots = computeOpenSlots({
      durationMin: 60,
      stepMin: 60,
      openWindows: [{ startMin: 8 * 60, endMin: 18 * 60 }],
      locks: [
        { startMin: 8 * 60, endMin: 10 * 60 },
        { startMin: 16 * 60, endMin: 18 * 60 },
      ],
      bookings: [{ startMin: 11 * 60, endMin: 13 * 60 }],
    })
    expect(slots).toEqual([10 * 60, 13 * 60, 14 * 60, 15 * 60])

    const buffered = computeOpenSlots({
      durationMin: 60,
      stepMin: 60,
      bufferMin: 15,
      openWindows: [{ startMin: 8 * 60, endMin: 14 * 60 }],
      locks: [],
      bookings: [{ startMin: 11 * 60, endMin: 12 * 60 }],
    })
    expect(buffered).not.toContain(12 * 60)
    expect(buffered).toContain(13 * 60)
  })

  it('shows a booked hour as booked and a programmed hour as locked', () => {
    const cells = gridCells({
      starts: [10 * 60, 11 * 60],
      openStarts: [10 * 60, 11 * 60],
      locks: [{ startMin: 10 * 60, endMin: 11 * 60, label: 'Adult Drill' }],
      bookings: [{ startMin: 11 * 60, endMin: 12 * 60, label: 'R. Alvarez' }],
    })
    expect(cells.map((cell) => cell.state)).toEqual(['locked', 'booked'])
  })
})
