import type { DbClient } from '../db/pool.ts';
import { priceEntry } from '../lib/pricing.ts';
import type { ApiEntry, EntryUpdate } from './client.ts';

/**
 * After Clockify confirms a new time entry (booking, or publishing a draft week), keep our copy so
 * the session shows straight away. source_hash is blank (it matches no real hash), so the next sync
 * rewrites the row from Clockify's report. Returns our row id.
 */
export async function mirrorCreatedEntry(
  tx: DbClient,
  a: {
    workspaceId: string;
    /** The clinic's, for the price on the session's day. */
    timeZone: string;
    created: ApiEntry;
    staff: { clockifyUserId: string; name: string };
    project: { id: string; name: string };
    task: { id: string; name: string };
    tags: { id: string; name: string }[];
    billable: boolean;
    /** What was asked for, used when Clockify's answer leaves it out. */
    end: string;
    customFields: EntryUpdate['customFields'];
    location: string | null;
    room: string | null;
    status: string | null;
    /** The Session Type option sent, if any. */
    type?: string | null;
  },
): Promise<string> {
  const { created } = a;
  const cStart = created.timeInterval.start;
  const cEnd = created.timeInterval.end ?? a.end;
  const duration = Math.round((new Date(cEnd).getTime() - new Date(cStart).getTime()) / 1000);
  const fields = created.customFieldValues ?? a.customFields;
  const billable = created.billable ?? a.billable;
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO clockify_time_entries
        (workspace_id, clockify_id, clockify_user_id, user_name, clockify_project_id, project_name,
         clockify_task_id, task_name, start_at, end_at, duration_seconds, billable, tags,
         location, room, session_status, raw, source_hash, last_changed_at, session_type)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17::jsonb, '', now(), $18)
     ON CONFLICT (workspace_id, clockify_id) DO UPDATE SET last_changed_at = clockify_time_entries.last_changed_at
     RETURNING id`,
    [
      a.workspaceId,
      created.id,
      a.staff.clockifyUserId,
      a.staff.name,
      a.project.id,
      a.project.name,
      a.task.id,
      a.task.name,
      cStart,
      cEnd,
      duration,
      billable,
      a.tags.map((t) => t.name),
      a.location,
      a.room,
      a.status,
      // The report's shape, so an edit before the next sync isn't taken for a change in Clockify.
      JSON.stringify({
        _id: created.id,
        description: created.description ?? '',
        userId: a.staff.clockifyUserId,
        userName: a.staff.name,
        projectId: a.project.id,
        projectName: a.project.name,
        taskId: a.task.id,
        taskName: a.task.name,
        billable,
        isLocked: created.isLocked ?? false,
        tags: a.tags.map((t) => ({ _id: t.id, name: t.name })),
        timeInterval: { start: cStart, end: cEnd, duration },
        customFields: fields.map((f) => ({ customFieldId: f.customFieldId, value: f.value })),
      }),
      a.type ?? null,
    ],
  );
  // Our own amount until the sync brings Clockify's.
  await priceEntry(tx, a.timeZone, rows[0]!.id);
  return rows[0]!.id;
}
