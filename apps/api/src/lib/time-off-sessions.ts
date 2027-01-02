import { cancelsSessions, isTherapistOff, startsWithAny, type TimeOffKind, type InsteadOf, type NameRules, type TimeOffInfo, type TimeOffSession, type TimeOffState } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { cancelledSql, nameLiteral, normNameSql, startsWithAnySql } from './clinic-settings.ts';
import { coveredStaffSql, sessionTypeSql } from './session-type.ts';

/**
 * Sessions during their therapist's time off, or cancelled by their therapist (packages/shared/src/time-off-sessions.ts). Clockify has
 * the status; what was decided is in `session_time_off_decisions`. The session booked in its place can
 * be moved, cancelled or deleted later, so the state is worked out here whenever it's read.
 */

/** SQL text: is this entry marked as its therapist's time off? */
export const therapistOffSql = (e: string, rules: NameRules) => {
  const name = nameLiteral(rules.therapistOffStatus);
  return name ? `(${e}.session_status IS NOT NULL AND ${normNameSql(`${e}.session_status`)} = ${name})` : 'false';
};

/**
 * SQL text: did the therapist (not the family) cancel this one? Then the client still needs someone. When they
 * are on time off themselves, their session is marked and asks for the decision, so this one doesn't as well.
 */
export const byTherapistSql = (r: string, rules: NameRules) =>
  startsWithAnySql(`${r}.session_status`, rules.therapistCancelStatuses);

/** Therapist cancellations further back than this stay plain cancelled sessions unless something was decided: they were dealt with at the time. */
const ASK_BACK_DAYS = 7;

/** SQL text: does the status say the therapist cancelled? */
const cancelledByThemSql = (e: string, rules: NameRules) => `(${startsWithAnySql(`${e}.session_status`, rules.therapistCancelStatuses)} AND NOT ${therapistOffSql(e, rules)})`;

/**
 * SQL text: did its therapist cancel this one, so it asks for a decision as time off does? Not when it stood in
 * for another session: that one asks (a cover booked by hand is found by who it covered).
 */
export const therapistCancelledSql = (e: string, rules: NameRules) => `(${cancelledByThemSql(e, rules)}
    AND (${e}.start_at > now() - interval '${ASK_BACK_DAYS} days' OR EXISTS (SELECT 1 FROM session_time_off_decisions wd WHERE wd.entry_id = ${e}.id AND wd.deleted_at IS NULL))
    AND NOT EXISTS (SELECT 1 FROM session_time_off_decisions wd WHERE wd.replacement_id = ${e}.id OR wd.fell_ids @> ARRAY[${e}.id])
    AND NOT (${sessionTypeSql(e, rules)} = 'coverage' AND EXISTS (
      SELECT 1 FROM clockify_time_entries wo LEFT JOIN staff ws ON ws.workspace_id = wo.workspace_id AND ws.clockify_user_id = wo.clockify_user_id AND ws.deleted_at IS NULL
       WHERE wo.workspace_id = ${e}.workspace_id AND wo.clockify_project_id = ${e}.clockify_project_id AND wo.clockify_user_id <> ${e}.clockify_user_id
         AND wo.deleted_in_source_at IS NULL AND wo.start_at < ${e}.end_at AND wo.end_at > ${e}.start_at
         AND (${therapistOffSql('wo', rules)} OR ${cancelledByThemSql('wo', rules)}) AND coalesce(${coveredStaffSql(e)} = ws.id, ${therapistOffSql('wo', rules)}))))`;

/** SQL text: its therapist can't do it (marked as their time off, or cancelled by them), so somebody decides what happens. */
export const therapistOutSql = (e: string, rules: NameRules) => `(${therapistOffSql(e, rules)} OR ${therapistCancelledSql(e, rules)})`;

/** Does this status ask for that decision? */
export const isTherapistOut = (status: string | null | undefined, rules: NameRules) => isTherapistOff(status, rules) || startsWithAny(status, rules.therapistCancelStatuses);

/** SQL text: cancelled, other than for its own therapist's time off. */
const goneSql = (r: string, rules: NameRules) => `(${cancelledSql(r, rules)} AND NOT ${therapistOffSql(r, rules)})`;

