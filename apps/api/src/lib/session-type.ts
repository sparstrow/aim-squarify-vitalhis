import { isOnWeek, normName, SESSION_TYPES, type NameRules, type RepeatWeeks, type SessionType, type SessionTypeInfo } from '@vitalhis/shared';
import type { ClockifyClient } from '../clockify/client.ts';
import type { DbClient } from '../db/pool.ts';
import { loadNameRules, nameLiteral, normNameSql } from './clinic-settings.ts';
import { HttpError } from './errors.ts';
import { repeatColumns } from './repeat.ts';

/**
 * What kind of session a Clockify entry is, and who was covered (packages/shared/src/session-type.ts).
 * A live standing session it belongs to decides first: a copied or stale label can't be wrong then.
 */

/** The standing session an entry (alias) belongs to: `s`, its therapist `ls`. */
const linkFrom = (e: string) => `draft_sessions ld
      JOIN standing_sessions s ON s.id = ld.standing_session_id AND s.deleted_at IS NULL
      JOIN staff ls ON ls.id = s.staff_id
     WHERE ld.clockify_entry_id = ${e}.clockify_id AND ld.deleted_at IS NULL`;

const oneOf = (expr: string, names: readonly string[]) => {
  const lits = names.map(nameLiteral).filter((l): l is string => l !== null);
  return lits.length ? `${normNameSql(expr)} IN (${lits.join(', ')})` : 'false';
};

/** SQL text: the type of an entry (one of SESSION_TYPES), or NULL when not set. */
export const sessionTypeSql = (e: string, rules: NameRules) => `coalesce(
    (SELECT CASE WHEN ls.clockify_user_id = ${e}.clockify_user_id THEN 'standing' ELSE 'coverage' END FROM ${linkFrom(e)} LIMIT 1),
    CASE ${SESSION_TYPES.map((t) => `WHEN ${oneOf(`${e}.session_type`, rules.sessionTypes[t])} THEN '${t}'`).join(' ')}
         WHEN ${e}.session_type IS NULL AND EXISTS (SELECT 1 FROM unnest(${e}.tags) AS ct(name) WHERE ${oneOf('ct.name', rules.coverageTags)}) THEN 'coverage' END)`;

/** SQL text: our staff id of the therapist an entry covered for, or NULL. Only means something for coverage. */
export const coveredStaffSql = (e: string) => `coalesce(
    (SELECT ls.id FROM ${linkFrom(e)} AND ls.clockify_user_id IS DISTINCT FROM ${e}.clockify_user_id LIMIT 1),
    (SELECT sc.covered_staff_id FROM session_coverage sc WHERE sc.entry_id = ${e}.id AND sc.deleted_at IS NULL))`;

/** SQL text: the name of the therapist covered (coverage only), or NULL. */
export const coveredNameSql = (e: string, rules: NameRules) =>
  `(SELECT cs.name FROM staff cs WHERE cs.id = ${coveredStaffSql(e)} AND ${sessionTypeSql(e, rules)} = 'coverage')`;

/** The type of each of these sessions, with who was covered and where a moved one belongs. Sessions with nothing to say are left out. */
export async function loadSessionTypes(q: DbClient, ids: readonly string[], rules: NameRules, timeZone: string): Promise<Map<string, SessionTypeInfo>> {
  const out = new Map<string, SessionTypeInfo>();
  if (!ids.length) return out;
  const { rows } = await q.query<{
    id: string;
    type: SessionType | null;
    covered_id: string | null;
    covered_name: string | null;
    linked: boolean;
    weekday: number | null;
    start: string | null;
    moved: boolean | null;
  }>(
    `SELECT t.id, t.type, cs.id AS covered_id, cs.name AS covered_name, l.weekday IS NOT NULL AS linked, l.weekday, l.start,
            -- The recurring session may have changed since a past session: then where it was isn't known.
            (l.weekday IS NOT NULL AND t.start_at > l.updated_at AND (extract(isodow FROM t.local) <> l.weekday OR to_char(t.local, 'HH24:MI') <> l.start)) AS moved
       FROM (SELECT e.id, e.start_at, e.start_at AT TIME ZONE $2 AS local, e.clockify_id, ${sessionTypeSql('e', rules)} AS type, ${coveredStaffSql('e')} AS covered
               FROM clockify_time_entries e WHERE e.id = ANY($1::uuid[])) t
       LEFT JOIN staff cs ON cs.id = t.covered AND t.type = 'coverage'
       LEFT JOIN LATERAL (SELECT s.weekday::int AS weekday, left(s.start_time::text, 5) AS start, s.updated_at FROM ${linkFrom('t')} LIMIT 1) l ON true`,
    [ids, timeZone],
  );
  for (const r of rows) {
    if (!r.type) continue;
    out.set(r.id, {
      type: r.type,
      ...(r.covered_id ? { coveringFor: { id: r.covered_id, name: r.covered_name! } } : {}),
      ...(r.type === 'standing' && r.moved ? { movedFrom: { weekday: r.weekday!, start: r.start! } } : {}),
      ...(r.linked ? { typeFixed: true } : {}),
    });
  }
  return out;
}

