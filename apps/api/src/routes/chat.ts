import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CHAT_MEMBERS_MAX,
  CHAT_RECORD_PERMISSION,
  CHAT_RECORD_TYPES,
  CHAT_SCHEDULE_MAX_DAYS,
  chatDirectSchema,
  chatEditSchema,
  chatGroupCreateSchema,
  chatMembersAddSchema,
  chatMemberUpdateSchema,
  chatMessagesQuerySchema,
  chatMuteSchema,
  chatReactionSchema,
  chatReadSchema,
  chatRecordSearchSchema,
  chatRenameSchema,
  chatScheduleSchema,
  chatSearchSchema,
  chatSendSchema,
  chatShareCheckSchema,
  pushEndpointSchema,
  pushSubscribeSchema,
  type AuditAction,
  type ChatAbout,
  type ChatAll,
  type ChatDetail,
  type ChatList,
  type ChatPeople,
  type ChatPerson,
  type ChatRecordRef,
  type ChatRecordResults,
  type ChatRecordType,
  type ChatScheduled,
  type ChatScheduledList,
  type ChatSearchResults,
  type ChatShareCheckResult,
  type ChatUnread,
  type PushStatus,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { ownSessionsSql, ownSessionsUserId } from '../auth/scope.ts';
import {
  CHAT_DELETE_MINUTES,
  CHAT_EDIT_MINUTES,
  chatAccess,
  chatUserSql,
  insertMessage,
  loadMessages,
  messageNotFound,
  peopleById,
  postMessage,
  recordKey,
  resolveRecords,
  setMentions,
  toEvent,
  whoCantOpen,
  type ChatAccess,
  type StoredEvent,
} from '../lib/chat.ts';
import { createChatLive, notifyChat } from '../lib/chat-live.ts';
import { loadScheduled, waitingSql } from '../lib/chat-scheduled.ts';
import { clinicMidnight, clinicToday } from '../lib/clinic-time.ts';
import { HttpError } from '../lib/errors.ts';
import { PHONE_ALERT_PERMISSIONS } from '@vitalhis/shared';
import { createChatAlerts, isPushService, type PushSender } from '../lib/push.ts';

/**
 * Team chat. Every route checks the chat permission and then that the person is in the chat (an owner may
 * read any chat, but not write in it). Messages are PHI: reads and writes are audited with ids and counts,
 * never text, names or search words.
 */

const SEARCH_LIMIT = 50;
const RECORD_LIMIT = 50;
const SHARES_LIMIT = 50;

/** Exactly one emoji, as Unicode lists them: with a skin tone, a flag, a family. */
const ONE_EMOJI = new RegExp('^\\p{RGI_Emoji}$', 'v');

const idParams = z.object({ id: z.uuid() });
const memberParams = z.object({ id: z.uuid(), userId: z.uuid() });
const likePattern = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** A chat's name for one reader: the group's, or the other person's. For an owner looking in, both people's. */
const chatNameSql = (chat: string, me: string) =>
  `coalesce(${chat}.name, (SELECT string_agg(ou.name, ' and ' ORDER BY ou.name) FROM chat_members om JOIN users ou ON ou.id = om.user_id WHERE om.chat_id = ${chat}.id AND om.user_id <> ${me}), 'Chat')`;

