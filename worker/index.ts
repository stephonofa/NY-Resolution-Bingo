import { Hono } from 'hono'
import type { Context } from 'hono'
import type { D1Database, D1PreparedStatement, ExecutionContext, Fetcher, ScheduledController } from '@cloudflare/workers-types'
import {
  CARD_SIZE,
  GOAL_KINDS,
  LINES,
  MAX_RESOLUTION_LENGTH,
  MAX_UPDATE_LENGTH,
  STATUSES,
  assignArrangers,
  completedLines,
  dateIn,
  defaultOngoingDate,
  isCalendarDate,
  longDate,
  momentum,
  type GoalKind,
  type Status,
} from '../shared/logic.ts'
import type { FeedItem, StateResponse } from '../shared/types.ts'
import { ensureSchema, setMeta } from './schema.ts'
import { getVapidKeys, isPushEndpoint } from './push.ts'
import { remindAllGroups, remindGroup } from './reminders.ts'

interface Env {
  DB: D1Database
  ASSETS: Fetcher
}

interface Me {
  id: number
  group_id: number
  name: string
  is_admin: number
  submitted_at: string | null
  arranger_id: number | null
  card_locked_at: string | null
  last_seen_at: string | null
}

type App = { Bindings: Env; Variables: { me: Me } }
type Ctx = Context<App>

const DEFAULT_TAGS = ['Health', 'Fitness', 'Career', 'School', 'Money', 'Relationships', 'Learning', 'Travel', 'Fun']
const MAX_MEMBERS = 40
// This is a site for one circle of friends, not a public service. A small cap
// stops strangers who find the address from filling the database with groups.
const MAX_GROUPS = 5
const MAX_TAGS = 30

// ---------------------------------------------------------------- helpers

const nowIso = () => new Date().toISOString()

function randomString(length: number, alphabet: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  let out = ''
  for (const b of bytes) out += alphabet[b % alphabet.length]
  return out
}
// 32 characters from a 32-letter alphabet: 160 bits, unguessable.
const newToken = () => randomString(32, 'abcdefghijkmnpqrstuvwxyz23456789')
// Short enough to read out loud, no look-alike characters.
const newJoinCode = () => randomString(8, 'abcdefghjkmnpqrstuvwxyz23456789')

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message)
}

async function body(c: Ctx): Promise<Record<string, unknown>> {
  try {
    const data = await c.req.json()
    if (data && typeof data === 'object' && !Array.isArray(data)) return data as Record<string, unknown>
  } catch {
    /* fall through */
  }
  return fail(400, 'Expected a JSON body.')
}

function cleanText(value: unknown, max: number, what: string): string {
  if (typeof value !== 'string') return fail(400, `${what} is missing.`)
  const text = value.replace(/\s+/g, ' ').trim()
  if (!text) return fail(400, `${what} is empty.`)
  if (text.length > max) return fail(400, `${what} is longer than ${max} characters.`)
  return text
}

function idParam(c: Ctx, name: string): number {
  const n = Number(c.req.param(name))
  if (!Number.isInteger(n) || n <= 0) return fail(400, 'Bad id.')
  return n
}

/** Today's date where the visitor is, going by the time zone Cloudflare gives for their connection. */
const todayFor = (c: Ctx) => dateIn((c.req.raw as { cf?: { timezone?: string } }).cf?.timezone, new Date())

const requireAdmin = (me: Me) => {
  if (!me.is_admin) fail(403, 'Only the person who set up the group can do that.')
}

async function memberInGroup(db: D1Database, me: Me, memberId: number) {
  const row = await db
    .prepare(`SELECT id, name, submitted_at, arranger_id, card_locked_at FROM members WHERE id = ? AND group_id = ?`)
    .bind(memberId, me.group_id)
    .first<{ id: number; name: string; submitted_at: string | null; arranger_id: number | null; card_locked_at: string | null }>()
  return row ?? fail(404, 'That person is not in your group.')
}

interface ResolutionRow {
  id: number
  owner_id: number
  text: string
  kind: GoalKind | null
  tile_pos: number | null
  completed_at: string | null
  rating_sum: number
  rating_count: number
}

async function resolutionInGroup(db: D1Database, me: Me, id: number): Promise<ResolutionRow> {
  const row = await db
    .prepare(
      `SELECT id, owner_id, text, kind, tile_pos, completed_at, rating_sum, rating_count FROM resolutions WHERE id = ? AND group_id = ?`,
    )
    .bind(id, me.group_id)
    .first<ResolutionRow>()
  return row ?? fail(404, 'That resolution is not in your group.')
}

