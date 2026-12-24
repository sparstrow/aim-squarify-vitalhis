import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  can,
  EXPORT_MAX_ROWS,
  NOTE_ENTITY_LABELS,
  NOTE_ENTITY_TYPES,
  NOTE_INVALIDATE_ANY_PERMISSION,
  NOTE_READ_PERMISSION,
  noteCreateSchema,
  noteInvalidateSchema,
  noteRecordsQuerySchema,
  notesExportSchema,
  notesQuerySchema,
  countFilterConditions,
  filterFieldNames,
  type Note,
  type NoteEntityType,
  type NoteFilterField,
  type NoteRecordsResponse,
  type NoteSortKey,
  type NotesQueryResponse,
  type NotesResponse,
  type NoteStatus,
  type Permission,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { clinicMidnight, clinicToday } from '../lib/clinic-time.ts';
import { forbidden, HttpError } from '../lib/errors.ts';
import { compileFilterTree, type SqlFieldMap } from '../lib/filter-sql.ts';
import { buildWorkbook, dateTimeCell, sendXlsx, textCell, type XlsxColumn } from '../lib/xlsx.ts';

/**
 * Append-only record notes on clients, staff, locations, services and appointments. Adding or viewing a record's
 * notes needs read access to that kind of record; only the note's author or someone with
 * `users.manage` may mark one invalid. Notes on clients and appointments are PHI: every read and write is audited
 * with ids and counts only, never note text or search terms.
 */

const entityIdParams = z.object({ entityId: z.string().uuid() });
const noteIdParams = z.object({ noteId: z.string().uuid() });
const ALL_NOTE_READ_PERMISSIONS = NOTE_ENTITY_TYPES.map((t) => NOTE_READ_PERMISSION[t]);
const likePattern = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const NOT_FOUND_MESSAGE: Record<NoteEntityType, string> = {
  client: 'This client no longer exists. Reload the page.',
  staff: 'This staff member no longer exists. Reload the page.',
  location: 'This location no longer exists. Reload the page.',
  service: 'This service no longer exists. Reload the page.',
  appointment: 'This appointment no longer exists. Reload the page.',
};

interface NoteRow {
  id: string;
  entity_type: NoteEntityType;
  entity_id: string;
  body: string;
  author_user_id: string;
  author_name: string;
  created_at: Date;
  status: NoteStatus;
  invalid_reason: string | null;
  invalidated_by: string | null;
  invalidated_by_name: string | null;
  invalidated_at: Date | null;
}

interface Actor {
  id: string;
  permissions: readonly Permission[];
}

const NOTE_COLUMNS = `
  n.id, n.entity_type, n.entity_id, n.body,
  n.author_user_id, a.name AS author_name, n.created_at,
  n.status, n.invalid_reason, n.invalidated_by, inv.name AS invalidated_by_name, n.invalidated_at`;

const ENTITY_JOINS = `
  LEFT JOIN clients c ON n.entity_type = 'client' AND c.id = n.entity_id AND c.deleted_at IS NULL AND c.workspace_id = ANY($1::text[])
  LEFT JOIN staff st ON n.entity_type = 'staff' AND st.id = n.entity_id AND st.deleted_at IS NULL AND st.workspace_id = ANY($1::text[])
  LEFT JOIN locations l ON n.entity_type = 'location' AND l.id = n.entity_id AND l.deleted_at IS NULL
  LEFT JOIN services sv ON n.entity_type = 'service' AND sv.id = n.entity_id AND sv.workspace_id = ANY($1::text[])
  LEFT JOIN clockify_time_entries e ON n.entity_type = 'appointment' AND e.id = n.entity_id AND e.workspace_id = ANY($1::text[])`;

/** An appointment goes by its client. One deleted in Clockify still counts: its notes are part of the history. */
const SESSION_NAME_SQL = `coalesce(nullif(btrim(e.project_name), ''), 'No client')`;
const ENTITY_NAME_SQL = `coalesce(c.name, st.full_name, st.name, l.name, sv.name, CASE WHEN e.id IS NOT NULL THEN ${SESSION_NAME_SQL} END)`;

function noteFieldMap(timeZone: string): SqlFieldMap<NoteFilterField> {
  return {
    record: { kind: 'text', expr: ENTITY_NAME_SQL },
    note: { kind: 'text', expr: 'n.body' },
    date: { kind: 'date', expr: (bind) => `(n.created_at AT TIME ZONE ${bind(timeZone)})::date` },
  };
}