export async function chatRoutes(app: FastifyInstance, { config, db, push }: { config: Config; db: Db; push: PushSender | null }) {
  const ws = config.clockify.workspaceIds;
  const use = { preHandler: requirePermission(db, 'chat.use') };
  /** Alerts also bring news of one's own sessions and time off, so a therapist without Team chat can turn them on. */
  const alerts = { preHandler: requirePermission(db, PHONE_ALERT_PERMISSIONS) };
  const live = createChatLive({ config, db, log: app.log });
  const alerting = createChatAlerts(db, push, (m) => app.log.warn(m));
  // Before the server waits for open requests to finish: live connections never do on their own.
  app.addHook('preClose', async () => {
    alerting.stop();
    await live.close();
  });

  const viewer = (req: FastifyRequest) => req.auth!.user;
  const audit = (q: DbClient, req: FastifyRequest, action: AuditAction, entityId: string | null, metadata: Record<string, unknown> = {}, entityType = 'chat') =>
    writeAudit(q, { ...auditContext(req), action, outcome: 'success', entityType, entityId, metadata });

  /** "Sam added Priya", in the conversation itself. */
  async function addEvent(tx: DbClient, chatId: string, userId: string, event: StoredEvent): Promise<void> {
    const id = await insertMessage(tx, chatId, userId, '', { event });
    await notifyChat(tx, { type: 'message', chatId, messageId: id, authorId: userId, isNew: true });
  }

  /** The accounts that can be added to a chat, from the ids asked for. Any other id is refused. */
  async function chatUsers(q: DbClient, ids: readonly string[]): Promise<string[]> {
    const wanted = [...new Set(ids)];
    const { rows } = await q.query<{ id: string }>(`SELECT u.id FROM users u WHERE u.id = ANY($1::uuid[]) AND ${chatUserSql('u')}`, [wanted]);
    if (rows.length !== wanted.length) throw new HttpError(400, 'person_unavailable', 'Someone you picked can’t use the chat any more. Reload the page and pick again.');
    return wanted;
  }

  async function detail(q: DbClient, req: FastifyRequest, chatId: string): Promise<ChatDetail> {
    const me = viewer(req);
    const access = await chatAccess(q, me, chatId, 'read');
    const [{ rows }, { rows: named }] = await Promise.all([
      q.query<{ id: string; name: string; is_admin: boolean; last_read_seq: string; visible_from_seq: string; active: boolean }>(
        `SELECT u.id, u.name, cm.is_admin, cm.last_read_seq, cm.visible_from_seq, (u.is_active AND u.deleted_at IS NULL) AS active
           FROM chat_members cm JOIN users u ON u.id = cm.user_id WHERE cm.chat_id = $1 AND cm.left_at IS NULL ORDER BY lower(u.name), u.id`,
        [chatId],
      ),
      q.query<{ name: string }>(`SELECT ${chatNameSql('c', '$2')} AS name FROM chats c WHERE c.id = $1`, [chatId, me.id]),
    ]);
    return {
      id: chatId,
      kind: access.kind,
      name: named[0]!.name,
      isMember: access.isMember,
      isAdmin: access.isAdmin,
      muted: access.muted,
      lastReadSeq: Number(access.lastRead),
      members: rows.map((m) => ({ id: m.id, name: m.name, isAdmin: m.is_admin, lastReadSeq: Number(m.last_read_seq), visibleFromSeq: Number(m.visible_from_seq), active: m.active })),
    };
  }

  // ─── Live updates ───

  app.get('/api/chats/events', use, async (req, reply) => {
    // Browsers only: a live connection is tied to a sign-in, and closes with it.
    const { user, tokenHash } = req.auth!;
    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-content-type-options': 'nosniff',
    });
    reply.raw.write('retry: 3000\n\n');
    await live.connect(user.id, tokenHash, reply.raw);
  });

  // ─── Lists ───

  app.get('/api/chats', use, async (req) => {
    const me = viewer(req);
    const { rows } = await db.query<{
      id: string; kind: 'direct' | 'group'; name: string; person_id: string | null; muted: boolean; members: number; unread: number; mentioned: boolean; last_message_at: Date | null;
      author_id: string | null; author_name: string | null; body: string | null; event: StoredEvent | null; deleted: boolean | null; record_types: ChatRecordType[] | null;
    }>(
      `SELECT c.id, c.kind, ${chatNameSql('c', '$1')} AS name, cm.muted,
              (SELECT x.user_id FROM chat_members x WHERE c.kind = 'direct' AND x.chat_id = c.id AND x.user_id <> $1) AS person_id,
              (SELECT count(*)::int FROM chat_members x WHERE x.chat_id = c.id AND x.left_at IS NULL) AS members,
              n.unread, n.mentioned, coalesce(l.created_at, c.created_at) AS last_message_at,
              l.author_id, l.author_name, l.body, l.event, l.deleted, l.record_types
         FROM chat_members cm
         JOIN chats c ON c.id = cm.chat_id AND c.deleted_at IS NULL
         CROSS JOIN LATERAL (
           SELECT count(*)::int AS unread, coalesce(bool_or(EXISTS (SELECT 1 FROM chat_mentions x WHERE x.message_id = m.id AND x.user_id = $1)), false) AS mentioned
             FROM chat_messages m
            WHERE m.chat_id = c.id AND m.seq > greatest(cm.last_read_seq, cm.visible_from_seq) AND m.author_user_id <> $1 AND m.deleted_at IS NULL AND m.event IS NULL
         ) n
         LEFT JOIN LATERAL (
           SELECT m.created_at, a.id AS author_id, a.name AS author_name, left(m.body, 160) AS body, m.event, m.deleted_at IS NOT NULL AS deleted,
                  (SELECT array_agg(r.entity_type ORDER BY r.position) FROM chat_message_records r WHERE r.message_id = m.id) AS record_types
             FROM chat_messages m JOIN users a ON a.id = m.author_user_id
            WHERE m.chat_id = c.id AND m.seq > cm.visible_from_seq ORDER BY m.seq DESC LIMIT 1
         ) l ON true
        WHERE cm.user_id = $1 AND cm.left_at IS NULL AND (c.kind = 'group' OR l.author_id IS NOT NULL OR c.created_by = $1)
        ORDER BY last_message_at DESC, c.id`,
      [me.id],
    );
    const people = await peopleById(db, rows.flatMap((r) => r.event?.userIds ?? []));
    await audit(db, req, 'chats.listed', null, { count: rows.length });
    return {
      chats: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        name: r.name,
        personId: r.person_id,
        members: r.members,
        muted: r.muted,
        unread: r.unread,
        mentioned: r.mentioned,
        lastMessageAt: r.last_message_at?.toISOString() ?? null,
        last: r.author_id
          ? { author: { id: r.author_id, name: r.author_name! }, body: r.deleted ? '' : r.body!, event: toEvent(r.event, people), recordTypes: r.deleted ? [] : (r.record_types ?? []), deleted: !!r.deleted }
          : null,
      })),
    } satisfies ChatList;
  });

  /** The badge: how many chats have something new. A muted chat counts only when it mentions you. Not audited (a count). */
  app.get('/api/chats/unread', use, async (req) => {
    const { rows } = await db.query<{ chats: number }>(
      `SELECT count(*)::int AS chats
         FROM chat_members cm JOIN chats c ON c.id = cm.chat_id AND c.deleted_at IS NULL
        WHERE cm.user_id = $1 AND cm.left_at IS NULL AND EXISTS (
          SELECT 1 FROM chat_messages m
           WHERE m.chat_id = c.id AND m.seq > greatest(cm.last_read_seq, cm.visible_from_seq) AND m.author_user_id <> $1 AND m.deleted_at IS NULL AND m.event IS NULL
             AND (NOT cm.muted OR EXISTS (SELECT 1 FROM chat_mentions x WHERE x.message_id = m.id AND x.user_id = $1)))`,
      [viewer(req).id],
    );
    return { chats: rows[0]!.chats } satisfies ChatUnread;
  });

  /** Everyone one can write to: names only. */
  app.get('/api/chats/people', use, async (req) => {
    const { rows } = await db.query<ChatPerson>(`SELECT u.id, u.name FROM users u WHERE u.id <> $1 AND ${chatUserSql('u')} ORDER BY lower(u.name), u.id`, [viewer(req).id]);
    return { people: rows } satisfies ChatPeople;
  });

  app.get('/api/chats/all', { preHandler: requirePermission(db, 'chat.read_all') }, async (req) => {
    const { rows } = await db.query<{ id: string; kind: 'direct' | 'group'; name: string; members: number; messages: number; last_message_at: Date | null }>(
      `SELECT c.id, c.kind, coalesce(c.name, (SELECT string_agg(u.name, ' and ' ORDER BY u.name) FROM chat_members x JOIN users u ON u.id = x.user_id WHERE x.chat_id = c.id), 'Chat') AS name,
              (SELECT count(*)::int FROM chat_members x WHERE x.chat_id = c.id AND x.left_at IS NULL) AS members, n.messages, c.last_message_at
         FROM chats c CROSS JOIN LATERAL (SELECT count(*)::int AS messages FROM chat_messages m WHERE m.chat_id = c.id AND m.event IS NULL) n
        WHERE n.messages > 0 OR c.kind = 'group'
        ORDER BY c.last_message_at DESC NULLS LAST, c.id`,
    );
    await audit(db, req, 'chats.all_listed', null, { count: rows.length });
    return { chats: rows.map((r) => ({ id: r.id, kind: r.kind, name: r.name, members: r.members, messages: r.messages, lastMessageAt: r.last_message_at?.toISOString() ?? null })) } satisfies ChatAll;
  });

  // ─── Starting and changing chats ───

  /** Open the one-to-one chat with someone, starting it the first time. */
  app.post('/api/chats/direct', use, async (req) => {
    const me = viewer(req);
    const { userId } = chatDirectSchema.parse(req.body);
    if (userId === me.id) throw new HttpError(400, 'self', 'Pick someone else to message.');
    return withTransaction(db, async (tx) => {
      const key = [me.id, userId].sort().join(':');
      const found = await tx.query<{ id: string }>('SELECT id FROM chats WHERE direct_key = $1', [key]);
      if (found.rows[0]) {
        await audit(tx, req, 'chat.viewed', found.rows[0].id, { members: 2 });
        return detail(tx, req, found.rows[0].id);
      }
      await chatUsers(tx, [userId]);
      const { rows } = await tx.query<{ id: string; fresh: boolean }>(
        `INSERT INTO chats (kind, direct_key, created_by) VALUES ('direct', $1, $2)
         ON CONFLICT (direct_key) DO UPDATE SET direct_key = excluded.direct_key RETURNING id, (xmax = 0) AS fresh`,
        [key, me.id],
      );
      const { id, fresh } = rows[0]!;
      if (fresh) {
        await tx.query('INSERT INTO chat_members (chat_id, user_id) VALUES ($1, $2), ($1, $3)', [id, me.id, userId]);
        await audit(tx, req, 'chat.created', id, { kind: 'direct', members: 2 });
      }
      return detail(tx, req, id);
    });
  });

  app.post('/api/chats', { preHandler: [requirePermission(db, 'chat.use'), requirePermission(db, 'chat.create_groups')] }, async (req, reply) => {
    const me = viewer(req);
    const body = chatGroupCreateSchema.parse(req.body);
    const out = await withTransaction(db, async (tx) => {
      const others = (await chatUsers(tx, body.userIds)).filter((id) => id !== me.id);
      if (!others.length) throw new HttpError(400, 'members_required', 'Pick at least one other person.');
      const { rows } = await tx.query<{ id: string }>(`INSERT INTO chats (kind, name, created_by) VALUES ('group', $1, $2) RETURNING id`, [body.name, me.id]);
      const id = rows[0]!.id;
      await tx.query(`INSERT INTO chat_members (chat_id, user_id, is_admin) SELECT $1, u, u = $2 FROM unnest($3::uuid[]) AS u`, [id, me.id, [me.id, ...others]]);
      await addEvent(tx, id, me.id, { type: 'created' });
      await audit(tx, req, 'chat.created', id, { kind: 'group', members: others.length + 1 });
      return detail(tx, req, id);
    });
    return reply.code(201).send(out);
  });

  app.get('/api/chats/:id', use, async (req) => {
    const { id } = idParams.parse(req.params);
    const out = await detail(db, req, id);
    await audit(db, req, 'chat.viewed', id, { members: out.members.length, ...(out.isMember ? {} : { asOwner: true }) });
    return out;
  });

  const groupOnly = (kind: 'direct' | 'group') => {
    if (kind !== 'group') throw new HttpError(400, 'not_a_group', 'Only groups can be changed.');
  };
  async function groupAdmin(tx: DbClient, req: FastifyRequest, chatId: string) {
    groupOnly((await chatAccess(tx, viewer(req), chatId, 'member', true)).kind);
    await chatAccess(tx, viewer(req), chatId, 'admin');
  }

  app.patch('/api/chats/:id', use, async (req) => {
    const { id } = idParams.parse(req.params);
    const { name } = chatRenameSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      await groupAdmin(tx, req, id);
      await tx.query('UPDATE chats SET name = $2 WHERE id = $1', [id, name]);
      await addEvent(tx, id, viewer(req).id, { type: 'renamed' });
      await notifyChat(tx, { type: 'chat', chatId: id });
      await audit(tx, req, 'chat.updated', id, { changed: ['name'] });
      return detail(tx, req, id);
    });
  });

  app.post('/api/chats/:id/members', use, async (req) => {
    const { id } = idParams.parse(req.params);
    const { userIds } = chatMembersAddSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      await groupAdmin(tx, req, id);
      const wanted = await chatUsers(tx, userIds);
      const { rows: now } = await tx.query<{ user_id: string }>('SELECT user_id FROM chat_members WHERE chat_id = $1 AND left_at IS NULL', [id]);
      const added = wanted.filter((u) => !now.some((m) => m.user_id === u));
      if (now.length + added.length > CHAT_MEMBERS_MAX) throw new HttpError(400, 'too_many', `A group can have up to ${CHAT_MEMBERS_MAX} people.`);
      if (added.length) {
        // They see the group from now on, not what was said before.
        await tx.query(
          `INSERT INTO chat_members (chat_id, user_id, visible_from_seq, last_read_seq)
           SELECT $1, u, s.seq, s.seq FROM unnest($2::uuid[]) AS u, (SELECT coalesce(max(seq), 0) AS seq FROM chat_messages WHERE chat_id = $1) s
           ON CONFLICT (chat_id, user_id) DO UPDATE
             SET left_at = NULL, joined_at = now(), is_admin = false, muted = false, visible_from_seq = excluded.visible_from_seq, last_read_seq = excluded.last_read_seq`,
          [id, added],
        );
        await addEvent(tx, id, viewer(req).id, { type: 'added', userIds: added });
        await notifyChat(tx, { type: 'chat', chatId: id });
        await audit(tx, req, 'chat.members_changed', id, { added });
      }
      return detail(tx, req, id);
    });
  });

  /** Take someone out of a group (admins), or leave it oneself. */
  app.delete('/api/chats/:id/members/:userId', use, async (req, reply) => {
    const { id, userId } = memberParams.parse(req.params);
    const me = viewer(req);
    const leaving = userId === me.id;
    await withTransaction(db, async (tx) => {
      if (leaving) groupOnly((await chatAccess(tx, me, id, 'member', true)).kind);
      else await groupAdmin(tx, req, id);
      await addEvent(tx, id, me.id, leaving ? { type: 'left' } : { type: 'removed', userIds: [userId] });
      const { rowCount } = await tx.query('UPDATE chat_members SET left_at = now(), is_admin = false WHERE chat_id = $1 AND user_id = $2 AND left_at IS NULL', [id, userId]);
      if (!rowCount) throw new HttpError(404, 'not_found', 'This person isn’t in the group any more.');
      // A group is never left without an admin, and one nobody is in goes away.
      await tx.query(
        `UPDATE chat_members SET is_admin = true
          WHERE chat_id = $1 AND NOT EXISTS (SELECT 1 FROM chat_members WHERE chat_id = $1 AND left_at IS NULL AND is_admin)
            AND user_id = (SELECT cm.user_id FROM chat_members cm JOIN users u ON u.id = cm.user_id WHERE cm.chat_id = $1 AND cm.left_at IS NULL
                            ORDER BY u.is_active AND u.deleted_at IS NULL DESC, cm.joined_at, cm.user_id LIMIT 1)`,
        [id],
      );
      await tx.query('UPDATE chats SET deleted_at = now() WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM chat_members WHERE chat_id = $1 AND left_at IS NULL)', [id]);
      await notifyChat(tx, { type: 'chat', chatId: id }, [userId]);
      await audit(tx, req, 'chat.members_changed', id, leaving ? { left: userId } : { removed: userId });
    });
    return reply.code(204).send();
  });

  app.patch('/api/chats/:id/members/:userId', use, async (req) => {
    const { id, userId } = memberParams.parse(req.params);
    const { isAdmin } = chatMemberUpdateSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      await groupAdmin(tx, req, id);
      const { rowCount } = await tx.query('UPDATE chat_members SET is_admin = $3 WHERE chat_id = $1 AND user_id = $2 AND left_at IS NULL', [id, userId, isAdmin]);
      if (!rowCount) throw new HttpError(404, 'not_found', 'This person isn’t in the group any more.');
      const { rowCount: admins } = await tx.query('SELECT 1 FROM chat_members WHERE chat_id = $1 AND left_at IS NULL AND is_admin', [id]);
      if (!admins) throw new HttpError(400, 'last_admin', 'A group needs an admin. Make someone else an admin first.');
      await notifyChat(tx, { type: 'chat', chatId: id });
      await audit(tx, req, 'chat.members_changed', id, { [isAdmin ? 'adminAdded' : 'adminRemoved']: userId });
      return detail(tx, req, id);
    });
  });

  app.put('/api/chats/:id/mute', use, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const { muted } = chatMuteSchema.parse(req.body);
    await chatAccess(db, viewer(req), id);
    await db.query('UPDATE chat_members SET muted = $3 WHERE chat_id = $1 AND user_id = $2', [id, viewer(req).id, muted]);
    return reply.code(204).send();
  });

  // ─── Messages ───

  app.post('/api/chats/:id/messages/query', use, async (req) => {
    const { id } = idParams.parse(req.params);
    const query = chatMessagesQuerySchema.parse(req.body);
    const me = viewer(req);
    const access = await chatAccess(db, me, id, 'read');
    const out = await loadMessages(db, me, id, access, query, ws);
    await audit(db, req, 'chat.messages_viewed', id, { count: out.messages.length, ...(access.isMember ? {} : { asOwner: true }) });
    return out;
  });

  const cantShare = () => new HttpError(403, 'cant_share', 'You can’t share this. It may have been deleted, or your role can’t open it.');
  /** 403 unless the person can open every record themselves: nobody shares what they can't see. */
  async function checkShareable(q: DbClient, req: FastifyRequest, refs: readonly ChatRecordRef[]) {
    const found = await resolveRecords(q, viewer(req), refs, ws);
    for (const r of refs) {
      const view = found.get(recordKey(r))!.view;
      if (view.access === 'none' || view.session?.deleted) throw cantShare();
    }
  }

  /**
   * What a message passes on: its text, and the cards this person can open. A card they can't open is
   * left out, so forwarding never spreads a record further than the sender's own access.
   */
  async function forwardContent(tx: DbClient, req: FastifyRequest, messageId: string): Promise<{ text: string; cards: ChatRecordRef[] }> {
    const { body } = await messageFor(tx, req, messageId);
    const { rows } = await tx.query<ChatRecordRef>('SELECT entity_type AS type, entity_id AS id FROM chat_message_records WHERE message_id = $1 ORDER BY position', [messageId]);
    const found = await resolveRecords(tx, viewer(req), rows, ws);
    const cards = rows.filter((r) => {
      const { view } = found.get(recordKey(r))!;
      return view.access === 'full' && !view.session?.deleted;
    });
    if (!body && !cards.length) throw cantShare();
    return { text: body, cards };
  }

  const once = (refs: readonly ChatRecordRef[]) => [...new Map(refs.map((r) => [recordKey(r), r])).values()];
  /** What it replies to is there to reply to, and the person can open what they share. */
  async function checkWritten(tx: DbClient, req: FastifyRequest, chatId: string, access: ChatAccess, replyToId: string | null, records: readonly ChatRecordRef[]) {
    if (replyToId) {
      const { rowCount } = await tx.query('SELECT 1 FROM chat_messages WHERE id = $1 AND chat_id = $2 AND seq > $3 AND deleted_at IS NULL AND event IS NULL', [replyToId, chatId, access.visibleFrom]);
      if (!rowCount) throw messageNotFound();
    }
    if (records.length) await checkShareable(tx, req, records);
  }

  app.post('/api/chats/:id/messages', use, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const me = viewer(req);
    const body = chatSendSchema.parse(req.body);
    const own = once(body.records);
    const { messageId, fresh } = await withTransaction(db, async (tx) => {
      // Locked: one at a time per chat, so the same message sent twice is seen as the same one.
      const access = await chatAccess(tx, me, id, 'member', true);
      const sent = await tx.query<{ id: string; chat_id: string }>('SELECT id, chat_id FROM chat_messages WHERE author_user_id = $1 AND client_key = $2', [me.id, body.clientKey]);
      if (sent.rows[0]) {
        if (sent.rows[0].chat_id !== id) throw new HttpError(409, 'duplicate', 'This message was already sent.');
        return { messageId: sent.rows[0].id, fresh: false };
      }
      await checkWritten(tx, req, id, access, body.replyToId, own);
      const passedOn = body.forwardOfId ? await forwardContent(tx, req, body.forwardOfId) : null;
      const records = passedOn?.cards ?? own;
      const messageId = await postMessage(tx, { chatId: id, authorId: me.id, body: passedOn?.text ?? body.body, records, mentions: body.mentions, replyToId: body.replyToId, clientKey: body.clientKey, forwarded: !!passedOn });
      await audit(tx, req, 'chat.message_sent', id, { messageId, records, mentions: body.mentions.length, ...(body.replyToId ? { replyTo: body.replyToId } : {}), ...(body.forwardOfId ? { forwardOf: body.forwardOfId } : {}) });
      return { messageId, fresh: true };
    });
    if (fresh) alerting.later(messageId);
    const access = await chatAccess(db, me, id);
    const out = await loadMessages(db, me, id, access, { ids: [messageId] }, ws);
    return reply.code(201).send(out.messages[0]);
  });

  // ─── Sent later ───

  /** What the person has waiting in this chat. Nobody else sees it, an owner included. */
  app.get('/api/chats/:id/scheduled', use, async (req) => {
    const { id } = idParams.parse(req.params);
    const access = await chatAccess(db, viewer(req), id);
    const scheduled = await loadScheduled(db, viewer(req), id, access.visibleFrom, ws);
    // Asked each time a chat opens: with nothing waiting, nothing was read.
    if (scheduled.length) await audit(db, req, 'chat.scheduled_viewed', id, { count: scheduled.length });
    return { scheduled } satisfies ChatScheduledList;
  });

  app.post('/api/chats/:id/scheduled', use, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const me = viewer(req);
    const body = chatScheduleSchema.parse(req.body);
    const ahead = Date.parse(body.sendAt) - Date.now();
    if (ahead <= 0) throw new HttpError(400, 'in_the_past', 'Pick a time that hasn’t passed yet.');
    if (ahead > CHAT_SCHEDULE_MAX_DAYS * 86_400_000) throw new HttpError(400, 'too_far', `Pick a day within the next ${CHAT_SCHEDULE_MAX_DAYS} days.`);
    const records = once(body.records);
    const out = await withTransaction(db, async (tx): Promise<ChatScheduled> => {
      const access = await chatAccess(tx, me, id, 'member', true);
      await checkWritten(tx, req, id, access, body.replyToId, records);
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO chat_scheduled_messages (chat_id, author_user_id, body, mention_user_ids, reply_to_id, client_key, send_at) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (author_user_id, client_key) DO NOTHING RETURNING id`,
        [id, me.id, body.body, body.mentions, body.replyToId, body.clientKey, body.sendAt],
      );
      const scheduledId = rows[0]?.id;
      if (!scheduledId) {
        // Asked again after a lost answer: the same one while it waits, at the time asked for now.
        const same = await tx.query<{ id: string }>(
          `UPDATE chat_scheduled_messages s SET send_at = $4 WHERE s.author_user_id = $1 AND s.client_key = $2 AND s.chat_id = $3 AND ${waitingSql('s')} RETURNING s.id`,
          [me.id, body.clientKey, id, body.sendAt],
        );
        const waiting = same.rows[0] && (await loadScheduled(tx, me, id, access.visibleFrom, ws, same.rows[0].id))[0];
        if (!waiting) throw new HttpError(409, 'duplicate', 'This message was already sent or deleted.');
        return waiting;
      }
      for (const [i, r] of records.entries()) await tx.query('INSERT INTO chat_scheduled_records (scheduled_id, position, entity_type, entity_id) VALUES ($1, $2, $3, $4)', [scheduledId, i, r.type, r.id]);
      await notifyChat(tx, { type: 'scheduled', chatId: id, userId: me.id });
      await audit(tx, req, 'chat.message_scheduled', id, { scheduledId, records, mentions: body.mentions.length, ...(body.replyToId ? { replyTo: body.replyToId } : {}) });
      return (await loadScheduled(tx, me, id, access.visibleFrom, ws, scheduledId))[0]!;
    });
    return reply.code(201).send(out);
  });

  app.delete('/api/chats/scheduled/:id', use, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ chat_id: string }>(
        `UPDATE chat_scheduled_messages s SET deleted_at = now()
          WHERE s.id = $1 AND s.author_user_id = $2 AND ${waitingSql('s')} RETURNING s.chat_id`,
        [id, viewer(req).id],
      );
      if (!rows[0]) throw new HttpError(404, 'not_found', 'This message was already sent or deleted.');
      await notifyChat(tx, { type: 'scheduled', chatId: rows[0].chat_id, userId: viewer(req).id });
      await audit(tx, req, 'chat.scheduled_deleted', rows[0].chat_id, { scheduledId: id });
    });
    return reply.code(204).send();
  });

  interface OwnMessage {
    chat_id: string;
    author_user_id: string;
    body: string;
    forwarded: boolean;
    age_minutes: number;
    deleted: boolean;
    event: boolean;
  }
  /** A message in a chat the person is in and can see; locked for a change. */
  async function messageFor(tx: DbClient, req: FastifyRequest, messageId: string): Promise<OwnMessage> {
    const { rows } = await tx.query<OwnMessage>(
      `SELECT m.chat_id, m.author_user_id, m.body, m.forwarded, (extract(epoch FROM now() - m.created_at) / 60)::float8 AS age_minutes, m.deleted_at IS NOT NULL AS deleted, m.event IS NOT NULL AS event
         FROM chat_messages m JOIN chat_members cm ON cm.chat_id = m.chat_id AND cm.user_id = $2 AND cm.left_at IS NULL AND m.seq > cm.visible_from_seq
        WHERE m.id = $1 FOR UPDATE OF m`,
      [messageId, viewer(req).id],
    );
    if (!rows[0] || rows[0].deleted || rows[0].event) throw messageNotFound();
    return rows[0];
  }
  function mustBeMine(m: OwnMessage, req: FastifyRequest, minutes: number, what: string) {
    if (m.author_user_id !== viewer(req).id) throw new HttpError(403, 'not_yours', `You can only ${what} your own messages.`);
    if (what === 'edit' && m.forwarded) throw new HttpError(400, 'forwarded', 'A forwarded message can’t be edited.');
    if (m.age_minutes >= minutes) throw new HttpError(409, 'too_late', `A message can’t be ${what === 'edit' ? 'edited' : 'deleted'} after ${minutes} minutes.`);
  }
  const changed = (tx: DbClient, req: FastifyRequest, chatId: string, messageId: string) => notifyChat(tx, { type: 'message', chatId, messageId, authorId: viewer(req).id, isNew: false });

  app.patch('/api/chats/messages/:id', use, async (req) => {
    const { id } = idParams.parse(req.params);
    const body = chatEditSchema.parse(req.body);
    const chatId = await withTransaction(db, async (tx) => {
      const m = await messageFor(tx, req, id);
      mustBeMine(m, req, CHAT_EDIT_MINUTES, 'edit');
      if (m.body !== body.body) {
        await tx.query('INSERT INTO chat_message_edits (message_id, body) VALUES ($1, $2)', [id, m.body]);
        await tx.query('UPDATE chat_messages SET body = $2, edited_at = now() WHERE id = $1', [id, body.body]);
        await setMentions(tx, m.chat_id, id, body.mentions);
        await changed(tx, req, m.chat_id, id);
        await audit(tx, req, 'chat.message_edited', m.chat_id, { messageId: id });
      }
      return m.chat_id;
    });
    return (await loadMessages(db, viewer(req), chatId, await chatAccess(db, viewer(req), chatId), { ids: [id] }, ws)).messages[0];
  });

  app.delete('/api/chats/messages/:id', use, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await withTransaction(db, async (tx) => {
      const m = await messageFor(tx, req, id);
      mustBeMine(m, req, CHAT_DELETE_MINUTES, 'delete');
      await tx.query('UPDATE chat_messages SET deleted_at = now() WHERE id = $1', [id]);
      await changed(tx, req, m.chat_id, id);
      await audit(tx, req, 'chat.message_deleted', m.chat_id, { messageId: id });
    });
    return reply.code(204).send();
  });

  app.put('/api/chats/messages/:id/reaction', use, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const { emoji } = chatReactionSchema.parse(req.body);
    if (emoji && !ONE_EMOJI.test(emoji)) throw new HttpError(400, 'not_an_emoji', 'Pick one emoji.');
    await withTransaction(db, async (tx) => {
      const m = await messageFor(tx, req, id);
      if (emoji) {
        await tx.query(
          `INSERT INTO chat_reactions (message_id, user_id, emoji) VALUES ($1, $2, $3) ON CONFLICT (message_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = now()`,
          [id, viewer(req).id, emoji],
        );
      } else await tx.query('DELETE FROM chat_reactions WHERE message_id = $1 AND user_id = $2', [id, viewer(req).id]);
      await changed(tx, req, m.chat_id, id);
      await audit(tx, req, 'chat.message_reacted', m.chat_id, { messageId: id, on: !!emoji });
    });
    return reply.code(204).send();
  });

  app.post('/api/chats/:id/read', use, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const { seq } = chatReadSchema.parse(req.body);
    const me = viewer(req);
    await chatAccess(db, me, id);
    await withTransaction(db, async (tx) => {
      // Never past the newest message, and never backwards.
      const { rows } = await tx.query<{ last_read_seq: string }>(
        `UPDATE chat_members cm SET last_read_seq = s.seq
           FROM (SELECT max(seq) AS seq FROM chat_messages WHERE chat_id = $1 AND seq <= $3) s
          WHERE cm.chat_id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL AND s.seq > cm.last_read_seq RETURNING cm.last_read_seq`,
        [id, me.id, seq],
      );
      if (rows[0]) await notifyChat(tx, { type: 'read', chatId: id, userId: me.id, seq: Number(rows[0].last_read_seq) });
    });
    return reply.code(204).send();
  });

  app.post('/api/chats/:id/typing', use, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await chatAccess(db, viewer(req), id);
    await notifyChat(db, { type: 'typing', chatId: id, userId: viewer(req).id });
    return reply.code(204).send();
  });

  app.post('/api/chats/search', use, async (req) => {
    const { search, chatId } = chatSearchSchema.parse(req.body);
    const me = viewer(req);
    if (chatId) await chatAccess(db, me, chatId);
    const { rows } = await db.query<{ id: string; seq: string; chat_id: string; chat_name: string; author_id: string; author_name: string; body: string; created_at: Date }>(
      `SELECT m.id, m.seq, m.chat_id, ${chatNameSql('c', '$1')} AS chat_name, a.id AS author_id, a.name AS author_name, m.body, m.created_at
         FROM chat_members cm
         JOIN chats c ON c.id = cm.chat_id AND c.deleted_at IS NULL
         JOIN chat_messages m ON m.chat_id = c.id AND m.seq > cm.visible_from_seq AND m.deleted_at IS NULL
         JOIN users a ON a.id = m.author_user_id
        WHERE cm.user_id = $1 AND cm.left_at IS NULL AND ($3::uuid IS NULL OR c.id = $3) AND m.body ILIKE $2 ESCAPE '\\'
        ORDER BY m.seq DESC LIMIT ${SEARCH_LIMIT}`,
      [me.id, likePattern(search), chatId ?? null],
    );
    await audit(db, req, 'chat.searched', chatId ?? null, { count: rows.length });
    return {
      results: rows.map((r) => ({ messageId: r.id, seq: Number(r.seq), chatId: r.chat_id, chatName: r.chat_name, author: { id: r.author_id, name: r.author_name }, body: r.body, createdAt: r.created_at.toISOString() })),
    } satisfies ChatSearchResults;
  });

  // ─── Sharing records ───

  /** What the person can share, in a chat or with the AI: only what they can open themselves. */
  app.post('/api/chats/records/search', { preHandler: requirePermission(db, ['chat.use', 'ai_chat.use']) }, async (req) => {
    const q = chatRecordSearchSchema.parse(req.body);
    await requirePermission(db, CHAT_RECORD_PERMISSION[q.type])(req);
    const like = likePattern(q.search);
    let ids: string[];
    if (q.type === 'appointment') {
      const date = q.date ?? clinicToday(config.timeZone);
      const next = new Date(`${date}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      const { rows } = await db.query<{ id: string }>(
        `SELECT e.id FROM clockify_time_entries e
          WHERE e.deleted_in_source_at IS NULL AND e.workspace_id = ANY($1::text[]) AND e.start_at >= $2 AND e.start_at < $3 AND ${ownSessionsSql(4, 'e')}
            AND concat_ws(' ', e.project_name, e.user_name, e.task_name, e.location) ILIKE $5 ESCAPE '\\'
          ORDER BY e.start_at, lower(e.project_name), e.id`,
        [ws, clinicMidnight(config.timeZone, date), clinicMidnight(config.timeZone, next.toISOString().slice(0, 10)), ownSessionsUserId(req), like],
      );
      ids = rows.map((r) => r.id);
    } else if (q.type === 'client') {
      const { rows } = await db.query<{ id: string }>(
        `SELECT id FROM clients WHERE deleted_at IS NULL AND workspace_id = ANY($1::text[]) AND name ILIKE $2 ESCAPE '\\'
          ORDER BY archived, care_status = 'discharged', lower(name), id LIMIT ${RECORD_LIMIT}`,
        [ws, like],
      );
      ids = rows.map((r) => r.id);
    } else {
      const { rows } = await db.query<{ id: string }>(
        `SELECT id FROM staff WHERE deleted_at IS NULL AND workspace_id = ANY($1::text[]) AND concat_ws(' ', full_name, name) ILIKE $2 ESCAPE '\\'
          ORDER BY active DESC, lower(coalesce(full_name, name)), id LIMIT ${RECORD_LIMIT}`,
        [ws, like],
      );
      ids = rows.map((r) => r.id);
    }
    const found = await resolveRecords(db, viewer(req), ids.map((id) => ({ type: q.type, id })), ws);
    await audit(db, req, 'chat.records_searched', null, { count: found.size }, q.type);
    return { records: [...found.values()].filter((r) => r.view.access === 'full') } satisfies ChatRecordResults;
  });

  app.post('/api/chats/share-check', use, async (req) => {
    const q = chatShareCheckSchema.parse(req.body);
    const me = viewer(req);
    await checkShareable(db, req, q.records);
    let others: string[];
    if (q.chatId) {
      await chatAccess(db, me, q.chatId);
      const { rows } = await db.query<{ user_id: string }>('SELECT cm.user_id FROM chat_members cm JOIN users u ON u.id = cm.user_id WHERE cm.chat_id = $1 AND cm.left_at IS NULL AND cm.user_id <> $2 AND u.is_active AND u.deleted_at IS NULL', [q.chatId, me.id]);
      others = rows.map((r) => r.user_id);
    } else others = await chatUsers(db, [q.userId!]);
    const cantOpen = await whoCantOpen(db, others, q.records);
    await audit(db, req, 'chat.share_checked', q.chatId ?? null, { records: q.records, cantOpen: cantOpen.length });
    return { cantOpen } satisfies ChatShareCheckResult;
  });

  /** The chats about a record: where it was shared, in chats the person is in. */
  for (const type of CHAT_RECORD_TYPES) {
    app.get(`/api/chats/about/${type}/:id`, { preHandler: [requirePermission(db, 'chat.use'), requirePermission(db, CHAT_RECORD_PERMISSION[type])] }, async (req) => {
      const { id } = idParams.parse(req.params);
      const me = viewer(req);
      const record = (await resolveRecords(db, me, [{ type, id }], ws)).get(`${type}:${id}`)!;
      if (record.view.access === 'none') throw new HttpError(404, 'not_found', 'This record isn’t available.');
      const { rows } = await db.query<{ id: string; seq: string; chat_id: string; chat_name: string; author_id: string; author_name: string; body: string; created_at: Date; replies: number }>(
        `SELECT m.id, m.seq, m.chat_id, ${chatNameSql('c', '$1')} AS chat_name, a.id AS author_id, a.name AS author_name, left(m.body, 200) AS body, m.created_at,
                (SELECT count(*)::int FROM chat_messages x WHERE x.reply_to_id = m.id AND x.deleted_at IS NULL) AS replies
           FROM chat_message_records r
           JOIN chat_messages m ON m.id = r.message_id AND m.deleted_at IS NULL
           JOIN chats c ON c.id = m.chat_id AND c.deleted_at IS NULL
           JOIN chat_members cm ON cm.chat_id = c.id AND cm.user_id = $1 AND cm.left_at IS NULL AND m.seq > cm.visible_from_seq
           JOIN users a ON a.id = m.author_user_id
          WHERE r.entity_type = $2 AND r.entity_id = $3
          ORDER BY m.seq DESC LIMIT ${SHARES_LIMIT}`,
        [me.id, type, id],
      );
      await audit(db, req, 'chat.record_shares_viewed', id, { count: rows.length }, type);
      return {
        shares: rows.map((r) => ({ messageId: r.id, seq: Number(r.seq), chatId: r.chat_id, chatName: r.chat_name, author: { id: r.author_id, name: r.author_name }, body: r.body, createdAt: r.created_at.toISOString(), replies: r.replies })),
      } satisfies ChatAbout;
    });
  }

  // ─── Phone alerts ───

  app.get('/api/chats/alerts', alerts, async () => ({ publicKey: push?.publicKey ?? null }) satisfies PushStatus);

  /** Is this device's subscription still this person's? (Someone else may have signed in on it since.) */
  app.post('/api/chats/alerts/check', alerts, async (req) => {
    const { endpoint } = pushEndpointSchema.parse(req.body);
    const { rowCount } = await db.query('SELECT 1 FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [endpoint, viewer(req).id]);
    return { mine: !!rowCount };
  });

  app.post('/api/chats/alerts/subscribe', alerts, async (req, reply) => {
    const body = pushSubscribeSchema.parse(req.body);
    if (!push) throw new HttpError(409, 'not_configured', 'Phone alerts aren’t set up yet.');
    if (!isPushService(body.endpoint)) throw new HttpError(400, 'unsupported_browser', 'This browser’s alerts aren’t supported. Try Chrome, Edge, Firefox or Safari.');
    await withTransaction(db, async (tx) => {
      await tx.query(
        `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4)
         ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
        [viewer(req).id, body.endpoint, body.keys.p256dh, body.keys.auth],
      );
      await audit(tx, req, 'chat.alerts_changed', viewer(req).id, { on: true }, 'user');
    });
    return reply.code(204).send();
  });

  app.post('/api/chats/alerts/unsubscribe', alerts, async (req, reply) => {
    const { endpoint } = pushEndpointSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rowCount } = await tx.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [endpoint, viewer(req).id]);
      if (rowCount) await audit(tx, req, 'chat.alerts_changed', viewer(req).id, { on: false }, 'user');
    });
    return reply.code(204).send();
  });
}