/** Recomputes a tile's colour from its latest check-ins. */
async function refreshSignal(db: D1Database, resolutionId: number): Promise<void> {
  const { results } = await db
    .prepare(`SELECT status, created_at FROM updates WHERE resolution_id = ? AND kind = 'update' ORDER BY id DESC LIMIT 5`)
    .bind(resolutionId)
    .all<{ status: Status; created_at: string }>()
  const count = await db
    .prepare(`SELECT COUNT(*) AS n FROM updates WHERE resolution_id = ? AND kind = 'update'`)
    .bind(resolutionId)
    .first<{ n: number }>()
  const m = momentum(results.map((r) => r.status))
  await db
    .prepare(`UPDATE resolutions SET signal = ?, strength = ?, update_count = ?, last_update_at = ? WHERE id = ?`)
    .bind(m?.signal ?? null, m?.strength ?? null, count?.n ?? 0, results[0]?.created_at ?? null, resolutionId)
    .run()
}

// ---------------------------------------------------------------- app

const app = new Hono<App>().basePath('/api')

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message }, err.status as 400)
  console.error(err)
  return c.json({ error: 'Something went wrong on the server. Try again.' }, 500)
})

app.use('*', async (c, next) => {
  await ensureSchema(c.env.DB)
  await next()
  c.header('Cache-Control', 'no-store')
})

// ---- public: create a group, look at an invite, join

app.post('/groups', async (c) => {
  const data = await body(c)
  const groupName = cleanText(data.groupName, 60, 'Group name')
  const name = cleanText(data.name, 30, 'Your name')
  const thisYear = new Date().getUTCFullYear()
  const year = Number.isInteger(data.year) ? (data.year as number) : new Date().getUTCMonth() >= 9 ? thisYear + 1 : thisYear
  if (year < 2020 || year > 2100) fail(400, 'That year looks wrong.')

  const db = c.env.DB
  const existing = await db.prepare(`SELECT COUNT(*) AS n FROM groups`).first<{ n: number }>()
  if ((existing?.n ?? 0) >= MAX_GROUPS) fail(403, 'This site already hosts as many groups as it allows. Ask a friend for their invite link instead.')
  const token = newToken()
  const group = await db
    .prepare(`INSERT INTO groups (name, year, join_code, created_at) VALUES (?, ?, ?, ?) RETURNING id`)
    .bind(groupName, year, newJoinCode(), nowIso())
    .first<{ id: number }>()
  const member = await db
    .prepare(`INSERT INTO members (group_id, name, token_hash, is_admin, created_at) VALUES (?, ?, ?, 1, ?) RETURNING id`)
    .bind(group!.id, name, await sha256(token), nowIso())
    .first<{ id: number }>()
  await db.batch([
    ...DEFAULT_TAGS.map((t) => db.prepare(`INSERT INTO tags (group_id, name) VALUES (?, ?)`).bind(group!.id, t)),
    db
      .prepare(`INSERT INTO updates (group_id, author_id, kind, created_at) VALUES (?, ?, 'joined', ?)`)
      .bind(group!.id, member!.id, nowIso()),
  ])
  await setMeta(db, 'origin', new URL(c.req.url).origin)
  return c.json({ token })
})

async function groupByCode(db: D1Database, code: string) {
  const group = await db
    .prepare(`SELECT id, name, year FROM groups WHERE join_code = ?`)
    .bind(code.toLowerCase())
    .first<{ id: number; name: string; year: number }>()
  return group ?? fail(404, 'That invite link is not valid any more. Ask for a new one.')
}

app.get('/invite/:code', async (c) => {
  const group = await groupByCode(c.env.DB, c.req.param('code'))
  const { results } = await c.env.DB
    .prepare(`SELECT name FROM members WHERE group_id = ? ORDER BY id`)
    .bind(group.id)
    .all<{ name: string }>()
  return c.json({ groupName: group.name, year: group.year, memberNames: results.map((r) => r.name) })
})

app.post('/invite/:code/join', async (c) => {
  const db = c.env.DB
  const group = await groupByCode(db, c.req.param('code'))
  const name = cleanText((await body(c)).name, 30, 'Your name')
  const { results } = await db.prepare(`SELECT name FROM members WHERE group_id = ?`).bind(group.id).all<{ name: string }>()
  if (results.length >= MAX_MEMBERS) fail(400, 'This group is full.')
  if (results.some((r) => r.name.toLowerCase() === name.toLowerCase())) {
    fail(409, `Someone called ${name} is already in this group. If that is you, open your personal link instead, or pick a different name.`)
  }
  const token = newToken()
  const member = await db
    .prepare(`INSERT INTO members (group_id, name, token_hash, created_at) VALUES (?, ?, ?, ?) RETURNING id`)
    .bind(group.id, name, await sha256(token), nowIso())
    .first<{ id: number }>()
  await db
    .prepare(`INSERT INTO updates (group_id, author_id, kind, created_at) VALUES (?, ?, 'joined', ?)`)
    .bind(group.id, member!.id, nowIso())
    .run()
  return c.json({ token })
})

