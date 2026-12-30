// Reading links that are pasted in, and making the iPhone Home Screen app
// open already signed in.

export type PastedLink = { kind: 'personal'; token: string } | { kind: 'invite'; code: string } | null

/** Works out what a pasted personal link or invite link is. Accepts the whole link or just its last part. */
export function parseLink(text: string): PastedLink {
  const t = text.trim()
  const personal = t.match(/#\/?(?:k|home)\/([a-z0-9]{20,64})\b/i)
  if (personal) return { kind: 'personal', token: personal[1].toLowerCase() }
  const invite = t.match(/#\/?join\/([a-z0-9]{6,16})\b/i)
  if (invite) return { kind: 'invite', code: invite[1].toLowerCase() }
  if (/^[a-z0-9]{32}$/i.test(t)) return { kind: 'personal', token: t.toLowerCase() }
  if (/^[a-z0-9]{8}$/i.test(t)) return { kind: 'invite', code: t.toLowerCase() }
  return null
}

export const isIos = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/** True when running from a Home Screen icon rather than in a browser tab. */
export const isInstalledApp = () =>
  (navigator as { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches

/**
 * On an iPhone, an app added to the Home Screen keeps its own storage, so it
 * does not know who is signed in to the browser, and links from messages never
 * open in it. To carry the sign-in across, the page tells Safari that the
 * Home Screen app should start at an address that includes this person's
 * token. Safari reads that when "Add to Home Screen" is tapped.
 *
 * Android shares storage between the browser and the installed app, so it
 * keeps the plain manifest.
 */
export function setInstallStart(token: string | null): void {
  if (!isIos() || isInstalledApp()) return
  const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')
  if (!link) return
  if (!token) {
    link.href = '/manifest.webmanifest'
    return
  }
  const origin = location.origin
  const manifest = {
    name: 'Resolution Bingo',
    short_name: 'Bingo',
    start_url: `${origin}/#/home/${token}`,
    scope: `${origin}/`,
    display: 'standalone',
    background_color: '#2f1e13',
    theme_color: '#22140b',
    icons: [
      { src: `${origin}/icon-192.png`, sizes: '192x192', type: 'image/png' },
      { src: `${origin}/icon-512.png`, sizes: '512x512', type: 'image/png' },
    ],
  }
  link.href = 'data:application/manifest+json;charset=utf-8,' + encodeURIComponent(JSON.stringify(manifest))
}
