import {
  allowedTo,
  can,
  CARE_STATUS_LABELS,
  CHAT_PAGE_SIZE,
  CHAT_RECORD_PERMISSION,
  type CareStatus,
  type ChatEvent,
  type ChatMessage,
  type ChatMessages,
  type ChatMessagesQuery,
  type ChatPerson,
  type ChatRecord,
  type ChatRecordRef,
  type Permission,
  type Role,
} from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { effectivePermissions, rolePermissionsSql } from '../auth/permissions.ts';
import { ownSessionsSql } from '../auth/scope.ts';
import { loadNameRules } from './clinic-settings.ts';
import { HttpError } from './errors.ts';
import { rowStatus } from './session-status.ts';
import { notifyChat } from './chat-live.ts';

/** How long someone may change their own message, or delete it for everyone. Clinic policy: could become settings. */
export const CHAT_EDIT_MINUTES = 15;
export const CHAT_DELETE_MINUTES = 60;

export interface Viewer {
  id: string;
  permissions: readonly Permission[];
}

export const chatNotFound = () => new HttpError(404, 'not_found', 'This chat isn’t available. You may have left it.');
export const messageNotFound = () => new HttpError(404, 'not_found', 'This message is no longer available.');

/** SQL: an account that is on and whose role may use the chat. */
export const chatUserSql = (alias: string) =>
  `${alias}.is_active AND ${alias}.deleted_at IS NULL AND ${alias}.role <> 'assistant'
   AND (${alias}.role = 'owner' OR EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role = ${alias}.role AND rp.permission = 'chat.use'))`;

export interface ChatAccess {
  kind: 'direct' | 'group';
  name: string | null;
  /** False: an owner looking at a chat they aren't in. */
  isMember: boolean;
  isAdmin: boolean;
  muted: boolean;
  visibleFrom: string;
  lastRead: string;
}

/**
 * What this person may do in a chat. 404 (never "forbidden") when they aren't in it, so ids can't be probed.
 * `lock` (in a transaction that changes the chat) waits for other changes first, so someone taken out at the
 * same moment is seen as out.
 */
export async function chatAccess(q: DbClient, viewer: Viewer, chatId: string, need: 'read' | 'member' | 'admin' = 'member', lock = false): Promise<ChatAccess> {
  if (lock) await q.query('SELECT 1 FROM chats WHERE id = $1 FOR UPDATE', [chatId]);
  const { rows } = await q.query<{ kind: 'direct' | 'group'; name: string | null; member: boolean; is_admin: boolean; muted: boolean; visible_from_seq: string; last_read_seq: string }>(
    `SELECT c.kind, c.name, cm.user_id IS NOT NULL AS member, coalesce(cm.is_admin, false) AS is_admin, coalesce(cm.muted, false) AS muted,
            coalesce(cm.visible_from_seq, 0) AS visible_from_seq, coalesce(cm.last_read_seq, 0) AS last_read_seq
       FROM chats c LEFT JOIN chat_members cm ON cm.chat_id = c.id AND cm.user_id = $2 AND cm.left_at IS NULL
      WHERE c.id = $1 AND (c.deleted_at IS NULL OR cm.user_id IS NULL)`,
    [chatId, viewer.id],
  );
  const r = rows[0];
  if (!r || (!r.member && !(need === 'read' && can(viewer.permissions, 'chat.read_all')))) throw chatNotFound();
  if (need === 'admin' && !r.is_admin) throw new HttpError(403, 'admins_only', 'Only the group’s admins can do this.');
  return { kind: r.kind, name: r.name, isMember: r.member, isAdmin: r.is_admin, muted: r.muted, visibleFrom: r.visible_from_seq, lastRead: r.last_read_seq };
}

export const recordKey = (r: ChatRecordRef) => `${r.type}:${r.id}`;

/**
 * Shared records as one reader may see them. The card never widens access: anything they can't open in
 * the app (permission, own sessions only, gone) comes back as `none`, with no name in it.
 */
