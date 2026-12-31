import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chatMessagesSchema, chatScheduledListSchema, chatScheduledSchema } from '@vitalhis/shared';
import { createChatLive } from '../src/lib/chat-live.ts';
import { sendDueMessages } from '../src/lib/chat-scheduled.ts';
import { moveSessionRecords } from '../src/lib/session-records.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-chat';
const pw = 'password-1234';
const TEXT = 'Secret words about a family';

let t: TestCtx;
let sam: Record<string, string>;
let pat: Record<string, string>;
let owner: Record<string, string>;
let samId: string;
let patId: string;
let direct: string;
let sessionId: string;

const req = (method: 'GET' | 'POST' | 'DELETE', url: string, headers: Record<string, string>, payload?: object) => t.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const schedule = (headers: Record<string, string>, payload: object = {}, chat = direct) => req('POST', `/api/chats/${chat}/scheduled`, headers, { body: TEXT, sendAt: inHours(5), clientKey: randomUUID(), ...payload });
const waiting = async (headers: Record<string, string>, chat = direct) => chatScheduledListSchema.parse((await req('GET', `/api/chats/${chat}/scheduled`, headers)).json()).scheduled;
const messages = async (headers: Record<string, string>, chat = direct) => chatMessagesSchema.parse((await req('POST', `/api/chats/${chat}/messages/query`, headers, {})).json()).messages;
const due = (id: string) => t.db.query(`UPDATE chat_scheduled_messages SET send_at = now() - interval '1 minute' WHERE id = $1`, [id]);
const lastAudit = async (action: string) => (await t.db.query(`SELECT actor_user_id, outcome, entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS });
  const add = (email: string, name: string, role: 'owner' | 'scheduler') => createUser(t.db, { email, name, role, password: pw }, { userId: null, via: 'cli' });
  await add('owner@example.test', 'Olivia Owner', 'owner');
  samId = await add('sam@example.test', 'Sam Scheduler', 'scheduler');
  patId = await add('pat@example.test', 'Pat Planner', 'scheduler');
  owner = await signIn(t, 'owner@example.test', pw);
  sam = await signIn(t, 'sam@example.test', pw);
  pat = await signIn(t, 'pat@example.test', pw);
  direct = (await req('POST', '/api/chats/direct', sam, { userId: patId })).json().id;
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  sessionId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_user_id, project_name, user_name, start_at, end_at, raw, source_hash)
       VALUES ($1, 'ce-1', 'cu-1', 'Made Up Client', 'Made Up Therapist', now(), now() + interval '1 hour', '{}', 'h1') RETURNING id`,
      [WS],
    )
  ).rows[0]!.id;
});
afterAll(async () => t?.close());

