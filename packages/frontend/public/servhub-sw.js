self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: 'ServHub 新消息', message: event.data ? event.data.text() : '' };
  }
  const data = payload.data || {};
  const route = typeof data.route === 'string' && data.route ? data.route : '/notifications';
  event.waitUntil(self.registration.showNotification(payload.title || 'ServHub 新消息', {
    body: payload.message || '你有一条新的待处理消息',
    tag: `${payload.type || 'notification'}:${route}`,
    renotify: true,
    requireInteraction: ['ticket_reminder', 'help_request'].includes(payload.type),
    data: { route },
  }));
});

// 站内路由（如 /tickets/123）以 Service Worker 注册作用域为基准解析，
// 兼容应用部署在子路径（作用域为 /servhub-cloud/）的场景。
function resolveRoute(route) {
  const path = typeof route === 'string' && route ? route : '/notifications';
  return new URL(path.replace(/^\/+/, ''), self.registration.scope).href;
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const route = event.notification.data?.route || '/notifications';
  const targetUrl = resolveRoute(route);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('navigate' in client) await client.navigate(targetUrl);
      if ('focus' in client) return client.focus();
    }
    return self.clients.openWindow(targetUrl);
  })());
});