// A weekly calendar reminder anyone can add to their phone. Times are
// "floating", so 6 pm means 6 pm wherever the phone is.
app.get('/reminder.ics', (c) => {
  const origin = new URL(c.req.url).origin
  const start = new Date()
  start.setUTCDate(start.getUTCDate() + ((7 - start.getUTCDay()) % 7)) // this coming Sunday
  const ymd = start.toISOString().slice(0, 10).replace(/-/g, '')
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z'
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Resolution Bingo//EN',
    'BEGIN:VEVENT',
    `UID:weekly-checkin@${new URL(origin).hostname}`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${ymd}T180000`,
    `DTEND:${ymd}T181500`,
    'RRULE:FREQ=WEEKLY;BYDAY=SU',
    'SUMMARY:Resolution Bingo check-in',
    `DESCRIPTION:Post an update on your bingo card: ${origin}`,
    `URL:${origin}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Resolution Bingo check-in',
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
  return c.body(ics, 200, {
    'Content-Type': 'text/calendar; charset=utf-8',
    'Content-Disposition': 'attachment; filename="resolution-bingo-checkin.ics"',
  })
})

// ---- everything below needs a personal link

app.use('*', async (c, next) => {
  const header = c.req.header('Authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!token) fail(401, 'Open your personal link to sign in.')
  const me = await c.env.DB
    .prepare(
      `SELECT id, group_id, name, is_admin, submitted_at, arranger_id, card_locked_at, last_seen_at
       FROM members WHERE token_hash = ?`,
    )
    .bind(await sha256(token))
    .first<Me>()
  if (!me) return fail(401, 'This personal link no longer works. Ask your group admin for a new one.')
  c.set('me', me)
  await next()
})

app.get('/state', async (c) => {
  const db = c.env.DB
  const me = c.get('me')
  const [group, members, tags, resolutions, ratings] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT id, name, year, join_code, webhook_url, ongoing_from FROM groups WHERE id = ?`).bind(me.group_id),
    db
      .prepare(
        `SELECT m.id, m.name, m.is_admin, m.submitted_at, m.arranger_id, m.card_locked_at,
                (SELECT MAX(r.last_update_at) FROM resolutions r WHERE r.owner_id = m.id) AS last_update_at
         FROM members m WHERE m.group_id = ? ORDER BY m.id`,
      )
      .bind(me.group_id),
    db.prepare(`SELECT id, name FROM tags WHERE group_id = ? ORDER BY id`).bind(me.group_id),
    // My own list (drafts included) plus every list that has been submitted.
    db
      .prepare(
        `SELECT r.id, r.owner_id, r.list_pos, r.text, r.tag_id, r.kind, r.tile_pos, r.completed_at, r.rating_sum,
                r.rating_count, r.signal, r.strength, r.update_count, r.last_update_at
         FROM resolutions r JOIN members m ON m.id = r.owner_id
         WHERE r.group_id = ? AND (r.owner_id = ? OR m.submitted_at IS NOT NULL)
         ORDER BY r.owner_id, r.list_pos`,
      )
      .bind(me.group_id, me.id),
    db.prepare(`SELECT resolution_id, score FROM ratings WHERE rater_id = ?`).bind(me.id),
  ])

  // Note the visit at most once an hour, to keep database writes low.
  if (!me.last_seen_at || Date.now() - Date.parse(me.last_seen_at) > 3600_000) {
    c.executionCtx.waitUntil(db.prepare(`UPDATE members SET last_seen_at = ? WHERE id = ?`).bind(nowIso(), me.id).run())
  }

  const g = group.results[0] as {
    id: number
    name: string
    year: number
    join_code: string
    webhook_url: string | null
    ongoing_from: string | null
  }
  const ongoingFrom = g.ongoing_from ?? defaultOngoingDate(g.year)
  const response: StateResponse = {
    group: {
      id: g.id,
      name: g.name,
      year: g.year,
      joinCode: g.join_code,
      ongoingFrom,
      ongoingOpen: todayFor(c) >= ongoingFrom,
      ...(me.is_admin ? { webhookUrl: g.webhook_url } : {}),
    },
    me: { id: me.id, name: me.name, isAdmin: !!me.is_admin },
    members: (members.results as any[]).map((m) => ({
      id: m.id,
      name: m.name,
      isAdmin: !!m.is_admin,
      submitted: !!m.submitted_at,
      arrangerId: m.arranger_id,
      cardLocked: !!m.card_locked_at,
      lastUpdateAt: m.last_update_at,
    })),
    tags: tags.results as any[],
    resolutions: (resolutions.results as any[]).map((r) => ({
      id: r.id,
      ownerId: r.owner_id,
      listPos: r.list_pos,
      text: r.text,
      tagId: r.tag_id,
      kind: r.kind,
      tilePos: r.tile_pos,
      completedAt: r.completed_at,
      ratingAvg: r.rating_count ? Math.round((r.rating_sum / r.rating_count) * 10) / 10 : null,
      ratingCount: r.rating_count,
      signal: r.signal,
      strength: r.strength,
      updateCount: r.update_count,
      lastUpdateAt: r.last_update_at,
    })),
    myRatings: Object.fromEntries((ratings.results as any[]).map((r) => [r.resolution_id, r.score])),
    now: nowIso(),
  }
  return c.json(response)
})

app.patch('/me', async (c) => {
  const me = c.get('me')
  const name = cleanText((await body(c)).name, 30, 'Your name')
  const clash = await c.env.DB
    .prepare(`SELECT id FROM members WHERE group_id = ? AND name = ? COLLATE NOCASE AND id != ?`)
    .bind(me.group_id, name, me.id)
    .first()
  if (clash) fail(409, `Someone called ${name} is already in this group.`)
  await c.env.DB.prepare(`UPDATE members SET name = ? WHERE id = ?`).bind(name, me.id).run()
  return c.json({ ok: true })
})

// ---- my list of 25

app.put('/me/list', async (c) => {
  const db = c.env.DB
  const me = c.get('me')
  if (me.submitted_at) fail(409, 'Your list is already submitted. Reopen it to make changes.')
  const items = (await body(c)).items
  if (!Array.isArray(items) || items.length > CARD_SIZE) return fail(400, `Send up to ${CARD_SIZE} resolutions.`)

  const { results: tags } = await db.prepare(`SELECT id FROM tags WHERE group_id = ?`).bind(me.group_id).all<{ id: number }>()
  const tagIds = new Set(tags.map((t) => t.id))
  const statements: D1PreparedStatement[] = [db.prepare(`DELETE FROM resolutions WHERE owner_id = ?`).bind(me.id)]
  items.forEach((item, i) => {
    const raw = typeof item?.text === 'string' ? item.text.replace(/\s+/g, ' ').trim() : ''
    if (!raw) return // blank rows are simply not stored
    if (raw.length > MAX_RESOLUTION_LENGTH) fail(400, `Resolution ${i + 1} is longer than ${MAX_RESOLUTION_LENGTH} characters.`)
    const tagId = tagIds.has(item.tagId) ? item.tagId : null
    const kind = GOAL_KINDS.includes(item.kind) ? item.kind : null
    statements.push(
      db
        .prepare(`INSERT INTO resolutions (group_id, owner_id, list_pos, text, tag_id, kind) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(me.group_id, me.id, i, raw, tagId, kind),
    )
  })
  await db.batch(statements)
  return c.json({ ok: true, saved: statements.length - 1 })
})