/** Fixed SQL per column; the newest note wins a tie. */
const SORT_SQL: Record<NoteSortKey, string> = {
  record: `lower(${ENTITY_NAME_SQL})`,
  type: 'n.entity_type',
  note: 'lower(n.body)',
  addedBy: 'lower(a.name)',
  date: 'n.created_at',
  status: 'n.status',
};

function toNote(r: NoteRow, actor: Actor): Note {
  return {
    id: r.id,
    entityType: r.entity_type,
    entityId: r.entity_id,
    body: r.body,
    author: { id: r.author_user_id, name: r.author_name },
    createdAt: r.created_at.toISOString(),
    status: r.status,
    invalid:
      r.status === 'invalid' && r.invalid_reason !== null && r.invalidated_by !== null && r.invalidated_at !== null
        ? { reason: r.invalid_reason, by: { id: r.invalidated_by, name: r.invalidated_by_name! }, at: r.invalidated_at.toISOString() }
        : null,
    canInvalidate: r.status === 'valid' && (r.author_user_id === actor.id || can(actor.permissions, NOTE_INVALIDATE_ANY_PERMISSION)),
  };
}

/** 404 unless the target record exists and belongs to this clinic. */
async function ensureEntityExists(q: DbClient, ws: readonly string[], entityType: NoteEntityType, entityId: string, lock = false) {
  const suffix = lock ? ' FOR UPDATE' : '';
  const { rowCount } =
    entityType === 'client'
      ? await q.query(`SELECT 1 FROM clients WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])${suffix}`, [entityId, ws])
      : entityType === 'staff'
        ? await q.query(`SELECT 1 FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])${suffix}`, [entityId, ws])
        : entityType === 'location'
          ? await q.query(`SELECT 1 FROM locations WHERE id = $1 AND deleted_at IS NULL${suffix}`, [entityId])
          : entityType === 'service'
            ? await q.query(`SELECT 1 FROM services WHERE id = $1 AND workspace_id = ANY($2::text[])${suffix}`, [entityId, ws])
            : await q.query(
                `SELECT 1 FROM clockify_time_entries WHERE id = $1 AND deleted_in_source_at IS NULL AND workspace_id = ANY($2::text[])${suffix}`,
                [entityId, ws],
              );
  if (!rowCount) throw new HttpError(404, 'not_found', NOT_FOUND_MESSAGE[entityType]);
}

