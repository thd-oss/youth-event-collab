/* Service Worker for Youth Event TF Collaboration PWA (Web Push + Deep-link) */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: '청년부 행사 TF 알림',
    body: '새로운 알림이 도착했습니다.',
    url: './?tab=notifications',
    tag: 'youth-event-collab',
    eventId: undefined,
    taskId: undefined,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text();
    }
  }

  const iconUrl = new URL('./icon-192.png', self.registration.scope).href;

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: iconUrl,
      badge: iconUrl,
      tag: payload.tag || 'youth-event-collab',
      renotify: true,
      timestamp: Date.now(),
      data: {
        url: payload.url || './?tab=notifications',
        eventId: payload.eventId,
        taskId: payload.taskId,
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const rawUrl = data.url || './?tab=notifications';
  const targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if (
            client.url &&
            client.url.startsWith(self.location.origin) &&
            'focus' in client
          ) {
            client.postMessage({
              type: 'PUSH_NAVIGATE',
              url: targetUrl,
              eventId: data.eventId,
              taskId: data.taskId,
            });
            return client.focus();
          }
        }
        return self.clients.openWindow(targetUrl);
      })
  );
});
