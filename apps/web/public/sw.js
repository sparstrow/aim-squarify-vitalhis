// Service worker for phone alerts: Team chat, and a person's own notifications.
// Intentionally has no fetch handler and does no caching: app pages hold health information.
// Notifications never include message text, sender names, or any other PHI.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The words for each kind of news. The server only says which. */
const NEWS = {
  sessions: 'Your schedule changed',
  time_off: 'News about your time off',
  hours: 'News about your weekly hours',
};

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
  let about = null;
  try {
    const payload = event.data ? event.data.json() : null;
    if (payload && typeof payload === 'object') {
      chatId = validChatId(payload.chatId);
      if (typeof payload.about === 'string' && Object.keys(NEWS).includes(payload.about)) about = payload.about;
    }
  } catch {
    chatId = null;
  }

  event.waitUntil(
    self.registration.showNotification('VitalHIS', {
      body: about ? NEWS[about] : 'New message in VitalHIS',
      tag: about ?? 'chat',
      renotify: true,
      icon: '/icons/icon-192.png',
      data: about ? { about } : chatId ? { chatId } : {},
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const chatId = validChatId(data.chatId);
  const news = !!data.about;
  const path = news ? '/notifications' : '/chat';
  const url = news ? '/notifications?tab=mine' : chatId ? '/chat?chat=' + chatId : '/chat';

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing =
        windows.find((client) => {
          try {
            return new URL(client.url).pathname === path;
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
        existing.postMessage(news ? { type: 'open-notifications' } : chatId ? { type: 'open-chat', chatId } : { type: 'open-chat' });
        return;
      }

      await self.clients.openWindow(url);
    })(),
  );
});
