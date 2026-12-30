import { groupingIssues, isAssistantService, sessionSetting, therapyKind, type GroupSession, type GroupingIssue, type RepeatWeeks, type SessionDays, type NameRules, shareWeeks } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { loadNameRules } from './clinic-settings.ts';
import { repeatColumns } from './repeat.ts';

/** A client's grouping settings, for the checks. Only clients with something set are loaded. */
export interface Grouping {
  sessionDays: SessionDays | null;
  siblings: { id: string; name: string }[];
  /** The clinic keeps siblings together (Settings page). Off: their times aren't checked. */
  together: boolean;
}

export async function loadGrouping(q: DbClient, clientIds: readonly string[]): Promise<Map<string, Grouping>> {
  if (!clientIds.length) return new Map();
  const { rows } = await q.query<{ id: string } & Grouping>(
    `SELECT c.id, c.session_days AS "sessionDays",
            coalesce((SELECT json_agg(json_build_object('id', s.id, 'name', s.name) ORDER BY lower(s.name), s.id)
                        FROM clients s WHERE s.sibling_group = c.sibling_group AND s.id <> c.id AND s.deleted_at IS NULL), '[]') AS siblings,
            coalesce((SELECT siblings_together FROM clinic_settings WHERE id), true) AS together
       FROM clients c
      WHERE c.id = ANY($1::uuid[]) AND c.deleted_at IS NULL AND (c.session_days IS NOT NULL OR c.sibling_group IS NOT NULL)`,
    [clientIds],
  );
  return new Map(rows.map((r) => [r.id, { sessionDays: r.sessionDays, siblings: r.siblings, together: r.together }]));
}

/** Every client whose sessions the checks need: those with settings, and their siblings. */
export const groupedIds = (grouping: ReadonlyMap<string, Grouping>) => [...new Set([...grouping].flatMap(([id, g]) => [id, ...g.siblings.map((s) => s.id)]))];

export const groupSession = (rules: NameRules, day: string, start: number, end: number, location: string | null, serviceName: string | null, discipline?: string | null): GroupSession => ({
  day,
  start,
  end,
  location,
  setting: sessionSetting(serviceName, [], rules),
  kind: therapyKind(rules, discipline, serviceName),
  assistant: isAssistantService(serviceName, rules),
});

/** `me` (one of `sessionsOf(clientId)`) against the client's settings. */
export function groupingOf(grouping: ReadonlyMap<string, Grouping>, clientId: string, me: GroupSession, sessionsOf: (clientId: string) => GroupSession[]): GroupingIssue[] {
  const g = grouping.get(clientId);
  if (!g) return [];
  return groupingIssues(
    me,
    { sessionDays: g.sessionDays, sessions: sessionsOf(clientId) },
    g.together ? g.siblings.map((s) => ({ name: s.name, sessions: sessionsOf(s.id) })) : [],
  );
}

interface StandingRef {
  id: string;
  client_id: string;
  starts_on: string;
  ends_on: string | null;
}

/** Grouping issues per standing session, against the standing sessions that run at the same time as it. */
export async function standingGrouping(q: DbClient, rows: readonly StandingRef[], today: string): Promise<Map<string, GroupingIssue[]>> {
  const out = new Map<string, GroupingIssue[]>();
  const grouping = await loadGrouping(q, [...new Set(rows.map((r) => r.client_id))]);
  if (!grouping.size) return out;
  const rules = await loadNameRules(q);
  const { rows: all } = await q.query<{ id: string; client_id: string; weekday: number; every_weeks: RepeatWeeks; anchor_week: string | null; start: number; minutes: number; location: string | null; service: string; discipline: string | null; from: string; to: string | null }>(
    `SELECT ss.id, ss.client_id, ss.weekday, ${repeatColumns('ss')}, (extract(epoch FROM ss.start_time) / 60)::int AS start, ss.minutes, ss.location, sv.name AS service, d.name AS discipline,
            to_char(ss.starts_on, 'YYYY-MM-DD') AS from, to_char(ss.ends_on, 'YYYY-MM-DD') AS to
       FROM standing_sessions ss
       JOIN services sv ON sv.id = ss.service_id
       LEFT JOIN disciplines d ON d.id = sv.discipline_id AND d.deleted_at IS NULL
      WHERE ss.client_id = ANY($1::uuid[]) AND ss.deleted_at IS NULL AND (ss.ends_on IS NULL OR ss.ends_on >= $2::date)`,
    [groupedIds(grouping), today],
  );
  const sessions = all.map((s) => ({ ...s, session: groupSession(rules, String(s.weekday), s.start, s.start + s.minutes, s.location, s.service, s.discipline) }));
  for (const r of rows) {
    const me = sessions.find((s) => s.id === r.id);
    if (!me) continue;
    const running = sessions.filter((s) => (r.ends_on === null || s.from <= r.ends_on) && (s.to === null || r.starts_on <= s.to) && shareWeeks({ everyWeeks: s.every_weeks, anchorWeek: s.anchor_week }, { everyWeeks: me.every_weeks, anchorWeek: me.anchor_week }));
    out.set(r.id, groupingOf(grouping, r.client_id, me.session, (id) => running.filter((s) => s.client_id === id).map((s) => s.session)));
  }
  return out;
}
