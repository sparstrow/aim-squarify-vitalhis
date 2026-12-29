import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  chatAboutSchema,
  chatAllSchema,
  chatDetailSchema,
  chatListSchema,
  chatMessageSchema,
  chatMessagesSchema,
  chatPeopleSchema,
  chatRecordResultsSchema,
  chatSearchResultsSchema,
  chatShareCheckResultSchema,
  chatUnreadSchema,
  pushStatusSchema,
  type ChatMessage,
  type ChatRecord,
} from '@vitalhis/shared';
import { buildApp } from '../src/app.ts';
import { createApiKey } from '../src/auth/api-keys.ts';
import { createChatLive } from '../src/lib/chat-live.ts';
import { sendChatAlerts, type PushSender, type PushTarget } from '../src/lib/push.ts';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-chat';
const OTHER_WS = 'ws-chat-other';
const pw = 'password-1234';

const OWNER = { email: 'owner@example.test', name: 'Olivia Owner', role: 'owner' as const, password: pw };
const ADMIN = { email: 'admin@example.test', name: 'Adam Admin', role: 'admin' as const, password: pw };
const NO_BILL = { email: 'nobill@example.test', name: 'Nora NoBilling', role: 'admin_no_billing' as const, password: pw };
const SCHED = { email: 'sched@example.test', name: 'Sam Scheduler', role: 'scheduler' as const, password: pw };
const ACCT = { email: 'acct@example.test', name: 'Alex Accountant', role: 'accountant' as const, password: pw };
const THERAPIST_A = { email: 'taylor@example.test', name: 'Taylor Therapist', role: 'staff' as const, password: pw };
const THERAPIST_B = { email: 'morgan@example.test', name: 'Morgan Therapist', role: 'staff' as const, password: pw };
const ASSISTANT = { email: 'assistant@example.test', name: 'Bot Assistant', role: 'assistant' as const, password: pw };
const INACTIVE = { email: 'inactive@example.test', name: 'Ivy Inactive', role: 'scheduler' as const, password: pw };

let t: TestCtx;
let owner: Record<string, string>;
let admin: Record<string, string>;
let noBill: Record<string, string>;
let sched: Record<string, string>;
let acct: Record<string, string>;
let therapistA: Record<string, string>;
let therapistB: Record<string, string>;
let assistant: Record<string, string>;

let ownerId: string;
let adminId: string;
let noBillId: string;
let schedId: string;
let acctId: string;
let therapistAId: string;
let therapistBId: string;
let assistantId: string;
let inactiveId: string;

let clientId: string;
let otherWsClientId: string;
let staffAId: string;
let staffBId: string;
let sessionOwnId: string;
let sessionOtherId: string;
let sessionOtherWsId: string;

const req = (
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  headers: Record<string, string>,
  payload?: unknown,
  app = t.app,
) => app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });

const sendMsg = async (
  chatId: string,
  headers: Record<string, string>,
  payload: Partial<{ body: string; records: { type: 'appointment' | 'client' | 'staff'; id: string }[]; mentions: string[]; replyToId: string | null; clientKey: string }> = {},
) => {
  const res = await req('POST', `/api/chats/${chatId}/messages`, headers, {
    body: payload.body ?? '',
    records: payload.records ?? [],
    mentions: payload.mentions ?? [],
    replyToId: payload.replyToId ?? null,
    clientKey: payload.clientKey ?? randomUUID(),
  });
  return res;
};

const lastAudit = async (action: string) =>
  (await t.db.query(`SELECT entity_type, entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS });
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic'), ($2, 'Other')`, [WS, OTHER_WS]);

  ownerId = await createUser(t.db, OWNER, { userId: null, via: 'cli' });
  adminId = await createUser(t.db, ADMIN, { userId: null, via: 'cli' });
  noBillId = await createUser(t.db, NO_BILL, { userId: null, via: 'cli' });
  schedId = await createUser(t.db, SCHED, { userId: null, via: 'cli' });
  acctId = await createUser(t.db, ACCT, { userId: null, via: 'cli' });
  therapistAId = await createUser(t.db, THERAPIST_A, { userId: null, via: 'cli' });
  therapistBId = await createUser(t.db, THERAPIST_B, { userId: null, via: 'cli' });
  assistantId = await createUser(t.db, ASSISTANT, { userId: null, via: 'cli' });
  inactiveId = await createUser(t.db, INACTIVE, { userId: null, via: 'cli' });
  await t.db.query(`UPDATE users SET is_active = false WHERE id = $1`, [inactiveId]);

  owner = await signIn(t, OWNER.email, pw);
  admin = await signIn(t, ADMIN.email, pw);
  noBill = await signIn(t, NO_BILL.email, pw);
  sched = await signIn(t, SCHED.email, pw);
  acct = await signIn(t, ACCT.email, pw);
  therapistA = await signIn(t, THERAPIST_A.email, pw);
  therapistB = await signIn(t, THERAPIST_B.email, pw);
  assistant = await signIn(t, ASSISTANT.email, pw);

  clientId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO clients (workspace_id, clockify_project_id, name, care_status) VALUES ($1, 'p-zebra', 'UniqueClientZebra', 'active') RETURNING id`,
      [WS],
    )
  ).rows[0]!.id;
  otherWsClientId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO clients (workspace_id, clockify_project_id, name, care_status) VALUES ($1, 'p-other', 'OtherWsClient', 'active') RETURNING id`,
      [OTHER_WS],
    )
  ).rows[0]!.id;

  staffAId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO staff (workspace_id, clockify_user_id, name, full_name, job_title, user_id, name_seen_at)
       VALUES ($1, 'cu-taylor', 'Taylor T.', 'Taylor FullName', 'SLP', $2, now()) RETURNING id`,
      [WS, therapistAId],
    )
  ).rows[0]!.id;
  staffBId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO staff (workspace_id, clockify_user_id, name, full_name, job_title, user_id, name_seen_at)
       VALUES ($1, 'cu-morgan', 'Morgan M.', 'Morgan FullName', 'OT', $2, now()) RETURNING id`,
      [WS, therapistBId],
    )
  ).rows[0]!.id;

  // Clinic day 2026-03-04 in America/Toronto (10:00 AM and 11:00 AM local).
  sessionOwnId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries
         (workspace_id, clockify_id, clockify_user_id, project_name, task_name, user_name, location, room, session_status, start_at, end_at, raw, source_hash)
       VALUES
         ($1, 'ce-own', 'cu-taylor', 'UniqueClientZebra', 'Speech Therapy', 'Taylor T.', 'Oakville', 'Room 1', 'Cancellation - Late (Billable)',
          '2026-03-04T15:00:00Z'::timestamptz, '2026-03-04T16:00:00Z'::timestamptz, '{}', 'h1')
       RETURNING id`,
      [WS],
    )
  ).rows[0]!.id;
  sessionOtherId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries
         (workspace_id, clockify_id, clockify_user_id, project_name, task_name, user_name, location, room, session_status, start_at, end_at, raw, source_hash)
       VALUES
         ($1, 'ce-other', 'cu-morgan', 'SecretOtherClient', 'Occupational Therapy', 'Morgan M.', 'Oakville', 'Room 2', 'No Show (Non-Billable)',
          '2026-03-04T16:00:00Z'::timestamptz, '2026-03-04T17:00:00Z'::timestamptz, '{}', 'h2')
       RETURNING id`,
      [WS],
    )
  ).rows[0]!.id;
  sessionOtherWsId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries
         (workspace_id, clockify_id, clockify_user_id, project_name, task_name, user_name, start_at, end_at, raw, source_hash)
       VALUES
         ($1, 'ce-other-ws', 'cu-other', 'OtherWsClient', 'ABA', 'Other Staff',
          '2026-03-04T17:00:00Z'::timestamptz, '2026-03-04T18:00:00Z'::timestamptz, '{}', 'h3')
       RETURNING id`,
      [OTHER_WS],
    )
  ).rows[0]!.id;
});
afterAll(async () => t?.close());

describe('direct chats and people', () => {
  it('creates a direct chat once whichever side starts it and refuses self, inactive, and assistant', async () => {
    const peopleRes = await req('GET', '/api/chats/people', sched);
    expect(peopleRes.statusCode).toBe(200);
    const peopleIds = chatPeopleSchema.parse(peopleRes.json()).people.map((p) => p.id);
    expect(peopleIds).not.toContain(schedId);
    expect(peopleIds).not.toContain(assistantId);
    expect(peopleIds).not.toContain(inactiveId);
    expect(peopleIds).toContain(therapistAId);

    // Self, inactive, and assistant are refused.
    expect((await req('POST', '/api/chats/direct', sched, { userId: schedId })).statusCode).toBe(400);
    expect((await req('POST', '/api/chats/direct', sched, { userId: inactiveId })).statusCode).toBe(400);
    expect((await req('POST', '/api/chats/direct', sched, { userId: assistantId })).statusCode).toBe(400);

    // Side A starts it.
    const aRes = await req('POST', '/api/chats/direct', sched, { userId: therapistAId });
    expect(aRes.statusCode).toBe(200);
    const chatA = chatDetailSchema.parse(aRes.json());
    expect(chatA).toMatchObject({ kind: 'direct', name: THERAPIST_A.name, isMember: true, isAdmin: false });
    expect(chatA.members.map((m) => m.id).sort()).toEqual([schedId, therapistAId].sort());

    // Side B starts it — gets the exact same chat, no duplicate row.
    const bRes = await req('POST', '/api/chats/direct', therapistA, { userId: schedId });
    expect(bRes.statusCode).toBe(200);
    const chatB = chatDetailSchema.parse(bRes.json());
    expect(chatB.id).toBe(chatA.id);
    expect(chatB.name).toBe(SCHED.name);

    const { rows } = await t.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM chats WHERE kind = 'direct'`);
    expect(rows[0]!.n).toBe(1);

    // Group-only mutations are refused on direct chats.
    expect((await req('PATCH', `/api/chats/${chatA.id}`, sched, { name: 'Nope' })).statusCode).toBe(400);
    expect((await req('POST', `/api/chats/${chatA.id}/members`, sched, { userIds: [acctId] })).statusCode).toBe(400);
    expect((await req('DELETE', `/api/chats/${chatA.id}/members/${therapistAId}`, sched)).statusCode).toBe(400);
    expect((await req('PATCH', `/api/chats/${chatA.id}/members/${therapistAId}`, sched, { isAdmin: true })).statusCode).toBe(400);
  });
});

