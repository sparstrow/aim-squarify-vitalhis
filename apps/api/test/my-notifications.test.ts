import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_MY_NOTIFICATIONS,
  DEFAULT_NAME_RULES,
  myNotificationSettingsResponseSchema,
  myNotificationsResponseSchema,
  type AppointmentDetail,
  type MyNotification,
  type MyNotificationSettingsUpdate,
} from '@vitalhis/shared';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { createUser } from '../src/users/create.ts';
import { createApiKey } from '../src/auth/api-keys.ts';
import { addDaysIso } from '../src/lib/agreed-schedule.ts';
import { nextMonday } from '../src/lib/auto-sessions.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { inQuietHours, joinReplaced, sendMyAlerts, sessionNews, tellAboutSessions, type StoredSession } from '../src/lib/my-notifications.ts';
import { sendChatAlerts, type PushSender } from '../src/lib/push.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

/** Personal notifications: changes to one's own sessions, time off and hours, and who hears about what. */

const WS = 'ws-mine';
const pw = 'password-1234';
const STATUS = 'f-status';
const OFF = 'Therapist time off';
const CANCELLED = 'Cancellation - More than 24hr Notice';

type Stored = Omit<EntryUpdate, 'customFields'> & { id: string; user: string; fields: EntryUpdate['customFields'] };
class FakeClockify {
  entries = new Map<string, Stored>();
  seq = 0;
  listProjects = async () => [{ id: 'p1', name: 'Client One' }, { id: 'p2', name: 'Client Two' }];
  listTasks = async () => [{ id: 'tot', name: 'OT - Clinic' }];
  listTags = async () => [];
  listCustomFields = async () => [{ id: STATUS, name: 'Session Status', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: ['Completed', CANCELLED, OFF], defaultValue: 'Completed' }];
  async createEntry(ws: string, user: string, b: EntryUpdate): Promise<ApiEntry> {
    const id = `c${++this.seq}`;
    this.entries.set(id, { ...b, id, user, fields: b.customFields });
    return this.getEntry(ws, id);
  }
  async getEntry(_ws: string, id: string): Promise<ApiEntry> {
    const e = this.entries.get(id);
    if (!e) throw new ClockifyError('This session no longer exists in Clockify.', 404);
    return { id, description: '', projectId: e.projectId, taskId: e.taskId, billable: e.billable, tagIds: e.tagIds, isLocked: false, timeInterval: { start: e.start, end: e.end }, customFieldValues: e.fields };
  }
  async updateEntry(_ws: string, id: string, b: EntryUpdate) {
    Object.assign(this.entries.get(id)!, b, { fields: b.customFields });
  }
  async deleteEntry(_ws: string, id: string) {
    this.entries.delete(id);
  }
}

let t: TestCtx;
let tz: string;
let week = 0;
let W: string;
const h: Record<string, Record<string, string>> = {};
const users: Record<string, string> = {};
const staff: Record<string, string> = {};

