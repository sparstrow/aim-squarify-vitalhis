import { closedAt, type ProgramBilling } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { writeAudit } from '../audit/audit.ts';
import { ClockifyError, type ClockifyClient, type EntryUpdate } from '../clockify/client.ts';
import { addDaysIso } from './agreed-schedule.ts';
import type { AuditCtx } from './auto-sessions.ts';
import { bookSession } from './book-session.ts';
import { clinicToday, localSpan } from './clinic-time.ts';
import { loadClinicSettings } from './clinic-settings.ts';
import { HttpError } from './errors.ts';
import { excludedSql } from './exclusions.ts';
import { genderBlockedSql } from './gender-rule.ts';
import { loadClosedDays } from './holidays.ts';
import { fetchStatusOptions } from './session-status.ts';
import { isoWeekday } from './standing-scope.ts';
import type { StatusUndo } from './status-billing.ts';
import { during, loadApprovedOff, offOption } from './time-off-sessions.ts';

/**
 * Booking a program's therapists and regular session clients in Clockify. Used by "Book in Clockify"
 * (`POST /api/programs/:id/book`) and, for a program that repeats every week, by the "Make sessions
 * ahead" job and after a change to the group.
 *
 * PHI: audit metadata holds ids and counts only.
 */

export const programNotFound = () => new HttpError(404, 'not_found', 'This program no longer exists. Reload the page.');
export const bookingRunning = () => new HttpError(409, 'booking_running', 'This program is being booked already. Wait a moment, then reload.');
export const LIVE_BOOKING_CLAIM_SQL = `(booking_at IS NOT NULL AND booking_at >= now() - interval '10 minutes')`;
const BOOK_CONCURRENCY = 4;

/**
 * Shared SQL predicate for whether a program row is booked in Clockify: `clockify_entry_id` is set
 * and our mirror does NOT have a matching row marked `deleted_in_source_at`. A row whose mirror
 * hasn't synced (or failed to mirror) still counts as booked so a retry never bills twice.
 */
export const isBookedSql = (entryIdCol: string, wsCol: string) =>
  `(${entryIdCol} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clockify_time_entries _te WHERE _te.workspace_id = ${wsCol} AND _te.clockify_id = ${entryIdCol} AND _te.deleted_in_source_at IS NOT NULL))`;

const syncedSinceErrorSql = (wsCol: string, errorAtCol: string) =>
  `EXISTS (SELECT 1 FROM clockify_sync_runs _sr WHERE _sr.workspace_id = ${wsCol} AND _sr.status = 'succeeded' AND _sr.started_at > ${errorAtCol})`;

/**
 * A program's session given to another therapist (on Appointments, or as cover for time off): its row
 * follows to the new session, so the program shows who has that date and never books it twice.
 */
export async function followProgramRow(q: DbClient, userId: string, oldEntryId: string, next: { clockifyId: string; staffId: string }): Promise<void> {
  for (const [table, free] of [
    // A therapist is on a date once.
    ['program_day_staff', `AND NOT EXISTS (SELECT 1 FROM program_day_staff o WHERE o.day_id = x.day_id AND o.staff_id = $3 AND o.id <> x.id AND o.deleted_at IS NULL)`],
    ['program_day_clients', ''],
  ] as const) {
    await q.query(
      `UPDATE ${table} x SET clockify_entry_id = $2, staff_id = $3, updated_by = $4
        WHERE x.clockify_entry_id = $1 AND x.deleted_at IS NULL ${free}
          AND NOT EXISTS (SELECT 1 FROM ${table} l WHERE l.clockify_entry_id = $2 AND l.deleted_at IS NULL)`,
      [oldEntryId, next.clockifyId, next.staffId, userId],
    );
  }
}

/** This week's Monday (clinic time): a weekly program's page and bookings start here; earlier dates are history. */
export const weeklyDaysFrom = (timeZone: string) => {
  const today = clinicToday(timeZone);
  return addDaysIso(today, 1 - isoWeekday(today));
};

interface BookStaffRow {
  id: string;
  day_id: string;
  staff_id: string;
  old_clockify_entry_id: string | null;
  book_error: string | null;
  synced_since_error: boolean;
  start_at: Date;
  end_at: Date;
  workspace_id: string;
  clockify_user_id: string;
  staff_name: string;
  project_workspace_id: string;
  project_id: string;
  service_name: string;
  excluded: boolean;
  gender_rule: boolean;
}

interface BookClientRow extends BookStaffRow {
  client_id: string;
  billing: ProgramBilling | null;
}

