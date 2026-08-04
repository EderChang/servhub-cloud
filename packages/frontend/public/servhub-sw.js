self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: 'ServHub 新消息', message: event.data ? event.data.text() : '' };
  }
  const data = payload.data || {};
  const route = typeof data.route === 'string' ? data.route : '/notifications';
  event.waitUntil(self.registration.showNotification(payload.title || 'ServHub 新消息', {
    body: payload.message || '你有一条新的待处理消息',
    tag: `${payload.type || 'notification'}:${route}`,
    renotify: true,
    requireInteraction: ['ticket_reminder', 'help_request'].includes(payload.type),
    data: { route },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const route = event.notification.data?.route || '/notifications';
  const targetUrl = new URL(route, self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('navigate' in client) await client.navigate(targetUrl);
      if ('focus' in client) return client.focus();
    }
    return self.clients.openWindow(targetUrl);
  })());
});
