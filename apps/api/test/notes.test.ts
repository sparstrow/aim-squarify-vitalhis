import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notesQueryResponseSchema, notesResponseSchema, type Note, type NoteWithEntity } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-notes';
const OTHER_WS = 'ws-notes-other';
const pw = 'password-1234';
const OWNER = { email: 'owner@example.test', name: 'Olivia Owner', role: 'owner' as const, password: pw };
const SCHED = { email: 'sched@example.test', name: 'Sam Scheduler', role: 'scheduler' as const, password: pw };
const ACCT = { email: 'acct@example.test', name: 'Alex Accountant', role: 'accountant' as const, password: pw };
const STAFF = { email: 'staff@example.test', name: 'Taylor Therapist', role: 'staff' as const, password: pw };

let t: TestCtx;
let owner: Record<string, string>;
let sched: Record<string, string>;
let acct: Record<string, string>;
let staff: Record<string, string>;
let ownerId: string;
let schedId: string;
let acctId: string;
let clientId: string;
let otherWsClientId: string;
let staffRecId: string;
let staffNoFullNameId: string;
let locationId: string;
let serviceId: string;

const req = (method: 'GET' | 'POST', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });

const lastAudit = async (action: string) =>
  (await t.db.query(`SELECT entity_type, entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];

const tick = () => new Promise((r) => setTimeout(r, 15));

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS });
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic'), ($2, 'Other')`, [WS, OTHER_WS]);
  ownerId = await createUser(t.db, OWNER, { userId: null, via: 'cli' });
  schedId = await createUser(t.db, SCHED, { userId: null, via: 'cli' });
  acctId = await createUser(t.db, ACCT, { userId: null, via: 'cli' });
  await createUser(t.db, STAFF, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, pw);
  sched = await signIn(t, SCHED.email, pw);
  acct = await signIn(t, ACCT.email, pw);
  staff = await signIn(t, STAFF.email, pw);

  clientId = (
    await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p1', 'Ana Child') RETURNING id`, [WS])
  ).rows[0]!.id;
  otherWsClientId = (
    await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p2', 'Other Client') RETURNING id`, [OTHER_WS])
  ).rows[0]!.id;
  staffRecId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO staff (workspace_id, clockify_user_id, name, full_name, name_seen_at) VALUES ($1, 'u1', 'Jordan T.', 'Jordan Therapist', now()) RETURNING id`,
      [WS],
    )
  ).rows[0]!.id;
  staffNoFullNameId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u2', 'Casey Short', now()) RETURNING id`,
      [WS],
    )
  ).rows[0]!.id;
  locationId = (
    await t.db.query<{ id: string }>(`INSERT INTO locations (name, clockify_value) VALUES ('Oakville Clinic', 'Oakville') RETURNING id`)
  ).rows[0]!.id;
  serviceId = (
    await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name) VALUES ($1, 'Speech Therapy') RETURNING id`, [WS])
  ).rows[0]!.id;
});
afterAll(async () => t?.close());

describe('record notes', () => {
  it('adds and lists notes newest first with author and id-only audit rows', async () => {
    const first = await req('POST', `/api/notes/client/${clientId}`, sched, { body: '  Initial intake note  ' });
    expect(first.statusCode).toBe(201);
    const firstParsed = notesResponseSchema.parse(first.json());
    expect(firstParsed.notes).toEqual([
      {
        id: expect.any(String),
        entityType: 'client',
        entityId: clientId,
        body: 'Initial intake note',
        author: { id: schedId, name: SCHED.name },
        createdAt: expect.any(String),
        status: 'valid',
        invalid: null,
        canInvalidate: true,
      },
    ]);
    const firstId = firstParsed.notes[0]!.id;
    const createdAudit = await lastAudit('note.created');
    expect(createdAudit).toEqual({ entity_type: 'client', entity_id: clientId, metadata: { noteId: firstId, entityType: 'client' } });
    expect(JSON.stringify(createdAudit.metadata)).not.toContain('Initial intake');

    await tick();
    const second = await req('POST', `/api/notes/client/${clientId}`, acct, { body: 'Follow-up billing check' });
    expect(second.statusCode).toBe(201);
    const secondId = second.json().notes[0].id as string;

    const listAsAcct = await req('GET', `/api/notes/client/${clientId}`, acct);
    expect(listAsAcct.statusCode).toBe(200);
    const listed = notesResponseSchema.parse(listAsAcct.json());
    expect(listed.notes.map((n: Note) => [n.id, n.author.name, n.canInvalidate])).toEqual([
      [secondId, ACCT.name, true],
      [firstId, SCHED.name, false],
    ]);
    const viewedAudit = await lastAudit('notes.viewed');
    expect(viewedAudit).toEqual({ entity_type: 'client', entity_id: clientId, metadata: { count: 2 } });
    expect(JSON.stringify(viewedAudit.metadata)).not.toContain('Follow-up');

    const listAsOwner = await req('GET', `/api/notes/client/${clientId}`, owner);
    expect(listAsOwner.json().notes.every((n: Note) => n.canInvalidate)).toBe(true);

    // Validation never echoes input.
    const blank = await req('POST', `/api/notes/client/${clientId}`, sched, { body: '   ' });
    expect(blank.statusCode).toBe(400);
    const tooLong = await req('POST', `/api/notes/client/${clientId}`, sched, { body: 'SECRET'.repeat(400) });
    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.body).not.toContain('SECRET');
  });

  it('rejects roles without read permission (403) and unknown or out-of-clinic records (404)', async () => {
    expect((await req('GET', `/api/notes/client/${clientId}`, staff)).statusCode).toBe(403);
    expect((await req('POST', `/api/notes/client/${clientId}`, staff, { body: 'Blocked' })).statusCode).toBe(403);
    expect((await req('GET', `/api/notes/location/${locationId}`, staff)).statusCode).toBe(403);
    expect((await req('POST', '/api/notes/query', staff, {})).statusCode).toBe(403);

    const missing = '00000000-0000-0000-0000-000000000000';
    for (const type of ['client', 'staff', 'location', 'service'] as const) {
      expect((await req('GET', `/api/notes/${type}/${missing}`, sched)).statusCode).toBe(404);
      expect((await req('POST', `/api/notes/${type}/${missing}`, sched, { body: 'Nope' })).statusCode).toBe(404);
    }
    expect((await req('GET', `/api/notes/client/${otherWsClientId}`, sched)).statusCode).toBe(404);
  });

  it('enforces invalidation rules and database append-only trigger', async () => {
    const n1Res = await req('POST', `/api/notes/staff/${staffRecId}`, sched, { body: 'Entered on wrong therapist' });
    const n1 = n1Res.json().notes[0].id as string;
    await tick();
    const n2Res = await req('POST', `/api/notes/staff/${staffRecId}`, acct, { body: 'Another staff note' });
    const n2 = n2Res.json().notes[0].id as string;

    // Reason is required (400), never echoes input.
    expect((await req('POST', `/api/notes/${n1}/invalidate`, sched, { reason: '   ' })).statusCode).toBe(400);
    expect((await req('POST', `/api/notes/${n1}/invalidate`, sched, {})).statusCode).toBe(400);
    const longReason = await req('POST', `/api/notes/${n1}/invalidate`, sched, { reason: 'PRIVATE'.repeat(60) });
    expect(longReason.statusCode).toBe(400);
    expect(longReason.body).not.toContain('PRIVATE');

    // Another non-manager cannot invalidate someone else's note.
    expect((await req('POST', `/api/notes/${n1}/invalidate`, acct, { reason: 'Not mine' })).statusCode).toBe(403);

    // Author can invalidate their own note.
    const inv1 = await req('POST', `/api/notes/${n1}/invalidate`, sched, { reason: '  Wrong therapist record  ' });
    expect(inv1.statusCode).toBe(200);
    const invalidated1 = notesResponseSchema.parse(inv1.json()).notes.find((n: Note) => n.id === n1)!;
    expect(invalidated1).toMatchObject({
      body: 'Entered on wrong therapist',
      status: 'invalid',
      canInvalidate: false,
      invalid: { reason: 'Wrong therapist record', by: { id: schedId, name: SCHED.name }, at: expect.any(String) },
    });
    const invAudit = await lastAudit('note.invalidated');
    expect(invAudit).toEqual({ entity_type: 'staff', entity_id: staffRecId, metadata: { noteId: n1, entityType: 'staff' } });
    expect(JSON.stringify(invAudit.metadata)).not.toContain('Wrong therapist');

    // Invalidating twice returns 409 (both author and owner).
    expect((await req('POST', `/api/notes/${n1}/invalidate`, sched, { reason: 'Again' })).statusCode).toBe(409);
    expect((await req('POST', `/api/notes/${n1}/invalidate`, owner, { reason: 'Again' })).statusCode).toBe(409);

    // Owner (users.manage) can invalidate someone else's note.
    const inv2 = await req('POST', `/api/notes/${n2}/invalidate`, owner, { reason: 'Duplicate note' });
    expect(inv2.statusCode).toBe(200);
    const invalidated2 = inv2.json().notes.find((n: Note) => n.id === n2) as Note;
    expect(invalidated2.status).toBe('invalid');
    expect(invalidated2.invalid?.by).toEqual({ id: ownerId, name: OWNER.name });

    // Unknown note returns 404.
    expect((await req('POST', '/api/notes/00000000-0000-0000-0000-000000000000/invalidate', owner, { reason: 'Missing' })).statusCode).toBe(404);

    // Database trigger forbids editing a note's body or deleting any note.
    await expect(t.db.query(`UPDATE notes SET body = $1 WHERE id = $2`, ['Tampered', n2])).rejects.toThrow(/append-only/);
    await expect(t.db.query(`DELETE FROM notes WHERE id = $1`, [n2])).rejects.toThrow(/append-only/);
  });

  it('sorts and filters by column', async () => {
    const run = async (body: Record<string, unknown>) => {
      const res = await req('POST', '/api/notes/query', sched, body);
      expect(res.statusCode).toBe(200);
      return (res.json() as { notes: { body: string; createdAt: string }[] }).notes;
    };
    const all = await run({});
    expect((await run({ sort: { key: 'date', dir: 'asc' } })).map((n) => n.createdAt)).toEqual(all.map((n) => n.createdAt).reverse());
    for (const key of ['record', 'type', 'note', 'addedBy', 'status']) expect(await run({ sort: { key, dir: 'asc' } })).toHaveLength(all.length);
    const word = all[0]!.body.split(' ')[0]!;
    const found = await run({ filter: { match: 'all', items: [{ field: 'note', op: 'contains', values: [word] }] } });
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((n) => n.body.toLowerCase().includes(word.toLowerCase()))).toBe(true);
    expect(await run({ filter: { match: 'all', items: [{ field: 'date', op: 'lt', values: ['2000-01-01'] }] } })).toEqual([]);
  });

  it('queries across types with filters and hides types the user cannot read', async () => {
    await tick();
    await req('POST', `/api/notes/staff/${staffNoFullNameId}`, sched, { body: 'Short-name staff note' });
    await tick();
    const locRes = await req('POST', `/api/notes/location/${locationId}`, sched, { body: 'Front door keypad code updated' });
    expect(locRes.statusCode).toBe(201);
    await tick();
    const svcRes = await req('POST', `/api/notes/service/${serviceId}`, acct, { body: 'Speech room setup reminder' });
    expect(svcRes.statusCode).toBe(201);

    const allRes = await req('POST', '/api/notes/query', sched, {});
    expect(allRes.statusCode).toBe(200);
    const all = notesQueryResponseSchema.parse(allRes.json());
    expect(all.types).toEqual(['client', 'staff', 'location', 'service']);
    expect(all.counts).toEqual({ total: 7, invalid: 2 });
    expect(all.authors.map((a) => a.id).sort()).toEqual([acctId, schedId].sort());
    // Staff uses full_name when set, else name.
    const jordanNote = all.notes.find((n: NoteWithEntity) => n.entity.id === staffRecId);
    const caseyNote = all.notes.find((n: NoteWithEntity) => n.entity.id === staffNoFullNameId);
    expect(jordanNote?.entity).toEqual({ type: 'staff', id: staffRecId, name: 'Jordan Therapist' });
    expect(caseyNote?.entity).toEqual({ type: 'staff', id: staffNoFullNameId, name: 'Casey Short' });
    // Newest first: service note was added last.
    expect(all.notes[0]!.entity).toEqual({ type: 'service', id: serviceId, name: 'Speech Therapy' });

    // Type filter.
    const onlyLoc = await req('POST', '/api/notes/query', sched, { types: ['location'] });
    expect(onlyLoc.json().notes.map((n: NoteWithEntity) => n.entity.type)).toEqual(['location']);

    // Status filter.
    const onlyInvalid = await req('POST', '/api/notes/query', sched, { status: 'invalid' });
    expect(onlyInvalid.json().notes).toHaveLength(2);
    expect(onlyInvalid.json().notes.every((n: NoteWithEntity) => n.status === 'invalid')).toBe(true);
    const onlyValid = await req('POST', '/api/notes/query', sched, { status: 'valid' });
    expect(onlyValid.json().notes).toHaveLength(5);

    // Author filter.
    const byAcct = await req('POST', '/api/notes/query', sched, { authorId: acctId });
    expect(byAcct.json().notes.every((n: NoteWithEntity) => n.author.id === acctId)).toBe(true);
    expect(byAcct.json().notes).toHaveLength(3);

    // Search matches body, record name, and author name (case-insensitive) and stays out of audit metadata.
    const byBody = await req('POST', '/api/notes/query', sched, { search: 'KEYPAD' });
    expect(byBody.json().notes.map((n: NoteWithEntity) => n.entity.id)).toEqual([locationId]);
    const listedAudit = await lastAudit('notes.listed');
    expect(listedAudit).toEqual({ entity_type: 'notes', entity_id: null, metadata: { count: 1 } });
    expect(JSON.stringify(listedAudit.metadata)).not.toContain('KEYPAD');

    const byRecord = await req('POST', '/api/notes/query', sched, { search: 'jordan therapist' });
    expect(byRecord.json().notes).toHaveLength(2);
    expect(byRecord.json().notes.every((n: NoteWithEntity) => n.entity.id === staffRecId)).toBe(true);

    const byAuthor = await req('POST', '/api/notes/query', sched, { search: 'alex accountant' });
    expect(byAuthor.json().notes).toHaveLength(3);

    // Grant staff ONLY locations.read: query must hide client, staff and service notes.
    await t.db.query(`INSERT INTO role_permissions (role, permission) VALUES ('staff', 'locations.read')`);
    const restricted = await req('POST', '/api/notes/query', staff, {});
    expect(restricted.statusCode).toBe(200);
    const r = notesQueryResponseSchema.parse(restricted.json());
    expect(r.types).toEqual(['location']);
    expect(r.counts).toEqual({ total: 1, invalid: 0 });
    expect(r.notes.map((n: NoteWithEntity) => n.entity.type)).toEqual(['location']);
    expect(r.authors.map((a) => a.id)).toEqual([schedId]);

    // Explicitly asking for a forbidden type returns nothing.
    const askClients = await req('POST', '/api/notes/query', staff, { types: ['client'] });
    expect(askClients.statusCode).toBe(200);
    expect(askClients.json().notes).toEqual([]);

    // Cannot invalidate a client note without clients.read even if holding locations.read.
    const clientNoteId = all.notes.find((n: NoteWithEntity) => n.entity.type === 'client')!.id;
    expect((await req('POST', `/api/notes/${clientNoteId}/invalidate`, staff, { reason: 'Sneaky' })).statusCode).toBe(403);
  });
});
