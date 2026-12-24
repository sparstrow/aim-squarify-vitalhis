// Service worker for Team chat phone alerts.
// Intentionally has no fetch handler and does no caching: app pages hold health information.
// Notifications never include message text, sender names, or any other PHI.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validChatId(value) {
  return typeof value === 'string' && UUID_RE.test(value) ? value : null;
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let chatId = null;
  try {
    const payload = event.data ? event.data.json() : null;
    if (payload && typeof payload === 'object') {
      chatId = validChatId(payload.chatId);
    }
  } catch {
    chatId = null;
  }

  event.waitUntil(
    self.registration.showNotification('VitalHIS', {
      body: 'New message in VitalHIS',
      tag: 'chat',
      renotify: true,
      icon: '/icons/icon-192.png',
      data: chatId ? { chatId } : {},
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const chatId = validChatId(event.notification.data && event.notification.data.chatId);
  const url = chatId ? '/chat?chat=' + chatId : '/chat';

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing =
        windows.find((client) => {
          try {
            return new URL(client.url).pathname === '/chat';
          } catch {
            return false;
          }
        }) ||
        windows.find((client) => client.visibilityState === 'visible') ||
        windows[0];

      if (existing) {
        if ('focus' in existing) {
          try {
            await existing.focus();
          } catch {
            // Still post the message if the browser blocks focusing.
          }
        }
        existing.postMessage(chatId ? { type: 'open-chat', chatId } : { type: 'open-chat' });
        return;
      }

      await self.clients.openWindow(url);
    })(),
  );
});