describe('groups and membership rules', () => {
  it('never makes someone whose account is off the only admin', async () => {
    const group = (await req('POST', '/api/chats', sched, { name: 'Leavers', userIds: [therapistAId] })).json() as { id: string };
    await tick();
    await req('POST', `/api/chats/${group.id}/members`, sched, { userIds: [therapistBId] });
    await t.db.query('UPDATE users SET is_active = false WHERE id = $1', [therapistAId]);
    expect((await req('DELETE', `/api/chats/${group.id}/members/${schedId}`, sched)).statusCode).toBe(204);
    await t.db.query('UPDATE users SET is_active = true WHERE id = $1', [therapistAId]);
    const { rows } = await t.db.query(`SELECT user_id FROM chat_members WHERE chat_id = $1 AND is_admin`, [group.id]);
    expect(rows).toEqual([{ user_id: therapistBId }]);
  });

  it('lets nobody post who is being removed at the same moment', async () => {
    const group = (await req('POST', '/api/chats', sched, { name: 'Race', userIds: [therapistAId] })).json() as { id: string };
    const hold = await t.db.connect();
    await hold.query('BEGIN');
    await hold.query('SELECT 1 FROM chats WHERE id = $1 FOR UPDATE', [group.id]);
    const sending = req('POST', `/api/chats/${group.id}/messages`, therapistA, { body: 'Too late', clientKey: randomUUID() });
    await tick(150);
    await hold.query('UPDATE chat_members SET left_at = now() WHERE chat_id = $1 AND user_id = $2', [group.id, therapistAId]);
    await hold.query('COMMIT');
    hold.release();
    expect((await sending).statusCode).toBe(404);
  });

  it('enforces create, rename, add, remove, leave, admin rules, last admin 400, and oldest-member promotion', async () => {
    const createdRes = await req('POST', '/api/chats', sched, { name: 'Morning Huddle', userIds: [therapistAId] });
    expect(createdRes.statusCode).toBe(201);
    const group = chatDetailSchema.parse(createdRes.json());
    expect(group).toMatchObject({ kind: 'group', name: 'Morning Huddle', isMember: true, isAdmin: true });
    expect(group.members.find((m) => m.id === schedId)?.isAdmin).toBe(true);
    expect(group.members.find((m) => m.id === therapistAId)?.isAdmin).toBe(false);

    // Non-admin gets 403 on rename, add, remove-other, and admin toggle.
    expect((await req('PATCH', `/api/chats/${group.id}`, therapistA, { name: 'Hijacked' })).statusCode).toBe(403);
    expect((await req('POST', `/api/chats/${group.id}/members`, therapistA, { userIds: [therapistBId] })).statusCode).toBe(403);
    expect((await req('DELETE', `/api/chats/${group.id}/members/${schedId}`, therapistA)).statusCode).toBe(403);
    expect((await req('PATCH', `/api/chats/${group.id}/members/${therapistAId}`, therapistA, { isAdmin: true })).statusCode).toBe(403);

    // Admin renames group.
    const renamed = await req('PATCH', `/api/chats/${group.id}`, sched, { name: 'Afternoon Huddle' });
    expect(renamed.statusCode).toBe(200);
    expect(chatDetailSchema.parse(renamed.json()).name).toBe('Afternoon Huddle');

    // Last admin cannot demote themselves (400).
    const demoteLast = await req('PATCH', `/api/chats/${group.id}/members/${schedId}`, sched, { isAdmin: false });
    expect(demoteLast.statusCode).toBe(400);
    expect(demoteLast.json().error.code).toBe('last_admin');

    // Add Therapist B later so Therapist A has an earlier joined_at than Therapist B.
    await tick();
    const added = await req('POST', `/api/chats/${group.id}/members`, sched, { userIds: [therapistBId] });
    expect(added.statusCode).toBe(200);
    expect(chatDetailSchema.parse(added.json()).members.map((m) => m.id).sort()).toEqual([schedId, therapistAId, therapistBId].sort());

    // Admin can promote and demote another member.
    const promoted = await req('PATCH', `/api/chats/${group.id}/members/${therapistBId}`, sched, { isAdmin: true });
    expect(promoted.statusCode).toBe(200);
    expect(chatDetailSchema.parse(promoted.json()).members.find((m) => m.id === therapistBId)?.isAdmin).toBe(true);
    const demoted = await req('PATCH', `/api/chats/${group.id}/members/${therapistBId}`, sched, { isAdmin: false });
    expect(demoted.statusCode).toBe(200);
    expect(chatDetailSchema.parse(demoted.json()).members.find((m) => m.id === therapistBId)?.isAdmin).toBe(false);

    // When the only admin (Sched) leaves, the oldest remaining member (Therapist A) is promoted.
    expect((await req('DELETE', `/api/chats/${group.id}/members/${schedId}`, sched)).statusCode).toBe(204);
    const afterLeave = chatDetailSchema.parse((await req('GET', `/api/chats/${group.id}`, therapistA)).json());
    expect(afterLeave.isAdmin).toBe(true);
    expect(afterLeave.members.find((m) => m.id === therapistAId)?.isAdmin).toBe(true);
    expect(afterLeave.members.find((m) => m.id === therapistBId)?.isAdmin).toBe(false);

    // Newly promoted admin (Therapist A) can remove Therapist B.
    expect((await req('DELETE', `/api/chats/${group.id}/members/${therapistBId}`, therapistA)).statusCode).toBe(204);
    expect((await req('GET', `/api/chats/${group.id}`, therapistB)).statusCode).toBe(404);

    // Last member leaves -> group is soft-deleted.
    expect((await req('DELETE', `/api/chats/${group.id}/members/${therapistAId}`, therapistA)).statusCode).toBe(204);
    const { rows: deletedCheck } = await t.db.query<{ deleted_at: Date | null }>(`SELECT deleted_at FROM chats WHERE id = $1`, [group.id]);
    expect(deletedCheck[0]!.deleted_at).not.toBeNull();
  });
});

describe('non-member isolation and join/remove visibility', () => {
  let groupId: string;
  let beforeMsg: ChatMessage;

  beforeAll(async () => {
    const res = await req('POST', '/api/chats', sched, { name: 'Isolation Group', userIds: [therapistAId] });
    groupId = res.json().id as string;
    const msgRes = await sendMsg(groupId, sched, {
      body: 'BEFORE_JOIN_SECRET_ALPHA',
      records: [{ type: 'client', id: clientId }],
    });
    expect(msgRes.statusCode).toBe(201);
    beforeMsg = chatMessageSchema.parse(msgRes.json());
  });

  it('returns 404 to non-members on every chat and message route', async () => {
    expect((await req('GET', `/api/chats/${groupId}`, acct)).statusCode).toBe(404);
    expect((await req('PATCH', `/api/chats/${groupId}`, acct, { name: 'Sneak' })).statusCode).toBe(404);
    expect((await req('POST', `/api/chats/${groupId}/messages/query`, acct, {})).statusCode).toBe(404);
    expect((await sendMsg(groupId, acct, { body: 'Sneak' })).statusCode).toBe(404);
    expect((await req('PATCH', `/api/chats/messages/${beforeMsg.id}`, acct, { body: 'Sneak edit' })).statusCode).toBe(404);
    expect((await req('DELETE', `/api/chats/messages/${beforeMsg.id}`, acct)).statusCode).toBe(404);
    expect((await req('PUT', `/api/chats/messages/${beforeMsg.id}/reaction`, acct, { emoji: '👍' })).statusCode).toBe(404);
    expect((await req('POST', `/api/chats/${groupId}/read`, acct, { seq: beforeMsg.seq })).statusCode).toBe(404);
    expect((await req('POST', `/api/chats/${groupId}/typing`, acct)).statusCode).toBe(404);
    expect((await req('PUT', `/api/chats/${groupId}/mute`, acct, { muted: true })).statusCode).toBe(404);
    expect((await req('POST', `/api/chats/${groupId}/members`, acct, { userIds: [therapistBId] })).statusCode).toBe(404);
    expect((await req('DELETE', `/api/chats/${groupId}/members/${schedId}`, acct)).statusCode).toBe(404);
    expect((await req('DELETE', `/api/chats/${groupId}/members/${acctId}`, acct)).statusCode).toBe(404);
    expect((await req('PATCH', `/api/chats/${groupId}/members/${schedId}`, acct, { isAdmin: false })).statusCode).toBe(404);
    expect((await req('POST', '/api/chats/search', acct, { search: 'BEFORE_JOIN', chatId: groupId })).statusCode).toBe(404);
    expect((await req('POST', '/api/chats/share-check', acct, { chatId: groupId, records: [{ type: 'client', id: clientId }] })).statusCode).toBe(404);
  });

  it('hides prior messages from someone added later (query, quote, search, about) and resets visibility on remove/re-add', async () => {
    // Add Acct after beforeMsg was sent.
    expect((await req('POST', `/api/chats/${groupId}/members`, sched, { userIds: [acctId] })).statusCode).toBe(200);

    // Sched replies to beforeMsg after Acct joined.
    const replyRes = await sendMsg(groupId, sched, { body: 'AFTER_JOIN_REPLY_BETA', replyToId: beforeMsg.id });
    expect(replyRes.statusCode).toBe(201);
    const replyMsg = chatMessageSchema.parse(replyRes.json());
    expect(replyMsg.replyTo?.id).toBe(beforeMsg.id);

    // Acct queries messages: sees the added event and replyMsg, never beforeMsg, and replyTo is null.
    const qRes = await req('POST', `/api/chats/${groupId}/messages/query`, acct, {});
    expect(qRes.statusCode).toBe(200);
    expect(qRes.body).not.toContain('BEFORE_JOIN_SECRET_ALPHA');
    const qParsed = chatMessagesSchema.parse(qRes.json());
    expect(qParsed.messages.some((m) => m.id === beforeMsg.id)).toBe(false);
    const seenReply = qParsed.messages.find((m) => m.id === replyMsg.id)!;
    expect(seenReply.replyTo).toBeNull();

    // Acct cannot quote, react to, edit, or delete beforeMsg.
    expect((await sendMsg(groupId, acct, { body: 'Try quote', replyToId: beforeMsg.id })).statusCode).toBe(404);
    expect((await req('PUT', `/api/chats/messages/${beforeMsg.id}/reaction`, acct, { emoji: '👍' })).statusCode).toBe(404);

    // Search (both in-chat and global) hides beforeMsg from Acct.
    const sInChat = chatSearchResultsSchema.parse((await req('POST', '/api/chats/search', acct, { search: 'BEFORE_JOIN_SECRET', chatId: groupId })).json());
    expect(sInChat.results).toEqual([]);
    const sGlobal = chatSearchResultsSchema.parse((await req('POST', '/api/chats/search', acct, { search: 'BEFORE_JOIN_SECRET' })).json());
    expect(sGlobal.results).toEqual([]);

    // About endpoint hides beforeMsg's client share from Acct (while Sched still sees it).
    const aboutAcct = chatAboutSchema.parse((await req('GET', `/api/chats/about/client/${clientId}`, acct)).json());
    expect(aboutAcct.shares.some((s) => s.messageId === beforeMsg.id)).toBe(false);
    const aboutSched = chatAboutSchema.parse((await req('GET', `/api/chats/about/client/${clientId}`, sched)).json());
    expect(aboutSched.shares.some((s) => s.messageId === beforeMsg.id)).toBe(true);

    // Remove Acct -> loses all access.
    expect((await req('DELETE', `/api/chats/${groupId}/members/${acctId}`, sched)).statusCode).toBe(204);
    expect((await req('GET', `/api/chats/${groupId}`, acct)).statusCode).toBe(404);
    expect((await req('POST', `/api/chats/${groupId}/messages/query`, acct, {})).statusCode).toBe(404);
    expect((await sendMsg(groupId, acct, { body: 'After removal' })).statusCode).toBe(404);
    const listWhileOut = chatListSchema.parse((await req('GET', '/api/chats', acct)).json());
    expect(listWhileOut.chats.some((c) => c.id === groupId)).toBe(false);

    // While Acct is removed, Sched sends a message.
    const whileAwayRes = await sendMsg(groupId, sched, { body: 'WHILE_REMOVED_SECRET_GAMMA' });
    expect(whileAwayRes.statusCode).toBe(201);

    // Re-add Acct -> sees ONLY from re-add onwards (not beforeMsg, not replyMsg, not whileAway).
    expect((await req('POST', `/api/chats/${groupId}/members`, sched, { userIds: [acctId] })).statusCode).toBe(200);
    const afterReaddRes = await sendMsg(groupId, sched, { body: 'AFTER_READD_VISIBLE_DELTA' });
    expect(afterReaddRes.statusCode).toBe(201);

    const readdQ = await req('POST', `/api/chats/${groupId}/messages/query`, acct, {});
    expect(readdQ.statusCode).toBe(200);
    expect(readdQ.body).not.toContain('BEFORE_JOIN_SECRET_ALPHA');
    expect(readdQ.body).not.toContain('AFTER_JOIN_REPLY_BETA');
    expect(readdQ.body).not.toContain('WHILE_REMOVED_SECRET_GAMMA');
    const readdMsgs = chatMessagesSchema.parse(readdQ.json()).messages;
    expect(readdMsgs.some((m) => m.body === 'AFTER_READD_VISIBLE_DELTA')).toBe(true);
    expect(readdMsgs.some((m) => m.event?.type === 'added')).toBe(true);

    const searchAfterReadd = chatSearchResultsSchema.parse((await req('POST', '/api/chats/search', acct, { search: 'WHILE_REMOVED_SECRET', chatId: groupId })).json());
    expect(searchAfterReadd.results).toEqual([]);
  });
});