const send = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object, who = 'owner') => t.app.inject({ method, url, headers: h[who]!, ...(payload ? { payload } : {}) });
const at = async (date: string, time: string) => (await t.db.query<{ s: Date }>(`SELECT ($1::date + $2::time) AT TIME ZONE $3 AS s`, [date, time, tz])).rows[0]!.s;
const book = async (date: string, times: string[], who = 'Ann', projectId = 'p1') => {
  const sessions = await Promise.all(times.map(async (x) => ({ start: (await at(date, x)).toISOString(), end: new Date((await at(date, x)).getTime() + 3_600_000).toISOString() })));
  const r = await send('POST', '/api/appointments', { staffId: staff[who], projectId, taskId: 'tot', tagIds: [], location: null, room: null, sessions });
  expect(r.statusCode).toBe(200);
  return (r.json() as { results: { id: string }[] }).results.map((x) => x.id);
};
const patch = async (id: string, change: object) => {
  const d = (await send('GET', `/api/appointments/${id}`)).json() as AppointmentDetail;
  const r = await send('PATCH', `/api/appointments/${id}`, { projectId: d.projectId, taskId: d.taskId, start: d.startAt, end: d.endAt, tagIds: d.tagIds, location: d.location, room: d.room, ...change });
  expect(r.statusCode).toBe(200);
  return r;
};
const mine = async (who = 'ann'): Promise<MyNotification[]> => myNotificationsResponseSchema.parse((await send('GET', '/api/my-notifications', undefined, who)).json()).notifications;
const unread = async (who = 'ann') => ((await send('GET', '/api/my-notifications/summary', undefined, who)).json() as { unread: number }).unread;
const choose = async (body: MyNotificationSettingsUpdate, who = 'ann') => send('PUT', '/api/my-notifications/settings', body, who);
const settle = () => tellAboutSessions(t.db, 0);
const clear = async () => {
  await settle();
  await t.db.query('DELETE FROM user_notifications');
};

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_STATUS_FIELD_ID: STATUS }, null, new FakeClockify() as unknown as ClockifyClient);
  tz = t.config.timeZone;
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  for (const [who, role] of [['owner', 'owner'], ['ann', 'staff'], ['ben', 'staff'], ['sched', 'scheduler']] as const) {
    users[who] = await createUser(t.db, { email: `${who}@example.test`, name: who, role, password: pw }, { userId: null, via: 'cli' });
    h[who] = await signIn(t, `${who}@example.test`, pw);
  }
  // Cat has no account.
  for (const [n, u] of [['Ann', users.ann], ['Ben', users.ben], ['Olive', users.owner], ['Cat', null]] as const)
    staff[n] = (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at, user_id) VALUES ($1, $2, $3, now(), $4) RETURNING id`, [WS, `u-${n}`, n, u])).rows[0]!.id;
  await t.db.query(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client')`, [WS]);
  await t.db.query(`INSERT INTO clients (workspace_id, clockify_project_id, name, care_status) VALUES ($1, 'p1', 'Client One', 'active'), ($1, 'p2', 'Client Two', 'active')`, [WS]);
  await t.db.query(`INSERT INTO client_services (client_id, service_id) SELECT c.id, s.id FROM clients c, services s`);
});
afterAll(async () => t?.close());
beforeEach(async () => {
  W = addDaysIso(nextMonday(clinicToday(tz)), 7 * week++);
  await clear();
  await t.db.query('DELETE FROM user_notification_settings');
});