export async function resolveRecords(q: DbClient, viewer: Viewer, refs: readonly ChatRecordRef[], workspaceIds: readonly string[]): Promise<Map<string, ChatRecord>> {
  const out = new Map<string, ChatRecord>(refs.map((r) => [recordKey(r), { type: r.type, id: r.id, view: { access: 'none' } }]));
  const ids = (type: ChatRecordRef['type']) => (allowedTo(viewer.permissions, CHAT_RECORD_PERMISSION[type]) ? [...new Set(refs.filter((r) => r.type === type).map((r) => r.id))] : []);

  const sessions = ids('appointment');
  if (sessions.length) {
    const [{ rows }, rules] = await Promise.all([
      q.query<{
        id: string; project_name: string | null; start_at: Date; end_at: Date | null; task_name: string | null; user_name: string | null;
        location: string | null; room: string | null; session_status: string | null; free_cancellation: boolean; deleted: boolean;
      }>(
        `SELECT e.id, nullif(btrim(e.project_name), '') AS project_name, e.start_at, e.end_at, e.task_name, e.user_name, e.location, e.room, e.session_status, e.free_cancellation,
                e.deleted_in_source_at IS NOT NULL AS deleted
           FROM clockify_time_entries e
          WHERE e.id = ANY($1::uuid[]) AND e.workspace_id = ANY($2::text[]) AND ${ownSessionsSql(3, 'e')}`,
        [sessions, workspaceIds, can(viewer.permissions, 'appointments.read') ? null : viewer.id],
      ),
      loadNameRules(q),
    ]);
    for (const r of rows) {
      const status = rowStatus(r, rules, can(viewer.permissions, 'billing.status'));
      out.set(`appointment:${r.id}`, {
        type: 'appointment',
        id: r.id,
        view: {
          access: 'full',
          name: r.project_name ?? 'No client',
          detail: null,
          session: {
            startAt: r.start_at.toISOString(),
            endAt: r.end_at?.toISOString() ?? null,
            serviceName: r.task_name,
            staffName: r.user_name,
            location: r.location,
            room: r.room,
            status: status && { label: status.label, cancelled: status.kind === 'cancelled' },
            deleted: r.deleted,
          },
        },
      });
    }
  }
  const clients = ids('client');
  if (clients.length) {
    const { rows } = await q.query<{ id: string; name: string; care_status: CareStatus }>(
      `SELECT id, name, care_status FROM clients WHERE id = ANY($1::uuid[]) AND workspace_id = ANY($2::text[]) AND deleted_at IS NULL`,
      [clients, workspaceIds],
    );
    for (const r of rows) out.set(`client:${r.id}`, { type: 'client', id: r.id, view: { access: 'full', name: r.name, detail: CARE_STATUS_LABELS[r.care_status], session: null } });
  }
  const staff = ids('staff');
  if (staff.length) {
    const { rows } = await q.query<{ id: string; name: string; job_title: string | null }>(
      `SELECT id, coalesce(full_name, name) AS name, job_title FROM staff WHERE id = ANY($1::uuid[]) AND workspace_id = ANY($2::text[]) AND deleted_at IS NULL`,
      [staff, workspaceIds],
    );
    for (const r of rows) out.set(`staff:${r.id}`, { type: 'staff', id: r.id, view: { access: 'full', name: r.name, detail: r.job_title, session: null } });
  }
  return out;
}

/** Which of these people couldn't open every one of the records. */
export async function whoCantOpen(q: DbClient, userIds: readonly string[], refs: readonly ChatRecordRef[]): Promise<ChatPerson[]> {
  const sessions = refs.filter((r) => r.type === 'appointment').map((r) => r.id);
  const [people, own] = await Promise.all([
    q.query<{ id: string; name: string; role: Role; permissions: string[] }>(`SELECT u.id, u.name, u.role, ${rolePermissionsSql('u.role')} AS permissions FROM users u WHERE u.id = ANY($1::uuid[]) ORDER BY lower(u.name)`, [userIds]),
    q.query<{ user_id: string; id: string }>(
      `SELECT ls.user_id, e.id FROM clockify_time_entries e
         JOIN staff ls ON ls.workspace_id = e.workspace_id AND ls.clockify_user_id = e.clockify_user_id AND ls.deleted_at IS NULL AND ls.user_id = ANY($1::uuid[])
        WHERE e.id = ANY($2::uuid[])`,
      [userIds, sessions],
    ),
  ]);
  const owns = new Set(own.rows.map((r) => `${r.user_id}:${r.id}`));
  return people.rows
    .filter((u) => {
      const perms = effectivePermissions(u.role, u.permissions);
      return !refs.every((r) => allowedTo(perms, CHAT_RECORD_PERMISSION[r.type]) && (r.type !== 'appointment' || can(perms, 'appointments.read') || owns.has(`${u.id}:${r.id}`)));
    })
    .map((u) => ({ id: u.id, name: u.name }));
}

/** An event as stored: who it was about, as ids. */
export type StoredEvent = { type: ChatEvent['type']; userIds?: string[] };

export async function peopleById(q: DbClient, ids: Iterable<string>): Promise<Map<string, ChatPerson>> {
  const list = [...new Set(ids)];
  if (!list.length) return new Map();
  const { rows } = await q.query<ChatPerson>('SELECT id, name FROM users WHERE id = ANY($1::uuid[])', [list]);
  return new Map(rows.map((r) => [r.id, r]));
}

