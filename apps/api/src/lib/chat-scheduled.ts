import type { ChatPerson, ChatRecordRef, ChatScheduled } from '@vitalhis/shared';
import { writeAudit } from '../audit/audit.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { chatUserSql, postMessage, recordKey, resolveRecords, type Viewer } from './chat.ts';
import { notifyChat } from './chat-live.ts';
import { createChatAlerts, type PushSender } from './push.ts';

/** Chat messages written now and sent later: what waits, and the round that sends what's due. */

const EVERY_MS = 10_000;
/** The most one round sends; the rest go in the next. */
const BATCH = 100;

/** Still waiting to be sent. */
export const waitingSql = (alias: string) => `${alias}.sent_at IS NULL AND ${alias}.not_sent_at IS NULL AND ${alias}.deleted_at IS NULL`;

/** What this person has waiting in a chat, next one first. */
export async function loadScheduled(q: DbClient, viewer: Viewer, chatId: string, visibleFrom: string, workspaceIds: readonly string[], id: string | null = null): Promise<ChatScheduled[]> {
  const { rows } = await q.query<{
    id: string; body: string; send_at: Date; records: ChatRecordRef[] | null; mentions: ChatPerson[] | null;
    reply_id: string | null; reply_seq: string | null; reply_body: string | null; reply_author_id: string | null; reply_author_name: string | null; reply_deleted: boolean; reply_records: ChatRecordRef[] | null;
  }>(
    `SELECT s.id, s.body, s.send_at,
            (SELECT json_agg(json_build_object('type', r.entity_type, 'id', r.entity_id) ORDER BY r.position) FROM chat_scheduled_records r WHERE r.scheduled_id = s.id) AS records,
            (SELECT json_agg(json_build_object('id', u.id, 'name', u.name)) FROM users u WHERE u.id = ANY(s.mention_user_ids)) AS mentions,
            p.id AS reply_id, p.seq AS reply_seq, p.body AS reply_body, a.id AS reply_author_id, a.name AS reply_author_name, p.deleted_at IS NOT NULL AS reply_deleted,
            (SELECT json_agg(json_build_object('type', r.entity_type, 'id', r.entity_id) ORDER BY r.position) FROM chat_message_records r WHERE r.message_id = p.id) AS reply_records
       FROM chat_scheduled_messages s
       LEFT JOIN chat_messages p ON p.id = s.reply_to_id AND p.seq > $3
       LEFT JOIN users a ON a.id = p.author_user_id
      WHERE s.chat_id = $1 AND s.author_user_id = $2 AND ${waitingSql('s')} AND ($4::uuid IS NULL OR s.id = $4)
      ORDER BY s.send_at, s.created_at, s.id`,
    [chatId, viewer.id, visibleFrom, id],
  );
  const found = await resolveRecords(q, viewer, rows.flatMap((r) => [...(r.records ?? []), ...(r.reply_deleted ? [] : (r.reply_records ?? []))]), workspaceIds);
  const cards = (list: ChatRecordRef[] | null) => (list ?? []).map((r) => found.get(recordKey(r))!);
  return rows.map((r) => ({
    id: r.id,
    chatId,
    body: r.body,
    sendAt: r.send_at.toISOString(),
    records: cards(r.records),
    mentions: r.mentions ?? [],
    replyTo: r.reply_id
      ? {
          id: r.reply_id,
          seq: Number(r.reply_seq),
          author: { id: r.reply_author_id!, name: r.reply_author_name! },
          body: r.reply_deleted ? '' : r.reply_body!,
          records: r.reply_deleted ? [] : cards(r.reply_records),
          deleted: r.reply_deleted,
        }
      : null,
  }));
}

/**
 * Send what's due, late ones too (the server was down). Each in its own transaction, so one that fails is tried
 * again next round without holding up the others, and several servers never send the same one twice. What it
 * shares was checked when it was scheduled; each reader still sees only what their own role allows.
 * Returns the ids of the messages sent.
 */