/** The live standing session's therapist an entry belongs to, or null. */
export async function standingTherapist(q: DbClient, clockifyId: string): Promise<{ id: string; clockifyUserId: string } | null> {
  const { rows } = await q.query<{ id: string; clockify_user_id: string }>(`SELECT ls.id, ls.clockify_user_id FROM (SELECT $1::text AS clockify_id) e, ${linkFrom('e')} LIMIT 1`, [clockifyId]);
  return rows[0] ? { id: rows[0].id, clockifyUserId: rows[0].clockify_user_id } : null;
}

/** Whose standing session with this client and service covers each time (clinic-local), or null. */
export async function standingStaffAtSpans(
  q: DbClient,
  workspaceId: string,
  projectId: string | null | undefined,
  serviceName: string | null | undefined,
  spans: readonly { date: string; weekday: number; startMin: number; endMin: number }[],
): Promise<(string | null)[]> {
  if (!projectId || !serviceName || !spans.length) return spans.map(() => null);
  const { rows } = await q.query<{ staff_id: string; weekday: number; every_weeks: RepeatWeeks; anchor_week: string | null; from: number; to: number; starts_on: string; ends_on: string | null }>(
    `SELECT s.staff_id, s.weekday::int AS weekday, ${repeatColumns('s')}, (extract(epoch FROM s.start_time) / 60)::int AS "from", (extract(epoch FROM s.start_time) / 60)::int + s.minutes AS "to",
            to_char(s.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(s.ends_on, 'YYYY-MM-DD') AS ends_on
       FROM standing_sessions s JOIN clients c ON c.id = s.client_id AND c.deleted_at IS NULL JOIN services sv ON sv.id = s.service_id
      WHERE c.workspace_id = $1 AND c.clockify_project_id = $2 AND sv.name = $3 AND s.deleted_at IS NULL ORDER BY s.start_time, s.id`,
    [workspaceId, projectId, serviceName],
  );
  return spans.map((x) => rows.find((r) => r.weekday === x.weekday && isOnWeek({ everyWeeks: r.every_weeks, anchorWeek: r.anchor_week }, x.date) && r.from < x.endMin && x.startMin < r.to && r.starts_on <= x.date && (!r.ends_on || x.date <= r.ends_on))?.staff_id ?? null);
}

/** Keep who was covered (null = nobody, or not known) for a session. */
export async function saveCoverage(q: DbClient, entryId: string, coveredStaffId: string | null, userId: string | null): Promise<void> {
  if (coveredStaffId) {
    await q.query(
      `INSERT INTO session_coverage (entry_id, covered_staff_id, created_by) VALUES ($1, $2, $3)
       ON CONFLICT (entry_id) DO UPDATE SET covered_staff_id = EXCLUDED.covered_staff_id, created_by = EXCLUDED.created_by, deleted_at = NULL`,
      [entryId, coveredStaffId, userId],
    );
  } else await q.query(`UPDATE session_coverage SET deleted_at = now() WHERE entry_id = $1 AND deleted_at IS NULL`, [entryId]);
}

/** Sessions that aren't coverage any more (the type was changed in Clockify) cover for nobody. */
export async function dropStaleCoverage(q: DbClient, workspaceId: string): Promise<void> {
  const rules = await loadNameRules(q);
  await q.query(
    `UPDATE session_coverage sc SET deleted_at = now() FROM clockify_time_entries e
      WHERE e.id = sc.entry_id AND e.workspace_id = $1 AND sc.deleted_at IS NULL AND ${sessionTypeSql('e', rules)} IS DISTINCT FROM 'coverage'`,
    [workspaceId],
  );
}

/** Who a session is saved as covering for, or null. */
export async function savedCoverage(q: DbClient, entryId: string): Promise<string | null> {
  const { rows } = await q.query<{ id: string }>(`SELECT covered_staff_id AS id FROM session_coverage WHERE entry_id = $1 AND deleted_at IS NULL`, [entryId]);
  return rows[0]?.id ?? null;
}

/** The Clockify option for each type (null: the clinic's field has none by that name). */
export type TypeLabels = Record<SessionType, string | null>;
export const NO_TYPE_LABELS: TypeLabels = { standing: null, one_time: null, coverage: null };

/** The clinic's Session Type options in Clockify, by what they mean. All null when the field isn't set up. */
export async function fetchTypeLabels(clockify: Pick<ClockifyClient, 'listCustomFields'>, workspaceId: string, typeFieldId: string | null, rules: NameRules): Promise<TypeLabels> {
  if (!typeFieldId) return NO_TYPE_LABELS;
  const values = (await clockify.listCustomFields(workspaceId)).find((f) => f.id === typeFieldId)?.allowedValues ?? [];
  const label = (t: SessionType) => values.find((v) => rules.sessionTypes[t].some((n) => normName(n) === normName(v))) ?? null;
  return { standing: label('standing'), one_time: label('one_time'), coverage: label('coverage') };
}

export const typeNotConfigured = () => new HttpError(409, 'not_configured', 'Session type isn’t set up for this clinic.');