describe('sessions', () => {
  it('waits for the edits to settle, then tells the therapist once about sessions booked together', async () => {
    const ids = await book(W, ['11:00', '09:00']);
    expect(await tellAboutSessions(t.db)).toBe(0);
    expect(await mine()).toEqual([]);
    expect(await settle()).toBe(1);
    const [n, ...more] = await mine();
    expect(more).toEqual([]);
    expect(n).toMatchObject({ kind: 'session_booked', total: 2, readAt: null, timeOff: null, hours: null });
    // Soonest first.
    expect(n!.sessions.map((s) => s.id)).toEqual([ids[1], ids[0]]);
    expect(n!.sessions[0]).toMatchObject({ change: 'booked', client: 'Client One', service: 'OT - Clinic', start: (await at(W, '09:00')).toISOString(), was: null });
    expect(await settle()).toBe(0);
    // Nobody else hears.
    expect(await mine('ben')).toEqual([]);
    expect(await mine('owner')).toEqual([]);
  });

  it('says what a moved session was, and nothing when a change is undone', async () => {
    const [id] = await book(W, ['09:00']);
    await clear();
    const move = async (time: string) => patch(id!, { start: (await at(W, time)).toISOString(), end: new Date((await at(W, time)).getTime() + 3_600_000).toISOString() });
    await move('13:00');
    await move('14:00');
    await settle();
    const list = await mine();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ kind: 'session_changed', total: 1 });
    expect(list[0]!.sessions[0]).toMatchObject({ change: 'changed', start: (await at(W, '14:00')).toISOString(), was: { start: (await at(W, '09:00')).toISOString(), client: 'Client One' } });
    await clear();
    await move('15:00');
    await move('14:00');
    expect(await settle()).toBe(0);
  });

  it('tells about a cancellation, and about a session that is back on', async () => {
    const [id] = await book(W, ['09:00']);
    await clear();
    await patch(id!, { status: CANCELLED });
    await settle();
    expect((await mine())[0]).toMatchObject({ kind: 'session_cancelled', sessions: [{ id, change: 'cancelled' }] });
    await clear();
    await patch(id!, { status: 'Completed' });
    await settle();
    expect((await mine())[0]).toMatchObject({ kind: 'session_booked', sessions: [{ id }] });
  });

  it('tells both therapists when a session changes hands', async () => {
    const [id] = await book(W, ['09:00']);
    await clear();
    await patch(id!, { staffId: staff.Ben });
    await settle();
    expect(await mine()).toMatchObject([{ kind: 'session_cancelled', sessions: [{ id, change: 'removed', client: 'Client One' }] }]);
    expect(await mine('ben')).toMatchObject([{ kind: 'session_booked', total: 1, sessions: [{ change: 'booked', client: 'Client One' }] }]);
  });

  it('tells about a deleted session', async () => {
    const [id] = await book(W, ['09:00']);
    await clear();
    expect((await send('DELETE', `/api/appointments/${id}`)).statusCode).toBeLessThan(300);
    await settle();
    expect((await mine())[0]).toMatchObject({ kind: 'session_cancelled', sessions: [{ change: 'removed' }] });
  });

  it('hears of changes that come from Clockify, but not past sessions, notes or their own time off', async () => {
    const [id, other] = await book(W, ['09:00', '11:00']);
    await clear();
    await t.db.query(`UPDATE clockify_time_entries SET room = 'Room 4' WHERE id = $1`, [id]);
    await t.db.query(`UPDATE clockify_time_entries SET description = 'x' WHERE id = $1`, [other]);
    await settle();
    expect(await mine()).toMatchObject([{ kind: 'session_changed', total: 1, sessions: [{ id, room: 'Room 4', was: { room: null } }] }]);
    await clear();
    await t.db.query(`UPDATE clockify_time_entries SET session_status = $2 WHERE id = $1`, [id, OFF]);
    await t.db.query(`UPDATE clockify_time_entries SET start_at = now() - interval '2 days', end_at = now() - interval '47 hours' WHERE id = $1`, [other]);
    await settle();
    // Moved into the past: it left their coming schedule. Marked as their time off: that has its own notification.
    expect((await mine()).flatMap((n) => n.sessions.map((s) => s.id))).toEqual([other]);
    await clear();
    await t.db.query(`UPDATE clockify_time_entries SET room = 'Room 5' WHERE id = $1`, [other]);
    expect((await t.db.query('SELECT 1 FROM session_change_queue')).rowCount).toBe(0);
  });

  it('leaves out a change someone made to their own session, and therapists without an account', async () => {
    await book(W, ['09:00'], 'Olive');
    await book(W, ['09:00'], 'Cat');
    expect(await settle()).toBe(0);
    expect(await mine('owner')).toEqual([]);
  });

  it('stops listing sessions when the role may no longer see them', async () => {
    await book(W, ['09:00']);
    await settle();
    expect(await unread()).toBe(1);
    await t.db.query(`DELETE FROM role_permissions WHERE role = 'staff' AND permission = 'appointments.read_own'`);
    expect(await mine()).toEqual([]);
    expect(await unread()).toBe(0);
    await book(W, ['11:00']);
    expect(await settle()).toBe(0);
    await t.db.query(`INSERT INTO role_permissions (role, permission) VALUES ('staff', 'appointments.read_own')`);
  });
});

