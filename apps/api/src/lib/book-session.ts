import { cancelledStatusNames, startsWithAny, type ClosedDay } from '@vitalhis/shared';
import type { StatusUndo } from './status-billing.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { writeAudit } from '../audit/audit.ts';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../clockify/client.ts';
import { mirrorCreatedEntry } from '../clockify/mirror.ts';
import type { AuditCtx } from './auto-sessions.ts';
import { norm, roomOccupancy } from '../routes/locations.ts';
import { loadNameRules } from './clinic-settings.ts';
import { localSpan } from './clinic-time.ts';
import { closedMessage } from './holidays.ts';
import { isServicePaused, SERVICE_PAUSED_TEXT } from './service-hold.ts';
import { saveCoverage } from './session-type.ts';

/**
 * Books one session in Clockify: checks for a live duplicate in our mirror, optionally checks room
 * capacity, creates the entry in Clockify, runs the caller's post-create hook (e.g. saving the
 * entry id before mirroring), then mirrors the entry and writes the 'appointment.created' audit in
 * one transaction.
 */

/** Matches no session: room checks for a session that doesn't exist yet. */
const NO_SESSION = '00000000-0000-0000-0000-000000000000';

export type BookSessionErrorCode = 'clinic_closed' | 'service_paused' | 'room_full' | 'unconfirmed' | 'plan_date_range' | 'locked' | 'clockify_failed';

export type BookSessionResult =
  | { status: 'created'; id: string; clockifyId: string; created: ApiEntry }
  | { status: 'duplicate'; entry: { id: string; clockifyId: string }; message: string }
  | { status: 'failed'; code: BookSessionErrorCode; message: string };

export interface BookSessionInput {
  db: Db;
  api: ClockifyClient;
  /** Who books it: `auditContext(req)`, or the job. */
  ctx: AuditCtx;
  workspaceId: string;
  workspaceIds: readonly string[];
  timeZone: string;
  staff: { clockifyUserId: string; name: string };
  project: { id: string; name: string };
  task: { id: string; name: string };
  tags: { id: string; name: string }[];
  billable: boolean;
  start: Date;
  end: Date;
  location: string | null;
  room: string | null;
  customFields: EntryUpdate['customFields'];
  /** The session status sent in `customFields`, for our mirror. */
  status: string | null;
  /** The Session Type option sent in `customFields`, for our mirror, and who the session covers for. */
  type?: string | null;
  coveredStaffId?: string | null;
  /** The clinic holiday this session falls in, if any: an entry already in Clockify is still found, a new one is refused. */
  closed?: ClosedDay;
  /** Not billed because of its status: what it goes back to if that changes. */
  statusUndo?: StatusUndo | null;
  /** Check room capacity before creating (default true). Programs skip this. */
  checkRoom?: boolean;
  /** Runs right after Clockify confirms the create and before mirroring (e.g. to persist the entry id first). */
  onCreated?: (created: ApiEntry) => Promise<void>;
  /** Extra metadata merged into the 'appointment.created' audit event (ids/counts only, never PHI). */
  auditMetadata?: Record<string, unknown>;
}

export async function bookSession(input: BookSessionInput): Promise<BookSessionResult> {
  const {
    db,
    api,
    ctx,
    workspaceId,
    workspaceIds,
    timeZone,
    staff,
    project,
    task,
    tags,
    billable,
    start,
    end,
    location,
    room,
    customFields,
    status,
    type = null,
    coveredStaffId = null,
    closed,
    statusUndo = null,
    checkRoom = true,
    onCreated,
    auditMetadata,
  } = input;

  // Booking twice (a double click, or a series sent again) would bill twice.
  const dup = await db.query<{ id: string; clockify_id: string }>(
    `SELECT id, clockify_id FROM clockify_time_entries
      WHERE workspace_id = $1 AND clockify_user_id = $2 AND clockify_project_id = $3
        AND start_at = $4 AND end_at = $5 AND deleted_in_source_at IS NULL
      ORDER BY clockify_id
      LIMIT 1`,
    [workspaceId, staff.clockifyUserId, project.id, start, end],
  );
  if (dup.rows[0]) {
    return {
      status: 'duplicate',
      entry: { id: dup.rows[0].id, clockifyId: dup.rows[0].clockify_id },
      message: 'This session is already booked.',
    };
  }

  if (closed) return { status: 'failed', code: 'clinic_closed', message: closedMessage(closed) };

  // Nothing is booked during a pause; a cancelled session is only a record.
  if (!startsWithAny(status, cancelledStatusNames(await loadNameRules(db))) && (await isServicePaused(db, workspaceId, project.id, task.name, localSpan(start, end, timeZone).date))) {
    return { status: 'failed', code: 'service_paused', message: SERVICE_PAUSED_TEXT };
  }

  // A known room must have space (an assistant, supervisor or dyad joins one already there).
  if (checkRoom && location && room) {
    const occ = await roomOccupancy(db, workspaceIds, {
      excludeId: NO_SESSION,
      staff: staff.clockifyUserId,
      client: project.id,
      start,
      end,
      location,
    });
    if (occ?.rooms.find((r) => norm(r.room.clockifyValue) === norm(room))?.full) {
      return { status: 'failed', code: 'room_full', message: 'That room is full at this time.' };
    }
  }

  let created: ApiEntry;
  try {
    created = await api.createEntry(workspaceId, staff.clockifyUserId, {
      start: start.toISOString(),
      end: end.toISOString(),
      billable,
      description: '',
      projectId: project.id,
      taskId: task.id,
      tagIds: tags.map((t) => t.id),
      customFields,
    });
  } catch (err) {
    if (!(err instanceof ClockifyError)) throw err;
    const code: BookSessionErrorCode =
      err.code === 'unknown_outcome' ? 'unconfirmed' : err.code === 'plan_date_range' ? 'plan_date_range' : err.status === 403 ? 'locked' : 'clockify_failed';
    return { status: 'failed', code, message: err.message };
  }

  if (onCreated) await onCreated(created);

  // Clockify has it. Mirror its answer here so it shows straight away.
  const id = await withTransaction(db, async (tx) => {
    const newId = await mirrorCreatedEntry(tx, {
      workspaceId,
      timeZone,
      created,
      staff,
      project,
      task,
      tags,
      billable,
      end: end.toISOString(),
      customFields,
      location,
      room,
      status,
      type,
    });
    if (statusUndo) await tx.query(`UPDATE clockify_time_entries SET status_undo = $2::jsonb WHERE id = $1`, [newId, JSON.stringify(statusUndo)]);
    if (coveredStaffId) await saveCoverage(tx, newId, coveredStaffId, ctx.actorUserId ?? null);
    await writeAudit(tx, {
      ...ctx,
      action: 'appointment.created',
      outcome: 'success',
      entityType: 'clockify_time_entries',
      entityId: newId,
      ...(auditMetadata ? { metadata: auditMetadata } : {}),
    });
    return newId;
  });

  return { status: 'created', id, clockifyId: created.id, created };
}
