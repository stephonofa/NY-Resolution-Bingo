// Game rules shared by the API and the web app. Everything here is pure.

export type Status = 'on_track' | 'stalled' | 'slipping'
export type Signal = 'green' | 'yellow' | 'red'

/** One-off goals are finished once ("run a marathon"); ongoing ones are kept up ("stretch 4x a week"). */
export type GoalKind = 'one_off' | 'ongoing'
export const GOAL_KINDS: GoalKind[] = ['one_off', 'ongoing']

// Dates here are plain calendar days, written YYYY-MM-DD, so they compare as text.

/** When ongoing goals can be stamped if the group's creator has not picked a day: the last day of the group's year. */
export const defaultOngoingDate = (year: number) => `${year}-12-31`

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** Today's date in a time zone. Falls back to UTC when the zone is unknown. */
export function dateIn(timeZone: string | undefined, now: Date): string {
  try {
    // en-CA writes dates as YYYY-MM-DD.
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  } catch {
    return now.toISOString().slice(0, 10)
  }
}

export function longDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' })
}

export const STATUSES: Status[] = ['on_track', 'stalled', 'slipping']
export const CARD_SIZE = 25
export const MAX_RESOLUTION_LENGTH = 120
export const MAX_UPDATE_LENGTH = 500

/** The 12 winning lines of a 5x5 card: rows 0-4, columns 5-9, diagonals 10-11. */
export const LINES: number[][] = (() => {
  const lines: number[][] = []
  for (let r = 0; r < 5; r++) lines.push([0, 1, 2, 3, 4].map((c) => r * 5 + c))
  for (let c = 0; c < 5; c++) lines.push([0, 1, 2, 3, 4].map((r) => r * 5 + c))
  lines.push([0, 6, 12, 18, 24])
  lines.push([4, 8, 12, 16, 20])
  return lines
})()

export function lineName(index: number): string {
  if (index < 5) return `row ${index + 1}`
  if (index < 10) return `column ${'BINGO'[index - 5]}`
  return 'a diagonal'
}

/** Indexes into LINES of every line whose five tiles are all done. */
export function completedLines(done: ArrayLike<boolean>): number[] {
  const out: number[] = []
  LINES.forEach((line, i) => {
    if (line.every((pos) => done[pos])) out.push(i)
  })
  return out
}

const RECENCY_WEIGHTS = [1, 0.7, 0.5, 0.35, 0.25]
const STATUS_VALUE: Record<Status, number> = { on_track: 1, stalled: 0, slipping: -1 }

/**
 * Turns a tile's most recent check-ins (newest first) into a colour and a
 * strength between 0 and 1. Newer check-ins count for more, and one check-in
 * alone is treated as weaker evidence than three that agree.
 */
export function momentum(recent: Status[]): { signal: Signal; strength: number } | null {
  const used = recent.slice(0, RECENCY_WEIGHTS.length)
  if (used.length === 0) return null
  let total = 0
  let weight = 0
  used.forEach((s, i) => {
    total += STATUS_VALUE[s] * RECENCY_WEIGHTS[i]
    weight += RECENCY_WEIGHTS[i]
  })
  const score = total / weight
  const confidence = Math.min(1, used.length / 3)
  const signal: Signal = score > 0.25 ? 'green' : score < -0.25 ? 'red' : 'yellow'
  const clarity = signal === 'yellow' ? 1 - Math.abs(score) : Math.abs(score)
  const strength = Math.round(Math.max(0.35, clarity * (0.5 + 0.5 * confidence)) * 100) / 100
  return { signal, strength }
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const a = items.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/**
 * Decides who arranges whose card.
 *
 * owners: people whose submitted list has no arranger yet.
 * pool:   everyone who has submitted a list (arrangers come from here).
 * load:   how many cards each person in the pool is already arranging.
 *
 * Nobody arranges their own card. When everyone is unassigned (the first
 * round) the result is one random loop, so each person arranges exactly one
 * card. Later rounds (friends who joined late) go to whoever is arranging the
 * fewest cards, which is usually the newcomers themselves.
 */
export function assignArrangers(
  owners: number[],
  pool: number[],
  load: Map<number, number>,
  rng: () => number = Math.random,
): Map<number, number> {
  const result = new Map<number, number>()
  if (pool.length < 2) throw new Error('At least two people need to submit their lists first.')
  if (owners.length === 0) return result

  const firstRound = owners.length === pool.length && pool.every((id) => (load.get(id) ?? 0) === 0)
  if (firstRound) {
    const loop = shuffle(pool, rng)
    loop.forEach((arranger, i) => result.set(loop[(i + 1) % loop.length], arranger))
    return result
  }

  const counts = new Map(pool.map((id) => [id, load.get(id) ?? 0]))
  for (const owner of shuffle(owners, rng)) {
    const candidates = shuffle(
      pool.filter((id) => id !== owner),
      rng,
    )
    candidates.sort((a, b) => counts.get(a)! - counts.get(b)!)
    const arranger = candidates[0]
    result.set(owner, arranger)
    counts.set(arranger, counts.get(arranger)! + 1)
  }
  return result
}