describe('sessionNews and joinReplaced', () => {
  const s = { start: '2030-01-07T14:00:00Z', end: '2030-01-07T15:00:00Z', projectId: 'p1', service: 'OT', location: null, room: null, status: null, tags: [] as string[] };
  it('compares times as moments and ignores empty differences', () => {
    expect(sessionNews('x', s, { ...s, start: '2030-01-07T09:00:00-05:00', location: '' }, DEFAULT_NAME_RULES)).toBeNull();
    expect(sessionNews('x', null, s, DEFAULT_NAME_RULES, Date.parse('2031-01-01'))).toBeNull();
    expect(sessionNews('x', null, null, DEFAULT_NAME_RULES)).toBeNull();
  });
  it('treats a session Clockify replaced with a new entry as the same one', () => {
    const gone: StoredSession = { id: 'a', change: 'removed', now: s, was: null };
    expect(joinReplaced([gone, { id: 'b', change: 'booked', now: s, was: null }])).toEqual([]);
    expect(joinReplaced([gone, { id: 'b', change: 'booked', now: { ...s, room: '2' }, was: null }])).toMatchObject([{ id: 'b', change: 'changed', was: { room: null } }]);
    expect(joinReplaced([gone, { id: 'b', change: 'booked', now: { ...s, projectId: 'p2' }, was: null }])).toHaveLength(2);
  });
});

describe('time off and hours', () => {
  it('tells the therapist what was decided about their request, without the note', async () => {
    const asked = (await send('POST', '/api/time-off/mine', { kind: 'vacation', startsOn: W, endsOn: W, hours: [], note: 'SECRET' }, 'ann')).json() as { id: string };
    expect(await mine()).toEqual([]);
    for (const decision of ['approved', 'pending', 'declined']) expect((await send('POST', `/api/time-off/${asked.id}/decision`, { decision }, 'sched')).statusCode).toBe(200);
    const list = await mine();
    expect(list.map((n) => n.timeOff!.action)).toEqual(['declined', 'reopened', 'approved']);
    expect(list[2]).toMatchObject({ kind: 'time_off', timeOff: { kind: 'vacation', startsOn: W, endsOn: W, status: 'approved' }, sessions: [] });
    expect(JSON.stringify((await t.db.query('SELECT details FROM user_notifications')).rows)).not.toContain('SECRET');
  });

  it('tells them when the team adds, changes or removes time off; not for a note, or time off that is over', async () => {
    const url = `/api/staff/${staff.Ann}/time-off`;
    const body = { kind: 'sick', startsOn: W, endsOn: W, hours: [] };
    const { id } = (await send('POST', url, body)).json() as { id: string };
    await send('PUT', `${url}/${id}`, { ...body, note: 'called in' });
    await send('PUT', `${url}/${id}`, { ...body, note: 'called in', endsOn: addDaysIso(W, 1) });
    await send('PUT', `${url}/${id}`, { ...body, note: 'called in', endsOn: addDaysIso(W, 2) });
    await send('DELETE', `${url}/${id}`);
    await send('POST', url, { ...body, startsOn: addDaysIso(clinicToday(tz), -30), endsOn: addDaysIso(clinicToday(tz), -29) });
    // The two date changes are one piece of news.
    expect((await mine()).map((n) => [n.timeOff!.action, n.timeOff!.endsOn])).toEqual([['removed', addDaysIso(W, 2)], ['changed', addDaysIso(W, 2)], ['added', W]]);
  });

  it('tells them about their weekly hours, but not about a label', async () => {
    const url = `/api/staff/${staff.Ann}/availability/schedules`;
    const blocks = [{ location: null, weekday: 1, start: '09:00', end: '17:00' }];
    const saved = (await send('POST', url, { label: null, startsOn: null, endsOn: null, blocks, primaryLocation: null })).json() as { schedules: { id: string }[] };
    expect((await mine()).map((n) => n.hours)).toEqual([{ action: 'changed', startsOn: null, endsOn: null }]);
    await clear();
    const res = await send('PUT', `${url}/${saved.schedules[0]!.id}`, { label: 'Usual', startsOn: null, endsOn: null, blocks, primaryLocation: null });
    expect(res.statusCode).toBe(200);
    expect(await mine()).toEqual([]);
    const from = addDaysIso(W, 70);
    const asked = await send('POST', '/api/hours/mine', { label: null, startsOn: from, endsOn: null, blocks, note: null }, 'ann');
    expect(asked.statusCode).toBe(201);
    expect((await send('POST', `/api/hours/${(asked.json() as { id: string }).id}/decision`, { decision: 'declined' }, 'sched')).statusCode).toBe(200);
    expect((await mine()).map((n) => n.hours)).toEqual([{ action: 'declined', startsOn: from, endsOn: null }]);
  });
});