/** Every record of a kind the user can add a note to: names only. Appointments: one clinic day's. */
async function loadRecords(db: Db, ws: readonly string[], entityType: NoteEntityType, date: string, timeZone: string): Promise<NoteRecordsResponse> {
  if (entityType === 'appointment') {
    const next = new Date(`${date}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    const { rows } = await db.query<{ id: string; name: string; start_at: Date; task_name: string | null; user_name: string | null }>(
      `SELECT e.id, ${SESSION_NAME_SQL} AS name, e.start_at, e.task_name, e.user_name
         FROM clockify_time_entries e
        WHERE e.deleted_in_source_at IS NULL AND e.workspace_id = ANY($1::text[]) AND e.start_at >= $2 AND e.start_at < $3
        ORDER BY e.start_at, lower(e.project_name), e.id`,
      [ws, clinicMidnight(timeZone, date), clinicMidnight(timeZone, next.toISOString().slice(0, 10))],
    );
    return {
      records: rows.map((r) => ({ id: r.id, name: r.name, session: { startAt: r.start_at.toISOString(), serviceName: r.task_name, staffName: r.user_name } })),
    };
  }
  const { rows } =
    entityType === 'location'
      ? await db.query<{ id: string; name: string }>(`SELECT id, name FROM locations WHERE deleted_at IS NULL ORDER BY lower(name), id`)
      : await db.query<{ id: string; name: string }>(
          entityType === 'client'
            ? `SELECT id, name FROM clients WHERE deleted_at IS NULL AND workspace_id = ANY($1::text[]) ORDER BY lower(name), id`
            : entityType === 'staff'
              ? `SELECT id, coalesce(full_name, name) AS name FROM staff WHERE deleted_at IS NULL AND workspace_id = ANY($1::text[]) ORDER BY lower(coalesce(full_name, name)), id`
              : `SELECT id, name FROM services WHERE workspace_id = ANY($1::text[]) ORDER BY lower(name), id`,
          [ws],
        );
  return { records: rows.map((r) => ({ ...r, session: null })) };
}

async function loadNotes(q: DbClient, entityType: NoteEntityType, entityId: string, actor: Actor): Promise<NotesResponse> {
  const { rows } = await q.query<NoteRow>(
    `SELECT ${NOTE_COLUMNS}
       FROM notes n
       JOIN users a ON a.id = n.author_user_id
       LEFT JOIN users inv ON inv.id = n.invalidated_by
      WHERE n.entity_type = $1 AND n.entity_id = $2
      ORDER BY n.created_at DESC, n.id DESC`,
    [entityType, entityId],
  );
  return { notes: rows.map((r) => toNote(r, actor)) };
}

type NoteWithEntityRow = NoteRow & {
  entity_name: string;
  session_start: Date | null;
  session_service: string | null;
  session_staff: string | null;
  session_deleted: boolean;
};

const NOTES_EXPORT_COLUMNS = [
  'record',
  'type',
  'session',
  'note',
  'addedBy',
  'createdAt',
  'status',
  'invalidReason',
  'invalidatedBy',
  'invalidatedAt',
] as const;

function notesExportColumns(timeZone: string): XlsxColumn<NoteWithEntityRow>[] {
  return [
    { header: 'Record', width: 26, cell: (r) => textCell(r.entity_name) },
    { header: 'Type', width: 12, cell: (r) => textCell(NOTE_ENTITY_LABELS[r.entity_type]) },
    { header: 'Appointment time', width: 18, cell: (r) => dateTimeCell(r.session_start, timeZone) },
    { header: 'Note', width: 50, cell: (r) => textCell(r.body) },
    { header: 'Added by', width: 22, cell: (r) => textCell(r.author_name) },
    { header: 'Date & time', width: 18, cell: (r) => dateTimeCell(r.created_at, timeZone) },
    { header: 'Status', width: 12, cell: (r) => textCell(r.status === 'invalid' ? 'Invalid' : 'Valid') },
    { header: 'Invalid reason', width: 36, cell: (r) => textCell(r.status === 'invalid' ? r.invalid_reason : null) },
    { header: 'Marked invalid by', width: 22, cell: (r) => textCell(r.status === 'invalid' ? r.invalidated_by_name : null) },
    { header: 'Marked invalid at', width: 18, cell: (r) => dateTimeCell(r.status === 'invalid' ? r.invalidated_at : null, timeZone) },
  ];
}

/** Shared query for POST /api/notes/query and POST /api/notes/export. Only returns readable entity types. */
async function queryNoteRows(
  db: Db,
  ws: readonly string[],
  q: z.output<typeof notesQuerySchema>,
  selectedTypes: readonly NoteEntityType[],
  limit: number,
  timeZone: string,
): Promise<NoteWithEntityRow[]> {
  if (!selectedTypes.length) return [];
  const params: unknown[] = [ws, selectedTypes];
  const where = ['n.entity_type = ANY($2::text[])', `${ENTITY_NAME_SQL} IS NOT NULL`];
  if (q.status !== 'all') {
    params.push(q.status);
    where.push(`n.status = $${params.length}`);
  }
  if (q.authorId) {
    params.push(q.authorId);
    where.push(`n.author_user_id = $${params.length}`);
  }
  if (q.search) {
    params.push(likePattern(q.search));
    const p = `$${params.length}`;
    where.push(`(n.body ILIKE ${p} ESCAPE '\\' OR ${ENTITY_NAME_SQL} ILIKE ${p} ESCAPE '\\' OR a.name ILIKE ${p} ESCAPE '\\')`);
  }
  const compiled = compileFilterTree(q.filter, noteFieldMap(timeZone), params.length + 1);
  if (compiled.sql) {
    where.push(compiled.sql);
    params.push(...compiled.params);
  }
  const order = q.sort ? `${SORT_SQL[q.sort.key]} ${q.sort.dir === 'asc' ? 'ASC' : 'DESC'}, ` : '';
  params.push(limit);
  const { rows } = await db.query<NoteWithEntityRow>(
    `SELECT ${NOTE_COLUMNS}, ${ENTITY_NAME_SQL} AS entity_name,
            e.start_at AS session_start, e.task_name AS session_service, e.user_name AS session_staff,
            e.deleted_in_source_at IS NOT NULL AS session_deleted
       FROM notes n
       JOIN users a ON a.id = n.author_user_id
       LEFT JOIN users inv ON inv.id = n.invalidated_by
       ${ENTITY_JOINS}
      WHERE ${where.join(' AND ')}
      ORDER BY ${order}n.created_at DESC, n.id DESC
      LIMIT $${params.length}`,
    params,
  );
  return rows;
}

export async function notesRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;

  // Register one static-prefix pair per entity type so each uses its own read permission guard
  // and never collides in Fastify's router with POST /api/notes/:noteId/invalidate.
  for (const entityType of NOTE_ENTITY_TYPES) {
    const read = requirePermission(db, NOTE_READ_PERMISSION[entityType]);

    // For "Add note" on the Notes page. The date isn't PHI, so it may sit in the URL.
    app.get(`/api/notes/records/${entityType}`, { preHandler: read }, async (req) => {
      const { date } = noteRecordsQuerySchema.parse(req.query);
      const body = await loadRecords(db, ws, entityType, date ?? clinicToday(config.timeZone), config.timeZone);
      await writeAudit(db, {
        ...auditContext(req),
        action: 'notes.records_viewed',
        outcome: 'success',
        entityType,
        metadata: { count: body.records.length },
      });
      return body;
    });

    app.get(`/api/notes/${entityType}/:entityId`, { preHandler: read }, async (req) => {
      const { entityId } = entityIdParams.parse(req.params);
      await ensureEntityExists(db, ws, entityType, entityId);
      const body = await loadNotes(db, entityType, entityId, req.auth!.user);
      await writeAudit(db, {
        ...auditContext(req),
        action: 'notes.viewed',
        outcome: 'success',
        entityType,
        entityId,
        metadata: { count: body.notes.length },
      });
      return body;
    });

    app.post(`/api/notes/${entityType}/:entityId`, { preHandler: read }, async (req, reply) => {
      const { entityId } = entityIdParams.parse(req.params);
      const { body: noteBody } = noteCreateSchema.parse(req.body);
      const user = req.auth!.user;
      const body = await withTransaction(db, async (tx) => {
        await ensureEntityExists(tx, ws, entityType, entityId, true);
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO notes (entity_type, entity_id, body, author_user_id) VALUES ($1, $2, $3, $4) RETURNING id`,
          [entityType, entityId, noteBody, user.id],
        );
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'note.created',
          outcome: 'success',
          entityType,
          entityId,
          metadata: { noteId: rows[0]!.id, entityType },
        });
        return loadNotes(tx, entityType, entityId, user);
      });
      return reply.code(201).send(body);
    });
  }

  app.post('/api/notes/:noteId/invalidate', { preHandler: requirePermission(db, ALL_NOTE_READ_PERMISSIONS) }, async (req) => {
    const { noteId } = noteIdParams.parse(req.params);
    const { reason } = noteInvalidateSchema.parse(req.body);
    const user = req.auth!.user;
    return withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ entity_type: NoteEntityType; entity_id: string; author_user_id: string; status: NoteStatus }>(
        `SELECT entity_type, entity_id, author_user_id, status FROM notes WHERE id = $1 FOR UPDATE`,
        [noteId],
      );
      const note = rows[0];
      if (!note) throw new HttpError(404, 'not_found', 'This note no longer exists. Reload the page.');
      const readPerm = NOTE_READ_PERMISSION[note.entity_type];
      if (!can(user.permissions, readPerm)) {
        await writeAudit(db, {
          ...auditContext(req),
          action: 'access.denied',
          outcome: 'denied',
          metadata: { permission: readPerm, route: req.routeOptions.url },
        });
        throw forbidden();
      }
      await ensureEntityExists(tx, ws, note.entity_type, note.entity_id);
      if (note.author_user_id !== user.id && !can(user.permissions, NOTE_INVALIDATE_ANY_PERMISSION)) {
        await writeAudit(db, {
          ...auditContext(req),
          action: 'access.denied',
          outcome: 'denied',
          metadata: { permission: NOTE_INVALIDATE_ANY_PERMISSION, route: req.routeOptions.url },
        });
        throw forbidden();
      }
      if (note.status !== 'valid') throw new HttpError(409, 'already_invalid', 'This note has already been marked invalid.');
      await tx.query(`UPDATE notes SET status = 'invalid', invalid_reason = $2, invalidated_by = $3, invalidated_at = now() WHERE id = $1`, [
        noteId,
        reason,
        user.id,
      ]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'note.invalidated',
        outcome: 'success',
        entityType: note.entity_type,
        entityId: note.entity_id,
        metadata: { noteId, entityType: note.entity_type },
      });
      return loadNotes(tx, note.entity_type, note.entity_id, user);
    });
  });

  app.post('/api/notes/query', { preHandler: requirePermission(db, ALL_NOTE_READ_PERMISSIONS) }, async (req) => {
    const q = notesQuerySchema.parse(req.body ?? {});
    const user = req.auth!.user;
    const readableTypes = NOTE_ENTITY_TYPES.filter((t) => can(user.permissions, NOTE_READ_PERMISSION[t]));
    const selectedTypes = q.types?.length ? q.types.filter((t) => readableTypes.includes(t)) : readableTypes;

    const [noteRows, countsRes, authorsRes] = await Promise.all([
      queryNoteRows(db, ws, q, selectedTypes, q.limit, config.timeZone),
      db.query<{ total: number; invalid: number }>(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE n.status = 'invalid')::int AS invalid
           FROM notes n
           ${ENTITY_JOINS}
          WHERE n.entity_type = ANY($2::text[]) AND ${ENTITY_NAME_SQL} IS NOT NULL`,
        [ws, readableTypes],
      ),
      db.query<{ id: string; name: string }>(
        `SELECT a.id, a.name
           FROM notes n
           JOIN users a ON a.id = n.author_user_id
           ${ENTITY_JOINS}
          WHERE n.entity_type = ANY($2::text[]) AND ${ENTITY_NAME_SQL} IS NOT NULL
          GROUP BY a.id, a.name
          ORDER BY lower(a.name), a.id`,
        [ws, readableTypes],
      ),
    ]);
    const notes = noteRows.map((r) => ({
      ...toNote(r, user),
      entity: {
        type: r.entity_type,
        id: r.entity_id,
        name: r.entity_name,
        session: r.session_start
          ? { startAt: r.session_start.toISOString(), serviceName: r.session_service, staffName: r.session_staff, deleted: r.session_deleted }
          : null,
      },
    }));

    await writeAudit(db, {
      ...auditContext(req),
      action: 'notes.listed',
      outcome: 'success',
      entityType: 'notes',
      // Column names only: filter values may be names or note text.
      metadata: { count: notes.length, ...(countFilterConditions(q.filter) ? { filterFields: filterFieldNames(q.filter) } : {}) },
    });

    const body: NotesQueryResponse = {
      notes,
      authors: authorsRes.rows,
      counts: countsRes.rows[0] ?? { total: 0, invalid: 0 },
      types: readableTypes,
    };
    return body;
  });

  app.post(
    '/api/notes/export',
    { preHandler: [requirePermission(db, ALL_NOTE_READ_PERMISSIONS), requirePermission(db, 'data.export')] },
    async (req, reply) => {
      const { query: q } = notesExportSchema.parse(req.body);
      const user = req.auth!.user;
      const readableTypes = NOTE_ENTITY_TYPES.filter((t) => can(user.permissions, NOTE_READ_PERMISSION[t]));
      const selectedTypes = q.types?.length ? q.types.filter((t) => readableTypes.includes(t)) : readableTypes;

      const rows = await queryNoteRows(db, ws, q, selectedTypes, EXPORT_MAX_ROWS + 1, config.timeZone);
      if (rows.length > EXPORT_MAX_ROWS) {
        throw new HttpError(
          400,
          'export_too_large',
          `More than ${EXPORT_MAX_ROWS.toLocaleString()} notes match. Narrow your filters and try again.`,
        );
      }

      const buffer = await buildWorkbook('Notes', notesExportColumns(config.timeZone), rows);

      // Audit before sending (fail closed). Never note text, record names, author names or search text.
      await writeAudit(db, {
        ...auditContext(req),
        action: 'notes.exported',
        outcome: 'success',
        entityType: 'notes',
        metadata: {
          count: rows.length,
          scope: 'all',
          columns: [...NOTES_EXPORT_COLUMNS],
          types: selectedTypes,
          status: q.status,
          hasAuthorFilter: !!q.authorId,
          searched: !!q.search,
          filterFields: filterFieldNames(q.filter),
        },
      });

      return sendXlsx(reply, `notes-${clinicToday(config.timeZone)}.xlsx`, buffer);
    },
  );
}