app.post('/me/list/submit', async (c) => {
  const db = c.env.DB
  const me = c.get('me')
  if (me.submitted_at) fail(409, 'Your list is already submitted.')
  const count = await db.prepare(`SELECT COUNT(*) AS n FROM resolutions WHERE owner_id = ?`).bind(me.id).first<{ n: number }>()
  if (count?.n !== CARD_SIZE) fail(400, `You need exactly ${CARD_SIZE} resolutions. You have ${count?.n ?? 0}.`)
  await db.batch([
    db.prepare(`UPDATE members SET submitted_at = ? WHERE id = ?`).bind(nowIso(), me.id),
    db
      .prepare(`INSERT INTO updates (group_id, author_id, kind, created_at) VALUES (?, ?, 'submitted', ?)`)
      .bind(me.group_id, me.id, nowIso()),
  ])
  return c.json({ ok: true })
})

app.post('/me/list/reopen', async (c) => {
  const db = c.env.DB
  const me = c.get('me')
  if (!me.submitted_at) fail(409, 'Your list is not submitted yet.')
  if (me.arranger_id) fail(409, 'Your list has already been handed to a friend to arrange, so it can no longer change.')
  // The text may change, so difficulty ratings given so far no longer apply.
  await db.batch([
    db.prepare(`DELETE FROM ratings WHERE resolution_id IN (SELECT id FROM resolutions WHERE owner_id = ?)`).bind(me.id),
    db.prepare(`UPDATE resolutions SET rating_sum = 0, rating_count = 0 WHERE owner_id = ?`).bind(me.id),
    db.prepare(`UPDATE members SET submitted_at = NULL WHERE id = ?`).bind(me.id),
    db.prepare(`DELETE FROM updates WHERE author_id = ? AND kind = 'submitted'`).bind(me.id),
  ])
  return c.json({ ok: true })
})

// ---- handing lists out and arranging cards

async function arrangingLoad(db: D1Database, groupId: number) {
  const { results } = await db
    .prepare(`SELECT id, submitted_at, arranger_id, card_locked_at FROM members WHERE group_id = ?`)
    .bind(groupId)
    .all<{ id: number; submitted_at: string | null; arranger_id: number | null; card_locked_at: string | null }>()
  const pool = results.filter((m) => m.submitted_at).map((m) => m.id)
  const load = new Map<number, number>()
  for (const m of results) if (m.arranger_id) load.set(m.arranger_id, (load.get(m.arranger_id) ?? 0) + 1)
  return { members: results, pool, load }
}

