import { sendNotification } from 'web-push';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';

/**
 * Phone and browser alerts for Team chat (web push). An alert holds a chat's id and nothing else: the
 * device always shows the same words, "New message in VitalHIS" (apps/web/public/sw.js).
 */
export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}
export interface PushSender {
  publicKey: string;
  /** 'gone' = that device turned alerts off or no longer exists. */
  send(target: PushTarget, payload: string): Promise<'sent' | 'gone' | 'failed'>;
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
    async send(t, payload) {
      try {
        await sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, payload, {
          vapidDetails: { subject: keys.contact, publicKey: keys.publicKey, privateKey: keys.privateKey },
          TTL: DAY_SECONDS,
          urgency: 'high',
          // A phone that was off gets one alert, not one per message.
          topic: 'chat',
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
 * people who muted the chat unless it mentions them. Returns how many alerts went out.
 */
export async function sendChatAlerts(db: Db, push: PushSender, messageId: string): Promise<number> {
  const { rows } = await db.query<PushTarget & { id: string; chat_id: string }>(
    `SELECT p.id, p.endpoint, p.p256dh, p.auth, m.chat_id
       FROM chat_messages m
       JOIN chat_members cm ON cm.chat_id = m.chat_id AND cm.left_at IS NULL AND cm.user_id <> m.author_user_id AND cm.last_read_seq < m.seq
       JOIN users u ON u.id = cm.user_id AND u.is_active AND u.deleted_at IS NULL
       JOIN push_subscriptions p ON p.user_id = u.id
      WHERE m.id = $1 AND m.deleted_at IS NULL
        AND (NOT cm.muted OR EXISTS (SELECT 1 FROM chat_mentions x WHERE x.message_id = m.id AND x.user_id = u.id))
        AND (u.role = 'owner' OR EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role = u.role AND rp.permission = 'chat.use'))`,
    [messageId],
  );
  let sent = 0;
  await Promise.all(
    rows.map(async (r) => {
      const result = await push.send(r, JSON.stringify({ chatId: r.chat_id }));
      if (result === 'sent') sent++;
      if (result === 'gone') await db.query('DELETE FROM push_subscriptions WHERE id = $1', [r.id]);
    }),
  );
  return sent;
}
