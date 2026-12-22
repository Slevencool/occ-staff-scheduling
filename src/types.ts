export type Channel = 'push' | 'email' | 'both' | 'off'
export type Role = 'admin' | 'pro' | 'coach' | 'front_desk'

export type User = {
  id: string
  name: string
  email: string
  username: string
  role: Role
  title: string
  initials: string
  slug: string | null
  phone: string | null
  credentials: string | null
  specialties: string[]
  monoTone: string
  courtPreference: string | null
  active: boolean
  notifications: { booking: Channel; reminder24h: Channel; reminder2h: Channel; changes: Channel }
}

export type Shift = {
  id: string
  date: string
  startMin: number
  endMin: number
  title: string
  location: string
  kind: string
  role: string
  status: string
  assignees: { id: string; name: string; initials: string; role: string }[]
  changed: boolean
  changeNote: string | null
  acked: boolean
  source: string
  bookingId: string | null
  conflict: boolean
  conflictReason: string | null
  locksLessons: boolean
  publicId: string | null
  memberName: string | null
}

export type Schedule = {
  weekStart: string
  weekLabel: string
  today: string
  status: string
  editCount: number
  blocks: Shift[]
  daysOn: number
  hours: string
  updated: number
  scope: string
}

export type AlertItem = {
  id: string
  kind: 'urgent' | 'info'
  category: string
  title: string
  body: string
  sender: string
  createdAt: string
  when: string
  acked: boolean
  deepLink: string
  bookingId: string | null
  targetCount: number
  ackCount: number
  pushCount: number
}

export type StaffRow = User & { blocks: Shift[]; summary: string; conflict: boolean }

export type Cell = {
  startMin: number
  endMin: number
  state: 'open' | 'closed' | 'locked' | 'booked' | 'conflict'
  label: string
  lockLabel?: string
}

export type ConflictHit = {
  bookingId: string
  memberName: string
  proId: string
  proName: string
  date: string
  startMin: number
  endMin: number
  court: string
  publicId: string
  program?: string
}
