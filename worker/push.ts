import type { D1Database } from '@cloudflare/workers-types'
import { getMeta, setMeta } from './schema.ts'

// Web push without a paid service. Reminders are sent with no payload, which
// needs only a signed "VAPID" token and no message encryption; the service
// worker in public/sw.js shows a fixed "time to check in" notification.
// The signing key pair is generated on first use and kept in the database, so
// there is nothing to configure.

interface VapidKeys {
  publicKey: string // base64url, uncompressed P-256 point
  privateJwk: JsonWebKey
}

const PUSH_HOSTS = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
  'notify.windows.com',
]

export function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 1000) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && PUSH_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith('.' + h))
  } catch {
    return false
  }
}

export function base64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let s = ''
  for (const b of arr) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function generateVapidKeys(): Promise<VapidKeys> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair
  const raw = (await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer
  const privateJwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey
  return { publicKey: base64url(raw), privateJwk }
}

export async function getVapidKeys(db: D1Database): Promise<VapidKeys> {
  const stored = await getMeta(db, 'vapid')
  if (stored) return JSON.parse(stored) as VapidKeys
  const keys = await generateVapidKeys()
  await setMeta(db, 'vapid', JSON.stringify(keys))
  return keys
}

/** A short-lived signed token that tells the push service who is sending. */
export async function vapidToken(keys: VapidKeys, endpoint: string, subject: string, nowSeconds: number): Promise<string> {
  const enc = new TextEncoder()
  const header = base64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const claims = base64url(
    enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSeconds + 12 * 3600, sub: subject })),
  )
  const key = await crypto.subtle.importKey('jwk', keys.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
  ])
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`))
  return `${header}.${claims}.${base64url(signature)}`
}

/** Sends one empty push. Returns 'gone' when the subscription should be deleted. */
export async function sendPush(keys: VapidKeys, endpoint: string, subject: string): Promise<'sent' | 'gone' | 'failed'> {
  try {
    const token = await vapidToken(keys, endpoint, subject, Math.floor(Date.now() / 1000))
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        TTL: '86400',
        Urgency: 'normal',
        Authorization: `vapid t=${token}, k=${keys.publicKey}`,
        'Content-Length': '0',
      },
    })
    if (res.status === 404 || res.status === 410) return 'gone'
    return res.ok ? 'sent' : 'failed'
  } catch {
    return 'failed'
  }
}