describe('reading and settings', () => {
  it('marks one’s own as read, never someone else’s', async () => {
    await book(W, ['09:00']);
    await settle();
    const [n] = await mine();
    await send('POST', '/api/my-notifications/read', { ids: [n!.id] }, 'ben');
    expect(await unread()).toBe(1);
    expect((await send('POST', '/api/my-notifications/read', { ids: [n!.id] }, 'ann')).statusCode).toBe(200);
    expect(await unread()).toBe(0);
    expect((await mine())[0]!.readAt).not.toBeNull();
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'my_notifications.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ count: 1 });
  });

  it('starts with everything on, keeps each person’s own choice, and follows it', async () => {
    const first = myNotificationSettingsResponseSchema.parse((await send('GET', '/api/my-notifications/settings', undefined, 'ann')).json());
    expect(first).toEqual({ ...DEFAULT_MY_NOTIFICATIONS, linked: true });
    expect((await send('GET', '/api/my-notifications/settings', undefined, 'sched')).json()).toMatchObject({ linked: false });
    expect((await choose({ levels: { session_booked: 'off' } })).json()).toMatchObject({ levels: { session_booked: 'off', session_changed: 'phone' } });
    await choose({ levels: { time_off: 'app' }, quiet: { on: false, from: '21:00', to: '07:00' } });
    expect((await send('GET', '/api/my-notifications/settings', undefined, 'ann')).json()).toMatchObject({ levels: { session_booked: 'off', time_off: 'app' }, quiet: { on: false } });
    expect((await send('GET', '/api/my-notifications/settings', undefined, 'ben')).json()).toMatchObject(DEFAULT_MY_NOTIFICATIONS);
    await book(W, ['09:00']);
    expect(await settle()).toBe(0);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'my_notifications.settings_changed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ changed: ['time_off', 'quiet'] });
  });

  it('refuses unknown kinds, chat off, equal quiet hours, signed-out callers, and changes by a program', async () => {
    for (const body of [{ levels: { other: 'app' } }, { levels: { chat: 'off' } }, { quiet: { on: true, from: '08:00', to: '08:00' } }, { quiet: { on: true, from: '25:00', to: '08:00' } }])
      expect((await choose(body as MyNotificationSettingsUpdate)).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'GET', url: '/api/my-notifications' })).statusCode).toBe(401);
    const { key } = await createApiKey(t.db, { email: 'sched@example.test', name: 'Program' });
    const res = await t.app.inject({ method: 'PUT', url: '/api/my-notifications/settings', headers: { ...CSRF, authorization: `Bearer ${key}` }, payload: { levels: { hours: 'off' } } });
    expect(res.statusCode).toBe(403);
    expect((await send('GET', '/api/my-notifications/settings', undefined, 'sched')).json()).toMatchObject(DEFAULT_MY_NOTIFICATIONS);
  });
});

