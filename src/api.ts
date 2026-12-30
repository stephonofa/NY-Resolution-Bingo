// Talks to the API. The personal link's token is kept on this device.

const TOKEN_KEY = 'bingo.token'

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

const SIGNED_OUT_KEY = 'bingo.signedOut'

export function setToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token)
      localStorage.removeItem(SIGNED_OUT_KEY)
    } else {
      localStorage.removeItem(TOKEN_KEY)
      // Remember the choice, so a Home Screen app does not sign straight back in.
      localStorage.setItem(SIGNED_OUT_KEY, '1')
    }
  } catch {
    /* private browsing: the link itself still works */
  }
}

/** True after "Sign out on this device", until someone signs in again. */
export function signedOutOnPurpose(): boolean {
  try {
    return localStorage.getItem(SIGNED_OUT_KEY) === '1'
  } catch {
    return false
  }
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function api<T = any>(method: string, path: string, body?: unknown, token = getToken()): Promise<T> {
  let res: Response
  try {
    res = await fetch('/api' + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError(0, 'No connection. Check your signal and try again.')
  }
  let data: any = null
  try {
    data = await res.json()
  } catch {
    /* not JSON */
  }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `The server answered ${res.status}.`)
  return data as T
}

export const personalLink = (token: string) => `${location.origin}/#/k/${token}`
export const inviteLink = (code: string) => `${location.origin}/#/join/${code}`

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=')
  const raw = atob(b64)
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export const pushSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

/** Turns on reminder notifications for this device. Throws with a readable reason. */
export async function enablePush(): Promise<void> {
  if (!pushSupported()) {
    throw new Error(
      'This browser cannot show notifications here. On an iPhone, add this page to your Home Screen first, then open it from there.',
    )
  }
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Notifications are blocked for this site in your browser settings.')
  const registration = await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready
  const { key } = await api<{ key: string }>('GET', '/push/key')
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }))
  await api('POST', '/push/subscribe', { endpoint: subscription.endpoint })
}

export async function disablePush(): Promise<void> {
  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()
  if (!subscription) return
  await api('POST', '/push/unsubscribe', { endpoint: subscription.endpoint })
  await subscription.unsubscribe()
}

export async function pushEnabled(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false
  const registration = await navigator.serviceWorker.getRegistration()
  return !!(await registration?.pushManager.getSubscription())
}