app.post('/admin/assign', async (c) => {
  const db = c.env.DB
  const me = c.get('me')
  requireAdmin(me)
  const { members, pool, load } = await arrangingLoad(db, me.group_id)
  const owners = members.filter((m) => m.submitted_at && !m.arranger_id).map((m) => m.id)
  if (owners.length === 0) fail(409, 'Every submitted list already has someone arranging it.')
  if (pool.length < 2) fail(409, 'At least two people need to submit their lists first.')
  const pairs = assignArrangers(owners, pool, load)
  const statements: D1PreparedStatement[] = []
  for (const [owner, arranger] of pairs) {
    statements.push(db.prepare(`UPDATE members SET arranger_id = ? WHERE id = ?`).bind(arranger, owner))
    // Start from list order so there is always a complete layout to edit.
    statements.push(db.prepare(`UPDATE resolutions SET tile_pos = list_pos WHERE owner_id = ?`).bind(owner))
  }
  await db.batch(statements)
  return c.json({ ok: true, assigned: pairs.size })
})

app.post('/admin/cards/:ownerId/reassign', async (c) => {
  const db = c.env.DB
  const me = c.get('me')
  requireAdmin(me)
  const owner = await memberInGroup(db, me, idParam(c, 'ownerId'))
  if (!owner.arranger_id) fail(409, 'That list has not been handed out yet.')
  if (owner.card_locked_at) fail(409, 'That card is already locked in.')
  const { pool, load } = await arrangingLoad(db, me.group_id)
  const candidates = pool.filter((id) => id !== owner.id && id !== owner.arranger_id)
  if (candidates.length === 0) fail(409, 'There is nobody else who could arrange this card yet.')
  load.set(owner.arranger_id!, (load.get(owner.arranger_id!) ?? 1) - 1)
  const next = assignArrangers([owner.id], [owner.id, ...candidates], load).get(owner.id)!
  await db.prepare(`UPDATE members SET arranger_id = ? WHERE id = ?`).bind(next, owner.id).run()
  return c.json({ ok: true, arrangerId: next })
})

app.put('/cards/:ownerId/layout', async (c) => {
  const db = c.env.DB
  const me = c.get('me')
  const owner = await memberInGroup(db, me, idParam(c, 'ownerId'))
  if (owner.arranger_id !== me.id) fail(403, `You are not the one arranging ${owner.name}'s card.`)
  if (owner.card_locked_at) fail(409, 'This card is already locked in.')
  const data = await body(c)
  const order = data.order
  const { results } = await db.prepare(`SELECT id FROM resolutions WHERE owner_id = ?`).bind(owner.id).all<{ id: number }>()
  const ids = new Set(results.map((r) => r.id))
  if (
    !Array.isArray(order) ||
    order.length !== CARD_SIZE ||
    new Set(order).size !== CARD_SIZE ||
    !order.every((id) => ids.has(id as number))
  ) {
    return fail(400, 'The layout has to use each of the 25 resolutions exactly once.')
  }
  const statements = (order as number[]).map((id, pos) =>
    db.prepare(`UPDATE resolutions SET tile_pos = ? WHERE id = ? AND owner_id = ?`).bind(pos, id, owner.id),
  )
  if (data.lock === true) {
    statements.push(db.prepare(`UPDATE members SET card_locked_at = ? WHERE id = ?`).bind(nowIso(), owner.id))
    statements.push(
      db
        .prepare(`INSERT INTO updates (group_id, author_id, kind, subject_id, created_at) VALUES (?, ?, 'card', ?, ?)`)
        .bind(me.group_id, me.id, owner.id, nowIso()),
    )
  }
  await db.batch(statements)
  return c.json({ ok: true, locked: data.lock === true })
})

// ---- check-ins, done tiles, ratings

app.post('/resolutions/:id/updates', async (c) => {
  const db = c.env.DB
  const me = c.get('me')
  const resolution = await resolutionInGroup(db, me, idParam(c, 'id'))
  if (resolution.owner_id !== me.id) fail(403, 'You can only post check-ins on your own card.')
  if (!me.card_locked_at) fail(409, 'Your card is not live yet.')
  const data = await body(c)
  const text = cleanText(data.text, MAX_UPDATE_LENGTH, 'Your check-in')
  const status = data.status as Status
  if (!STATUSES.includes(status)) fail(400, 'Pick on track, stalled or slipping.')
  await db
    .prepare(
      `INSERT INTO updates (group_id, author_id, kind, resolution_id, text, status, created_at) VALUES (?, ?, 'update', ?, ?, ?, ?)`,
    )
    .bind(me.group_id, me.id, resolution.id, text, status, nowIso())
    .run()
  await refreshSignal(db, resolution.id)
  return c.json({ ok: true })
})

