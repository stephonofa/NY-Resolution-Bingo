import type { D1Database } from '@cloudflare/workers-types'
import { completedLines } from '../shared/logic.ts'
import { getMeta } from './schema.ts'
import { getVapidKeys, sendPush } from './push.ts'

export type NudgeReason = 'list' | 'arrange' | 'checkin'

export interface ReminderMember {
  id: number
  name: string
  submitted_at: string | null
  arranger_id: number | null
  card_locked_at: string | null
  last_update_at: string | null
}

const WEEK_MS = 7 * 24 * 3600 * 1000

/** Who has something waiting for them, and what. Pure, so it can be tested. */
export function nudgesFor(members: ReminderMember[], now: Date): Map<number, NudgeReason[]> {
  const out = new Map<number, NudgeReason[]>()
  const add = (id: number, reason: NudgeReason) => out.set(id, [...(out.get(id) ?? []), reason])
  for (const m of members) {
    if (!m.submitted_at) add(m.id, 'list')
    if (m.arranger_id && !m.card_locked_at) add(m.arranger_id, 'arrange')
    if (m.card_locked_at) {
      const last = Date.parse(m.last_update_at ?? m.card_locked_at)
      if (now.getTime() - last >= WEEK_MS) add(m.id, 'checkin')
    }
  }
  return out
}

export interface ReminderResult {
  nudged: number
  pushesSent: number
  discordPosted: boolean
}

/** Runs the weekly reminder for one group. */
export async function remindGroup(db: D1Database, groupId: number, now = new Date()): Promise<ReminderResult> {
  const group = await db
    .prepare(`SELECT id, name, webhook_url FROM groups WHERE id = ?`)
    .bind(groupId)
    .first<{ id: number; name: string; webhook_url: string | null }>()
  if (!group) return { nudged: 0, pushesSent: 0, discordPosted: false }

  const { results: members } = await db
    .prepare(
      `SELECT m.id, m.name, m.submitted_at, m.arranger_id, m.card_locked_at,
              (SELECT MAX(u.created_at) FROM updates u WHERE u.author_id = m.id AND u.kind IN ('update', 'done')) AS last_update_at
       FROM members m WHERE m.group_id = ? ORDER BY m.id`,
    )
    .bind(groupId)
    .all<ReminderMember>()
  const nudges = nudgesFor(members, now)
  const origin = (await getMeta(db, 'origin')) ?? ''

  // Push notifications to everyone with something waiting.
  let pushesSent = 0
  if (nudges.size > 0 && origin) {
    const { results: subs } = await db
      .prepare(
        `SELECT s.id, s.member_id, s.endpoint FROM push_subs s JOIN members m ON m.id = s.member_id WHERE m.group_id = ?`,
      )
      .bind(groupId)
      .all<{ id: number; member_id: number; endpoint: string }>()
    const targets = subs.filter((s) => nudges.has(s.member_id)).slice(0, 30)
    if (targets.length > 0) {
      const keys = await getVapidKeys(db)
      const outcomes = await Promise.all(targets.map((s) => sendPush(keys, s.endpoint, origin)))
      const gone = targets.filter((_, i) => outcomes[i] === 'gone')
      pushesSent = outcomes.filter((o) => o === 'sent').length
      if (gone.length > 0) {
        await db.batch(gone.map((s) => db.prepare(`DELETE FROM push_subs WHERE id = ?`).bind(s.id)))
      }
    }
  }

  // Optional weekly digest in the group's Discord channel.
  let discordPosted = false
  if (group.webhook_url) {
    const content = await digest(db, group, members, nudges, origin)
    try {
      const res = await fetch(group.webhook_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      })
      discordPosted = res.ok
    } catch {
      discordPosted = false
    }
  }

  return { nudged: nudges.size, pushesSent, discordPosted }
}

async function digest(
  db: D1Database,
  group: { id: number; name: string },
  members: ReminderMember[],
  nudges: Map<number, NudgeReason[]>,
  origin: string,
): Promise<string> {
  const { results: tiles } = await db
    .prepare(`SELECT owner_id, tile_pos, completed_at FROM resolutions WHERE group_id = ? AND tile_pos IS NOT NULL`)
    .bind(group.id)
    .all<{ owner_id: number; tile_pos: number; completed_at: string | null }>()
  const name = new Map(members.map((m) => [m.id, m.name]))

  const standings = members
    .filter((m) => m.card_locked_at)
    .map((m) => {
      const done = new Array<boolean>(25).fill(false)
      for (const t of tiles) if (t.owner_id === m.id && t.completed_at) done[t.tile_pos] = true
      return { name: m.name, count: done.filter(Boolean).length, bingos: completedLines(done).length }
    })
    .sort((a, b) => b.bingos - a.bingos || b.count - a.count)

  const lines = [`**${group.name}: weekly check-in**`]
  if (standings.length > 0) {
    lines.push(
      'Standings: ' +
        standings
          .map((s) => `${s.name} ${s.count}/25${s.bingos ? ` (${s.bingos} bingo${s.bingos > 1 ? 's' : ''})` : ''}`)
          .join(', '),
    )
  }
  const who = (reason: NudgeReason) =>
    [...nudges.entries()].filter(([, r]) => r.includes(reason)).map(([id]) => name.get(id) ?? '?')
  const quiet = who('checkin')
  const lists = who('list')
  const arranging = who('arrange')
  if (quiet.length) lines.push(`No check-in for a week or more: ${quiet.join(', ')}`)
  if (lists.length) lines.push(`Still writing their 25: ${lists.join(', ')}`)
  if (arranging.length) lines.push(`Has a card to arrange: ${arranging.join(', ')}`)
  if (!quiet.length && !lists.length && !arranging.length) lines.push('Everyone checked in this week.')
  if (origin) lines.push(origin)
  return lines.join('\n').slice(0, 1900)
}

/** Called by the weekly cron trigger. */
export async function remindAllGroups(db: D1Database): Promise<void> {
  const { results } = await db.prepare(`SELECT id FROM groups ORDER BY id LIMIT 5`).all<{ id: number }>()
  for (const g of results) await remindGroup(db, g.id)
}