describe('messages, unread, replies, edit/delete windows, idempotency, reactions, concurrency', () => {
  it('tracks unread counts, mute, mentions, and read watermark that never goes backwards or past newest', async () => {
    const groupId = (await req('POST', '/api/chats', sched, { name: 'Unread Room', userIds: [acctId] })).json().id as string;

    const baseUnread = chatUnreadSchema.parse((await req('GET', '/api/chats/unread', acct)).json()).chats;

    const m1 = chatMessageSchema.parse((await sendMsg(groupId, sched, { body: 'First ping' })).json());
    const m2 = chatMessageSchema.parse((await sendMsg(groupId, sched, { body: 'Second ping' })).json());

    const list1 = chatListSchema.parse((await req('GET', '/api/chats', acct)).json());
    expect(list1.chats.find((c) => c.id === groupId)).toMatchObject({ unread: 2, muted: false, mentioned: false });
    expect(chatUnreadSchema.parse((await req('GET', '/api/chats/unread', acct)).json()).chats).toBe(baseUnread + 1);
    // Author's own messages are not unread.
    expect(chatListSchema.parse((await req('GET', '/api/chats', sched)).json()).chats.find((c) => c.id === groupId)?.unread).toBe(0);

    // Mute suppresses badge count when not mentioned.
    expect((await req('PUT', `/api/chats/${groupId}/mute`, acct, { muted: true })).statusCode).toBe(204);
    expect(chatListSchema.parse((await req('GET', '/api/chats', acct)).json()).chats.find((c) => c.id === groupId)).toMatchObject({ unread: 2, muted: true, mentioned: false });
    expect(chatUnreadSchema.parse((await req('GET', '/api/chats/unread', acct)).json()).chats).toBe(baseUnread);

    // Mention wakes badge count even while muted.
    const m3 = chatMessageSchema.parse((await sendMsg(groupId, sched, { body: 'Hey @Alex', mentions: [acctId] })).json());
    expect(m3.mentions).toEqual([{ id: acctId, name: ACCT.name }]);
    expect(chatListSchema.parse((await req('GET', '/api/chats', acct)).json()).chats.find((c) => c.id === groupId)).toMatchObject({ unread: 3, muted: true, mentioned: true });
    expect(chatUnreadSchema.parse((await req('GET', '/api/chats/unread', acct)).json()).chats).toBe(baseUnread + 1);

    // Read watermark clamps to newest message (never past newest) and never goes backwards.
    expect((await req('POST', `/api/chats/${groupId}/read`, acct, { seq: m3.seq + 50_000 })).statusCode).toBe(204);
    expect(chatDetailSchema.parse((await req('GET', `/api/chats/${groupId}`, acct)).json()).lastReadSeq).toBe(m3.seq);

    expect((await req('POST', `/api/chats/${groupId}/read`, acct, { seq: m1.seq })).statusCode).toBe(204);
    expect(chatDetailSchema.parse((await req('GET', `/api/chats/${groupId}`, acct)).json()).lastReadSeq).toBe(m3.seq);

    expect(chatListSchema.parse((await req('GET', '/api/chats', acct)).json()).chats.find((c) => c.id === groupId)).toMatchObject({ unread: 0, mentioned: false });
    expect(chatUnreadSchema.parse((await req('GET', '/api/chats/unread', acct)).json()).chats).toBe(baseUnread);
    expect(m2.seq).toBeGreaterThan(m1.seq);
  });

  it('supports replies, edit history + 15 min window, delete 60 min window, and never leaks deleted text anywhere', async () => {
    const groupId = (await req('POST', '/api/chats', sched, { name: 'Edit Delete Room', userIds: [acctId] })).json().id as string;

    const origRes = await sendMsg(groupId, sched, {
      body: 'ORIG_PHI_TEXT_111',
      records: [{ type: 'client', id: clientId }],
    });
    expect(origRes.statusCode).toBe(201);
    const orig = chatMessageSchema.parse(origRes.json());
    expect(orig.editableUntil).not.toBeNull();
    expect(orig.deletableUntil).not.toBeNull();

    // Acct replies to orig.
    const replyRes = await sendMsg(groupId, acct, { body: 'Quoting the message', replyToId: orig.id });
    expect(replyRes.statusCode).toBe(201);
    const reply = chatMessageSchema.parse(replyRes.json());
    expect(reply.replyTo).toMatchObject({ id: orig.id, seq: orig.seq, body: 'ORIG_PHI_TEXT_111', deleted: false });
    expect(reply.replyTo?.records).toHaveLength(1);

    // Someone else cannot edit or delete Sched's message.
    expect((await req('PATCH', `/api/chats/messages/${orig.id}`, acct, { body: 'Not mine' })).statusCode).toBe(403);
    expect((await req('DELETE', `/api/chats/messages/${orig.id}`, acct)).statusCode).toBe(403);

    // Edit keeps old text in chat_message_edits.
    const editRes = await req('PATCH', `/api/chats/messages/${orig.id}`, sched, { body: 'EDITED_DOOMED_SENTINEL_222' });
    expect(editRes.statusCode).toBe(200);
    const edited = chatMessageSchema.parse(editRes.json());
    expect(edited.body).toBe('EDITED_DOOMED_SENTINEL_222');
    expect(edited.editedAt).not.toBeNull();

    const { rows: edits } = await t.db.query<{ body: string }>(`SELECT body FROM chat_message_edits WHERE message_id = $1`, [orig.id]);
    expect(edits).toEqual([{ body: 'ORIG_PHI_TEXT_111' }]);

    // After 15 min, editing is refused (409), while deleting is still allowed (< 60 min).
    await t.db.query(`UPDATE chat_messages SET created_at = now() - interval '16 minutes' WHERE id = $1`, [orig.id]);
    const tooLateEdit = await req('PATCH', `/api/chats/messages/${orig.id}`, sched, { body: 'Too late' });
    expect(tooLateEdit.statusCode).toBe(409);
    const after16 = chatMessagesSchema.parse((await req('POST', `/api/chats/${groupId}/messages/query`, sched, { ids: [orig.id] })).json()).messages[0]!;
    expect(after16.editableUntil).toBeNull();
    expect(after16.deletableUntil).not.toBeNull();

    // After 60 min, deleting is refused (409).
    const oldMsg = chatMessageSchema.parse((await sendMsg(groupId, sched, { body: 'Old permanent message' })).json());
    await t.db.query(`UPDATE chat_messages SET created_at = now() - interval '61 minutes' WHERE id = $1`, [oldMsg.id]);
    expect((await req('DELETE', `/api/chats/messages/${oldMsg.id}`, sched)).statusCode).toBe(409);
    const after61 = chatMessagesSchema.parse((await req('POST', `/api/chats/${groupId}/messages/query`, sched, { ids: [oldMsg.id] })).json()).messages[0]!;
    expect(after61.editableUntil).toBeNull();
    expect(after61.deletableUntil).toBeNull();

    // Delete orig (within 60 min) AND send+delete a latest message so chat list `last` hits a deleted row too.
    expect((await req('DELETE', `/api/chats/messages/${orig.id}`, sched)).statusCode).toBe(204);
    const lastMsg = chatMessageSchema.parse((await sendMsg(groupId, sched, { body: 'DELETED_LAST_SENTINEL_333', records: [{ type: 'client', id: clientId }] })).json());
    expect((await req('DELETE', `/api/chats/messages/${lastMsg.id}`, sched)).statusCode).toBe(204);

    // Deleted text must NEVER appear anywhere: messages, quote, list, search, about.
    const msgsRes = await req('POST', `/api/chats/${groupId}/messages/query`, sched, {});
    expect(msgsRes.statusCode).toBe(200);
    expect(msgsRes.body).not.toContain('EDITED_DOOMED_SENTINEL_222');
    expect(msgsRes.body).not.toContain('ORIG_PHI_TEXT_111');
    expect(msgsRes.body).not.toContain('DELETED_LAST_SENTINEL_333');
    const msgs = chatMessagesSchema.parse(msgsRes.json()).messages;
    const deletedOrig = msgs.find((m) => m.id === orig.id)!;
    expect(deletedOrig).toMatchObject({ deleted: true, body: '', records: [], mentions: [], reactions: [], replyTo: null, editedAt: null });
    const quotingReply = msgs.find((m) => m.id === reply.id)!;
    expect(quotingReply.replyTo).toMatchObject({ id: orig.id, deleted: true, body: '', records: [] });

    const listRes = await req('GET', '/api/chats', sched);
    expect(listRes.body).not.toContain('DELETED_LAST_SENTINEL_333');
    expect(listRes.body).not.toContain('EDITED_DOOMED_SENTINEL_222');
    const summary = chatListSchema.parse(listRes.json()).chats.find((c) => c.id === groupId)!;
    expect(summary.last).toMatchObject({ deleted: true, body: '', recordTypes: [] });

    expect(chatSearchResultsSchema.parse((await req('POST', '/api/chats/search', sched, { search: 'EDITED_DOOMED_SENTINEL' })).json()).results).toEqual([]);
    expect(chatSearchResultsSchema.parse((await req('POST', '/api/chats/search', sched, { search: 'DELETED_LAST_SENTINEL' })).json()).results).toEqual([]);

    const aboutRes = await req('GET', `/api/chats/about/client/${clientId}`, sched);
    expect(aboutRes.body).not.toContain('EDITED_DOOMED_SENTINEL_222');
    expect(aboutRes.body).not.toContain('DELETED_LAST_SENTINEL_333');
    const aboutIds = chatAboutSchema.parse(aboutRes.json()).shares.map((s) => s.messageId);
    expect(aboutIds).not.toContain(orig.id);
    expect(aboutIds).not.toContain(lastMsg.id);
  });

  it('deduplicates same clientKey, replaces and clears reactions, and keeps order on concurrent sends', async () => {
    const groupId = (await req('POST', '/api/chats', sched, { name: 'Idempotency & Reactions', userIds: [acctId] })).json().id as string;
    const otherGroupId = (await req('POST', '/api/chats', sched, { name: 'Other Group', userIds: [acctId] })).json().id as string;

    // Same clientKey sent twice creates one message; same key in another chat gets 409.
    const key = randomUUID();
    const first = chatMessageSchema.parse((await sendMsg(groupId, sched, { body: 'Once only', clientKey: key })).json());
    const dup = chatMessageSchema.parse((await sendMsg(groupId, sched, { body: 'Once only', clientKey: key })).json());
    expect(dup.id).toBe(first.id);
    expect(dup.seq).toBe(first.seq);
    expect((await sendMsg(otherGroupId, sched, { body: 'Wrong chat', clientKey: key })).statusCode).toBe(409);

    const { rows: keyRows } = await t.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM chat_messages WHERE client_key = $1`, [key]);
    expect(keyRows[0]!.n).toBe(1);

    // Reactions replace and clear.
    const loadOne = async () => chatMessagesSchema.parse((await req('POST', `/api/chats/${groupId}/messages/query`, sched, { ids: [first.id] })).json()).messages[0]!;
    expect((await req('PUT', `/api/chats/messages/${first.id}/reaction`, sched, { emoji: '👍' })).statusCode).toBe(204);
    expect((await loadOne()).reactions).toEqual([{ emoji: '👍', people: [{ id: schedId, name: SCHED.name }] }]);

    // Choosing a different emoji replaces the previous one.
    expect((await req('PUT', `/api/chats/messages/${first.id}/reaction`, sched, { emoji: '❤️' })).statusCode).toBe(204);
    expect((await loadOne()).reactions).toEqual([{ emoji: '❤️', people: [{ id: schedId, name: SCHED.name }] }]);

    // Another user reacting with the same emoji groups together.
    expect((await req('PUT', `/api/chats/messages/${first.id}/reaction`, acct, { emoji: '❤️' })).statusCode).toBe(204);
    expect((await loadOne()).reactions).toEqual([
      {
        emoji: '❤️',
        people: [
          { id: schedId, name: SCHED.name },
          { id: acctId, name: ACCT.name },
        ],
      },
    ]);

    // Clearing reaction with null.
    expect((await req('PUT', `/api/chats/messages/${first.id}/reaction`, sched, { emoji: null })).statusCode).toBe(204);
    expect((await loadOne()).reactions).toEqual([{ emoji: '❤️', people: [{ id: acctId, name: ACCT.name }] }]);
    expect((await req('PUT', `/api/chats/messages/${first.id}/reaction`, acct, { emoji: null })).statusCode).toBe(204);
    expect((await loadOne()).reactions).toEqual([]);

    // Two concurrent sends keep strict order.
    const [r1, r2] = await Promise.all([
      sendMsg(groupId, sched, { body: 'Concurrent A' }),
      sendMsg(groupId, acct, { body: 'Concurrent B' }),
    ]);
    expect(r1.statusCode).toBe(201);
    expect(r2.statusCode).toBe(201);
    const c1 = chatMessageSchema.parse(r1.json());
    const c2 = chatMessageSchema.parse(r2.json());
    expect(c1.seq).not.toBe(c2.seq);
    const expectedOrder = [c1, c2].sort((a, b) => a.seq - b.seq).map((m) => m.id);
    const listed = chatMessagesSchema.parse((await req('POST', `/api/chats/${groupId}/messages/query`, sched, { after: first.seq })).json());
    expect(listed.messages.map((m) => m.id)).toEqual(expectedOrder);
  });

  it('accepts any single emoji reaction (flag, family, skin-toned hand, heart) and refuses non-emojis', async () => {
    const groupId = (await req('POST', '/api/chats', sched, { name: 'Emoji Validation', userIds: [acctId] })).json().id as string;
    const msg = chatMessageSchema.parse((await sendMsg(groupId, sched, { body: 'React to this' })).json());
    const loadOne = async () => chatMessagesSchema.parse((await req('POST', `/api/chats/${groupId}/messages/query`, sched, { ids: [msg.id] })).json()).messages[0]!;

    for (const emoji of ['🇨🇦', '👨‍👩‍👧‍👦', '👍🏽', '❤️']) {
      const res = await req('PUT', `/api/chats/messages/${msg.id}/reaction`, sched, { emoji });
      expect(res.statusCode, `expected 204 for ${emoji}`).toBe(204);
      expect((await loadOne()).reactions).toEqual([{ emoji, people: [{ id: schedId, name: SCHED.name }] }]);
    }

    for (const bad of ['ok', '👍👍', '<b>', ' ', '5']) {
      const res = await req('PUT', `/api/chats/messages/${msg.id}/reaction`, sched, { emoji: bad });
      expect(res.statusCode, `expected 400 for ${JSON.stringify(bad)}`).toBe(400);
      expect(res.json().error.code).toBe('not_an_emoji');
    }
  });
});

describe('shared records, permissions, billing status, and about', () => {
  let groupId: string;
  let otherGroupId: string;
  let ownShareMsgId: string;
  let restrictedShareMsgId: string;

  beforeAll(async () => {
    groupId = (await req('POST', '/api/chats', sched, { name: 'Records Group', userIds: [therapistAId, therapistBId, noBillId] })).json().id as string;
    otherGroupId = (await req('POST', '/api/chats', sched, { name: 'Sched Owner Only', userIds: [ownerId] })).json().id as string;

    const mOwn = await sendMsg(groupId, sched, {
      body: 'Sharing Taylor session',
      records: [{ type: 'appointment', id: sessionOwnId }],
    });
    expect(mOwn.statusCode).toBe(201);
    ownShareMsgId = mOwn.json().id as string;

    const mRestr = await sendMsg(groupId, sched, {
      body: 'Sharing client, staff, and Morgan session',
      records: [
        { type: 'appointment', id: sessionOtherId },
        { type: 'client', id: clientId },
        { type: 'staff', id: staffBId },
      ],
    });
    expect(mRestr.statusCode).toBe(201);
    restrictedShareMsgId = mRestr.json().id as string;

    // Also share clientId and sessionOwnId in otherGroupId (where neither Therapist A nor NoBill is a member).
    const mOtherGroup = await sendMsg(otherGroupId, sched, {
      body: 'Private sched-owner share',
      records: [
        { type: 'client', id: clientId },
        { type: 'appointment', id: sessionOwnId },
      ],
    });
    expect(mOtherGroup.statusCode).toBe(201);
  });

  it('resolves shared records per viewer: scheduler full, therapist own-only with exact access:none and no names in raw body, billing words hidden without billing.status', async () => {
    // Scheduler sees all records as full, including billing words in status.
    const schedQ = chatMessagesSchema.parse((await req('POST', `/api/chats/${groupId}/messages/query`, sched, { ids: [ownShareMsgId, restrictedShareMsgId] })).json());
    const schedOwnRec = schedQ.messages.find((m) => m.id === ownShareMsgId)!.records[0]!;
    expect(schedOwnRec).toMatchObject({
      type: 'appointment',
      id: sessionOwnId,
      view: {
        access: 'full',
        name: 'UniqueClientZebra',
        session: { serviceName: 'Speech Therapy', staffName: 'Taylor T.', status: { label: 'Cancellation - Late (Billable)', cancelled: true }, deleted: false },
      },
    });
    const schedRestr = schedQ.messages.find((m) => m.id === restrictedShareMsgId)!.records;
    expect(schedRestr.every((r: ChatRecord) => r.view.access === 'full')).toBe(true);
    expect(schedRestr[0]!.view.access === 'full' && schedRestr[0]!.view.session?.status?.label).toBe('No Show (Non-Billable)');
    expect(schedRestr[1]!.view).toMatchObject({ access: 'full', name: 'UniqueClientZebra', detail: 'Active' });
    expect(schedRestr[2]!.view).toMatchObject({ access: 'full', name: 'Morgan FullName', detail: 'OT' });

    // Therapist A sees own session as full...
    const tOwnRes = await req('POST', `/api/chats/${groupId}/messages/query`, therapistA, { ids: [ownShareMsgId] });
    expect(tOwnRes.statusCode).toBe(200);
    expect(chatMessagesSchema.parse(tOwnRes.json()).messages[0]!.records[0]).toMatchObject({
      type: 'appointment',
      id: sessionOwnId,
      view: { access: 'full', name: 'UniqueClientZebra', session: { staffName: 'Taylor T.', deleted: false } },
    });

    // ...and everything else as EXACTLY { access: 'none' } with NO names anywhere in the raw response body.
    const tRestrRes = await req('POST', `/api/chats/${groupId}/messages/query`, therapistA, { ids: [restrictedShareMsgId] });
    expect(tRestrRes.statusCode).toBe(200);
    expect(tRestrRes.body).not.toContain('UniqueClientZebra');
    expect(tRestrRes.body).not.toContain('SecretOtherClient');
    expect(tRestrRes.body).not.toContain('Morgan FullName');
    expect(tRestrRes.body).not.toContain('Morgan M.');
    expect(tRestrRes.body).not.toContain('Occupational Therapy');
    const tRestrRecords = chatMessagesSchema.parse(tRestrRes.json()).messages[0]!.records;
    expect(tRestrRecords).toEqual([
      { type: 'appointment', id: sessionOtherId, view: { access: 'none' } },
      { type: 'client', id: clientId, view: { access: 'none' } },
      { type: 'staff', id: staffBId, view: { access: 'none' } },
    ]);

    // admin_no_billing sees all records as full, with billing words stripped from session status.
    const nbRes = await req('POST', `/api/chats/${groupId}/messages/query`, noBill, { ids: [ownShareMsgId, restrictedShareMsgId] });
    expect(nbRes.statusCode).toBe(200);
    expect(nbRes.body).not.toMatch(/billable/i);
    const nbMsgs = chatMessagesSchema.parse(nbRes.json()).messages;
    const nbOwn = nbMsgs.find((m) => m.id === ownShareMsgId)!.records[0]!.view;
    const nbOther = nbMsgs.find((m) => m.id === restrictedShareMsgId)!.records[0]!.view;
    expect(nbOwn.access === 'full' && nbOwn.session?.status).toEqual({ label: 'Cancellation - Late', cancelled: true });
    expect(nbOther.access === 'full' && nbOther.session?.status).toEqual({ label: 'No Show', cancelled: false });
  });

  it('refuses sharing records the sender cannot open (403) and share-check names exactly who cannot open', async () => {
    // Therapist A cannot share client, staff, or Morgan's session (403), but CAN share own session.
    expect((await sendMsg(groupId, therapistA, { records: [{ type: 'client', id: clientId }] })).statusCode).toBe(403);
    expect((await sendMsg(groupId, therapistA, { records: [{ type: 'staff', id: staffBId }] })).statusCode).toBe(403);
    expect((await sendMsg(groupId, therapistA, { records: [{ type: 'appointment', id: sessionOtherId }] })).statusCode).toBe(403);
    expect((await sendMsg(groupId, therapistA, { records: [{ type: 'appointment', id: sessionOwnId }] })).statusCode).toBe(201);
    expect((await req('POST', '/api/chats/share-check', therapistA, { chatId: groupId, records: [{ type: 'client', id: clientId }] })).statusCode).toBe(403);

    // share-check in group by Sched:
    const clientCheck = chatShareCheckResultSchema.parse(
      (await req('POST', '/api/chats/share-check', sched, { chatId: groupId, records: [{ type: 'client', id: clientId }] })).json(),
    );
    expect(clientCheck.cantOpen).toEqual([
      { id: therapistBId, name: THERAPIST_B.name },
      { id: therapistAId, name: THERAPIST_A.name },
    ]);

    // For Taylor's own session: Taylor and NoBill CAN open it, only Morgan cannot.
    const ownSessionCheck = chatShareCheckResultSchema.parse(
      (await req('POST', '/api/chats/share-check', sched, { chatId: groupId, records: [{ type: 'appointment', id: sessionOwnId }] })).json(),
    );
    expect(ownSessionCheck.cantOpen).toEqual([{ id: therapistBId, name: THERAPIST_B.name }]);

    // Direct userId mode (before starting a direct chat).
    const directCant = chatShareCheckResultSchema.parse(
      (await req('POST', '/api/chats/share-check', sched, { userId: therapistAId, records: [{ type: 'client', id: clientId }] })).json(),
    );
    expect(directCant.cantOpen).toEqual([{ id: therapistAId, name: THERAPIST_A.name }]);
    const directCan = chatShareCheckResultSchema.parse(
      (await req('POST', '/api/chats/share-check', sched, { userId: therapistAId, records: [{ type: 'appointment', id: sessionOwnId }] })).json(),
    );
    expect(directCan.cantOpen).toEqual([]);
  });

  it('respects permissions and own scope in records/search, shows deleted:true on deleted sessions, and scopes about/<type>/<id> to member chats', async () => {
    // Scheduler searches all 3 types within workspace.
    const schedAppts = chatRecordResultsSchema.parse((await req('POST', '/api/chats/records/search', sched, { type: 'appointment', date: '2026-03-04' })).json());
    expect(schedAppts.records.map((r) => r.id)).toEqual([sessionOwnId, sessionOtherId]);
    expect(schedAppts.records.map((r) => r.id)).not.toContain(sessionOtherWsId);

    const schedClients = chatRecordResultsSchema.parse((await req('POST', '/api/chats/records/search', sched, { type: 'client', search: 'UniqueClient' })).json());
    expect(schedClients.records.map((r) => r.id)).toEqual([clientId]);
    expect(schedClients.records.map((r) => r.id)).not.toContain(otherWsClientId);

    const schedStaff = chatRecordResultsSchema.parse((await req('POST', '/api/chats/records/search', sched, { type: 'staff', search: 'FullName' })).json());
    expect(schedStaff.records.map((r) => r.id).sort()).toEqual([staffAId, staffBId].sort());

    // Therapist A: 403 on client/staff search, own-only on appointment search.
    expect((await req('POST', '/api/chats/records/search', therapistA, { type: 'client', search: 'Unique' })).statusCode).toBe(403);
    expect((await req('POST', '/api/chats/records/search', therapistA, { type: 'staff', search: 'Morgan' })).statusCode).toBe(403);
    const therapistAppts = chatRecordResultsSchema.parse((await req('POST', '/api/chats/records/search', therapistA, { type: 'appointment', date: '2026-03-04' })).json());
    expect(therapistAppts.records.map((r) => r.id)).toEqual([sessionOwnId]);

    // about/<type>/<id> only lists chats the caller is in.
    const ownerAdminGroupId = (await req('POST', '/api/chats', owner, { name: 'Owner Admin Only', userIds: [adminId] })).json().id as string;
    expect((await sendMsg(ownerAdminGroupId, owner, { body: 'Owner admin share', records: [{ type: 'client', id: clientId }] })).statusCode).toBe(201);

    const aboutClientSched = chatAboutSchema.parse((await req('GET', `/api/chats/about/client/${clientId}`, sched)).json());
    const schedChatIds = new Set(aboutClientSched.shares.map((s) => s.chatId));
    expect(schedChatIds.has(groupId)).toBe(true);
    expect(schedChatIds.has(otherGroupId)).toBe(true);
    expect(schedChatIds.has(ownerAdminGroupId)).toBe(false);

    const aboutClientNoBill = chatAboutSchema.parse((await req('GET', `/api/chats/about/client/${clientId}`, noBill)).json());
    expect(aboutClientNoBill.shares.map((s) => s.chatId)).toEqual([groupId]);

    expect((await req('GET', `/api/chats/about/client/${clientId}`, therapistA)).statusCode).toBe(403);
    expect((await req('GET', `/api/chats/about/appointment/${sessionOtherId}`, therapistA)).statusCode).toBe(404);
    const aboutOwnTherapist = chatAboutSchema.parse((await req('GET', `/api/chats/about/appointment/${sessionOwnId}`, therapistA)).json());
    expect(aboutOwnTherapist.shares.every((s) => s.chatId === groupId)).toBe(true);
    expect(aboutOwnTherapist.shares.length).toBeGreaterThan(0);

    // Deleted session shows deleted:true on already-shared cards and cannot be newly shared.
    await t.db.query(`UPDATE clockify_time_entries SET deleted_in_source_at = now() WHERE id = $1`, [sessionOtherId]);
    const afterDel = chatMessagesSchema.parse((await req('POST', `/api/chats/${groupId}/messages/query`, sched, { ids: [restrictedShareMsgId] })).json());
    const delRec = afterDel.messages[0]!.records.find((r) => r.id === sessionOtherId)!;
    expect(delRec.view).toMatchObject({ access: 'full', name: 'SecretOtherClient', session: { deleted: true } });

    expect((await sendMsg(groupId, sched, { records: [{ type: 'appointment', id: sessionOtherId }] })).statusCode).toBe(403);
    const apptsAfterDel = chatRecordResultsSchema.parse((await req('POST', '/api/chats/records/search', sched, { type: 'appointment', date: '2026-03-04' })).json());
    expect(apptsAfterDel.records.map((r) => r.id)).toEqual([sessionOwnId]);
  });
});

describe('owner oversight, role permissions, assistant, audit privacy, and CSRF', () => {
  it('lets owner list and read any chat (audited asOwner:true) while returning 404 on every write in it', async () => {
    const groupId = (await req('POST', '/api/chats', sched, { name: 'Owner Oversight Chat', userIds: [therapistAId] })).json().id as string;
    const msg = chatMessageSchema.parse((await sendMsg(groupId, sched, { body: 'OVERSIGHT_BODY_SECRET' })).json());

    // Owner lists all chats.
    const allRes = await req('GET', '/api/chats/all', owner);
    expect(allRes.statusCode).toBe(200);
    const all = chatAllSchema.parse(allRes.json());
    expect(all.chats.find((c) => c.id === groupId)).toMatchObject({ kind: 'group', name: 'Owner Oversight Chat', members: 2, messages: 1 });
    expect((await lastAudit('chats.all_listed')).metadata).toEqual({ count: all.chats.length });

    // Owner views detail (isMember:false, audited asOwner:true).
    const detailRes = await req('GET', `/api/chats/${groupId}`, owner);
    expect(detailRes.statusCode).toBe(200);
    expect(chatDetailSchema.parse(detailRes.json())).toMatchObject({ id: groupId, isMember: false, isAdmin: false });
    expect(await lastAudit('chat.viewed')).toMatchObject({ entity_id: groupId, metadata: { members: 2, asOwner: true } });

    // Owner reads messages (audited asOwner:true).
    const queryRes = await req('POST', `/api/chats/${groupId}/messages/query`, owner, {});
    expect(queryRes.statusCode).toBe(200);
    const msgs = chatMessagesSchema.parse(queryRes.json()).messages;
    expect(msgs.find((m) => m.id === msg.id)).toMatchObject({ body: 'OVERSIGHT_BODY_SECRET', editableUntil: null, deletableUntil: null });
    expect(await lastAudit('chat.messages_viewed')).toMatchObject({ entity_id: groupId, metadata: { asOwner: true } });

    // Owner gets 404 on write actions in a chat they are not in.
    expect((await sendMsg(groupId, owner, { body: 'Intrude' })).statusCode).toBe(404);
    expect((await req('PATCH', `/api/chats/messages/${msg.id}`, owner, { body: 'Edit' })).statusCode).toBe(404);
    expect((await req('DELETE', `/api/chats/messages/${msg.id}`, owner)).statusCode).toBe(404);
    expect((await req('PUT', `/api/chats/messages/${msg.id}/reaction`, owner, { emoji: '👍' })).statusCode).toBe(404);
    expect((await req('POST', `/api/chats/${groupId}/read`, owner, { seq: msg.seq })).statusCode).toBe(404);
    expect((await req('POST', `/api/chats/${groupId}/typing`, owner)).statusCode).toBe(404);
    expect((await req('PUT', `/api/chats/${groupId}/mute`, owner, { muted: true })).statusCode).toBe(404);
    expect((await req('PATCH', `/api/chats/${groupId}`, owner, { name: 'Rename' })).statusCode).toBe(404);
    expect((await req('POST', `/api/chats/${groupId}/members`, owner, { userIds: [acctId] })).statusCode).toBe(404);
    expect((await req('DELETE', `/api/chats/${groupId}/members/${schedId}`, owner)).statusCode).toBe(404);
    expect((await req('PATCH', `/api/chats/${groupId}/members/${schedId}`, owner, { isAdmin: false })).statusCode).toBe(404);
  });

  it('refuses admin on /api/chats/all even if role_permissions has chat.read_all, blocks roles without chat.use, and never allows assistant', async () => {
    // Admin gets 403 on /api/chats/all even if role_permissions is force-populated.
    expect((await req('GET', '/api/chats/all', admin)).statusCode).toBe(403);
    await t.db.query(`INSERT INTO role_permissions (role, permission) VALUES ('admin', 'chat.read_all') ON CONFLICT DO NOTHING`);
    try {
      expect((await req('GET', '/api/chats/all', admin)).statusCode).toBe(403);
    } finally {
      await t.db.query(`DELETE FROM role_permissions WHERE role = 'admin' AND permission = 'chat.read_all'`);
    }

    // Role without chat.use gets 403.
    await t.db.query(`DELETE FROM role_permissions WHERE role = 'accountant' AND permission IN ('chat.use', 'chat.create_groups')`);
    try {
      expect((await req('GET', '/api/chats', acct)).statusCode).toBe(403);
      expect((await req('GET', '/api/chats/people', acct)).statusCode).toBe(403);
      expect((await req('POST', '/api/chats/direct', acct, { userId: schedId })).statusCode).toBe(403);
      expect((await req('POST', '/api/chats', acct, { name: 'Blocked', userIds: [schedId] })).statusCode).toBe(403);
    } finally {
      await t.db.query(`INSERT INTO role_permissions (role, permission) VALUES ('accountant', 'chat.use'), ('accountant', 'chat.create_groups') ON CONFLICT DO NOTHING`);
    }

    // Assistant role never gets chat access (even if rows are inserted into role_permissions, via session or API key).
    const apiKey = await createApiKey(t.db, { email: ASSISTANT.email, name: 'Test assistant key' });
    const keyHeaders = { ...CSRF, authorization: `Bearer ${apiKey.key}` };
    await t.db.query(
      `INSERT INTO role_permissions (role, permission) VALUES ('assistant', 'chat.use'), ('assistant', 'chat.create_groups'), ('assistant', 'chat.read_all') ON CONFLICT DO NOTHING`,
    );
    try {
      for (const h of [assistant, keyHeaders]) {
        expect((await req('GET', '/api/chats', h)).statusCode).toBe(403);
        expect((await req('GET', '/api/chats/all', h)).statusCode).toBe(403);
        expect((await req('POST', '/api/chats/direct', h, { userId: schedId })).statusCode).toBe(403);
        expect((await req('POST', '/api/chats', h, { name: 'Bot group', userIds: [schedId] })).statusCode).toBe(403);
      }
    } finally {
      await t.db.query(`DELETE FROM role_permissions WHERE role = 'assistant' AND permission IN ('chat.use', 'chat.create_groups', 'chat.read_all')`);
    }
  });

  it('refuses missing CSRF header and keeps message text, names, and search words out of audit metadata', async () => {
    const noCsrf = { cookie: sched.cookie! };
    expect((await req('POST', '/api/chats/direct', noCsrf, { userId: acctId })).statusCode).toBe(403);
    expect((await req('POST', '/api/chats/search', noCsrf, { search: 'UNIQUE_SEARCH_WORD_999' })).statusCode).toBe(403);

    // Perform an audited search with a distinctive term so we verify it is absent from audit_log.
    expect((await req('POST', '/api/chats/search', sched, { search: 'UNIQUE_SEARCH_WORD_999' })).statusCode).toBe(200);

    const { rows } = await t.db.query<{ action: string; metadata: Record<string, unknown> }>(
      `SELECT action, metadata FROM audit_log WHERE action LIKE 'chat%'`,
    );
    expect(rows.length).toBeGreaterThan(0);
    const dump = JSON.stringify(rows.map((r) => r.metadata));
    for (const forbidden of [
      'BEFORE_JOIN_SECRET_ALPHA',
      'AFTER_JOIN_REPLY_BETA',
      'WHILE_REMOVED_SECRET_GAMMA',
      'ORIG_PHI_TEXT_111',
      'EDITED_DOOMED_SENTINEL_222',
      'DELETED_LAST_SENTINEL_333',
      'OVERSIGHT_BODY_SECRET',
      'UNIQUE_SEARCH_WORD_999',
      'UniqueClientZebra',
      'SecretOtherClient',
      'Morgan FullName',
      'Taylor FullName',
      'Sam Scheduler',
      'Alex Accountant',
      'Morning Huddle',
      'Afternoon Huddle',
    ]) {
      expect(dump).not.toContain(forbidden);
    }
  });
});

describe('phone alerts and push subscriptions', () => {
  it('validates push service endpoints when push is configured and returns 409 when unconfigured', async () => {
    // Default test app has no push configured.
    expect(pushStatusSchema.parse((await req('GET', '/api/chats/alerts', sched)).json())).toEqual({ publicKey: null });
    expect(
      (
        await req('POST', '/api/chats/alerts/subscribe', sched, {
          endpoint: 'https://fcm.googleapis.com/fcm/send/unconfigured',
          keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
        })
      ).statusCode,
    ).toBe(409);

    const standInPush: PushSender = {
      publicKey: 'BTestPublicKey123',
      send: async () => 'sent',
    };
    const pushApp = await buildApp({ config: t.config, db: t.db, push: standInPush });
    try {
      expect(pushStatusSchema.parse((await req('GET', '/api/chats/alerts', sched, undefined, pushApp)).json())).toEqual({
        publicKey: 'BTestPublicKey123',
      });

      // Refuse non-push-service endpoints: http, localhost, IP, lookalike host, custom port, userinfo.
      for (const endpoint of [
        'http://fcm.googleapis.com/fcm/send/http-not-allowed',
        'https://localhost/push/local',
        'https://127.0.0.1/push/ip',
        'https://fcm.googleapis.com.evil.test/fcm/send/lookalike',
        'https://updates.push.services.mozilla.com.evil.test/wpush/v2/lookalike',
        'https://web.push.apple.com.evil.test/abc',
        'https://fcm.googleapis.com:8443/fcm/send/port',
        'https://user@fcm.googleapis.com/fcm/send/userinfo',
        'https://evil.test/fcm.googleapis.com',
      ]) {
        const res = await req(
          'POST',
          '/api/chats/alerts/subscribe',
          sched,
          { endpoint, keys: { p256dh: 'p256dh-key', auth: 'auth-key' } },
          pushApp,
        );
        expect(res.statusCode, `expected 400 for ${endpoint}`).toBe(400);
      }

      // Accept real push service endpoints, check ownership, and unsubscribe.
      const validEndpoint = 'https://fcm.googleapis.com/fcm/send/device-ok-1';
      expect(
        (
          await req(
            'POST',
            '/api/chats/alerts/subscribe',
            sched,
            { endpoint: validEndpoint, keys: { p256dh: 'p256dh-key', auth: 'auth-key' } },
            pushApp,
          )
        ).statusCode,
      ).toBe(204);
      expect((await req('POST', '/api/chats/alerts/check', sched, { endpoint: validEndpoint }, pushApp)).json()).toEqual({ mine: true });
      expect((await req('POST', '/api/chats/alerts/check', acct, { endpoint: validEndpoint }, pushApp)).json()).toEqual({ mine: false });

      expect((await req('POST', '/api/chats/alerts/unsubscribe', sched, { endpoint: validEndpoint }, pushApp)).statusCode).toBe(204);
      expect((await req('POST', '/api/chats/alerts/check', sched, { endpoint: validEndpoint }, pushApp)).json()).toEqual({ mine: false });
    } finally {
      await pushApp.close();
    }
  });

  it('sendChatAlerts alerts only unread unmuted members (or muted if mentioned), skips turned-off accounts, sends only {chatId}, and removes gone devices', async () => {
    // Reactivate INACTIVE briefly so we can put them in the group and subscribe their device, then turn them off.
    await t.db.query(`UPDATE users SET is_active = true WHERE id = $1`, [inactiveId]);
    const groupId = (
      await req('POST', '/api/chats', sched, {
        name: 'Alerts Group',
        userIds: [acctId, therapistAId, therapistBId, noBillId, inactiveId],
      })
    ).json().id as string;

    const endpoints = {
      sched: 'https://fcm.googleapis.com/fcm/send/sub-sched',
      acct: 'https://fcm.googleapis.com/fcm/send/sub-acct',
      therapistA: 'https://updates.push.services.mozilla.com/wpush/v2/sub-ta',
      therapistB: 'https://web.push.apple.com/sub-tb',
      noBillGone: 'https://wns2.notify.windows.com/sub-nobill-gone',
      inactive: 'https://fcm.googleapis.com/fcm/send/sub-inactive',
    };
    await t.db.query(`DELETE FROM push_subscriptions`);
    for (const [userId, endpoint] of [
      [schedId, endpoints.sched],
      [acctId, endpoints.acct],
      [therapistAId, endpoints.therapistA],
      [therapistBId, endpoints.therapistB],
      [noBillId, endpoints.noBillGone],
      [inactiveId, endpoints.inactive],
    ] as const) {
      await t.db.query(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, 'p256', 'auth')`, [userId, endpoint]);
    }

    // Turn off INACTIVE account; mute group for Therapist B.
    await t.db.query(`UPDATE users SET is_active = false WHERE id = $1`, [inactiveId]);
    expect((await req('PUT', `/api/chats/${groupId}/mute`, therapistB, { muted: true })).statusCode).toBe(204);

    // Send message 1 (no mentions) and mark Therapist A as having read it.
    const msg1 = chatMessageSchema.parse((await sendMsg(groupId, sched, { body: 'ALERT_SECRET_BODY_1' })).json());
    expect((await req('POST', `/api/chats/${groupId}/read`, therapistA, { seq: msg1.seq })).statusCode).toBe(204);

    const calls: { target: PushTarget; payload: string }[] = [];
    const fakePush: PushSender = {
      publicKey: 'BTestKey',
      async send(target, payload) {
        calls.push({ target, payload });
        return target.endpoint === endpoints.noBillGone ? 'gone' : 'sent';
      },
    };

    const sent1 = await sendChatAlerts(t.db, fakePush, msg1.id);
    expect(sent1).toBe(1);
    expect(calls.map((c) => c.target.endpoint).sort()).toEqual([endpoints.acct, endpoints.noBillGone].sort());
    for (const c of calls) {
      expect(JSON.parse(c.payload)).toEqual({ chatId: groupId });
      expect(c.payload).not.toContain('ALERT_SECRET_BODY_1');
    }

    // The 'gone' device was removed from push_subscriptions.
    const { rows: goneRows } = await t.db.query(`SELECT 1 FROM push_subscriptions WHERE endpoint = $1`, [endpoints.noBillGone]);
    expect(goneRows).toHaveLength(0);

    // Send message 2 mentioning muted Therapist B.
    calls.length = 0;
    const msg2 = chatMessageSchema.parse((await sendMsg(groupId, sched, { body: 'ALERT_SECRET_BODY_2 @Morgan', mentions: [therapistBId] })).json());
    const sent2 = await sendChatAlerts(t.db, fakePush, msg2.id);
    // Acct (unmuted unread), Therapist A (unmuted unread for msg2), Therapist B (muted BUT mentioned).
    // Not Sched (author), not NoBill (gone device deleted), not Inactive (turned off).
    expect(sent2).toBe(3);
    expect(calls.map((c) => c.target.endpoint).sort()).toEqual([endpoints.acct, endpoints.therapistA, endpoints.therapistB].sort());
    for (const c of calls) expect(JSON.parse(c.payload)).toEqual({ chatId: groupId });
  });
});

