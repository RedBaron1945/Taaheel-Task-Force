/**
 * Service Worker for Platform «مرحلة التأهيل»
 * Provides instant 0ms offline caching + Android & iOS PWA Push Notifications.
 */

const CACHE_NAME = 'taheel-cache-v12';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/logo.png',
  '/whatsapp-share.png',
  '/favicon.ico',
  '/favicon-16x16.png',
  '/favicon-32x32.png',
  '/apple-touch-icon.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png'
];

// Install: Precache shell and core assets
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    })
  );
});

// Activate: Clean up any old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Fetch: Strategy depending on request type
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // 1. Bypass Firebase, Google APIs, and external non-static requests
  if (
    url.hostname.includes('firestore.googleapis.com') ||
    url.hostname.includes('firebaseio.com') ||
    url.hostname.includes('identitytoolkit.googleapis.com') ||
    url.hostname.includes('securetoken.googleapis.com') ||
    url.pathname.startsWith('/api/') ||
    event.request.method !== 'GET'
  ) {
    return;
  }

  // 2. Navigation / HTML requests: Stale-While-Revalidate for instant loading
  if (event.request.mode === 'navigate') {
    event.respondWith(
      caches.match('/index.html').then((cachedResponse) => {
        const fetchPromise = fetch(event.request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const responseClone = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', responseClone));
            }
            return networkResponse;
          })
          .catch(() => cachedResponse);

        return cachedResponse || fetchPromise;
      })
    );
    return;
  }

  // 2b. Application scripts & modules: Network-First to ensure zero-stale authentication/data logic
  if (url.pathname.endsWith('.js') || url.pathname.includes('/js/') || url.pathname.includes('/@vite/')) {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return networkResponse;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  // 3. Static Assets (Images, Icons, Fonts): Cache-First with Network fallback
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.ico') ||
    url.pathname.endsWith('.woff2')
  ) {
    event.respondWith(
      caches.match(event.request).then((cachedResponse) => {
        if (cachedResponse) {
          fetch(event.request).then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const clone = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
            }
          }).catch(() => {});
          return cachedResponse;
        }

        return fetch(event.request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return networkResponse;
        });
      })
    );
  }
});

// ============================================================
// Web Push & FCM Background Notifications (Android & iOS 16.4+ PWA)
// Unified inside /sw.js to preserve offline caching and avoid dual-SW conflicts
// ============================================================
self.addEventListener('push', (event) => {
  let raw = {};
  let fallbackText = '';

  if (event.data) {
    try {
      raw = event.data.json() || {};
    } catch (_) {
      try {
        fallbackText = event.data.text() || '';
      } catch (_) {}
    }
  }

  // Extract from FCM data payload, FCM notification payload, or Legacy Web Push payload
  const fcmData = (raw && typeof raw.data === 'object' && raw.data) ? raw.data : {};
  const fcmNotif = (raw && typeof raw.notification === 'object' && raw.notification)
    ? raw.notification
    : ((raw && raw.webpush && typeof raw.webpush.notification === 'object' && raw.webpush.notification) ? raw.webpush.notification : {});

  const title = fcmData.title || fcmNotif.title || raw.title || 'مرحلة التأهيل';
  const body =
    fcmData.body ||
    fcmNotif.body ||
    raw.body ||
    fallbackText ||
    'لديك تنبيه جديد في منصة مرحلة التأهيل';
  const rawTargetUrl = fcmData.url || fcmNotif.click_action || raw.url || '/';
  let targetUrl = '/';
  try {
    const parsed = new URL(rawTargetUrl, self.location.origin);
    targetUrl = parsed.origin === self.location.origin ? (parsed.pathname + parsed.search + parsed.hash) : '/';
  } catch (_) {
    targetUrl = '/';
  }

  const notificationId = fcmData.id || raw.id || raw.messageId || null;
  const tag =
    fcmData.tag ||
    raw.tag ||
    (notificationId ? `taheel-${notificationId}` : `taheel-push-${Date.now()}`);

  event.waitUntil((async () => {
    // Check if an identical tag is already visible so we only vibrate on first display
    let alreadyVisibleInTray = false;
    if (notificationId && typeof self.registration.getNotifications === 'function') {
      try {
        const existing = await self.registration.getNotifications({ tag });
        if (existing && existing.length > 0) alreadyVisibleInTray = true;
      } catch (_) {}
    }

    // CRITICAL: ALWAYS call showNotification on every push event.
    // Returning from a push event without calling showNotification violates the browser's
    // userVisibleOnly:true requirement and causes iOS Safari & Android Chrome to throttle
    // or block background push notifications when the site/app is closed.
    // Passing the same `tag` natively updates the existing notification in-place without duplicates.
    try {
      await self.registration.showNotification(title, {
        body,
        icon: '/pwa-192x192.png',
        badge: '/favicon-32x32.png',
        dir: 'rtl',
        lang: 'ar',
        tag,
        renotify: !alreadyVisibleInTray,
        silent: alreadyVisibleInTray,
        vibrate: alreadyVisibleInTray ? undefined : [160, 80, 160],
        data: {
          url: targetUrl,
          notificationId
        }
      });
    } catch (_) {
      await self.registration.showNotification(title, {
        body,
        icon: '/pwa-192x192.png',
        tag,
        data: {
          url: targetUrl,
          notificationId
        }
      });
    }

    // Inform any open clients so they update the ⋮ badge & inbox and mark OS-shown (no duplicate popup)
    try {
      const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windowClients) {
        client.postMessage({
          type: 'FCM_PUSH_DISPLAYED',
          payload: {
            id: notificationId,
            title,
            body,
            url: targetUrl,
            tag,
            type: fcmData.type || raw.type || 'custom'
          }
        });
      }
    } catch (_) {}
  })());
});

// Handle notification click: focus existing window or open data.url cleanly
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = event.notification.data || {};
  const rawUrl = notifData.url || '/';
  let targetFullUrl = self.location.origin + '/';
  try {
    const resolved = new URL(rawUrl, self.location.origin);
    if (resolved.origin === self.location.origin) {
      targetFullUrl = resolved.href;
    }
  } catch (_) {}

  event.waitUntil((async () => {
    const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clientList) {
      if ('focus' in client) {
        await client.focus();
        if (notifData.notificationId) {
          client.postMessage({ type: 'MARK_NOTIF_SHOWN', id: notifData.notificationId });
        }
        if (targetFullUrl && client.url !== targetFullUrl && 'navigate' in client) {
          await client.navigate(targetFullUrl).catch(() => {});
        }
        return;
      }
    }
    if (self.clients.openWindow) {
      await self.clients.openWindow(targetFullUrl);
    }
  })());
});

// Handle direct notification triggers from active pages
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SHOW_NOTIFICATION') {
    const p = event.data.payload || {};
    event.waitUntil(
      self.registration.showNotification(p.title || 'مرحلة التأهيل', {
        body: p.body || '',
        icon: '/pwa-192x192.png',
        badge: '/favicon-32x32.png',
        dir: 'rtl',
        lang: 'ar',
        tag: p.tag || ('taheel-' + Date.now()),
        renotify: true,
        vibrate: [140, 60, 140],
        data: { url: p.url || '/' }
      })
    );
  }
});