export async function sendDueMessages(db: Db, warn: (message: string) => void = () => {}): Promise<string[]> {
  const { rows: due } = await db.query<{ id: string }>(`SELECT s.id FROM chat_scheduled_messages s WHERE s.send_at <= now() AND ${waitingSql('s')} ORDER BY s.send_at, s.created_at, s.id LIMIT ${BATCH}`);
  const sent: string[] = [];
  for (const { id } of due) {
    try {
      const messageId = await withTransaction(db, (tx) => sendOne(tx, id));
      if (messageId) sent.push(messageId);
    } catch {
      warn('chat: a scheduled message wasn’t sent, trying again');
    }
  }
  return sent;
}

async function sendOne(tx: DbClient, id: string): Promise<string | null> {
  const { rows } = await tx.query<{ chat_id: string; author_user_id: string; body: string; mention_user_ids: string[]; reply_to_id: string | null }>(
    `SELECT s.chat_id, s.author_user_id, s.body, s.mention_user_ids, s.reply_to_id FROM chat_scheduled_messages s WHERE s.id = $1 AND s.send_at <= now() AND ${waitingSql('s')} FOR UPDATE SKIP LOCKED`,
    [id],
  );
  const s = rows[0];
  if (!s) return null;
  // Locked like any other send, so someone being taken out at this moment is seen as out.
  await tx.query('SELECT 1 FROM chats WHERE id = $1 FOR UPDATE', [s.chat_id]);
  const { rowCount: allowed } = await tx.query(
    `SELECT 1 FROM chat_members cm JOIN chats c ON c.id = cm.chat_id AND c.deleted_at IS NULL JOIN users u ON u.id = cm.user_id
      WHERE cm.chat_id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL AND ${chatUserSql('u')}`,
    [s.chat_id, s.author_user_id],
  );
  const audit = { actorUserId: s.author_user_id, entityType: 'chat', entityId: s.chat_id };
  if (!allowed) {
    await tx.query('UPDATE chat_scheduled_messages SET not_sent_at = now() WHERE id = $1', [id]);
    await writeAudit(tx, { ...audit, action: 'chat.scheduled_not_sent', outcome: 'failure', metadata: { scheduledId: id } });
    return null;
  }
  const { rows: records } = await tx.query<ChatRecordRef>('SELECT entity_type AS type, entity_id AS id FROM chat_scheduled_records WHERE scheduled_id = $1 ORDER BY position', [id]);
  const messageId = await postMessage(tx, { chatId: s.chat_id, authorId: s.author_user_id, body: s.body, records, mentions: s.mention_user_ids, replyToId: s.reply_to_id, clientKey: id });
  await tx.query('UPDATE chat_scheduled_messages SET sent_at = now(), message_id = $2 WHERE id = $1', [id, messageId]);
  await notifyChat(tx, { type: 'scheduled', chatId: s.chat_id, userId: s.author_user_id });
  await writeAudit(tx, {
    ...audit,
    action: 'chat.message_sent',
    outcome: 'success',
    metadata: { messageId, records, mentions: s.mention_user_ids.length, scheduledId: id, ...(s.reply_to_id ? { replyTo: s.reply_to_id } : {}) },
  });
  return messageId;
}

/** Send what's due every few seconds. Returns how to stop. */
export function startScheduledMessages({ db, push, warn }: { db: Db; push: PushSender | null; warn: (message: string) => void }): () => Promise<void> {
  const alerts = createChatAlerts(db, push, warn);
  let running: Promise<void> | null = null;
  const run = async () => {
    try {
      for (const id of await sendDueMessages(db, warn)) alerts.later(id);
    } catch {
      warn('chat: scheduled messages not checked, trying again');
    }
  };
  const timer = setInterval(() => {
    running ??= run().finally(() => (running = null));
  }, EVERY_MS);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
    alerts.stop();
  };
}