describe('live stream', () => {
  class SseStream {
    private reader: ReadableStreamDefaultReader<Uint8Array>;
    private decoder = new TextDecoder();
    private buf = '';
    readonly events: { raw: string; data: Record<string, unknown> }[] = [];

    constructor(body: ReadableStream<Uint8Array>) {
      this.reader = body.getReader();
    }

    async next(timeoutMs = 5_000): Promise<{ raw: string; data: Record<string, unknown> }> {
      const deadline = Date.now() + timeoutMs;
      while (true) {
        const sep = this.buf.indexOf('\n\n');
        if (sep !== -1) {
          const frame = this.buf.slice(0, sep);
          this.buf = this.buf.slice(sep + 2);
          const dataLine = frame.split('\n').find((l) => l.startsWith('data: '));
          if (dataLine) {
            const raw = dataLine.slice(6);
            const ev = { raw, data: JSON.parse(raw) as Record<string, unknown> };
            this.events.push(ev);
            return ev;
          }
          continue;
        }
        const left = deadline - Date.now();
        if (left <= 0) throw new Error('Timed out waiting for SSE event');
        const chunk = await Promise.race([
          this.reader.read(),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Timed out waiting for SSE chunk')), left)),
        ]);
        if (chunk.done) throw new Error('SSE stream ended unexpectedly');
        this.buf += this.decoder.decode(chunk.value, { stream: true });
      }
    }

    async waitFor(pred: (e: { raw: string; data: Record<string, unknown> }) => boolean, timeoutMs = 5_000) {
      const deadline = Date.now() + timeoutMs;
      while (true) {
        const ev = await this.next(Math.max(1, deadline - Date.now()));
        if (pred(ev)) return ev;
      }
    }

    async close() {
      await this.reader.cancel().catch(() => {});
    }
  }

  it('delivers message events to members only with no message text', async () => {
    const memberChatId = (await req('POST', '/api/chats', sched, { name: 'Live Room', userIds: [acctId] })).json().id as string;
    const outsiderChatId = (await req('POST', '/api/chats', sched, { name: 'Outsider Room', userIds: [therapistAId] })).json().id as string;

    const liveApp = await buildApp({ config: t.config, db: t.db, push: null });
    const acMember = new AbortController();
    const acOutsider = new AbortController();
    let memberStream: SseStream | undefined;
    let outsiderStream: SseStream | undefined;

    try {
      await liveApp.listen({ port: 0, host: '127.0.0.1' });
      const { port } = liveApp.server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      const [resMember, resOutsider] = await Promise.all([
        fetch(`${base}/api/chats/events`, { headers: { cookie: acct.cookie! }, signal: acMember.signal }),
        fetch(`${base}/api/chats/events`, { headers: { cookie: therapistA.cookie! }, signal: acOutsider.signal }),
      ]);
      expect(resMember.status).toBe(200);
      expect(resOutsider.status).toBe(200);

      memberStream = new SseStream(resMember.body!);
      outsiderStream = new SseStream(resOutsider.body!);
      await Promise.all([
        memberStream.waitFor((e) => e.data.type === 'ready'),
        outsiderStream.waitFor((e) => e.data.type === 'ready'),
      ]);

      // Send a message in memberChatId (Acct is a member; Therapist A is NOT).
      const sent = chatMessageSchema.parse((await sendMsg(memberChatId, sched, { body: 'LIVE_SECRET_PHI_TEXT' })).json());
      const received = await memberStream.waitFor((e) => e.data.type === 'message' && e.data.messageId === sent.id);
      expect(received.data).toEqual({
        type: 'message',
        chatId: memberChatId,
        messageId: sent.id,
        authorId: schedId,
        isNew: true,
      });
      expect(received.raw).not.toContain('LIVE_SECRET_PHI_TEXT');

      // Send a subsequent event in outsiderChatId so Therapist A's stream flushes past the earlier notification.
      expect((await req('POST', `/api/chats/${outsiderChatId}/typing`, sched)).statusCode).toBe(204);
      const typing = await outsiderStream.waitFor((e) => e.data.type === 'typing' && e.data.chatId === outsiderChatId);
      expect(typing.data).toEqual({ type: 'typing', chatId: outsiderChatId, userId: schedId });

      // Outsider never received any event for memberChatId or any message text.
      expect(outsiderStream.events.some((e) => e.data.chatId === memberChatId)).toBe(false);
      expect(outsiderStream.events.map((e) => e.raw).join('\n')).not.toContain('LIVE_SECRET_PHI_TEXT');
    } finally {
      acMember.abort();
      acOutsider.abort();
      await memberStream?.close();
      await outsiderStream?.close();
      await liveApp.close();
    }
  });

  it('pauses the oldest tab when an 11th opens, so it doesn’t come straight back and push out another', async () => {
    const live = createChatLive({ config: t.config, db: t.db, log: t.app.log });
    const tab = () => {
      const res = Object.assign(new EventEmitter(), {
        text: '',
        ended: false,
        write(chunk: string) {
          res.text += chunk;
          return true;
        },
        end() {
          res.ended = true;
          res.emit('close');
          return res;
        },
      });
      return res;
    };
    const tabs = Array.from({ length: 11 }, tab);
    try {
      for (const r of tabs.slice(0, 10)) await live.connect(acctId, 'token', r as unknown as ServerResponse);
      expect(tabs.some((r) => r.ended)).toBe(false);
      await live.connect(acctId, 'token', tabs[10] as unknown as ServerResponse);
      expect(tabs[0]!.ended).toBe(true);
      expect(tabs[0]!.text.endsWith('event: paused\ndata: {}\n\n')).toBe(true);
      expect(tabs.slice(1).some((r) => r.ended || r.text.includes('paused'))).toBe(false);
    } finally {
      await live.close();
    }
  });

  it('closes a live connection via beat() after the session is revoked', async () => {
    // Sign in a dedicated session so revoking it does not affect shared headers.
    const freshHeaders = await signIn(t, ACCT.email, pw);
    const { rows } = await t.db.query<{ token_hash: string }>(
      `SELECT token_hash FROM sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      [acctId],
    );
    const tokenHash = rows[0]!.token_hash;

    const live = createChatLive({ config: t.config, db: t.db, log: t.app.log });
    class FakeResponse extends EventEmitter {
      chunks: string[] = [];
      ended = false;
      write(chunk: string) {
        this.chunks.push(chunk);
        return true;
      }
      end() {
        this.ended = true;
        this.emit('close');
        return this;
      }
    }
    const mockRes = new FakeResponse();

    try {
      await live.connect(acctId, tokenHash, mockRes as unknown as ServerResponse);
      expect(mockRes.ended).toBe(false);
      expect(mockRes.chunks.join('')).toContain('"type":"ready"');

      // While session is active, beat() writes a keepalive comment and keeps the stream open.
      await live.beat();
      expect(mockRes.ended).toBe(false);
      expect(mockRes.chunks).toContain(': still here\n\n');

      // Revoke the session (via logout), then beat() closes the stream.
      expect((await req('POST', '/api/auth/logout', freshHeaders)).statusCode).toBe(204);
      await live.beat();
      expect(mockRes.ended).toBe(true);
    } finally {
      await live.close();
    }
  });
});

describe('forwarding', () => {
  const forwardMsg = (chatId: string, headers: Record<string, string>, forwardOfId: string, clientKey = randomUUID()) =>
    req('POST', `/api/chats/${chatId}/messages`, headers, { forwardOfId, clientKey });

  it('forwards text and card to a group and a direct chat, marks forwarded, refuses edit, allows delete, hides origin, and audits forwardOf without text', async () => {
    const originGroupId = (await req('POST', '/api/chats', admin, { name: 'Origin Secret Group', userIds: [schedId] })).json().id as string;
    const orig = chatMessageSchema.parse(
      (await sendMsg(originGroupId, admin, { body: 'FORWARD_AUDIT_SECRET_TEXT', records: [{ type: 'client', id: clientId }] })).json(),
    );

    const targetGroupId = (await req('POST', '/api/chats', sched, { name: 'Forward Target Group', userIds: [therapistAId] })).json().id as string;
    const directChatId = (await req('POST', '/api/chats/direct', sched, { userId: noBillId })).json().id as string;

    // Forward to a group.
    const fwdGroupRes = await forwardMsg(targetGroupId, sched, orig.id);
    expect(fwdGroupRes.statusCode).toBe(201);
    const fwdGroup = chatMessageSchema.parse(fwdGroupRes.json());
    expect(fwdGroup).toMatchObject({
      chatId: targetGroupId,
      author: { id: schedId, name: SCHED.name },
      body: 'FORWARD_AUDIT_SECRET_TEXT',
      forwarded: true,
      editableUntil: null,
    });
    expect(fwdGroup.deletableUntil).not.toBeNull();
    expect(fwdGroup.records).toEqual([
      { type: 'client', id: clientId, view: { access: 'full', name: 'UniqueClientZebra', detail: 'Active', session: null } },
    ]);

    // Original author's name/id and original chat's name/id are not in the new message (send response or recipient query).
    const groupQueryRes = await req('POST', `/api/chats/${targetGroupId}/messages/query`, therapistA, { ids: [fwdGroup.id] });
    expect(groupQueryRes.statusCode).toBe(200);
    for (const raw of [fwdGroupRes.body, groupQueryRes.body]) {
      expect(raw).not.toContain(ADMIN.name);
      expect(raw).not.toContain(adminId);
      expect(raw).not.toContain('Origin Secret Group');
      expect(raw).not.toContain(originGroupId);
      expect(raw).not.toContain(orig.id);
    }

    // Forwarded message cannot be edited, but can be deleted.
    const editRes = await req('PATCH', `/api/chats/messages/${fwdGroup.id}`, sched, { body: 'Edited forwarded' });
    expect(editRes.statusCode).toBe(400);
    expect(editRes.json().error.code).toBe('forwarded');

    // Audit row records forwardOf id and never message text, author name, or origin chat name.
    const auditRow = await lastAudit('chat.message_sent');
    expect(auditRow).toMatchObject({
      entity_type: 'chat',
      entity_id: targetGroupId,
      metadata: { messageId: fwdGroup.id, forwardOf: orig.id, records: [{ type: 'client', id: clientId }], mentions: 0 },
    });
    const auditDump = JSON.stringify(auditRow.metadata);
    expect(auditDump).not.toContain('FORWARD_AUDIT_SECRET_TEXT');
    expect(auditDump).not.toContain(ADMIN.name);
    expect(auditDump).not.toContain('Origin Secret Group');

    expect((await req('DELETE', `/api/chats/messages/${fwdGroup.id}`, sched)).statusCode).toBe(204);

    // Forward to a direct chat.
    const fwdDirectRes = await forwardMsg(directChatId, sched, orig.id);
    expect(fwdDirectRes.statusCode).toBe(201);
    const fwdDirect = chatMessageSchema.parse(fwdDirectRes.json());
    expect(fwdDirect).toMatchObject({
      chatId: directChatId,
      author: { id: schedId, name: SCHED.name },
      body: 'FORWARD_AUDIT_SECRET_TEXT',
      forwarded: true,
      editableUntil: null,
    });
    expect(fwdDirect.records).toEqual([
      { type: 'client', id: clientId, view: { access: 'full', name: 'UniqueClientZebra', detail: 'Active', session: null } },
    ]);

    const directQueryRes = await req('POST', `/api/chats/${directChatId}/messages/query`, noBill, { ids: [fwdDirect.id] });
    expect(directQueryRes.statusCode).toBe(200);
    for (const raw of [fwdDirectRes.body, directQueryRes.body]) {
      expect(raw).not.toContain(ADMIN.name);
      expect(raw).not.toContain(adminId);
      expect(raw).not.toContain('Origin Secret Group');
      expect(raw).not.toContain(originGroupId);
      expect(raw).not.toContain(orig.id);
    }
  });

  it('returns 404 when forwarding from an unjoined chat, a removed chat, a pre-join message, a deleted message, or an owner-overseen chat', async () => {
    const srcGroupId = (await req('POST', '/api/chats', sched, { name: 'Forward Access Src', userIds: [adminId] })).json().id as string;
    const preJoinMsg = chatMessageSchema.parse((await sendMsg(srcGroupId, sched, { body: 'Before acct joined' })).json());

    expect((await req('POST', `/api/chats/${srcGroupId}/members`, sched, { userIds: [acctId] })).statusCode).toBe(200);
    const afterJoinMsg = chatMessageSchema.parse((await sendMsg(srcGroupId, sched, { body: 'After acct joined' })).json());
    const deletedMsg = chatMessageSchema.parse((await sendMsg(srcGroupId, sched, { body: 'Soon deleted' })).json());
    expect((await req('DELETE', `/api/chats/messages/${deletedMsg.id}`, sched)).statusCode).toBe(204);

    const outsiderGroupId = (await req('POST', '/api/chats', sched, { name: 'Acct Not In', userIds: [adminId] })).json().id as string;
    const outsiderMsg = chatMessageSchema.parse((await sendMsg(outsiderGroupId, sched, { body: 'Outside acct reach' })).json());

    const acctTargetId = (await req('POST', '/api/chats', acct, { name: 'Acct Target', userIds: [therapistAId] })).json().id as string;
    const schedTargetId = (await req('POST', '/api/chats', sched, { name: 'Sched Target', userIds: [therapistAId] })).json().id as string;
    const ownerTargetId = (await req('POST', '/api/chats', owner, { name: 'Owner Target', userIds: [adminId] })).json().id as string;

    // Chat one isn't in -> 404.
    expect((await forwardMsg(acctTargetId, acct, outsiderMsg.id)).statusCode).toBe(404);
    // Message from before one joined -> 404.
    expect((await forwardMsg(acctTargetId, acct, preJoinMsg.id)).statusCode).toBe(404);
    // Deleted message -> 404.
    expect((await forwardMsg(schedTargetId, sched, deletedMsg.id)).statusCode).toBe(404);
    // Owner can read srcGroupId via oversight, but cannot forward from it -> 404.
    expect((await req('POST', `/api/chats/${srcGroupId}/messages/query`, owner, {})).statusCode).toBe(200);
    expect((await forwardMsg(ownerTargetId, owner, afterJoinMsg.id)).statusCode).toBe(404);
    // Removed from chat -> 404 even for a message previously visible.
    expect((await req('DELETE', `/api/chats/${srcGroupId}/members/${acctId}`, sched)).statusCode).toBe(204);
    expect((await forwardMsg(acctTargetId, acct, afterJoinMsg.id)).statusCode).toBe(404);
  });

  it('drops cards a therapist cannot open when forwarding with text, and returns 403 when only the card exists', async () => {
    const fwdSessionOtherId = (
      await t.db.query<{ id: string }>(
        `INSERT INTO clockify_time_entries
           (workspace_id, clockify_id, clockify_user_id, project_name, task_name, user_name, location, room, start_at, end_at, raw, source_hash)
         VALUES
           ($1, 'ce-fwd-other', 'cu-morgan', 'MorganOnlyClient', 'Occupational Therapy', 'Morgan M.', 'Oakville', 'Room 2',
            '2026-03-05T16:00:00Z'::timestamptz, '2026-03-05T17:00:00Z'::timestamptz, '{}', 'h-fwd')
         RETURNING id`,
        [WS],
      )
    ).rows[0]!.id;

    const srcGroupId = (await req('POST', '/api/chats', sched, { name: 'Therapist Fwd Src', userIds: [therapistAId] })).json().id as string;
    const dstGroupId = (await req('POST', '/api/chats', therapistA, { name: 'Therapist Fwd Dst', userIds: [schedId] })).json().id as string;

    const textAndCard = chatMessageSchema.parse(
      (await sendMsg(srcGroupId, sched, { body: 'Can anyone cover?', records: [{ type: 'appointment', id: fwdSessionOtherId }] })).json(),
    );
    const cardOnly = chatMessageSchema.parse(
      (await sendMsg(srcGroupId, sched, { records: [{ type: 'appointment', id: fwdSessionOtherId }] })).json(),
    );

    // Therapist A forwards text + Morgan's session -> text only, card stripped.
    const fwdTextOnlyRes = await forwardMsg(dstGroupId, therapistA, textAndCard.id);
    expect(fwdTextOnlyRes.statusCode).toBe(201);
    const fwdTextOnly = chatMessageSchema.parse(fwdTextOnlyRes.json());
    expect(fwdTextOnly).toMatchObject({ body: 'Can anyone cover?', forwarded: true, records: [] });

    // Even Sched (who can open Morgan's session) sees no card on the forwarded message.
    const asSched = chatMessagesSchema.parse((await req('POST', `/api/chats/${dstGroupId}/messages/query`, sched, { ids: [fwdTextOnly.id] })).json()).messages[0]!;
    expect(asSched.records).toEqual([]);

    // Therapist A forwards card-only message with Morgan's session -> 403 cant_share.
    const fwdCardOnlyRes = await forwardMsg(dstGroupId, therapistA, cardOnly.id);
    expect(fwdCardOnlyRes.statusCode).toBe(403);
    expect(fwdCardOnlyRes.json().error.code).toBe('cant_share');
  });

  it('refuses forwardOfId combined with body, records, mentions, or replyToId and deduplicates same clientKey', async () => {
    const srcGroupId = (await req('POST', '/api/chats', sched, { name: 'Fwd Validation Src', userIds: [acctId] })).json().id as string;
    const dstGroupId = (await req('POST', '/api/chats', sched, { name: 'Fwd Validation Dst', userIds: [acctId] })).json().id as string;
    const orig = chatMessageSchema.parse((await sendMsg(srcGroupId, sched, { body: 'Forwardable' })).json());
    const existing = chatMessageSchema.parse((await sendMsg(dstGroupId, sched, { body: 'Existing in target' })).json());

    for (const extra of [
      { body: 'Extra text' },
      { records: [{ type: 'client', id: clientId }] },
      { mentions: [acctId] },
      { replyToId: existing.id },
    ]) {
      const res = await req('POST', `/api/chats/${dstGroupId}/messages`, sched, {
        forwardOfId: orig.id,
        clientKey: randomUUID(),
        ...extra,
      });
      expect(res.statusCode).toBe(400);
    }

    // Same clientKey twice creates only one forwarded message.
    const key = randomUUID();
    const first = chatMessageSchema.parse((await forwardMsg(dstGroupId, sched, orig.id, key)).json());
    const second = chatMessageSchema.parse((await forwardMsg(dstGroupId, sched, orig.id, key)).json());
    expect(second.id).toBe(first.id);
    expect(second.seq).toBe(first.seq);
    const { rows } = await t.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM chat_messages WHERE client_key = $1`, [key]);
    expect(rows[0]!.n).toBe(1);
  });
});