/** SQL text: coverage by someone else that overlaps a marked session, though nobody said so on the session itself. */
const coverThenSql = (e: string, r: string, rules: NameRules) =>
  `${r}.workspace_id = ${e}.workspace_id AND ${r}.clockify_project_id = ${e}.clockify_project_id AND ${r}.clockify_user_id <> ${e}.clockify_user_id
     AND ${r}.deleted_in_source_at IS NULL AND ${r}.start_at < ${e}.end_at AND ${r}.end_at > ${e}.start_at AND NOT ${cancelledSql(r, rules)} AND ${sessionTypeSql(r, rules)} = 'coverage'
     AND coalesce(${coveredStaffSql(r)} = (SELECT ow.id FROM staff ow WHERE ow.workspace_id = ${e}.workspace_id AND ow.clockify_user_id = ${e}.clockify_user_id AND ow.deleted_at IS NULL), true)`;

/** SQL text: what may have been decided for a marked entry, the one that counts first (state, fell, replacement id). */
const outcomeSql = (e: string, rules: NameRules) => `SELECT o.state, o.fell, o.rid FROM (
      SELECT CASE WHEN sd.action IN ('declined', 'clinic_cancelled') THEN sd.action
                  WHEN r.id IS NULL OR ${byTherapistSql('r', rules)} THEN 'undecided'
                  WHEN ${goneSql('r', rules)} THEN 'cancelled'
                  WHEN sd.action = 'move' THEN 'moved' ELSE 'covered' END AS state,
             (sd.action NOT IN ('declined', 'clinic_cancelled') AND (r.id IS NULL OR ${byTherapistSql('r', rules)})) AS fell, r.id AS rid,
             CASE WHEN sd.action IN ('declined', 'clinic_cancelled') THEN 2 WHEN r.id IS NULL OR ${byTherapistSql('r', rules)} THEN 3 WHEN ${goneSql('r', rules)} THEN 2 ELSE 0 END AS rank
        FROM session_time_off_decisions sd
        LEFT JOIN clockify_time_entries r ON r.id = sd.replacement_id AND r.deleted_in_source_at IS NULL
       WHERE sd.entry_id = ${e}.id AND sd.deleted_at IS NULL
      UNION ALL
      (SELECT 'covered', false, cr.id, 1 FROM clockify_time_entries cr WHERE ${coverThenSql(e, 'cr', rules)} ORDER BY cr.start_at, cr.id LIMIT 1)
    ) o ORDER BY o.rank LIMIT 1`;

/** SQL text: the state of an entry (one of TIME_OFF_STATES), or NULL when its therapist isn't out. */
export const timeOffStateSql = (e: string, rules: NameRules) =>
  `(CASE WHEN ${therapistOutSql(e, rules)} THEN coalesce((SELECT os.state FROM (${outcomeSql(e, rules)}) os), 'undecided') END)`;

/** SQL text: is this entry in the place of a session that is still marked? A copied week must leave it out: the original comes back. */
export const inPlaceSql = (r: string, rules: NameRules) => `(EXISTS (
      SELECT 1 FROM session_time_off_decisions pd JOIN clockify_time_entries pe ON pe.id = pd.entry_id AND pe.deleted_in_source_at IS NULL
       WHERE ((pd.replacement_id = ${r}.id AND pd.deleted_at IS NULL) OR pd.fell_ids @> ARRAY[${r}.id]) AND ${therapistOutSql('pe', rules)})
    OR EXISTS (SELECT 1 FROM clockify_time_entries pe WHERE pe.deleted_in_source_at IS NULL AND ${therapistOutSql('pe', rules)} AND ${coverThenSql('pe', r, rules)}))`;