app.delete('/updates/:id', async (c) => {
  const db = c.env.DB
  const me = c.get('me')
  const row = await db
    .prepare(`SELECT id, resolution_id FROM updates WHERE id = ? AND author_id = ? AND kind = 'update'`)
    .bind(idParam(c, 'id'), me.id)
    .first<{ id: number; resolution_id: number }>()
  if (!row) return fail(404, 'That check-in is not yours to delete.')
  await db.prepare(`DELETE FROM updates WHERE id = ?`).bind(row.id).run()
  await refreshSignal(db, row.resolution_id)
  return c.json({ ok: true })
})

app.post('/resolutions/:id/done', async (c) => {
  const db = c.env.DB
  const me = c.get('me')
  const resolution = await resolutionInGroup(db, me, idParam(c, 'id'))
  if (resolution.owner_id !== me.id) fail(403, 'You can only mark tiles on your own card.')
  if (!me.card_locked_at || resolution.tile_pos === null) fail(409, 'Your card is not live yet.')
  const done = (await body(c)).done === true
  if (done === !!resolution.completed_at) return c.json({ ok: true, newLines: [] })
  if (done && resolution.kind === 'ongoing') {
    const group = await db
      .prepare(`SELECT year, ongoing_from FROM groups WHERE id = ?`)
      .bind(me.group_id)
      .first<{ year: number; ongoing_from: string | null }>()
    const opens = group!.ongoing_from ?? defaultOngoingDate(group!.year)
    if (todayFor(c) < opens) fail(409, `This is an ongoing goal. It can be stamped as done from ${longDate(opens)}.`)
  }

  const { results } = await db
    .prepare(`SELECT tile_pos, completed_at FROM resolutions WHERE owner_id = ? AND tile_pos IS NOT NULL`)
    .bind(me.id)
    .all<{ tile_pos: number; completed_at: string | null }>()
  const tiles = new Array<boolean>(CARD_SIZE).fill(false)
  for (const r of results) tiles[r.tile_pos] = !!r.completed_at
  const before = completedLines(tiles)
  const pos = resolution.tile_pos!

  if (done) {
    tiles[pos] = true
    const newLines = completedLines(tiles).filter((l) => !before.includes(l))
    const at = nowIso()
    await db.batch([
      db.prepare(`UPDATE resolutions SET completed_at = ? WHERE id = ?`).bind(at, resolution.id),
      db
        .prepare(`INSERT INTO updates (group_id, author_id, kind, resolution_id, created_at) VALUES (?, ?, 'done', ?, ?)`)
        .bind(me.group_id, me.id, resolution.id, at),
      ...newLines.map((line) =>
        db
          .prepare(`INSERT INTO updates (group_id, author_id, kind, resolution_id, line, created_at) VALUES (?, ?, 'bingo', ?, ?, ?)`)
          .bind(me.group_id, me.id, resolution.id, line, at),
      ),
    ])
    return c.json({ ok: true, newLines })
  }

  // Undo: remove the "done" post and any bingo this tile was part of.
  const broken = LINES.map((line, i) => (line.includes(pos) ? i : -1)).filter((i) => i >= 0)
  await db.batch([
    db.prepare(`UPDATE resolutions SET completed_at = NULL WHERE id = ?`).bind(resolution.id),
    db.prepare(`DELETE FROM updates WHERE resolution_id = ? AND kind = 'done'`).bind(resolution.id),
    db
      .prepare(`DELETE FROM updates WHERE author_id = ? AND kind = 'bingo' AND line IN (${broken.join(',')})`)
      .bind(me.id),
  ])
  return c.json({ ok: true, newLines: [] })
})

app.put('/resolutions/:id/rating', async (c) => {
  const db = c.env.DB
  const me = c.get('me')
  const resolution = await resolutionInGroup(db, me, idParam(c, 'id'))
  if (resolution.owner_id === me.id) fail(403, 'Your friends rate your resolutions, not you.')
  const owner = await memberInGroup(db, me, resolution.owner_id)
  if (!owner.submitted_at) fail(409, 'That list has not been submitted yet.')
  const score = (await body(c)).score
  if (!Number.isInteger(score) || (score as number) < 1 || (score as number) > 10) {
    return fail(400, 'Difficulty is a whole number from 1 to 10.')
  }
  const existing = await db
    .prepare(`SELECT score FROM ratings WHERE resolution_id = ? AND rater_id = ?`)
    .bind(resolution.id, me.id)
    .first<{ score: number }>()
  await db.batch([
    db
      .prepare(
        `INSERT INTO ratings (resolution_id, rater_id, score) VALUES (?, ?, ?)
         ON CONFLICT(resolution_id, rater_id) DO UPDATE SET score = excluded.score`,
      )
      .bind(resolution.id, me.id, score),
    db
      .prepare(`UPDATE resolutions SET rating_sum = rating_sum + ?, rating_count = rating_count + ? WHERE id = ?`)
      .bind((score as number) - (existing?.score ?? 0), existing ? 0 : 1, resolution.id),
  ])
  return c.json({ ok: true })
})

