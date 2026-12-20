import { BULK_EDIT_MAX, GENDER_PAIRS_MAX, GENDER_RULE_TEXT, type GenderImpact, type GenderPreview } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { clinicToday } from './clinic-time.ts';
import { cancelledSql, loadNameRules, loadStatusBilling } from './clinic-settings.ts';
import { HttpError } from './errors.ts';

/**
 * The gender rule (clinic setting gender_rule): a male therapist isn't booked with a female client.
 * Works like clients to avoid (exclusions.ts): a new pair is refused (409 gender_rule) wherever a
 * session is made or moved to them, drafts with the pair aren't published, and sessions that already
 * have it stay and are flagged. Someone with no gender set is never checked.
 */
export const genderBlocked = () => new HttpError(409, 'gender_rule', `${GENDER_RULE_TEXT}: the clinic doesn’t book this. Pick another therapist.`);

/** SQL: does the rule (when on) keep this row's staff and client apart? Takes our ids. */
export const genderBlockedSql = (staffCol: string, clientCol: string) =>
  `EXISTS (SELECT 1 FROM clinic_settings gr JOIN staff gs ON gs.id = ${staffCol} JOIN clients gc ON gc.id = ${clientCol}
            WHERE gr.id AND gr.gender_rule AND gs.gender = 'male' AND gc.gender = 'female')`;

export async function isGenderBlocked(q: DbClient, staffId: string, clientId: string): Promise<boolean> {
  const { rows } = await q.query<{ blocked: boolean }>(`SELECT ${genderBlockedSql('$1::uuid', '$2::uuid')} AS blocked`, [staffId, clientId]);
  return rows[0]!.blocked;
}

/** The same, from Clockify's ids (a session's workspace, user and project). */
export async function isGenderBlockedInClockify(q: DbClient, workspaceId: string, clockifyUserId: string, projectId: string): Promise<boolean> {
  const { rowCount } = await q.query(
    `SELECT 1 FROM staff s JOIN clients c ON c.workspace_id = s.workspace_id
      WHERE s.workspace_id = $1 AND s.clockify_user_id = $2 AND c.clockify_project_id = $3 AND ${genderBlockedSql('s.id', 'c.id')}`,
    [workspaceId, clockifyUserId, projectId],
  );
  return !!rowCount;
}

/** Which of these pairs the rule keeps apart, keyed "staffId|clientId" (the session checks). */
export async function loadGenderBlocked(q: DbClient, pairs: readonly { staffId: string; clientId: string }[]): Promise<Set<string>> {
  if (!pairs.length) return new Set();
  const { rows } = await q.query<{ s: string; c: string }>(
    `SELECT s.id AS s, c.id AS c FROM clinic_settings cs
       JOIN staff s ON s.id = ANY($1::uuid[]) AND s.gender = 'male'
       JOIN clients c ON c.id = ANY($2::uuid[]) AND c.gender = 'female'
      WHERE cs.id AND cs.gender_rule`,
    [[...new Set(pairs.map((p) => p.staffId))], [...new Set(pairs.map((p) => p.clientId))]],
  );
  return new Set(rows.map((r) => `${r.s}|${r.c}`));
}

/** Therapists the rule keeps from this client (active staff in their workspace). */
export async function genderBlockedStaff(q: DbClient, clientId: string): Promise<string[]> {
  const { rows } = await q.query<{ id: string }>(
    `SELECT s.id FROM staff s JOIN clients c ON c.id = $1 AND c.workspace_id = s.workspace_id
      WHERE s.deleted_at IS NULL AND s.active AND ${genderBlockedSql('s.id', 'c.id')}`,
    [clientId],
  );
  return rows.map((r) => r.id);
}

export const NO_GENDER_IMPACT: GenderImpact = { booked: 0, bookedLate: 0, drafts: 0, standing: 0, programs: 0 };

/** Whose sessions to look at: everyone's, one therapist taken as male, or these clients taken as female. */
export type GenderScope = { kind: 'all' } | { kind: 'staff'; id: string } | { kind: 'clients'; ids: readonly string[] };

/**
 * Sessions ahead that a male therapist has with a female client, as if the scope's change were
 * already saved. Doesn't look at whether the rule is on: callers do.
 */