type BookTask = ({ kind: 'staff' } & BookStaffRow) | ({ kind: 'client' } & BookClientRow);

export interface ProgramBookOutcome {
  created: number;
  matched: number;
  failed: number;
  errors: Map<string, number>;
}

/**
 * Book the unbooked rows of a program to Clockify:
 * - program_day_staff -> billable entry on program's project + service + tag
 * - program_day_clients (billing = 'session' ONLY) -> billable entry on client's project + service, NO tag
 * - prepaid clients NEVER create, link or touch anything in Clockify.
 *
 * By hand it refuses a program that isn't complete, and books again a session deleted in Clockify.
 * `auto` (weekly programs: the job, or after a change) books what is complete on the dates still to
 * come and leaves the rest, and never makes a session again that somebody deleted.
 */
export async function bookProgram(
  { db, config, api }: { db: Db; config: Config; api: ClockifyClient },
  id: string,
  ctx: AuditCtx,
  opts: { version?: string; auto?: boolean; via?: 'job' } = {},
): Promise<ProgramBookOutcome> {
  const auto = opts.auto ?? false;
  const ws = config.clockify.workspaceIds;
  const userId = ctx.actorUserId ?? null;

  const { prog, from } = await withTransaction(db, async (tx) => {
    const { rows } = await tx.query<{
      version: string;
      client_id: string | null;
      service_id: string | null;
      clockify_tag_id: string | null;
      clockify_tag_name: string | null;
      location: string | null;
      room: string | null;
      weekly: boolean;
      booking_running: boolean;
    }>(
      `SELECT to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS version,
              client_id, service_id, clockify_tag_id, clockify_tag_name, location, room, weekday IS NOT NULL AS weekly,
              ${LIVE_BOOKING_CLAIM_SQL} AS booking_running
         FROM programs
        WHERE id = $1 AND deleted_at IS NULL
        FOR UPDATE`,
      [id],
    );
    const p = rows[0];
    if (!p) throw programNotFound();
    if (p.booking_running) throw bookingRunning();
    if (opts.version !== undefined && p.version !== opts.version) {
      throw new HttpError(409, 'changed', 'Someone else changed this program. Reload the page and try again.');
    }
    // A weekly program's earlier dates are history: they aren't on its page, so they are never booked from it.
    const from = p.weekly ? weeklyDaysFrom(config.timeZone) : null;
    if (!auto) await assertBookable(tx, id, p, from);
    await tx.query(`UPDATE programs SET booking_at = now() WHERE id = $1`, [id]);
    return { prog: p, from };
  });
  const { weekly } = prog;
  // $2 the time zone, $3 the first date.
  const inScope = `($3::date IS NULL OR d.on_date >= $3::date)${auto ? ' AND (d.on_date + d.start_time) AT TIME ZONE $2 > now()' : ''}`;
  const toBook = (entry: string, w: string) => (auto ? `${entry} IS NULL` : `NOT ${isBookedSql(entry, w)}`);

  let created = 0;
  let matched = 0;
  const errors = new Map<string, number>();

  try {
    const customFields: EntryUpdate['customFields'] = [];
    if (prog.location && config.clockify.locationFieldId) customFields.push({ customFieldId: config.clockify.locationFieldId, value: prog.location });
    if (prog.room && config.clockify.roomFieldId) customFields.push({ customFieldId: config.clockify.roomFieldId, value: prog.room });

    const staffRows =
      prog.client_id && prog.service_id && (!auto || prog.clockify_tag_id)
        ? (
            await db.query<BookStaffRow>(
              `SELECT pds.id, pds.day_id, pds.staff_id, pds.clockify_entry_id AS old_clockify_entry_id,
                      pds.book_error, ${syncedSinceErrorSql('st.workspace_id', 'pds.book_error_at')} AS synced_since_error,
                      (d.on_date + d.start_time) AT TIME ZONE $2 AS start_at,
                      ((d.on_date + d.start_time) AT TIME ZONE $2) + make_interval(mins => d.minutes) AS end_at,
                      st.workspace_id, st.clockify_user_id, st.name AS staff_name,
                      c.workspace_id AS project_workspace_id, c.clockify_project_id AS project_id,
                      sv.name AS service_name,
                      ${excludedSql('pds.staff_id', 'p.client_id')} AS excluded,
                      ${genderBlockedSql('pds.staff_id', 'p.client_id')} AS gender_rule
                 FROM program_day_staff pds
                 JOIN program_days d ON d.id = pds.day_id AND d.deleted_at IS NULL
                 JOIN programs p ON p.id = d.program_id AND p.deleted_at IS NULL
                 JOIN staff st ON st.id = pds.staff_id
                 JOIN clients c ON c.id = p.client_id
                 JOIN services sv ON sv.id = p.service_id
                WHERE d.program_id = $1 AND pds.deleted_at IS NULL AND ${inScope}
                  AND ${toBook('pds.clockify_entry_id', 'st.workspace_id')}
                ORDER BY d.on_date, d.start_time, pds.id`,
              [id, config.timeZone, from],
            )
          ).rows
        : [];

    // Explicit SQL guard: only billing = 'session' clients are ever selected; prepaid clients never touch Clockify.
    const clientRows = (
      await db.query<BookClientRow>(
        `SELECT pdc.id, pdc.day_id, pdc.staff_id, pc.client_id, pc.billing,
                pdc.clockify_entry_id AS old_clockify_entry_id,
                pdc.book_error, ${syncedSinceErrorSql('st.workspace_id', 'pdc.book_error_at')} AS synced_since_error,
                (d.on_date + d.start_time) AT TIME ZONE $2 AS start_at,
                ((d.on_date + d.start_time) AT TIME ZONE $2) + make_interval(mins => d.minutes) AS end_at,
                st.workspace_id, st.clockify_user_id, st.name AS staff_name,
                c.workspace_id AS project_workspace_id, c.clockify_project_id AS project_id,
                sv.name AS service_name,
                ${excludedSql('pdc.staff_id', 'pc.client_id')} AS excluded,
                ${genderBlockedSql('pdc.staff_id', 'pc.client_id')} AS gender_rule
           FROM program_day_clients pdc
           JOIN program_days d ON d.id = pdc.day_id AND d.deleted_at IS NULL
           JOIN program_clients pc ON pc.id = pdc.program_client_id AND pc.deleted_at IS NULL
           JOIN staff st ON st.id = pdc.staff_id
           JOIN clients c ON c.id = pc.client_id
           JOIN services sv ON sv.id = pdc.service_id
          WHERE d.program_id = $1 AND pdc.deleted_at IS NULL AND ${inScope}
            AND pc.billing = 'session'
            AND ${toBook('pdc.clockify_entry_id', 'c.workspace_id')}
          ORDER BY d.on_date, d.start_time, pdc.id`,
        [id, config.timeZone, from],
      )
    ).rows;

    const tasks: BookTask[] = [
      ...staffRows.map((r) => ({ kind: 'staff' as const, ...r })),
      ...clientRows.map((r) => ({ kind: 'client' as const, ...r })),
    ];

    const spans = new Map(tasks.map((t) => [t.id, localSpan(t.start_at, t.end_at, config.timeZone)]));
    const dates = [...spans.values()].map((s) => s.date).sort();
    const closedDays = dates.length ? await loadClosedDays(db, dates[0]!, dates[dates.length - 1]!) : [];

    // New entries start with the status field's default; if it can't be read, the field is left out.
    const { nameRules, markTimeOffSessions } = await loadClinicSettings(db);
    const statusLists = new Map<string, Promise<{ usual: string | null; off: string | null }>>();
    const statusesOf = (w: string) => {
      let p = statusLists.get(w);
      if (!p) {
        p = fetchStatusOptions(api, w, config.clockify.statusFieldId)
          .then((o) => ({ usual: o.defaultValue, off: offOption(o.values, nameRules) }))
          .catch(() => ({ usual: null, off: null }));
        statusLists.set(w, p);
      }
      return p;
    };
    // A weekly group's dates are made ahead like recurring sessions: one during its therapist's approved
    // time off is booked and marked so, and somebody decides who covers it.
    const approvedOff =
      weekly && markTimeOffSessions && dates.length ? await loadApprovedOff(db, [...new Set(tasks.map((t) => t.staff_id))], dates[0]!, dates[dates.length - 1]!) : null;

    // Clockify's active project and task lists, fetched once per workspace / project for this run.
    const projectLists = new Map<string, Promise<{ id: string; name: string }[]>>();
    const taskLists = new Map<string, Promise<{ id: string; name: string }[]>>();
    const projectsOf = (w: string) => projectLists.get(w) ?? (projectLists.set(w, api.listProjects(w)), projectLists.get(w)!);
    const tasksOf = (w: string, p: string) => taskLists.get(`${w}|${p}`) ?? (taskLists.set(`${w}|${p}`, api.listTasks(w, p)), taskLists.get(`${w}|${p}`)!);

    const fail = async (t: BookTask, code: string) => {
      errors.set(code, (errors.get(code) ?? 0) + 1);
      await db.query(
        t.kind === 'staff'
          ? `UPDATE program_day_staff SET book_error = $2, book_error_at = now(), updated_by = $3 WHERE id = $1`
          : `UPDATE program_day_clients SET book_error = $2, book_error_at = now(), updated_by = $3 WHERE id = $1`,
        [t.id, code, userId],
      );
    };
    const clearOldEntry = (t: BookTask) =>
      db.query(
        t.kind === 'staff'
          ? `UPDATE program_day_staff SET clockify_entry_id = NULL, updated_by = $2 WHERE id = $1 AND clockify_entry_id = $3`
          : `UPDATE program_day_clients SET clockify_entry_id = NULL, updated_by = $2 WHERE id = $1 AND clockify_entry_id = $3`,
        [t.id, userId, t.old_clockify_entry_id],
      );
    const link = (t: BookTask, entryId: string) =>
      db.query(
        t.kind === 'staff'
          ? `UPDATE program_day_staff SET clockify_entry_id = $2, book_error = NULL, book_error_at = NULL, updated_by = $3 WHERE id = $1 AND clockify_entry_id IS NULL`
          : `UPDATE program_day_clients SET clockify_entry_id = $2, book_error = NULL, book_error_at = NULL, updated_by = $3 WHERE id = $1 AND clockify_entry_id IS NULL`,
        [t.id, entryId, userId],
      );

    const one = async (t: BookTask) => {
      // Explicit code guard: prepaid clients NEVER create, link or touch anything in Clockify.
      if (t.kind === 'client' && t.billing !== 'session') return;

      // Clockify may have saved an unconfirmed entry: wait for a successful sync that started after it was marked.
      if (t.book_error === 'unconfirmed' && !t.synced_since_error) {
        errors.set('unconfirmed', (errors.get('unconfirmed') ?? 0) + 1);
        return;
      }

      // If the previously linked entry was deleted in Clockify, clear it before booking again.
      if (t.old_clockify_entry_id !== null) await clearOldEntry(t);

      if (t.excluded) return fail(t, 'client_excluded');
      if (t.gender_rule) return fail(t, 'gender_rule');
      if (t.workspace_id !== t.project_workspace_id) return fail(t, 'client_not_in_clockify');

      let project: { id: string; name: string } | undefined;
      let clockifyTask: { id: string; name: string } | undefined;
      try {
        project = (await projectsOf(t.workspace_id)).find((p) => p.id === t.project_id);
        if (project) clockifyTask = (await tasksOf(t.workspace_id, project.id)).find((tk) => tk.name === t.service_name);
      } catch (err) {
        if (!(err instanceof ClockifyError)) throw err;
        return fail(t, 'clockify_failed');
      }
      if (!project) return fail(t, 'client_not_in_clockify');
      if (!clockifyTask) return fail(t, 'service_not_on_project');

      const statuses = await statusesOf(t.workspace_id);
      const away = !!statuses.off && !!approvedOff?.get(t.staff_id)?.some((o) => during(spans.get(t.id)!, o));
      const status = away ? statuses.off : statuses.usual;
      const res = await bookSession({
        db,
        api,
        ctx,
        workspaceId: t.workspace_id,
        workspaceIds: ws,
        timeZone: config.timeZone,
        staff: { clockifyUserId: t.clockify_user_id, name: t.staff_name },
        project,
        task: clockifyTask,
        tags: t.kind === 'staff' && prog.clockify_tag_id ? [{ id: prog.clockify_tag_id, name: prog.clockify_tag_name ?? '' }] : [],
        billable: !away,
        start: t.start_at,
        end: t.end_at,
        location: prog.location,
        room: prog.room,
        customFields:
          status && config.clockify.statusFieldId ? [...customFields, { customFieldId: config.clockify.statusFieldId, value: status }] : customFields,
        status,
        closed: closedAt(closedDays, spans.get(t.id)!, prog.location),
        checkRoom: false,
        onCreated: async (createdEntry) => {
          await link(t, createdEntry.id);
        },
        auditMetadata: {
          programId: id,
          programDayId: t.day_id,
          ...(opts.via ? { via: opts.via } : {}),
          ...(t.kind === 'staff' ? { programDayStaffId: t.id } : { programDayClientId: t.id }),
        },
      });

      if (res.status === 'duplicate') {
        try {
          await link(t, res.entry.clockifyId);
          matched++;
        } catch (err) {
          if ((err as { code?: string }).code !== '23505') throw err;
          await fail(t, 'already_linked');
        }
        return;
      }
      if (res.status === 'failed') return fail(t, res.code);
      created++;
      // What it goes back to if the time off changes.
      const undo: StatusUndo | null = away ? { before: { taskId: clockifyTask.id, billable: true }, after: { taskId: clockifyTask.id, billable: false } } : null;
      if (undo) await db.query(`UPDATE clockify_time_entries SET status_undo = $2::jsonb WHERE id = $1`, [res.id, JSON.stringify(undo)]);
    };

    const queue = [...tasks];
    let firstErr: unknown;
    let aborted = false;
    await Promise.allSettled(
      Array.from({ length: Math.min(BOOK_CONCURRENCY, queue.length) }, async () => {
        while (!aborted) {
          const t = queue.shift();
          if (t === undefined) break;
          try {
            await one(t);
          } catch (err) {
            if (!aborted) {
              aborted = true;
              firstErr = err;
            }
            return;
          }
        }
      }),
    );
    if (aborted) throw firstErr;
  } finally {
    await db.query(`UPDATE programs SET booking_at = NULL WHERE id = $1`, [id]);
  }

  const failed = [...errors.values()].reduce((a, b) => a + b, 0);
  await withTransaction(db, async (tx) => {
    // From the first booking on, the job books this group's new dates too.
    if (weekly && !auto && created + matched > 0) await tx.query(`UPDATE programs SET book_weekly = true WHERE id = $1 AND NOT book_weekly`, [id]);
    if (!auto || created + matched + failed > 0) {
      await writeAudit(tx, {
        ...ctx,
        action: 'program.booked',
        outcome: created + matched > 0 || failed === 0 ? 'success' : 'failure',
        entityType: 'programs',
        entityId: id,
        metadata: { created, matched, failed, ...(opts.via ? { via: opts.via } : {}) },
      });
    }
  });
  return { created, matched, failed, errors };
}

