import type { FastifyInstance } from 'fastify';
import {
  can,
  closedAt,
  pickRank,
  sessionCoverQuerySchema,
  SLOT_FINDER_MAX_WEEKS,
  therapistPickQuerySchema,
  weeklyFit,
  type PickSession,
  type SessionCoverQuery,
  type SessionCoverResult,
  type TherapistPick,
  type TherapistPickResult,
  type WeeklyFit,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { cancelledSql, loadNameRules } from '../lib/clinic-settings.ts';
import { coveredBefore } from '../lib/covered-before.ts';
import { keptFor, loadClientFlags } from '../lib/client-flags.ts';
import { HttpError } from '../lib/errors.ts';
import { loadClosedDays } from '../lib/holidays.ts';
import { evaluateSlot, isoWeekday, toMin, type Booking, type SlotClient, type SlotEvaluation } from '../lib/slot-finder.ts';
import { addDaysIso } from '../lib/agreed-schedule.ts';
import { serviceByName } from '../lib/standing-scope.ts';

/**
 * The smart therapist picker in the session forms: every therapist for the session as it's filled in,
 * best first, with what's in their way, and who could cover the session a busy one has. Read-only,
 * with the Slot Finder's checks. Unlike the Slot Finder it names the clients in the way (whoever may
 * book or change sessions can see them all), so every look is audited, with ids and counts only.
 * Drafts and times held for proposals are for people who plan schedules.
 */

const clock = (min: number) => {
  const m = Math.max(0, Math.min(1440, min));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

const toSession = (b: Booking): PickSession => ({
  kind: b.source.kind,
  id: b.source.id,
  date: b.source.date,
  weekStart: b.source.weekStart,
  clientId: b.clientId,
  clientName: b.clientName,
  serviceName: b.serviceName,
  start: clock(b.from),
  end: clock(b.to),
  location: b.location,
});

/** The people of an evaluation, with the sessions they have then, in the order to ask them. */
function picks(ev: SlotEvaluation): TherapistPick[] {
  return ev.candidates
    .map((c) => {
      const pair = ev.pairs.get(c.staffId);
      const seen = new Set<string>();
      const sessions = (ev.clashes.get(c.staffId) ?? [])
        // A recurring one is in the way every week: once is enough.
        .filter((b) => !seen.has(b.source.id) && !!seen.add(b.source.id))
        .sort((a, b) => a.source.date.localeCompare(b.source.date) || a.from - b.from)
        .map(toSession);
      return {
        ...c,
        ...(pair ? { dyadWith: { clientName: pair.clientName, start: pair.start, end: pair.end } } : {}),
        sessions,
        dyadRefused: ev.refused.get(c.staffId) ?? [],
      };
    })
    .map((c, i) => ({ c, i }))
    .sort((a, b) => pickRank(a.c) - pickRank(b.c) || a.i - b.i)
    .map(({ c }) => c);
}

/** After who is free: the family's preferred therapists, then the fewest days to sort out. */
const WEEKLY_ORDER: readonly (WeeklyFit | null)[] = ['free', 'sort', 'busy', null];
const daysToSort = (c: TherapistPick) => new Set([...c.sessions.map((s) => s.date), ...c.problems.flatMap((p) => p.dates)]).size;

export async function therapistPickerRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;
  const tz = config.timeZone;
  const books = requirePermission(db, ['schedule.plan', 'appointments.create', 'appointments.edit']);
  // Therapists' hours and weekly goals are on the staff profile.
  const seesStaff = requirePermission(db, 'staff.read');
  const guard = [books, seesStaff];

  /** The session being changed, and for a recurring one the sessions already made from it on these days. */
  async function ignored(q: NonNullable<SessionCoverQuery['ignore']>, dates: readonly string[]) {
    const entries = q.entryId ? [q.entryId] : [];
    const drafts = q.draftId ? [q.draftId] : [];
    if (q.standingId) {
      const rules = await loadNameRules(db);
      const { rows } = await db.query<{ id: string }>(
        `SELECT e.id
           FROM standing_sessions ss
           JOIN clients c ON c.id = ss.client_id AND c.workspace_id = ANY($2::text[])
           JOIN staff st ON st.id = ss.staff_id
           JOIN clockify_time_entries e ON e.workspace_id = c.workspace_id AND e.clockify_project_id = c.clockify_project_id
                AND e.clockify_user_id = st.clockify_user_id AND e.deleted_in_source_at IS NULL
          WHERE ss.id = $1 AND NOT ${cancelledSql('e', rules)}
            AND e.start_at >= (date_trunc('week', $3::date)::timestamp AT TIME ZONE $5) AND e.start_at < ((date_trunc('week', $4::date)::date + 7)::timestamp AT TIME ZONE $5)
            AND extract(isodow FROM e.start_at AT TIME ZONE $5) = ss.weekday
            AND date_trunc('minute', e.start_at AT TIME ZONE $5)::time = ss.start_time`,
        [q.standingId, ws, dates[0], dates[dates.length - 1], tz],
      );
      entries.push(...rows.map((r) => r.id));
      const { rows: made } = await db.query<{ id: string }>(`SELECT id FROM draft_sessions WHERE standing_session_id = $1 AND deleted_at IS NULL`, [q.standingId]);
      drafts.push(...made.map((r) => r.id));
    }
    return { entries, drafts };
  }

  /**
   * For a session that repeats: a booked or drafted session that comes from a recurring one of that
   * therapist's, at its own time, is that recurring one (once, from the first day it's in the way).
   * Sessions booked after the days checked are added. Then says who could take it every week.
   */
  async function weeklyPicks(candidates: TherapistPick[], clashes: Map<string, Booking[]>, later: Map<string, Booking[]> | null, days: number): Promise<TherapistPick[]> {
    const all = new Map(candidates.map((c) => [c.staffId, [...(clashes.get(c.staffId) ?? []), ...(later?.get(c.staffId) ?? [])].sort((a, b) => a.source.date.localeCompare(b.source.date) || a.from - b.from)]));
    const ids = (kind: PickSession['kind']) => [...new Set([...all.values()].flat().flatMap((b) => (b.source.kind === kind ? [b.source.id] : [])))];
    const { rows: from } = await db.query<{ id: string; standing_id: string }>(
      `SELECT e.id, ss.id AS standing_id
         FROM clockify_time_entries e
         JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
         JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
         JOIN standing_sessions ss ON ss.client_id = c.id AND ss.staff_id = st.id AND ss.deleted_at IS NULL
              AND ss.weekday = extract(isodow FROM e.start_at AT TIME ZONE $3) AND ss.start_time = date_trunc('minute', e.start_at AT TIME ZONE $3)::time
              AND ss.starts_on <= (e.start_at AT TIME ZONE $3)::date AND (ss.ends_on IS NULL OR ss.ends_on >= (e.start_at AT TIME ZONE $3)::date)
         JOIN services sv ON sv.id = ss.service_id AND lower(btrim(sv.name)) = lower(btrim(e.task_name))
        WHERE e.id = ANY($1::uuid[])
       UNION ALL
       SELECT d.id, ss.id
         FROM draft_sessions d
         JOIN standing_sessions ss ON ss.id = d.standing_session_id AND ss.staff_id = d.staff_id AND ss.deleted_at IS NULL
              AND ss.weekday = extract(isodow FROM d.on_date) AND ss.start_time = d.start_time
        WHERE d.id = ANY($2::uuid[])`,
      [ids('booked'), ids('draft'), tz],
    );
    const standingOf = new Map(from.map((r) => [r.id, r.standing_id]));
    const { rows: ends } = await db.query<{ id: string; ends_on: string | null }>(`SELECT id, to_char(ends_on, 'YYYY-MM-DD') AS ends_on FROM standing_sessions WHERE id = ANY($1::uuid[])`, [
      [...ids('recurring'), ...standingOf.values()],
    ]);
    const until = new Map(ends.map((r) => [r.id, r.ends_on]));
    return candidates
      .map((c) => {
        const seen = new Set<string>();
        const sessions = all.get(c.staffId)!.flatMap((b): PickSession[] => {
          const s = toSession(b);
          const weekly = s.kind === 'recurring' ? s.id : standingOf.get(s.id);
          const id = weekly ?? s.id;
          if (seen.has(id)) return [];
          seen.add(id);
          return [weekly ? { ...s, kind: 'recurring', id: weekly, weekStart: null, until: until.get(weekly) ?? null } : s];
        });
        return { ...c, sessions, weekly: weeklyFit(c.problems, sessions, days) };
      })
      .map((c, i) => ({ c, i }))
      .sort(
        (a, b) =>
          WEEKLY_ORDER.indexOf(a.c.weekly) - WEEKLY_ORDER.indexOf(b.c.weekly) ||
          (a.c.weekly === 'sort' ? Number(b.c.preferred) - Number(a.c.preferred) || daysToSort(a.c) - daysToSort(b.c) : 0) ||
          a.i - b.i,
      )
      .map(({ c }) => c);
  }

  /** Who can take it. */
  app.post('/api/therapist-picker', { preHandler: guard }, async (req): Promise<TherapistPickResult> => {
    const q = therapistPickQuerySchema.parse(req.body);
    const plans = can(req.auth!.user.permissions, 'schedule.plan');
    const asked = [...new Set(q.dates)].sort();

    let client: SlotClient | undefined;
    if (q.clientId || q.projectId) {
      ({
        rows: [client],
      } = await db.query<SlotClient>(
        `SELECT id, workspace_id, clockify_project_id FROM clients
          WHERE deleted_at IS NULL AND workspace_id = ANY($1::text[]) AND ${q.clientId ? 'id = $2::uuid' : 'clockify_project_id = $2'}`,
        [ws, q.clientId ?? q.projectId],
      ));
      if (!client && q.clientId) throw new HttpError(404, 'not_found', 'This client no longer exists. Pick another.');
    }
    let serviceId = q.serviceId ?? null;
    if (!serviceId && q.serviceName) serviceId = await serviceByName(db, client?.workspace_id ?? ws[0]!, q.serviceName);

    // A closed day is nobody's working day: it's said once, not against each therapist.
    const span = { startMin: toMin(q.start), endMin: toMin(q.end) };
    // A weekly one goes on after the days asked: the same weekday, as far ahead as a series can be booked.
    const last = asked[asked.length - 1]!;
    const after = q.weekly ? Array.from({ length: Math.max(0, SLOT_FINDER_MAX_WEEKS - asked.length) }, (_, i) => addDaysIso(last, 7 * (i + 1))) : [];
    const holidays = await loadClosedDays(db, asked[0]!, after[after.length - 1] ?? last);
    const closed = asked.flatMap((date) => {
      const hit = closedAt(holidays, { date, ...span }, q.location);
      return hit ? [{ date, name: hit.name }] : [];
    });
    const open = asked.filter((d) => !closed.some((c) => c.date === d));
    const dates = open.length ? open : asked;

    const slot = {
      start: q.start,
      end: q.end,
      serviceId,
      location: q.location,
      client,
      ...(q.setting !== undefined ? { setting: q.setting } : {}),
      drafts: plans,
      followSwaps: true,
      noHolds: !plans,
      ignore: await ignored(q, [...dates, ...after]),
    };
    const ev = await evaluateSlot(db, config, { dates, ...slot });
    let candidates = picks(ev);
    if (q.weekly) {
      const openAfter = after.filter((date) => !closedAt(holidays, { date, ...span }, q.location));
      const later = openAfter.length ? (await evaluateSlot(db, config, { dates: openAfter, ...slot })).clashes : null;
      candidates = await weeklyPicks(candidates, ev.clashes, later, dates.length);
    }
    await writeAudit(db, {
      ...auditContext(req),
      action: 'slot_finder.therapists_viewed',
      outcome: 'success',
      entityType: client ? 'client' : null,
      entityId: client?.id ?? null,
      metadata: {
        days: dates.length,
        fits: candidates.filter((c) => c.group === 'fits').length,
        almost: candidates.filter((c) => c.group === 'almost').length,
        // Other clients named: what's in somebody's way.
        clients: new Set(candidates.flatMap((c) => c.sessions.flatMap((s) => s.clientId ?? []))).size,
      },
    });
    return { dates, closed, clientChecked: !!client, serviceChecked: !!serviceId, ...(q.weekly ? { bookedUntil: after[after.length - 1] ?? last } : {}), candidates };
  });

  /** Who could cover the session a therapist has then. */
  app.post('/api/therapist-picker/cover', { preHandler: guard }, async (req): Promise<SessionCoverResult> => {
    const q = sessionCoverQuerySchema.parse(req.body);
    const plans = can(req.auth!.user.permissions, 'schedule.plan');
    const rules = await loadNameRules(db);
    if (q.kind === 'draft' && !plans) throw new HttpError(404, 'not_found', 'This session no longer exists. Look again.');

    type Row = { date: string; week_start: string | null; from_min: number; to_min: number; client_id: string; client_name: string; workspace_id: string; clockify_project_id: string; service_id: string | null; service_name: string | null; location: string | null; staff_id: string; staff_name: string };
    const CLIENT = `c.id AS client_id, c.name AS client_name, c.workspace_id, c.clockify_project_id, st.id AS staff_id, st.name AS staff_name`;
    const {
      rows: [s],
    } =
      q.kind === 'booked'
        ? await db.query<Row>(
            `SELECT to_char(e.start_at AT TIME ZONE $3, 'YYYY-MM-DD') AS date, NULL AS week_start,
                    (extract(epoch FROM (e.start_at AT TIME ZONE $3)::time) / 60)::int AS from_min,
                    ((extract(epoch FROM (e.start_at AT TIME ZONE $3)::time) + extract(epoch FROM e.end_at - e.start_at)) / 60)::int AS to_min,
                    ${CLIENT}, NULL::uuid AS service_id, NULLIF(e.task_name, '') AS service_name, NULLIF(e.location, '') AS location
               FROM clockify_time_entries e
               JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
               JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
              WHERE e.id = $1 AND e.workspace_id = ANY($2::text[]) AND e.deleted_in_source_at IS NULL AND e.end_at > e.start_at AND NOT ${cancelledSql('e', rules)}`,
            [q.id, ws, tz],
          )
        : q.kind === 'draft'
          ? await db.query<Row>(
              `SELECT to_char(d.on_date, 'YYYY-MM-DD') AS date, to_char(w.week_start, 'YYYY-MM-DD') AS week_start,
                      (extract(epoch FROM d.start_time) / 60)::int AS from_min, (extract(epoch FROM d.start_time) / 60)::int + d.minutes AS to_min,
                      ${CLIENT}, sv.id AS service_id, sv.name AS service_name, NULLIF(d.location, '') AS location
                 FROM draft_sessions d
                 JOIN schedule_weeks w ON w.id = d.week_id AND w.deleted_at IS NULL AND w.status <> 'published'
                 JOIN clients c ON c.id = d.client_id AND c.deleted_at IS NULL
                 JOIN staff st ON st.id = d.staff_id
                 JOIN services sv ON sv.id = d.service_id
                WHERE d.id = $1 AND c.workspace_id = ANY($2::text[]) AND d.deleted_at IS NULL AND d.clockify_entry_id IS NULL`,
              [q.id, ws],
            )
          : await db.query<Row>(
              `SELECT $3::text AS date, NULL AS week_start,
                      (extract(epoch FROM r.start_time) / 60)::int AS from_min, (extract(epoch FROM r.start_time) / 60)::int + r.minutes AS to_min,
                      ${CLIENT}, sv.id AS service_id, sv.name AS service_name, NULLIF(r.location, '') AS location
                 FROM standing_sessions r
                 JOIN clients c ON c.id = r.client_id AND c.deleted_at IS NULL
                 JOIN staff st ON st.id = r.staff_id
                 JOIN services sv ON sv.id = r.service_id
                WHERE r.id = $1 AND c.workspace_id = ANY($2::text[]) AND r.deleted_at IS NULL AND r.weekday = extract(isodow FROM $3::date)`,
              [q.id, ws, q.dates[0]],
            );
    if (!s) throw new HttpError(404, 'not_found', 'This session no longer exists. Look again.');

    const weekday = isoWeekday(s.date);
    const dates = q.kind === 'recurring' ? [...new Set(q.dates)].filter((d) => isoWeekday(d) === weekday).sort() : [s.date];
    const serviceId = s.service_id ?? (s.service_name ? await serviceByName(db, s.workspace_id, s.service_name) : null);
    const client: SlotClient = { id: s.client_id, workspace_id: s.workspace_id, clockify_project_id: s.clockify_project_id };
    const also = await ignored(q.ignore ?? {}, dates);
    const own = await ignored(q.kind === 'booked' ? { entryId: q.id } : q.kind === 'draft' ? { draftId: q.id } : { standingId: q.id }, dates);
    const ev = await evaluateSlot(db, config, {
      dates,
      start: clock(s.from_min),
      end: clock(s.to_min),
      serviceId,
      location: s.location,
      client,
      drafts: plans,
      followSwaps: true,
      // On the day itself a hold for a proposal doesn't stop a cover; for a weekly slot it does.
      noHolds: !plans || q.kind !== 'recurring',
      ignore: { entries: [...also.entries, ...own.entries], drafts: [...also.drafts, ...own.drafts] },
    });
    const flags = (await loadClientFlags(db, [], [client.id])).of(client.id);
    const others = picks(ev).filter((c) => c.staffId !== s.staff_id);
    // "Keep this therapist": nobody else is asked to take it.
    const before = await coveredBefore(db, rules, tz, s.workspace_id, [s.client_id], s.date);
    const candidates = others
      .filter((c) => c.group !== 'cant' && !c.problems.some((p) => p.kind === 'keep_therapist'))
      .map((c) => {
        const had = before.find((b) => b.staffId === c.staffId);
        return had ? { ...c, coveredBefore: { count: had.count, lastOn: had.lastOn } } : c;
      });
    await writeAudit(db, {
      ...auditContext(req),
      action: 'slot_finder.cover_viewed',
      outcome: 'success',
      entityType: 'client',
      entityId: client.id,
      metadata: {
        days: dates.length,
        fits: candidates.filter((c) => c.group === 'fits').length,
        almost: candidates.filter((c) => c.group === 'almost').length,
        clients: new Set(candidates.flatMap((c) => c.sessions.flatMap((x) => x.clientId ?? []))).size,
      },
    });
    return {
      session: {
        kind: q.kind,
        id: q.id,
        date: s.date,
        weekStart: s.week_start,
        clientId: s.client_id,
        clientName: s.client_name,
        serviceName: s.service_name,
        start: clock(s.from_min),
        end: clock(s.to_min),
        location: s.location,
        staffId: s.staff_id,
        staffName: s.staff_name,
      },
      dates,
      notice: !!flags?.notice,
      keptOnly: keptFor(flags, { id: serviceId, name: s.service_name }, rules, s.date)?.filter((k) => k.id !== s.staff_id).map((k) => k.name) ?? null,
      candidates,
      cantCount: others.length - candidates.length,
    };
  });
}
