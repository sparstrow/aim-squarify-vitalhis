import { withTransaction, type Db } from '../db/pool.ts';
import { writeAudit } from '../audit/audit.ts';
import { ClockifyError, type ApiEntry, type ClockifyClient } from '../clockify/client.ts';
import type { AuditCtx } from './auto-sessions.ts';
import { HttpError } from './errors.ts';

/** Reading and deleting one session in Clockify safely: never over someone else's newer change there. */

export const rawTags = (raw: Record<string, unknown>) =>
  (Array.isArray(raw.tags) ? raw.tags : [])
    .map((t) => (t && typeof t === 'object' ? { id: String((t as Record<string, unknown>)._id ?? (t as Record<string, unknown>).id ?? ''), name: String((t as Record<string, unknown>).name ?? '') } : null))
    .filter((t): t is { id: string; name: string } => !!t?.id);

/** Custom field values as a map; blank and null are the same ("not set"). */
function fieldMap(list: unknown): Map<string, string> {
  const m = new Map<string, string>();
  if (!Array.isArray(list)) return m;
  for (const f of list) {
    if (!f || typeof f !== 'object') continue;
    const { customFieldId, value } = f as { customFieldId?: unknown; value?: unknown };
    if (typeof customFieldId !== 'string' || value === null || value === undefined || value === '') continue;
    m.set(customFieldId, JSON.stringify(value));
  }
  return m;
}

export const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();
const sameMap = (a: Map<string, string>, b: Map<string, string>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
const ms = (s: unknown) => (typeof s === 'string' ? new Date(s).getTime() : null);

/**
 * True if the entry in Clockify still matches what we last synced, so an edit made here doesn't
 * silently overwrite a change made in Clockify since. Compares everything a PUT would send.
 */
export function unchangedSinceSync(raw: Record<string, unknown>, fresh: ApiEntry): boolean {
  const interval = (raw.timeInterval ?? {}) as { start?: unknown; end?: unknown };
  return (
    ms(interval.start) === ms(fresh.timeInterval.start) &&
    ms(interval.end ?? null) === ms(fresh.timeInterval.end ?? null) &&
    (raw.projectId ?? null) === (fresh.projectId ?? null) &&
    (raw.taskId ?? null) === (fresh.taskId ?? null) &&
    !!raw.billable === !!fresh.billable &&
    ((raw.description as string | null) || '') === (fresh.description || '') &&
    sameSet(rawTags(raw).map((t) => t.id), fresh.tagIds ?? []) &&
    sameMap(fieldMap(raw.customFields), fieldMap(fresh.customFieldValues))
  );
}

export function safeClockifyError(err: unknown): never {
  if (err instanceof ClockifyError) {
    const status = err.status === 404 ? 404 : err.status === 403 ? 409 : 502;
    throw new HttpError(status, err.status === 404 ? 'not_found' : err.status === 403 ? 'locked' : 'clockify_failed', err.message);
  }
  throw err;
}

/**
 * Reads the entry fresh from Clockify and refuses (audited via `fail`) when it is locked or was
 * changed in Clockify since our last sync, so nobody overwrites or deletes someone else's edit.
 */
export async function readFreshEntry(
  api: ClockifyClient,
  row: { workspace_id: string; clockify_id: string; raw: Record<string, unknown> },
  fail: (reason: string) => Promise<void>,
  verb: 'edited' | 'deleted',
): Promise<ApiEntry> {
  let current: ApiEntry;
  try {
    current = await api.getEntry(row.workspace_id, row.clockify_id);
  } catch (err) {
    await fail('read_failed');
    safeClockifyError(err);
  }
  if (current.isLocked) {
    await fail('locked');
    throw new HttpError(409, 'locked', `This session is locked in Clockify (approved or in a locked period), so it can’t be ${verb}.`);
  }
  if (!unchangedSinceSync(row.raw, current)) {
    await fail('changed_in_clockify');
    throw new HttpError(
      409,
      'changed_in_clockify',
      verb === 'edited'
        ? 'This session was changed in Clockify since the last sync. Wait a moment for the sync, reopen it and edit again.'
        : 'This session was changed in Clockify since the last sync, so it wasn’t deleted. Check it after the next sync.',
    );
  }
  return current;
}

/**
 * Deletes one session in Clockify, then marks our copy removed, auditing either way. Refuses a
 * locked session or one changed in Clockify since the last sync. Throws an HttpError (safe message).
 */
export async function deleteSession(
  { db, api, ctx }: { db: Db; api: ClockifyClient; ctx: AuditCtx },
  row: { id: string; workspace_id: string; clockify_id: string; raw: Record<string, unknown> },
  extra: Record<string, unknown> = {},
): Promise<void> {
  const audit = (outcome: 'success' | 'failure', metadata: Record<string, unknown>) =>
    ({ ...ctx, action: 'appointment.deleted' as const, outcome, entityType: 'clockify_time_entries', entityId: row.id, metadata: { ...metadata, ...extra } });
  await readFreshEntry(api, row, (reason) => writeAudit(db, audit('failure', { reason })), 'deleted');
  try {
    await api.deleteEntry(row.workspace_id, row.clockify_id);
  } catch (err) {
    await writeAudit(db, audit('failure', { reason: 'delete_failed' }));
    safeClockifyError(err);
  }
  // Gone in Clockify: mark our copy removed (kept for the audit trail, never hard-deleted).
  await withTransaction(db, async (tx) => {
    await tx.query(`UPDATE clockify_time_entries SET deleted_in_source_at = now(), last_changed_at = now() WHERE id = $1`, [row.id]);
    await writeAudit(tx, audit('success', {}));
  });
}