export function toEvent(e: StoredEvent | null, people: Map<string, ChatPerson>): ChatEvent | null {
  if (!e) return null;
  if (e.type === 'added' || e.type === 'removed') return { type: e.type, people: (e.userIds ?? []).flatMap((id) => people.get(id) ?? []) };
  return { type: e.type };
}

/** Adds a message or an event to a chat, and moves the chat up the list. */
export async function insertMessage(tx: DbClient, chatId: string, userId: string, body: string, more: { event?: StoredEvent; replyToId?: string | null; clientKey?: string; forwarded?: boolean }): Promise<string> {
  // Locks the chat first, so messages get their order one at a time and "read up to here" never skips one.
  await tx.query('UPDATE chats SET last_message_at = now() WHERE id = $1', [chatId]);
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO chat_messages (chat_id, author_user_id, body, event, reply_to_id, client_key, forwarded) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [chatId, userId, body, more.event ? JSON.stringify(more.event) : null, more.replyToId ?? null, more.clientKey ?? null, more.forwarded ?? false],
  );
  return rows[0]!.id;
}

/** People named in a message must be in the chat. */
export async function setMentions(tx: DbClient, chatId: string, messageId: string, userIds: readonly string[]) {
  await tx.query('DELETE FROM chat_mentions WHERE message_id = $1', [messageId]);
  if (!userIds.length) return;
  await tx.query(
    `INSERT INTO chat_mentions (message_id, user_id) SELECT $1, cm.user_id FROM chat_members cm WHERE cm.chat_id = $2 AND cm.left_at IS NULL AND cm.user_id = ANY($3::uuid[])`,
    [messageId, chatId, userIds],
  );
}

/** What someone wrote, with its cards and mentions, told to everyone in the chat. Access is checked before. */
export async function postMessage(
  tx: DbClient,
  m: { chatId: string; authorId: string; body: string; records: readonly ChatRecordRef[]; mentions: readonly string[]; replyToId: string | null; clientKey: string; forwarded?: boolean },
): Promise<string> {
  const id = await insertMessage(tx, m.chatId, m.authorId, m.body, m);
  for (const [i, r] of m.records.entries()) await tx.query('INSERT INTO chat_message_records (message_id, position, entity_type, entity_id) VALUES ($1, $2, $3, $4)', [id, i, r.type, r.id]);
  await setMentions(tx, m.chatId, id, m.mentions);
  await notifyChat(tx, { type: 'message', chatId: m.chatId, messageId: id, authorId: m.authorId, isNew: true });
  return id;
}

interface MessageRow {
  id: string;
  chat_id: string;
  seq: string;
  author_user_id: string;
  author_name: string;
  body: string;
  forwarded: boolean;
  event: StoredEvent | null;
  created_at: Date;
  edited_at: Date | null;
  deleted_at: Date | null;
  records: ChatRecordRef[] | null;
  mentions: ChatPerson[] | null;
  reactions: { emoji: string; id: string; name: string }[] | null;
  reply_id: string | null;
  reply_seq: string | null;
  reply_body: string | null;
  reply_author_id: string | null;
  reply_author_name: string | null;
  reply_deleted: boolean | null;
  reply_records: ChatRecordRef[] | null;
}

const recordsSql = (alias: string) =>
  `(SELECT json_agg(json_build_object('type', r.entity_type, 'id', r.entity_id) ORDER BY r.position) FROM chat_message_records r WHERE r.message_id = ${alias}.id)`;

const MESSAGE_SQL = `
  SELECT m.id, m.chat_id, m.seq, m.author_user_id, a.name AS author_name, m.body, m.forwarded, m.event, m.created_at, m.edited_at, m.deleted_at,
         ${recordsSql('m')} AS records,
         (SELECT json_agg(json_build_object('id', u.id, 'name', u.name)) FROM chat_mentions x JOIN users u ON u.id = x.user_id WHERE x.message_id = m.id) AS mentions,
         (SELECT json_agg(json_build_object('emoji', x.emoji, 'id', u.id, 'name', u.name) ORDER BY x.created_at) FROM chat_reactions x JOIN users u ON u.id = x.user_id WHERE x.message_id = m.id) AS reactions,
         p.id AS reply_id, p.seq AS reply_seq, p.body AS reply_body, pa.id AS reply_author_id, pa.name AS reply_author_name, p.deleted_at IS NOT NULL AS reply_deleted,
         ${recordsSql('p')} AS reply_records
    FROM chat_messages m
    JOIN users a ON a.id = m.author_user_id
    -- What was said before someone joined stays hidden from them, quoted or not.
    LEFT JOIN chat_messages p ON p.id = m.reply_to_id AND p.seq > $2
    LEFT JOIN users pa ON pa.id = p.author_user_id
   WHERE m.chat_id = $1 AND m.seq > $2`;