const FEED_COLUMNS = `id, kind, author_id, resolution_id, subject_id, text, status, line, created_at`
const toFeedItem = (r: any): FeedItem => ({
  id: r.id,
  kind: r.kind,
  authorId: r.author_id,
  resolutionId: r.resolution_id,
  subjectId: r.subject_id,
  text: r.text,
  status: r.status,
  line: r.line,
  createdAt: r.created_at,
})

app.get('/resolutions/:id/updates', async (c) => {
  const me = c.get('me')
  const resolution = await resolutionInGroup(c.env.DB, me, idParam(c, 'id'))
  const { results } = await c.env.DB
    .prepare(`SELECT ${FEED_COLUMNS} FROM updates WHERE resolution_id = ? AND kind IN ('update', 'done') ORDER BY id DESC LIMIT 50`)
    .bind(resolution.id)
    .all()
  return c.json({ items: results.map(toFeedItem) })
})

app.get('/feed', async (c) => {
  const me = c.get('me')
  const before = Number(c.req.query('before')) || Number.MAX_SAFE_INTEGER
  const { results } = await c.env.DB
    .prepare(`SELECT ${FEED_COLUMNS} FROM updates WHERE group_id = ? AND id < ? ORDER BY id DESC LIMIT 30`)
    .bind(me.group_id, before)
    .all()
  return c.json({ items: results.map(toFeedItem), more: results.length === 30 })
})

app.post('/tags', async (c) => {
  const db = c.env.DB
  const me = c.get('me')
  const name = cleanText((await body(c)).name, 24, 'Tag name')
  const { results } = await db.prepare(`SELECT id, name FROM tags WHERE group_id = ?`).bind(me.group_id).all<{ id: number; name: string }>()
  const existing = results.find((t) => t.name.toLowerCase() === name.toLowerCase())
  if (existing) return c.json({ tag: existing })
  if (results.length >= MAX_TAGS) fail(400, 'This group has as many tags as it can hold.')
  const tag = await db
    .prepare(`INSERT INTO tags (group_id, name) VALUES (?, ?) RETURNING id, name`)
    .bind(me.group_id, name)
    .first<{ id: number; name: string }>()
  return c.json({ tag })
})

// ---- push notifications

app.get('/push/key', async (c) => c.json({ key: (await getVapidKeys(c.env.DB)).publicKey }))

app.post('/push/subscribe', async (c) => {
  const me = c.get('me')
  const endpoint = (await body(c)).endpoint
  if (!isPushEndpoint(endpoint)) return fail(400, 'This browser gave a push address the app does not recognise.')
  await c.env.DB
    .prepare(
      `INSERT INTO push_subs (member_id, endpoint, created_at) VALUES (?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET member_id = excluded.member_id`,
    )
    .bind(me.id, endpoint, nowIso())
    .run()
  await setMeta(c.env.DB, 'origin', new URL(c.req.url).origin)
  return c.json({ ok: true })
})

app.post('/push/unsubscribe', async (c) => {
  const me = c.get('me')
  const endpoint = (await body(c)).endpoint
  if (typeof endpoint !== 'string') return fail(400, 'Missing push address.')
  await c.env.DB.prepare(`DELETE FROM push_subs WHERE member_id = ? AND endpoint = ?`).bind(me.id, endpoint).run()
  return c.json({ ok: true })
})

// ---- group admin

app.patch('/group', async (c) => {
  const db = c.env.DB
  const me = c.get('me')
  requireAdmin(me)
  const data = await body(c)
  if (data.name !== undefined) {
    await db.prepare(`UPDATE groups SET name = ? WHERE id = ?`).bind(cleanText(data.name, 60, 'Group name'), me.group_id).run()
  }
  if (data.webhookUrl !== undefined) {
    const url = typeof data.webhookUrl === 'string' ? data.webhookUrl.trim() : ''
    if (url && !/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/[\w/-]+$/.test(url)) {
      fail(400, 'That does not look like a Discord webhook address. It should start with https://discord.com/api/webhooks/')
    }
    await db.prepare(`UPDATE groups SET webhook_url = ? WHERE id = ?`).bind(url || null, me.group_id).run()
  }
  if (data.ongoingFrom !== undefined) {
    if (!isCalendarDate(data.ongoingFrom)) return fail(400, 'That is not a date the app can use.')
    await db.prepare(`UPDATE groups SET ongoing_from = ? WHERE id = ?`).bind(data.ongoingFrom, me.group_id).run()
  }
  return c.json({ ok: true })
})