describe('phones', () => {
  const noon = () => at(clinicToday(tz), '12:00');
  const night = () => at(clinicToday(tz), '23:30');
  const sent: { endpoint: string; payload: string; topic?: string }[] = [];
  const push: PushSender = { publicKey: 'k', send: async (to, payload, topic) => (sent.push({ endpoint: to.endpoint, payload, topic }), 'sent') };
  beforeEach(async () => {
    sent.length = 0;
    await t.db.query('DELETE FROM push_subscriptions');
    await t.db.query(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, 'https://web.push.apple.com/ann', 'p', 'a'), ($2, 'https://web.push.apple.com/ben', 'p', 'a')`, [users.ann, users.ben]);
  });

  it('sends one alert about sessions however many changed, saying only what it is about', async () => {
    const [id] = await book(W, ['09:00']);
    await clear();
    await patch(id!, { status: CANCELLED });
    await book(W, ['11:00', '13:00']);
    await settle();
    expect(await mine()).toHaveLength(2);
    expect(await sendMyAlerts(t.db, push, tz, await noon())).toBe(1);
    expect(sent).toEqual([{ endpoint: 'https://web.push.apple.com/ann', payload: '{"about":"sessions"}', topic: 'sessions' }]);
    expect(await sendMyAlerts(t.db, push, tz, await noon())).toBe(0);
  });

  it('holds alerts in quiet hours, and drops them once read', async () => {
    await book(W, ['09:00']);
    await settle();
    expect(await sendMyAlerts(t.db, push, tz, await night())).toBe(0);
    expect(await unread()).toBe(1);
    expect(await sendMyAlerts(t.db, push, tz, await noon())).toBe(1);
    await book(W, ['11:00']);
    await settle();
    await sendMyAlerts(t.db, push, tz, await night());
    await send('POST', '/api/my-notifications/read', {}, 'ann');
    expect(await sendMyAlerts(t.db, push, tz, await noon())).toBe(0);
  });

  it('sends nothing for what is wanted in VitalHIS only, or without alert keys', async () => {
    await choose({ levels: { session_booked: 'app' } });
    await book(W, ['09:00']);
    await settle();
    expect(await sendMyAlerts(t.db, push, tz, await noon())).toBe(0);
    await choose({ levels: { session_booked: 'phone' } });
    await book(W, ['11:00']);
    await settle();
    await sendMyAlerts(t.db, null, tz, await noon());
    // Keys added later don't set off old news.
    expect(await sendMyAlerts(t.db, push, tz, await noon())).toBe(0);
    expect(await unread()).toBe(2);
  });

  it('leaves Team chat alerts to each person’s choice', async () => {
    const chat = (await send('POST', '/api/chats/direct', { userId: users.ann }, 'sched')).json() as { id: string };
    const say = async (n: number) =>
      ((await send('POST', `/api/chats/${chat.id}/messages`, { body: 'hello', clientKey: `00000000-0000-4000-8000-00000000000${n}` }, 'sched')).json() as { id: string }).id;
    expect(await sendChatAlerts(t.db, push, await say(1))).toBe(1);
    expect(JSON.parse(sent[0]!.payload)).toEqual({ chatId: chat.id });
    await choose({ levels: { chat: 'app' } });
    expect(await sendChatAlerts(t.db, push, await say(2))).toBe(0);
  });

  it('lets a therapist without Team chat turn alerts on', async () => {
    await t.db.query(`DELETE FROM role_permissions WHERE role = 'staff' AND permission IN ('chat.use', 'chat.create_groups')`);
    expect((await send('GET', '/api/chats/alerts', undefined, 'ann')).statusCode).toBe(200);
    expect((await send('GET', '/api/chats', undefined, 'ann')).statusCode).toBe(403);
    await t.db.query(`INSERT INTO role_permissions (role, permission) VALUES ('staff', 'chat.use'), ('staff', 'chat.create_groups')`);
  });

  it('knows quiet hours that run past midnight', () => {
    const q = (from: string, to: string, on = true) => ({ ...DEFAULT_MY_NOTIFICATIONS, quiet: { on, from, to } });
    expect([20 * 60 + 59, 21 * 60, 0, 6 * 60 + 59, 7 * 60].map((m) => inQuietHours(q('21:00', '07:00'), m))).toEqual([false, true, true, true, false]);
    expect([12 * 60, 13 * 60, 14 * 60].map((m) => inQuietHours(q('13:00', '14:00'), m))).toEqual([false, true, false]);
    expect(inQuietHours(q('21:00', '07:00', false), 0)).toBe(false);
  });
});