/** What was decided for each of these whose therapist is out. */
async function loadOutcomes(q: DbClient, ids: readonly string[], rules: NameRules): Promise<Map<string, TimeOffSession>> {
  const out = new Map<string, TimeOffSession>();
  if (!ids.length) return out;
  const { rows: marked } = await q.query<{ id: string; start_at: Date; cancelled: boolean; state: TimeOffState | null; fell: boolean | null; rid: string | null; away: string | null; r_start: Date | null; r_end: Date | null; r_staff: string | null }>(
    `SELECT e.id, e.start_at, NOT ${therapistOffSql('e', rules)} AS cancelled, ow.id AS away, o.state, o.fell, r.id AS rid, r.start_at AS r_start, r.end_at AS r_end, coalesce(st.name, r.user_name, '') AS r_staff
       FROM clockify_time_entries e
       LEFT JOIN LATERAL (${outcomeSql('e', rules)}) o ON true
       LEFT JOIN clockify_time_entries r ON r.id = o.rid
       LEFT JOIN staff ow ON ow.workspace_id = e.workspace_id AND ow.clockify_user_id = e.clockify_user_id AND ow.deleted_at IS NULL
       LEFT JOIN staff st ON st.workspace_id = r.workspace_id AND st.clockify_user_id = r.clockify_user_id AND st.deleted_at IS NULL
      WHERE e.id = ANY($1::uuid[]) AND ${therapistOutSql('e', rules)}`,
    [ids],
  );
  for (const m of marked) {
    const state = m.state ?? 'undecided';
    const by =
      m.rid && m.r_start && m.r_end && state !== 'undecided' && state !== 'declined' && state !== 'clinic_cancelled'
        ? { id: m.rid, staffName: m.r_staff ?? '', startAt: m.r_start.toISOString(), endAt: m.r_end.toISOString(), sameTime: m.r_start.getTime() === m.start_at.getTime() }
        : null;
    out.set(m.id, { state, staffId: m.away, ...(by ? { by } : {}), ...(m.fell ? { fellThrough: true } : {}), ...(m.cancelled ? { therapistCancelled: true as const } : {}) });
  }
  return out;
}

/** What each of these sessions shows about time off. Sessions with nothing to say are left out. */
export async function loadTimeOffInfo(q: DbClient, ids: readonly string[], rules: NameRules): Promise<Map<string, TimeOffInfo>> {
  if (!ids.length) return new Map();
  const out = new Map<string, TimeOffInfo>([...(await loadOutcomes(q, ids, rules))].map(([id, timeOff]) => [id, { timeOff }]));
  // `gone`: its therapist cancelled it, so the original needed somebody again.
  const { rows: placed } = await q.query<{ rid: string; id: string; action: InsteadOf['kind']; start_at: Date; r_start: Date; staff: string; gone: boolean }>(
    `SELECT r.id AS rid, e.id, CASE WHEN d.action = 'move' AND d.replacement_id = r.id THEN 'move' ELSE 'cover' END AS action, ${byTherapistSql('r', rules)} AS gone, e.start_at, r.start_at AS r_start, coalesce(st.name, e.user_name, '') AS staff
       FROM session_time_off_decisions d
       JOIN clockify_time_entries e ON e.id = d.entry_id AND e.deleted_in_source_at IS NULL
       JOIN clockify_time_entries r ON r.id = ANY(d.fell_ids) OR (r.id = d.replacement_id AND d.deleted_at IS NULL)
       LEFT JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
      WHERE (d.replacement_id = ANY($1::uuid[]) OR d.fell_ids && $1::uuid[]) AND r.id = ANY($1::uuid[]) AND ${therapistOutSql('e', rules)}`,
    [ids],
  );
  const originals = await loadOutcomes(q, placed.filter((p) => p.gone).map((p) => p.id), rules);
  for (const p of placed) {
    const now = originals.get(p.id);
    out.set(p.rid, {
      ...out.get(p.rid),
      insteadOf: { id: p.id, kind: p.action, staffName: p.staff, startAt: p.start_at.toISOString(), sameTime: p.start_at.getTime() === p.r_start.getTime(), ...(now ? { now } : {}) },
    });
  }
  return out;
}

/** Keep what was decided for a session (null = take it back). */
export async function saveTimeOffDecision(q: DbClient, entryId: string, d: { action: 'cover' | 'move'; replacementId: string } | { action: 'declined' | 'clinic_cancelled' } | null, userId: string | null): Promise<void> {
  if (!d) {
    await q.query(`UPDATE session_time_off_decisions SET deleted_at = now() WHERE entry_id = $1 AND deleted_at IS NULL`, [entryId]);
    return;
  }
  await q.query(
    `INSERT INTO session_time_off_decisions (entry_id, action, replacement_id, decided_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (entry_id) DO UPDATE SET
       fell_ids = array_remove(CASE WHEN session_time_off_decisions.replacement_id IS NULL THEN session_time_off_decisions.fell_ids
                                    ELSE array_append(array_remove(session_time_off_decisions.fell_ids, session_time_off_decisions.replacement_id), session_time_off_decisions.replacement_id) END,
                               EXCLUDED.replacement_id),
       action = EXCLUDED.action, replacement_id = EXCLUDED.replacement_id, decided_by = EXCLUDED.decided_by, deleted_at = NULL`,
    [entryId, d.action, 'replacementId' in d ? d.replacementId : null, userId],
  );
}

