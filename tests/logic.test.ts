import { describe, expect, it } from 'vitest'
import { LINES, assignArrangers, completedLines, dateIn, isCalendarDate, lineName, longDate, momentum } from '../shared/logic.ts'
import { nudgesFor, type ReminderMember } from '../worker/reminders.ts'
import { base64url, generateVapidKeys, isPushEndpoint, vapidToken } from '../worker/push.ts'
import { parseLink } from '../src/links.ts'

// A small seeded random generator so the tests are repeatable.
function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
}

describe('bingo lines', () => {
  it('has 5 rows, 5 columns and 2 diagonals', () => {
    expect(LINES).toHaveLength(12)
    for (const line of LINES) expect(new Set(line).size).toBe(5)
    expect(LINES[0]).toEqual([0, 1, 2, 3, 4])
    expect(LINES[5]).toEqual([0, 5, 10, 15, 20])
    expect(LINES[10]).toEqual([0, 6, 12, 18, 24])
    expect(LINES[11]).toEqual([4, 8, 12, 16, 20])
  })

  it('finds completed lines', () => {
    const done = new Array(25).fill(false)
    expect(completedLines(done)).toEqual([])
    for (const p of [5, 6, 7, 8]) done[p] = true
    expect(completedLines(done)).toEqual([])
    done[9] = true
    expect(completedLines(done)).toEqual([1])
    for (const p of [2, 12, 17, 22]) done[p] = true
    expect(completedLines(done)).toEqual([1, 7])
    expect(completedLines(new Array(25).fill(true))).toHaveLength(12)
  })

  it('names lines', () => {
    expect(lineName(0)).toBe('row 1')
    expect(lineName(5)).toBe('column B')
    expect(lineName(9)).toBe('column O')
    expect(lineName(11)).toBe('a diagonal')
  })
})

describe('momentum', () => {
  it('is empty with no check-ins', () => expect(momentum([])).toBeNull())
  it('reads direction from recent check-ins', () => {
    expect(momentum(['on_track'])!.signal).toBe('green')
    expect(momentum(['slipping'])!.signal).toBe('red')
    expect(momentum(['stalled'])!.signal).toBe('yellow')
    expect(momentum(['on_track', 'slipping'])!.signal).toBe('yellow')
    // the newest check-in counts most
    expect(momentum(['slipping', 'on_track', 'on_track', 'on_track'])!.signal).toBe('yellow')
    expect(momentum(['slipping', 'slipping', 'on_track', 'on_track', 'on_track'])!.signal).toBe('yellow')
    expect(momentum(['slipping', 'slipping', 'slipping', 'on_track', 'on_track'])!.signal).toBe('red')
  })
  it('gets stronger with agreeing evidence', () => {
    const one = momentum(['on_track'])!.strength
    const three = momentum(['on_track', 'on_track', 'on_track'])!.strength
    expect(three).toBeGreaterThan(one)
    expect(three).toBe(1)
    expect(one).toBeGreaterThanOrEqual(0.35)
  })
})

describe('assigning arrangers', () => {
  it('needs two people', () => {
    expect(() => assignArrangers([1], [1], new Map())).toThrow()
  })

  it('first round: everyone arranges exactly one card, never their own', () => {
    for (let n = 2; n <= 12; n++) {
      for (let seed = 1; seed <= 50; seed++) {
        const ids = Array.from({ length: n }, (_, i) => i + 1)
        const result = assignArrangers(ids, ids, new Map(), seeded(seed * n))
        expect(result.size).toBe(n)
        for (const [owner, arranger] of result) expect(arranger).not.toBe(owner)
        expect(new Set(result.values()).size).toBe(n)
      }
    }
  })

  it('late joiners: never self, and load stays even', () => {
    const pool = [1, 2, 3, 4, 5, 6]
    const load = new Map([[1, 1], [2, 1], [3, 1], [4, 1]])
    for (let seed = 1; seed <= 50; seed++) {
      const result = assignArrangers([5, 6], pool, load, seeded(seed))
      expect(result.get(5)).toBe(6)
      expect(result.get(6)).toBe(5)
    }
    // one late joiner: their card goes to someone else, they have nothing to arrange yet
    const single = assignArrangers([5], [1, 2, 3, 4, 5], load, seeded(7))
    expect(single.get(5)).not.toBe(5)
  })
})

