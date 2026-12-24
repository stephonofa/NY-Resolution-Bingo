// Service worker: shows the weekly check-in notification.
// Reminders arrive with no content, so the wording lives here.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  event.waitUntil(
    self.registration.showNotification('Resolution Bingo', {
      body: 'Something on your card is waiting for you. Tap to check in.',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: 'check-in',
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const w of windows) if ('focus' in w) return w.focus()
      return self.clients.openWindow('/')
    }),
  )
})