/** A new therapist makes Clockify replace the entry: the session it stands in for follows it. */
export const followReplacement = (q: DbClient, oldEntryId: string, newEntryId: string) =>
  q.query(
    `UPDATE session_time_off_decisions
        SET replacement_id = CASE WHEN replacement_id = $1 AND deleted_at IS NULL THEN $2 ELSE replacement_id END, fell_ids = array_replace(fell_ids, $1::uuid, $2::uuid)
      WHERE (replacement_id = $1 AND deleted_at IS NULL) OR fell_ids @> ARRAY[$1::uuid]`,
    [oldEntryId, newEntryId],
  );

/** Sessions whose status was changed in Clockify have their therapist again: nothing is decided for them. */
export async function dropStaleTimeOff(q: DbClient, workspaceId: string, rules: NameRules): Promise<void> {
  await q.query(
    `UPDATE session_time_off_decisions d SET deleted_at = now() FROM clockify_time_entries e
      WHERE e.id = d.entry_id AND e.workspace_id = $1 AND d.deleted_at IS NULL AND NOT ${therapistOutSql('e', rules)}`,
    [workspaceId],
  );
}

// ─── Is a session during time off? ───

export interface OffPeriod {
  startsOn: string;
  endsOn: string;
  /** Time blocks ("HH:MM"); empty = the whole day(s). */
  hours: readonly { start: string; end: string }[];
}
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Does a session (clinic-local day and minutes) touch this time off? Same rule as the time off counts. */
export const during = (s: { date: string; startMin: number; endMin: number }, t: OffPeriod) =>
  s.date >= t.startsOn && s.date <= t.endsOn && (!t.hours.length || t.hours.some((h) => s.startMin < minutes(h.end) && s.endMin > minutes(h.start)));

export type ApprovedOff = OffPeriod & { id: string; kind: TimeOffKind };

/** Is any of the time off a session falls in sick leave, which marks it as cancelled by its therapist? */
export const offCancels = (span: Parameters<typeof during>[0], off: readonly ApprovedOff[] | undefined) => !!off?.some((t) => cancelsSessions(t.kind) && during(span, t));

/** Approved time off of these staff touching the days, by staff id. */
export async function loadApprovedOff(q: DbClient, staffIds: readonly string[], from: string, to: string): Promise<Map<string, ApprovedOff[]>> {
  const out = new Map<string, ApprovedOff[]>();
  if (!staffIds.length) return out;
  const { rows } = await q.query<ApprovedOff & { staff_id: string }>(
    `SELECT t.id, t.staff_id, t.kind, to_char(t.starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(t.ends_on, 'YYYY-MM-DD') AS "endsOn",
            coalesce((SELECT json_agg(json_build_object('start', left(h.start_time::text, 5), 'end', left(h.end_time::text, 5))) FROM staff_time_off_hours h WHERE h.time_off_id = t.id), '[]'::json) AS hours
       FROM staff_time_off t
      WHERE t.staff_id = ANY($1::uuid[]) AND t.deleted_at IS NULL AND t.status = 'approved' AND t.starts_on <= $3::date AND t.ends_on >= $2::date`,
    [staffIds, from, to],
  );
  for (const { staff_id, ...t } of rows) out.set(staff_id, [...(out.get(staff_id) ?? []), t]);
  return out;
}

/** The option in Clockify's Session Status field for a therapist's time off, or null when the clinic hasn't added it. */
export const offOption = (values: readonly string[], rules: NameRules) => values.find((v) => isTherapistOff(v, rules)) ?? null;
/** The option sick leave marks with: the therapist's cancellation. Null when Clockify has none. */
export const sickOption = (values: readonly string[], rules: NameRules) => values.find((v) => !isTherapistOff(v, rules) && startsWithAny(v, rules.therapistCancelStatuses)) ?? null;