export async function genderPairs(q: DbClient, timeZone: string, workspaceIds: readonly string[], scope: GenderScope) {
  const rules = await loadNameRules(q);
  const { noticeHours } = await loadStatusBilling(q);
  const { rows } = await q.query<{
    staff_id: string;
    staff_name: string;
    client_id: string;
    client_name: string;
    booked: number;
    late: number;
    drafts: number;
    standing: number;
    programs: number;
    entries: { id: string; at: string }[] | null;
  }>(
    `WITH m AS (
       SELECT id, name, workspace_id, clockify_user_id FROM staff
        WHERE deleted_at IS NULL AND workspace_id = ANY($1::text[]) AND (CASE WHEN $2::uuid IS NULL THEN gender = 'male' ELSE id = $2::uuid END)
     ), f AS (
       SELECT id, name, workspace_id, clockify_project_id FROM clients
        WHERE deleted_at IS NULL AND workspace_id = ANY($1::text[]) AND (CASE WHEN $3::uuid[] IS NULL THEN gender = 'female' ELSE id = ANY($3::uuid[]) END)
     ), plans AS (
       SELECT m.id AS staff_id, f.id AS client_id, 'booked' AS kind, e.start_at < now() + make_interval(hours => $4::int) AS late, e.id AS entry_id, e.start_at AS at
         FROM clockify_time_entries e
         JOIN m ON m.workspace_id = e.workspace_id AND m.clockify_user_id = e.clockify_user_id
         JOIN f ON f.workspace_id = e.workspace_id AND f.clockify_project_id = e.clockify_project_id
        WHERE e.deleted_in_source_at IS NULL AND e.start_at >= now() AND NOT ${cancelledSql('e', rules)}
       UNION ALL
       SELECT m.id, f.id, 'draft', false, NULL, NULL
         FROM draft_sessions d
         JOIN schedule_weeks w ON w.id = d.week_id AND w.deleted_at IS NULL
         JOIN m ON m.id = d.staff_id JOIN f ON f.id = d.client_id
        WHERE d.deleted_at IS NULL AND d.clockify_entry_id IS NULL AND d.on_date >= $5::date
       UNION ALL
       SELECT m.id, f.id, 'standing', false, NULL, NULL
         FROM standing_sessions s JOIN m ON m.id = s.staff_id JOIN f ON f.id = s.client_id
        WHERE s.deleted_at IS NULL AND (s.ends_on IS NULL OR s.ends_on >= $5::date)
       UNION ALL
       SELECT m.id, f.id, 'program', false, NULL, NULL
         FROM program_day_clients p
         JOIN program_days d ON d.id = p.day_id AND d.deleted_at IS NULL AND d.on_date >= $5::date
         JOIN programs pr ON pr.id = d.program_id AND pr.deleted_at IS NULL
         JOIN program_clients pc ON pc.id = p.program_client_id AND pc.deleted_at IS NULL
         JOIN m ON m.id = p.staff_id JOIN f ON f.id = pc.client_id
        WHERE p.deleted_at IS NULL AND p.clockify_entry_id IS NULL
     )
     SELECT p.staff_id, m.name AS staff_name, p.client_id, f.name AS client_name,
            count(*) FILTER (WHERE p.kind = 'booked')::int AS booked, count(*) FILTER (WHERE p.late)::int AS late,
            count(*) FILTER (WHERE p.kind = 'draft')::int AS drafts, count(*) FILTER (WHERE p.kind = 'standing')::int AS standing,
            count(*) FILTER (WHERE p.kind = 'program')::int AS programs,
            json_agg(json_build_object('id', p.entry_id, 'at', p.at)) FILTER (WHERE p.kind = 'booked') AS entries
       FROM plans p JOIN m ON m.id = p.staff_id JOIN f ON f.id = p.client_id
      GROUP BY p.staff_id, m.name, p.client_id, f.name
      ORDER BY booked DESC, lower(f.name), lower(m.name)`,
    [workspaceIds, scope.kind === 'staff' ? scope.id : null, scope.kind === 'clients' ? [...scope.ids] : null, noticeHours, clinicToday(timeZone)],
  );
  const impact: GenderImpact = { ...NO_GENDER_IMPACT };
  for (const r of rows) {
    impact.booked += r.booked;
    impact.bookedLate += r.late;
    impact.drafts += r.drafts;
    impact.standing += r.standing;
    impact.programs += r.programs;
  }
  const pairs: NonNullable<GenderPreview['pairs']> = rows.slice(0, GENDER_PAIRS_MAX).map((r) => ({
    staffId: r.staff_id,
    staffName: r.staff_name,
    clientId: r.client_id,
    clientName: r.client_name,
    booked: r.booked,
    planned: r.drafts + r.standing + r.programs,
  }));
  const bookedIds = rows
    .flatMap((r) => r.entries ?? [])
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(0, BULK_EDIT_MAX)
    .map((e) => e.id);
  return { impact, pairs, bookedIds, noticeHours };
}