describe('reminders', () => {
  const base: ReminderMember = { id: 1, name: 'A', submitted_at: null, arranger_id: null, card_locked_at: null, last_update_at: null }
  const now = new Date('2027-03-01T00:00:00Z')
  it('nudges for a missing list, a card to arrange and a quiet week', () => {
    const members: ReminderMember[] = [
      { ...base, id: 1 }, // no list yet
      { ...base, id: 2, submitted_at: 'x', arranger_id: 3 }, // waiting on 3
      { ...base, id: 3, submitted_at: 'x', arranger_id: 2, card_locked_at: '2027-01-02T00:00:00Z', last_update_at: '2027-02-01T00:00:00Z' },
      { ...base, id: 4, submitted_at: 'x', arranger_id: 2, card_locked_at: '2027-01-02T00:00:00Z', last_update_at: '2027-02-27T00:00:00Z' },
    ]
    const n = nudgesFor(members, now)
    expect(n.get(1)).toEqual(['list'])
    expect(n.get(3)).toEqual(['arrange', 'checkin'])
    expect(n.has(4)).toBe(false)
    expect(n.has(2)).toBe(false)
  })
  it('counts from when the card went live if there are no check-ins yet', () => {
    const fresh = [{ ...base, submitted_at: 'x', arranger_id: 9, card_locked_at: '2027-02-26T00:00:00Z' }]
    expect(nudgesFor(fresh, now).size).toBe(0)
    const old = [{ ...base, submitted_at: 'x', arranger_id: 9, card_locked_at: '2027-02-01T00:00:00Z' }]
    expect(nudgesFor(old, now).get(1)).toEqual(['checkin'])
  })
})

describe('push', () => {
  it('only accepts real push services', () => {
    expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true)
    expect(isPushEndpoint('https://web.push.apple.com/abc')).toBe(true)
    expect(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(true)
    expect(isPushEndpoint('https://wns2-by3p.notify.windows.com/w/?token=abc')).toBe(true)
    expect(isPushEndpoint('http://fcm.googleapis.com/x')).toBe(false)
    expect(isPushEndpoint('https://evil.example/fcm.googleapis.com')).toBe(false)
    expect(isPushEndpoint('https://notfcm.googleapis.com.evil.example/x')).toBe(false)
    expect(isPushEndpoint(42)).toBe(false)
  })

  it('signs a token the public key verifies', async () => {
    const keys = await generateVapidKeys()
    const token = await vapidToken(keys, 'https://fcm.googleapis.com/fcm/send/abc', 'https://bingo.example', 1_800_000_000)
    const [h, p, s] = token.split('.')
    const decode = (x: string) => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0))
    expect(JSON.parse(new TextDecoder().decode(decode(h)))).toEqual({ typ: 'JWT', alg: 'ES256' })
    const claims = JSON.parse(new TextDecoder().decode(decode(p)))
    expect(claims.aud).toBe('https://fcm.googleapis.com')
    expect(claims.sub).toBe('https://bingo.example')
    expect(claims.exp - 1_800_000_000).toBeLessThanOrEqual(24 * 3600)
    const raw = decode(keys.publicKey)
    expect(raw).toHaveLength(65)
    expect(raw[0]).toBe(4)
    expect(decode(s)).toHaveLength(64)
    const pub = await crypto.subtle.importKey('raw', raw, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, decode(s), new TextEncoder().encode(`${h}.${p}`))
    expect(ok).toBe(true)
    expect(base64url(new Uint8Array([251, 255]))).toBe('-_8')
  })
})

describe('pasted links', () => {
  const token = 'abcdefghjkmnpqrstuvwxyz234567892'
  it('reads a personal link, whole or in part', () => {
    expect(parseLink(`https://bingo.example.workers.dev/#/k/${token}`)).toEqual({ kind: 'personal', token })
    expect(parseLink(`  bingo.example/#/k/${token}\n`)).toEqual({ kind: 'personal', token })
    expect(parseLink(`https://bingo.example/#/home/${token}`)).toEqual({ kind: 'personal', token })
    expect(parseLink(token.toUpperCase())).toEqual({ kind: 'personal', token })
    expect(parseLink(`My link: https://bingo.example/#/k/${token} keep it safe`)).toEqual({ kind: 'personal', token })
  })
  it('reads an invite link or code', () => {
    expect(parseLink('https://bingo.example/#/join/9gjjbq7b')).toEqual({ kind: 'invite', code: '9gjjbq7b' })
    expect(parseLink('9GJJBQ7B')).toEqual({ kind: 'invite', code: '9gjjbq7b' })
  })
  it('rejects anything else', () => {
    expect(parseLink('')).toBeNull()
    expect(parseLink('https://bingo.example/')).toBeNull()
    expect(parseLink('hello there')).toBeNull()
    expect(parseLink('https://bingo.example/#/k/short')).toBeNull()
  })
})

describe('the date ongoing goals open', () => {
  it('accepts only real calendar dates', () => {
    expect(isCalendarDate('2027-12-31')).toBe(true)
    expect(isCalendarDate('2028-02-29')).toBe(true)
    for (const bad of ['2027-02-29', '2027-13-01', '2027-1-1', '31/12/2027', '', null, 20271231]) expect(isCalendarDate(bad)).toBe(false)
  })
  it('uses the day where the person is', () => {
    const now = new Date('2027-12-31T03:00:00Z') // still the 30th in Chicago
    expect(dateIn('America/Chicago', now)).toBe('2027-12-30')
    expect(dateIn('Asia/Tokyo', now)).toBe('2027-12-31')
    expect(dateIn(undefined, now)).toBe('2027-12-31')
    expect(dateIn('Not/AZone', now)).toBe('2027-12-31')
  })
  it('writes dates out', () => expect(longDate('2027-12-31')).toBe('December 31, 2027'))
})
