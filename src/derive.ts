// Everything the screens work out from the group's state.
import { CARD_SIZE, completedLines } from '../shared/logic.ts'
import type { MemberInfo, ResolutionInfo, StateResponse } from '../shared/types.ts'

export const DAY = 24 * 3600 * 1000

export function memberById(state: StateResponse, id: number | null): MemberInfo | undefined {
  return state.members.find((m) => m.id === id)
}

export function listOf(state: StateResponse, ownerId: number): ResolutionInfo[] {
  return state.resolutions.filter((r) => r.ownerId === ownerId).sort((a, b) => a.listPos - b.listPos)
}

/** A member's 25 tiles in card order, or null when the card is not laid out yet. */
export function cardOf(state: StateResponse, ownerId: number): ResolutionInfo[] | null {
  const tiles = listOf(state, ownerId).filter((r) => r.tilePos !== null)
  if (tiles.length !== CARD_SIZE) return null
  return tiles.sort((a, b) => a.tilePos! - b.tilePos!)
}

export interface Stats {
  done: number
  lines: number[]
  points: number
  green: number
  yellow: number
  red: number
  quiet: number
}

export function statsOf(state: StateResponse, ownerId: number): Stats {
  const card = cardOf(state, ownerId)
  const stats: Stats = { done: 0, lines: [], points: 0, green: 0, yellow: 0, red: 0, quiet: 0 }
  if (!card) return stats
  for (const r of card) {
    if (r.completedAt) {
      stats.done++
      stats.points += r.ratingAvg ?? 5
    } else if (r.signal) stats[r.signal]++
    else stats.quiet++
  }
  stats.points = Math.round(stats.points * 10) / 10
  stats.lines = completedLines(card.map((r) => !!r.completedAt))
  return stats
}

/** Every goal on a submitted list, mine included. Drafts are left out. */
export function submittedGoals(state: StateResponse): ResolutionInfo[] {
  const submitted = new Set(state.members.filter((m) => m.submitted).map((m) => m.id))
  return state.resolutions.filter((r) => submitted.has(r.ownerId))
}

/** Cards that are waiting for me to arrange them. */
export function myArrangingJobs(state: StateResponse): MemberInfo[] {
  return state.members.filter((m) => m.arrangerId === state.me.id && !m.cardLocked)
}

export function unratedFor(state: StateResponse): ResolutionInfo[] {
  return state.resolutions.filter((r) => r.ownerId !== state.me.id && state.myRatings[r.id] === undefined)
}

export function daysSince(iso: string | null, now: string): number | null {
  if (!iso) return null
  return Math.floor((Date.parse(now) - Date.parse(iso)) / DAY)
}

export function timeAgo(iso: string, now: string): string {
  const seconds = Math.max(0, (Date.parse(now) - Date.parse(iso)) / 1000)
  if (seconds < 90) return 'just now'
  const minutes = seconds / 60
  if (minutes < 60) return `${Math.round(minutes)} min ago`
  const hours = minutes / 60
  if (hours < 24) return `${Math.round(hours)} h ago`
  const days = hours / 24
  if (days < 14) return `${Math.round(days)} d ago`
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

/** One line saying where a member is in the game. */
export function memberStatus(state: StateResponse, m: MemberInfo): string {
  if (!m.submitted) return 'Writing their 25'
  if (!m.arrangerId) return 'List is in'
  if (!m.cardLocked) return `${memberById(state, m.arrangerId)?.name ?? 'A friend'} is arranging their card`
  const s = statsOf(state, m.id)
  const parts = [`${s.done} done`]
  if (s.lines.length) parts.push(plural(s.lines.length, 'bingo'))
  const days = daysSince(m.lastUpdateAt, state.now)
  parts.push(days === null ? 'no check-ins yet' : days === 0 ? 'checked in today' : `checked in ${days} d ago`)
  return parts.join(', ')
}