/** Refuses a program that isn't complete, before anything is written (400, no names). `from`: only days from this date. */
async function assertBookable(
  tx: DbClient,
  id: string,
  p: { client_id: string | null; service_id: string | null; clockify_tag_id: string | null },
  from: string | null,
): Promise<void> {
  const days = `d.program_id = $1 AND d.deleted_at IS NULL AND ($2::date IS NULL OR d.on_date >= $2::date)`;
  const { rowCount: anyDay } = await tx.query(`SELECT 1 FROM program_days d WHERE ${days} LIMIT 1`, [id, from]);
  if (!anyDay) throw new HttpError(400, 'no_days', 'Add at least one day before booking.');

  const { rowCount: unsetBilling } = await tx.query(
    `SELECT 1 FROM program_clients pc
      WHERE pc.program_id = $1 AND pc.deleted_at IS NULL AND pc.billing IS NULL
        AND (pc.left_on IS NULL OR EXISTS (SELECT 1 FROM program_day_clients pdc JOIN program_days d ON d.id = pdc.day_id
                                            WHERE pdc.program_client_id = pc.id AND pdc.deleted_at IS NULL AND ${days}))
      LIMIT 1`,
    [id, from],
  );
  if (unsetBilling) throw new HttpError(400, 'billing_not_set', 'Choose Prepaid or Regular session for every client before booking.');

  if (!p.client_id || !p.service_id || !p.clockify_tag_id) {
    const { rowCount: anyStaff } = await tx.query(
      `SELECT 1 FROM program_day_staff pds JOIN program_days d ON d.id = pds.day_id WHERE pds.deleted_at IS NULL AND ${days} LIMIT 1`,
      [id, from],
    );
    if (anyStaff) throw new HttpError(400, 'details_missing', 'Choose a project, service and tag before booking therapists.');
  }

  const { rowCount: incomplete } = await tx.query(
    `SELECT 1 FROM program_day_clients pdc
       JOIN program_days d ON d.id = pdc.day_id
       JOIN program_clients pc ON pc.id = pdc.program_client_id AND pc.deleted_at IS NULL
      WHERE ${days} AND pdc.deleted_at IS NULL AND pc.billing = 'session' AND (pdc.staff_id IS NULL OR pdc.service_id IS NULL)
      LIMIT 1`,
    [id, from],
  );
  if (incomplete) throw new HttpError(400, 'session_incomplete', 'Choose a therapist and service for every regular session before booking.');
}