describe('scheduled chat messages', () => {
  it('waits, seen by its author only, and is sent once when its time comes with its card, mention and reply', async () => {
    const asked = (await req('POST', `/api/chats/${direct}/messages`, pat, { body: 'Which one?', clientKey: randomUUID() })).json();
    const res = await schedule(sam, { body: `${TEXT} @Pat Planner`, records: [{ type: 'appointment', id: sessionId }], mentions: [patId], replyToId: asked.id });
    expect(res.statusCode).toBe(201);
    const s = chatScheduledSchema.parse(res.json());
    expect(s).toMatchObject({ mentions: [{ id: patId }], records: [{ id: sessionId, view: { access: 'full' } }], replyTo: { id: asked.id, body: 'Which one?' } });
    expect(await waiting(sam)).toEqual([s]);
    expect(await waiting(pat)).toEqual([]);
    expect((await req('GET', `/api/chats/${direct}/scheduled`, owner)).statusCode).toBe(404);

    // Not yet.
    expect(await sendDueMessages(t.db)).toEqual([]);
    expect((await messages(pat)).map((m) => m.body)).toEqual(['Which one?']);

    await due(s.id);
    const rounds = await Promise.all([sendDueMessages(t.db), sendDueMessages(t.db)]);
    expect(rounds.flat()).toHaveLength(1);
    const last = (await messages(pat)).at(-1)!;
    expect(last).toMatchObject({ id: rounds.flat()[0], author: { id: samId }, body: `${TEXT} @Pat Planner`, mentions: [{ id: patId }], records: [{ id: sessionId }], replyTo: { id: asked.id } });
    expect(Math.abs(Date.now() - Date.parse(last.createdAt))).toBeLessThan(60_000);
    expect((await req('GET', '/api/chats/unread', pat)).json()).toEqual({ chats: 1 });
    expect(await waiting(sam)).toEqual([]);
    expect(await sendDueMessages(t.db)).toEqual([]);
    expect(await lastAudit('chat.message_sent')).toMatchObject({ actor_user_id: samId, entity_id: direct, metadata: { messageId: last.id, scheduledId: s.id, mentions: 1 } });
  });

  it('refuses a time that has passed or is over a year away, nothing to send, and a record the person can’t open', async () => {
    expect((await schedule(sam, { sendAt: inHours(-1) })).json().error.code).toBe('in_the_past');
    expect((await schedule(sam, { sendAt: inHours(24 * 366) })).json().error.code).toBe('too_far');
    expect((await schedule(sam, { body: '  ' })).statusCode).toBe(400);
    expect((await schedule(sam, { sendAt: 'tomorrow' })).statusCode).toBe(400);
    expect((await schedule(sam, { records: [{ type: 'appointment', id: randomUUID() }] })).statusCode).toBe(403);
    expect((await schedule(sam, { replyToId: randomUUID() })).statusCode).toBe(404);
    expect((await schedule(owner)).statusCode).toBe(404);
    expect(await waiting(sam)).toEqual([]);
  });

  it('is deleted by its author only, and then never sent', async () => {
    const id = (await schedule(sam)).json().id;
    expect((await req('DELETE', `/api/chats/scheduled/${id}`, pat)).statusCode).toBe(404);
    expect((await req('DELETE', `/api/chats/scheduled/${id}`, sam)).statusCode).toBe(204);
    expect((await req('DELETE', `/api/chats/scheduled/${id}`, sam)).statusCode).toBe(404);
    await due(id);
    expect(await sendDueMessages(t.db)).toEqual([]);
    expect(await waiting(sam)).toEqual([]);
  });

  it('is scheduled once when asked twice', async () => {
    const clientKey = randomUUID();
    const later = inHours(8);
    const [a, b] = [await schedule(sam, { clientKey }), await schedule(sam, { clientKey, sendAt: later })];
    expect(b.json()).toMatchObject({ id: a.json().id, sendAt: later });
    expect(await waiting(sam)).toHaveLength(1);
    await req('DELETE', `/api/chats/scheduled/${a.json().id}`, sam);
    expect((await schedule(sam, { clientKey })).statusCode).toBe(409);
  });

  it('isn’t sent for someone who left the group or whose account is off, and doesn’t hold up the others', async () => {
    const group = (await req('POST', '/api/chats', pat, { name: 'Team', userIds: [samId] })).json().id;
    const left = (await schedule(sam, {}, group)).json().id;
    await req('DELETE', `/api/chats/${group}/members/${samId}`, sam);
    const off = (await schedule(sam)).json().id;
    const fine = (await schedule(pat, { body: 'Still goes' })).json().id;
    for (const id of [left, off, fine]) await due(id);
    await t.db.query('UPDATE users SET is_active = false WHERE id = $1', [samId]);
    expect(await sendDueMessages(t.db)).toHaveLength(1);
    await t.db.query('UPDATE users SET is_active = true WHERE id = $1', [samId]);
    expect(await sendDueMessages(t.db)).toEqual([]);
    expect((await messages(pat)).at(-1)!.body).toBe('Still goes');
    expect((await messages(pat, group)).some((m) => m.body === TEXT)).toBe(false);
    expect(await lastAudit('chat.scheduled_not_sent')).toMatchObject({ actor_user_id: samId, outcome: 'failure', metadata: { scheduledId: off } });
  });

  it('keeps its card on the right session when that’s made again in Clockify', async () => {
    const s = (await schedule(sam, { records: [{ type: 'appointment', id: sessionId }] })).json();
    const again = (
      await t.db.query<{ id: string }>(
        `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_user_id, project_name, start_at, end_at, raw, source_hash)
         VALUES ($1, 'ce-2', 'cu-2', 'Made Up Client', now(), now() + interval '1 hour', '{}', 'h2') RETURNING id`,
        [WS],
      )
    ).rows[0]!.id;
    await moveSessionRecords(t.db, {}, sessionId, again);
    expect((await waiting(sam)).find((x) => x.id === s.id)!.records[0]!.id).toBe(again);
  });

  it('tells only its author’s screens, and keeps the words out of the audit log', async () => {
    const live = createChatLive({ config: t.config, db: t.db, log: t.app.log });
    const screen = async (userId: string) => {
      const heard: string[] = [];
      const res = Object.assign(new EventEmitter(), { destroyed: false, writableEnded: false, write: (x: string) => heard.push(x), end: () => {} });
      const { rows } = await t.db.query<{ token_hash: string }>('SELECT token_hash FROM sessions WHERE user_id = $1 AND revoked_at IS NULL LIMIT 1', [userId]);
      await live.connect(userId, rows[0]!.token_hash, res as unknown as ServerResponse);
      return heard;
    };
    try {
      const [mine, theirs] = [await screen(samId), await screen(patId)];
      expect((await schedule(sam)).statusCode).toBe(201);
      await expect.poll(() => mine.join('')).toContain('"type":"scheduled"');
      expect(mine.join('')).not.toContain(TEXT);
      expect(theirs.join('')).not.toContain('scheduled');
    } finally {
      await live.close();
    }
    const { rows } = await t.db.query(`SELECT 1 FROM audit_log WHERE metadata::text LIKE '%Secret words%'`);
    expect(rows).toEqual([]);
  });
});