export async function loadMessages(q: DbClient, viewer: Viewer, chatId: string, access: Pick<ChatAccess, 'visibleFrom' | 'isMember'>, query: ChatMessagesQuery, workspaceIds: readonly string[]): Promise<ChatMessages> {
  const base = [chatId, access.visibleFrom];
  const page = CHAT_PAGE_SIZE;
  const older = async (before: number | null, limit: number) =>
    (await q.query<MessageRow>(`${MESSAGE_SQL} AND ($3::bigint IS NULL OR m.seq < $3) ORDER BY m.seq DESC LIMIT $4`, [...base, before, limit + 1])).rows;
  const newer = async (after: number, limit: number) => (await q.query<MessageRow>(`${MESSAGE_SQL} AND m.seq > $3 ORDER BY m.seq LIMIT $4`, [...base, after, limit + 1])).rows;

  let rows: MessageRow[];
  let hasOlder = false;
  let hasNewer = false;
  if (query.ids) {
    rows = (await q.query<MessageRow>(`${MESSAGE_SQL} AND m.id = ANY($3::uuid[]) ORDER BY m.seq`, [...base, query.ids])).rows;
  } else if (query.after !== undefined) {
    const next = await newer(query.after, page);
    hasOlder = true;
    hasNewer = next.length > page;
    rows = next.slice(0, page);
  } else if (query.around !== undefined) {
    const half = Math.floor(page / 2);
    const [prev, next] = await Promise.all([older(query.around + 1, half), newer(query.around, half)]);
    hasOlder = prev.length > half;
    hasNewer = next.length > half;
    rows = [...prev.slice(0, half).reverse(), ...next.slice(0, half)];
  } else {
    const prev = await older(query.before ?? null, page);
    hasOlder = prev.length > page;
    hasNewer = query.before !== undefined;
    rows = prev.slice(0, page).reverse();
  }

  const refs = rows.flatMap((r) => [...(r.deleted_at ? [] : (r.records ?? [])), ...(r.reply_deleted ? [] : (r.reply_records ?? []))]);
  const [records, people] = await Promise.all([resolveRecords(q, viewer, refs, workspaceIds), peopleById(q, rows.flatMap((r) => r.event?.userIds ?? []))]);
  const cards = (list: ChatRecordRef[] | null) => (list ?? []).map((r) => records.get(recordKey(r))!);
  const until = (r: MessageRow, minutes: number) => {
    if (!access.isMember || r.author_user_id !== viewer.id || r.event || r.deleted_at) return null;
    const end = r.created_at.getTime() + minutes * 60_000;
    return end > Date.now() ? new Date(end).toISOString() : null;
  };

  const messages = rows.map((r): ChatMessage => {
    const deleted = !!r.deleted_at;
    const reactions = new Map<string, ChatPerson[]>();
    if (!deleted) for (const x of r.reactions ?? []) reactions.set(x.emoji, [...(reactions.get(x.emoji) ?? []), { id: x.id, name: x.name }]);
    return {
      id: r.id,
      chatId: r.chat_id,
      seq: Number(r.seq),
      author: { id: r.author_user_id, name: r.author_name },
      body: deleted ? '' : r.body,
      event: toEvent(r.event, people),
      records: deleted ? [] : cards(r.records),
      forwarded: !deleted && r.forwarded,
      mentions: deleted ? [] : (r.mentions ?? []),
      reactions: [...reactions].map(([emoji, by]) => ({ emoji, people: by })),
      replyTo:
        r.reply_id && !deleted
          ? {
              id: r.reply_id,
              seq: Number(r.reply_seq),
              author: { id: r.reply_author_id!, name: r.reply_author_name! },
              body: r.reply_deleted ? '' : r.reply_body!,
              records: r.reply_deleted ? [] : cards(r.reply_records),
              deleted: !!r.reply_deleted,
            }
          : null,
      createdAt: r.created_at.toISOString(),
      editedAt: deleted ? null : (r.edited_at?.toISOString() ?? null),
      deleted,
      editableUntil: r.body && !r.forwarded ? until(r, CHAT_EDIT_MINUTES) : null,
      deletableUntil: until(r, CHAT_DELETE_MINUTES),
    };
  });
  return { messages, hasOlder, hasNewer };
}
