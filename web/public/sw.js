// Shows notifications while slicer is closed. It keeps no files: slicer needs its server anyway, and
// an old copy of the page would only cause trouble.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  const { title, body, path, id } = event.data.json();
  const icons = { icon: '/icon-192.png', badge: '/badge-96.png' };
  event.waitUntil(
    self.registration.showNotification(title, { body, tag: id, data: { path }, ...icons }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification.data.path));
});

/** Uses the open slicer when there is one, so that nobody ends up with many. */
async function open(path) {
  const pages = await self.clients.matchAll({ type: 'window' });
  // Someone may be answering an agent there.
  const page = pages.find(({ url }) => new URL(url).pathname !== '/connect');
  if (!page) return self.clients.openWindow(path);
  page.postMessage({ open: path });
  return page.focus();
}
