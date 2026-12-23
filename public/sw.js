/* Service Worker for Youth Event TF Collaboration PWA (Web Push + Deep-link + Immutable Assets Cache) */

const CACHE_NAME = 'youth-hub-assets-v4';
const ASSET_CACHE_PREFIX = 'youth-hub-assets-';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key.startsWith(ASSET_CACHE_PREFIX) && key !== CACHE_NAME
            )
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith('/assets/')) return;

  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok && response.type === 'basic') {
            cache.put(request, response.clone()).catch(() => undefined);
          }
          return response;
        });
      })
    )
  );
});

self.addEventListener('push', (event) => {
  let payload = {
    title: '빵빵한 청년부 알림',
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

  const iconUrl = new URL('./icon-192.png?v=2027', self.registration.scope).href;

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