// The group's creator can fix up anyone's submitted goal: its labels and, even
// after lists are handed out, its wording. The card position and check-ins are
// never touched. A new wording clears that one goal's difficulty ratings (unless
// asked not to, for a typo), so friends rate just that goal again.
app.patch('/admin/resolutions/:id', async (c) => {
  const db = c.env.DB
  const me = c.get('me')
  requireAdmin(me)
  const resolution = await resolutionInGroup(db, me, idParam(c, 'id'))
  const owner = await memberInGroup(db, me, resolution.owner_id)
  if (!owner.submitted_at) fail(409, `${owner.name} is still writing their list.`)
  const data = await body(c)
  const statements: D1PreparedStatement[] = []
  if (data.kind !== undefined) {
    if (data.kind !== null && !GOAL_KINDS.includes(data.kind as GoalKind)) fail(400, 'A goal is either one-off or ongoing.')
    statements.push(db.prepare(`UPDATE resolutions SET kind = ? WHERE id = ?`).bind(data.kind as GoalKind | null, resolution.id))
  }
  if (data.tagId !== undefined) {
    if (data.tagId !== null) {
      const tag = Number.isInteger(data.tagId)
        ? await db.prepare(`SELECT id FROM tags WHERE id = ? AND group_id = ?`).bind(data.tagId, me.group_id).first()
        : null
      if (!tag) fail(400, 'That tag is not in your group.')
    }
    statements.push(db.prepare(`UPDATE resolutions SET tag_id = ? WHERE id = ?`).bind(data.tagId as number | null, resolution.id))
  }
  let reworded = false
  if (data.text !== undefined) {
    const text = cleanText(data.text, MAX_RESOLUTION_LENGTH, 'The goal')
    if (text !== resolution.text) {
      if (resolution.completed_at) fail(409, 'This goal is already stamped as done, so its wording is locked. The stamp has to come off first.')
      reworded = true
      statements.push(db.prepare(`UPDATE resolutions SET text = ? WHERE id = ?`).bind(text, resolution.id))
      // Posted in the feed, so a change to someone's goal is never silent.
      statements.push(
        db
          .prepare(`INSERT INTO updates (group_id, author_id, kind, resolution_id, subject_id, created_at) VALUES (?, ?, 'edited', ?, ?, ?)`)
          .bind(me.group_id, me.id, resolution.id, owner.id, nowIso()),
      )
    }
  }
  // Cleared by a new wording, or on its own when the creator asks for new ratings.
  if (reworded ? data.rerate !== false : data.text === undefined && data.rerate === true) {
    if (resolution.completed_at) fail(409, 'This goal is already stamped as done, so its ratings stay.')
    statements.push(db.prepare(`DELETE FROM ratings WHERE resolution_id = ?`).bind(resolution.id))
    statements.push(db.prepare(`UPDATE resolutions SET rating_sum = 0, rating_count = 0 WHERE id = ?`).bind(resolution.id))
  }
  if (statements.length === 0 && data.text === undefined) fail(400, 'Nothing to change.')
  if (statements.length > 0) await db.batch(statements)
  return c.json({ ok: true, reworded })
})

app.post('/admin/invite/rotate', async (c) => {
  const me = c.get('me')
  requireAdmin(me)
  const joinCode = newJoinCode()
  await c.env.DB.prepare(`UPDATE groups SET join_code = ? WHERE id = ?`).bind(joinCode, me.group_id).run()
  return c.json({ joinCode })
})

// A fresh personal link for someone who lost theirs. The old link stops working.
app.post('/admin/members/:id/relink', async (c) => {
  const me = c.get('me')
  requireAdmin(me)
  const member = await memberInGroup(c.env.DB, me, idParam(c, 'id'))
  const token = newToken()
  await c.env.DB.prepare(`UPDATE members SET token_hash = ? WHERE id = ?`).bind(await sha256(token), member.id).run()
  return c.json({ token })
})

// Removing someone is only possible before they submit a list; after that
// their card and their friends' cards depend on them.
app.delete('/admin/members/:id', async (c) => {
  const db = c.env.DB
  const me = c.get('me')
  requireAdmin(me)
  const member = await memberInGroup(db, me, idParam(c, 'id'))
  if (member.id === me.id) fail(409, 'You cannot remove yourself.')
  if (member.submitted_at) fail(409, `${member.name} has already submitted a list, so they are part of the game now.`)
  await db.batch([
    db.prepare(`DELETE FROM resolutions WHERE owner_id = ?`).bind(member.id),
    db.prepare(`DELETE FROM updates WHERE author_id = ?`).bind(member.id),
    db.prepare(`DELETE FROM push_subs WHERE member_id = ?`).bind(member.id),
    db.prepare(`DELETE FROM members WHERE id = ?`).bind(member.id),
  ])
  return c.json({ ok: true })
})

app.post('/admin/remind', async (c) => {
  const me = c.get('me')
  requireAdmin(me)
  await setMeta(c.env.DB, 'origin', new URL(c.req.url).origin)
  return c.json(await remindGroup(c.env.DB, me.group_id))
})

app.all('*', (c) => c.json({ error: 'Not found.' }, 404))

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(ensureSchema(env.DB).then(() => remindAllGroups(env.DB)))
  },
}
