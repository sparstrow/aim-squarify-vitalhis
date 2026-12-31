import { sendNotification } from 'web-push';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';

/**
 * Phone and browser alerts (web push). An alert holds a chat's id, or which kind of news it is, and
 * nothing else: the words a device shows are fixed in apps/web/public/sw.js.
 */
export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}
export interface PushSender {
  publicKey: string;
  /** 'gone' = that device turned alerts off or no longer exists. */
  send(target: PushTarget, payload: string, topic?: string): Promise<'sent' | 'gone' | 'failed'>;
}

/** The browser makers' push services. The server posts to the address a browser gives it, so only to these. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];
export const isPushService = (endpoint: string): boolean => {
  const url = new URL(endpoint);
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && PUSH_HOSTS.some((h) => h.test(url.hostname));
};

const DAY_SECONDS = 86_400;
const TIMEOUT_MS = 10_000;

export function createPushSender(config: Config): PushSender | null {
  const keys = config.push;
  if (!keys) return null;
  return {
    publicKey: keys.publicKey,
    async send(t, payload, topic = 'chat') {
      try {
        await sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, payload, {
          vapidDetails: { subject: keys.contact, publicKey: keys.publicKey, privateKey: keys.privateKey },
          TTL: DAY_SECONDS,
          urgency: 'high',
          // A phone that was off gets one alert of each kind, not one per message.
          topic,
          timeout: TIMEOUT_MS,
        });
        return 'sent';
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        return status === 404 || status === 410 ? 'gone' : 'failed';
      }
    },
  };
}

/**
 * Alert the devices of everyone in the chat who still hasn't read this message: not its author, and not
 * people who muted the chat unless it mentions them, or who turned chat alerts off. Returns how many alerts went out.
 */
export async function sendChatAlerts(db: Db, push: PushSender, messageId: string): Promise<number> {
  const { rows } = await db.query<PushTarget & { id: string; chat_id: string }>(
    `SELECT p.id, p.endpoint, p.p256dh, p.auth, m.chat_id
       FROM chat_messages m
       JOIN chat_members cm ON cm.chat_id = m.chat_id AND cm.left_at IS NULL AND cm.user_id <> m.author_user_id AND cm.last_read_seq < m.seq
       JOIN users u ON u.id = cm.user_id AND u.is_active AND u.deleted_at IS NULL
       JOIN push_subscriptions p ON p.user_id = u.id
       LEFT JOIN user_notification_settings ns ON ns.user_id = u.id
      WHERE m.id = $1 AND m.deleted_at IS NULL
        AND coalesce(ns.levels->>'chat', 'phone') = 'phone'
        AND (NOT cm.muted OR EXISTS (SELECT 1 FROM chat_mentions x WHERE x.message_id = m.id AND x.user_id = u.id))
        AND (u.role = 'owner' OR EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role = u.role AND rp.permission = 'chat.use'))`,
    [messageId],
  );
  return sendTo(db, push, rows.map((r) => ({ ...r, payload: { chatId: r.chat_id }, topic: 'chat' })));
}

/** Phone alerts wait this long, so someone already reading the chat isn't alerted. */
const CHAT_ALERT_DELAY_MS = 8_000;

/** Alerts for new messages, each a few seconds after it was sent. */
export function createChatAlerts(db: Db, push: PushSender | null, warn: (message: string) => void) {
  const timers = new Set<NodeJS.Timeout>();
  return {
    later(messageId: string) {
      if (!push) return;
      const t = setTimeout(() => {
        timers.delete(t);
        sendChatAlerts(db, push, messageId).catch(() => warn('chat alerts not sent'));
      }, CHAT_ALERT_DELAY_MS);
      t.unref();
      timers.add(t);
    },
    stop() {
      for (const t of timers) clearTimeout(t);
    },
  };
}

/** Send one alert to each of these devices, forgetting the ones that are gone. Returns how many went out. */
export async function sendTo(db: Db, push: PushSender, devices: (PushTarget & { id: string; payload: object; topic: string })[]): Promise<number> {
  let sent = 0;
  await Promise.all(
    devices.map(async ({ id, payload, topic, ...target }) => {
      const result = await push.send(target, JSON.stringify(payload), topic);
      if (result === 'sent') sent++;
      if (result === 'gone') await db.query('DELETE FROM push_subscriptions WHERE id = $1', [id]);
    }),
  );
  return sent;
}
