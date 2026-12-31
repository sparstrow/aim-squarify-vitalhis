import type { FastifyInstance } from 'fastify';
import {
  clientAwayAt,
  closedAt,
  coverQuerySchema,
  type CoverDyad,
  type CoverResult,
  type CoverSession,
  type CoverStaff,
  type CoverTimeOff,
  type DyadSetting,
  type SlotCandidate,
} from '@vitalhis/shared';
import { loadOtherWays } from '../lib/other-ways.ts';
import { loadPriceList, priceSession, type PriceList } from '../lib/pricing.ts';
import { cancelledSql, loadNameRules } from '../lib/clinic-settings.ts';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { seesMoney } from '../auth/scope.ts';
import { HttpError } from '../lib/errors.ts';
import { clientLeftSql, stoppedSql } from '../lib/client-left.ts';
import { byClient, loadClientTimeOff } from '../lib/client-time-off.ts';
import { keptFor, loadClientFlags } from '../lib/client-flags.ts';
import { loadGrouping } from '../lib/client-grouping.ts';
import { loadClosedDays } from '../lib/holidays.ts';
import { coveredBefore } from '../lib/covered-before.ts';
import { coveredStaffSql, sessionTypeSql } from '../lib/session-type.ts';
import { byTherapistSql, inPlaceSql, loadTimeOffInfo, timeOffStateSql } from '../lib/time-off-sessions.ts';
import { deletedThatWeekSql, evaluateSlot, isoWeekday, toMin, type SlotEvaluation } from '../lib/slot-finder.ts';
import { clinicInstant } from '../lib/clinic-time.ts';
import { norm, roomOccupancy } from './locations.ts';
import { timeOffHoursSql } from './staff-profile.ts';
import { onWeekSql } from '../lib/repeat.ts';

/**
 * Sick-day cover: every client session a therapist has on one day, each with who else could take it,
 * checked with the Slot Finder's rules in cover mode. When nobody is free it suggests dyads.
 * Read-only: nothing is booked or moved. Needs schedule.plan. It reads clients' sessions, so each look is audited (ids and counts only).
 */

interface Found {
  id: string;
  source: 'booked' | 'draft';
  start: string;
  end: string;
  client_id: string;
  client_name: string;
  project_id: string;
  workspace_id: string;
  service_id: string | null;
  service_name: string | null;
  location: string | null;
  room: string | null;
  cancelled: boolean;
  /** Marked as their time off: what was decided (one of TIME_OFF_STATES), or null. */
  off_state: string | null;
  dyad: DyadSetting | null;
}

/** Ways to suggest of each kind, so a busy day stays readable. */
const MAX_DYADS = 3;

/** Booked then, and nothing else in the way but hours they'd already be working. */
const onlyBooked = (c: SlotCandidate) => c.problems.some((p) => p.kind === 'booked') && c.problems.every((p) => p.kind === 'booked' || p.kind === 'over_max');
const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** A session's service by its name, as written on it (spacing and case aside). */
const serviceByName = (name: string, workspace: string) =>
  `(SELECT sv.id FROM services sv
     WHERE sv.workspace_id = ${workspace} AND sv.kind = 'client'
       AND lower(regexp_replace(btrim(sv.name), '[[:space:]]+', ' ', 'g')) = lower(regexp_replace(btrim(${name}), '[[:space:]]+', ' ', 'g'))
     ORDER BY sv.active DESC, sv.id LIMIT 1)`;

export async function coverRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;
  const tz = config.timeZone;
  const plan = requirePermission(db, 'schedule.plan');

  /** Who can be picked: active therapists (staff names only, no client data). */
  app.get('/api/cover/staff', { preHandler: plan }, async (): Promise<CoverStaff> => {
    const { rows: staff } = await db.query<{ id: string; name: string }>(
      `SELECT id, name FROM staff WHERE active AND deleted_at IS NULL AND workspace_id = ANY($1::text[]) ORDER BY lower(name), id`,
      [ws],
    );
    return { staff };
  });

  app.post('/api/cover', { preHandler: plan }, async (req): Promise<CoverResult> => {
    const rules = await loadNameRules(db);
    const { staffId, date } = coverQuerySchema.parse(req.body);
    const {
      rows: [therapist],
    } = await db.query<{ id: string; name: string; workspace_id: string; clockify_user_id: string }>(
      `SELECT id, name, workspace_id, clockify_user_id FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
      [staffId, ws],
    );
    if (!therapist) throw new HttpError(404, 'not_found', 'This therapist no longer exists. Pick another.');

    // Their client sessions in Clockify that start on the day (clinic time). Late pick-up fees aren't sessions.
    const { rows: booked } = await db.query<Found>(
      `SELECT e.id, 'booked' AS source,
              to_char(e.start_at AT TIME ZONE $4, 'HH24:MI') AS start,
              CASE WHEN (e.end_at AT TIME ZONE $4)::date > $3::date THEN '24:00' ELSE to_char(e.end_at AT TIME ZONE $4, 'HH24:MI') END AS "end",
              c.id AS client_id, c.name AS client_name, c.clockify_project_id AS project_id, c.workspace_id,
              ${serviceByName('e.task_name', 'e.workspace_id')} AS service_id, NULLIF(e.task_name, '') AS service_name,
              e.location, NULLIF(btrim(e.room), '') AS room, ${cancelledSql('e', rules)} AS cancelled, ${timeOffStateSql('e', rules)} AS off_state, c.dyad
         FROM clockify_time_entries e
         JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
        WHERE e.deleted_in_source_at IS NULL AND e.workspace_id = $1 AND e.clockify_user_id = $2 AND e.end_at > e.start_at
          AND e.start_at >= ($3::date::timestamp AT TIME ZONE $4) AND e.start_at < (($3::date + 1)::timestamp AT TIME ZONE $4)
          AND coalesce(e.task_name, '') !~* '^\\s*late pick[\\s-]?up'
        ORDER BY e.start_at, e.id`,
      [therapist.workspace_id, therapist.clockify_user_id, date, tz],
    );
    // And what a draft has for them that day, not yet published (never published for a client who has left).
    const { rows: drafts } = await db.query<Found>(
      `SELECT d.id, 'draft' AS source, left(d.start_time::text, 5) AS start,
              to_char(($2::date + d.start_time) + make_interval(mins => d.minutes), 'HH24:MI') AS "end",
              c.id AS client_id, c.name AS client_name, c.clockify_project_id AS project_id, c.workspace_id,
              sv.id AS service_id, sv.name AS service_name, d.location, d.room, false AS cancelled, NULL AS off_state, c.dyad
         FROM draft_sessions d
         JOIN schedule_weeks w ON w.id = d.week_id AND w.deleted_at IS NULL AND w.status <> 'published'
         JOIN clients c ON c.id = d.client_id AND c.deleted_at IS NULL
         JOIN services sv ON sv.id = d.service_id
        WHERE d.staff_id = $1 AND d.on_date = $2::date AND d.deleted_at IS NULL AND d.clockify_entry_id IS NULL AND NOT ${clientLeftSql('c', 'd.on_date')}
        ORDER BY d.start_time, d.id`,
      [therapist.id, date],
    );
    // A draft of a session that's already in Clockify isn't a second one.
    const found = [...booked.filter((s) => !s.cancelled || s.off_state === 'undecided'), ...drafts.filter((d) => !booked.some((b) => b.client_id === d.client_id && b.start === d.start))].sort(
      (a, b) => a.start.localeCompare(b.start) || a.client_name.localeCompare(b.client_name),
    );
    // A draft running to midnight comes out as 00:00.
    for (const s of found) if (s.end === '00:00') s.end = '24:00';

    // Marked as their time off, and decided already.
    const settled = booked.filter((s) => s.off_state && s.off_state !== 'undecided');
    const offInfo = await loadTimeOffInfo(db, settled.map((s) => s.id), rules);

    // Theirs, but somebody else has it already (the ones above say so themselves).
    const { rows: covered } = await db.query<CoverResult['covered'][number] & { clientId: string }>(
      `SELECT e.id, to_char(e.start_at AT TIME ZONE $4, 'HH24:MI') AS start, to_char(e.end_at AT TIME ZONE $4, 'HH24:MI') AS "end",
              c.id AS "clientId", c.name AS "clientName", NULLIF(e.task_name, '') AS "serviceName", coalesce(st.name, e.user_name, '') AS "staffName"
         FROM clockify_time_entries e
         JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
         LEFT JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
        WHERE e.deleted_in_source_at IS NULL AND e.workspace_id = $1 AND e.end_at IS NOT NULL
          AND e.start_at >= ($3::date::timestamp AT TIME ZONE $4) AND e.start_at < (($3::date + 1)::timestamp AT TIME ZONE $4)
          AND NOT ${cancelledSql('e', rules)} AND ${sessionTypeSql('e', rules)} = 'coverage' AND ${coveredStaffSql('e')} = $2 AND NOT ${inPlaceSql('e', rules)}
        ORDER BY e.start_at, e.id`,
      [therapist.workspace_id, therapist.id, date, tz],
    );
    // Who has covered each of these clients before (a year back), leaving out cancelled ones.
    const before = await coveredBefore(db, rules, tz, therapist.workspace_id, [...new Set(found.map((s) => s.client_id))], date);

    // Who had one of these sessions that day and cancelled it: still free, but good to know before asking again.
    const { rows: backedOut } = await db.query<{ client_id: string; staff_id: string; from: number; to: number }>(
      `SELECT c.id AS client_id, st.id AS staff_id,
              (extract(epoch FROM (e.start_at AT TIME ZONE $4) - $3::date::timestamp) / 60)::int AS "from", (extract(epoch FROM (e.end_at AT TIME ZONE $4) - $3::date::timestamp) / 60)::int AS "to"
         FROM clockify_time_entries e
         JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.id = ANY($2::uuid[])
         JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
        WHERE e.deleted_in_source_at IS NULL AND e.workspace_id = $1 AND e.end_at IS NOT NULL AND ${byTherapistSql('e', rules)}
          AND e.start_at >= ($3::date::timestamp AT TIME ZONE $4) AND e.start_at < (($3::date + 1)::timestamp AT TIME ZONE $4)`,
      [therapist.workspace_id, [...new Set(found.map((s) => s.client_id))], date, tz],
    );

    const { rows: off } = await db.query<CoverTimeOff & { staffId: string; name: string }>(
      `SELECT st.id AS "staffId", st.name, t.status, ${timeOffHoursSql('t')} AS hours
         FROM staff_time_off t
         JOIN staff st ON st.id = t.staff_id AND st.deleted_at IS NULL AND st.workspace_id = ANY($1::text[])
        WHERE t.deleted_at IS NULL AND t.status <> 'declined' AND t.starts_on <= $2::date AND t.ends_on >= $2::date
          AND (st.active OR st.id = $3)
        ORDER BY lower(st.name), st.id, t.starts_on`,
      [ws, date, therapist.id],
    );
    const timeOff = off.filter((t) => t.staffId === therapist.id).map(({ status, hours }) => ({ status, hours }));
    const offHours = timeOff.flatMap((t) => t.hours);
    // Only when every entry that day is for part of it can a session fall outside.
    const partDay = timeOff.length > 0 && timeOff.every((t) => t.hours.length > 0);

    const away = byClient(await loadClientTimeOff(db, [...new Set(found.map((s) => s.client_id))], date, date));
    const closedDays = await loadClosedDays(db, date, date);

    // For moving another client into a dyad: their session's service is found by its name.
    const { rows: services } = await db.query<{ id: string; name: string; workspace_id: string; dyad_allowed: boolean }>(
      `SELECT id, name, workspace_id, dyad_allowed FROM services WHERE kind = 'client' AND workspace_id = ANY($1::text[]) ORDER BY active DESC, id`,
      [ws],
    );
    const tidy = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
    const findService = (name: string | null, workspace: string) =>
      services.find((s) => s.workspace_id === workspace && name && tidy(s.name) === tidy(name)) ?? null;
    // Other clients named in a suggestion (they count in the audit).
    const named = new Set<string>();

    /** Ways a dyad would cover a session nobody is free for. */
    async function dyadsFor(result: SlotEvaluation, others: SlotCandidate[], session: Found): Promise<CoverDyad[]> {
      const join: CoverDyad[] = [];
      const free: CoverDyad[] = [];
      const seen = new Map<string, SlotEvaluation>();
      for (const c of others.filter(onlyBooked)) {
        // They take this client alongside the one they have.
        const pair = result.pairs.get(c.staffId);
        if (pair?.lasts && join.length < MAX_DYADS) {
          named.add(pair.clientId);
          join.push({ kind: 'join', staffId: c.staffId, staffName: c.name, withClientName: pair.clientName, withStart: pair.start, withEnd: pair.end });
        }
        // Or their one session moves into someone else's, which frees them.
        const mine = result.bookings.get(c.staffId) ?? [];
        const moved = mine[0];
        if (free.length >= MAX_DYADS || mine.length !== 1 || !moved?.clientId || moved.clientId === session.client_id) continue;
        const theirService = findService(moved.serviceName, moved.workspaceId);
        if (moved.dyad !== 'yes' || !theirService?.dyad_allowed || !moved.projectId || moved.from < 0 || moved.to > 1440) continue;
        const key = [moved.clientId, moved.from, moved.to, theirService.id, moved.location].join('|');
        let there = seen.get(key);
        if (!there) {
          there = await evaluateSlot(db, config, {
            dates: [date],
            start: clock(moved.from),
            end: clock(moved.to),
            serviceId: theirService.id,
            location: moved.location,
            client: { id: moved.clientId, workspace_id: moved.workspaceId, clockify_project_id: moved.projectId },
            cover: true,
          });
          seen.set(key, there);
        }
        const helper = there.candidates.find((h) => h.staffId !== c.staffId && h.staffId !== therapist!.id && onlyBooked(h) && there!.pairs.get(h.staffId)?.lasts);
        if (!helper) continue;
        const other = there.pairs.get(helper.staffId)!;
        named.add(moved.clientId).add(other.clientId);
        const movedNotice = !!(await loadClientFlags(db, [], [moved.clientId])).of(moved.clientId)?.notice;
        free.push({
          kind: 'free',
          movedNotice,
          staffId: c.staffId,
          staffName: c.name,
          helperId: helper.staffId,
          helperName: helper.name,
          movedClientName: moved.clientName!,
          movedStart: clock(moved.from),
          movedEnd: clock(moved.to),
          withClientName: other.clientName,
          withStart: other.start,
          withEnd: other.end,
        });
      }
      return [...join, ...free];
    }

    const flags = await loadClientFlags(db, [], found.map((s) => s.client_id));
    const grouping = await loadGrouping(db, found.map((s) => s.client_id));
    // Which siblings also have a session that day, booked or drafted: cancelling affects the family's trip.
    const { rows: kin } = await db.query<{ client_id: string }>(
      `SELECT c.id AS client_id
         FROM clockify_time_entries e
         JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
        WHERE c.id = ANY($1::uuid[]) AND e.deleted_in_source_at IS NULL AND e.end_at IS NOT NULL AND NOT ${cancelledSql('e', rules)}
          AND (e.start_at AT TIME ZONE $3)::date = $2::date
       UNION ALL
       SELECT d.client_id
         FROM draft_sessions d
        WHERE d.client_id = ANY($1::uuid[]) AND d.on_date = $2::date AND d.deleted_at IS NULL AND d.clockify_entry_id IS NULL`,
      [[...grouping.values()].flatMap((g) => g.siblings.map((s) => s.id)), date, config.timeZone],
    );
    const isRoomFull = async (s: Found, startMin: number, endMin: number) => {
      const slot = { excludeId: s.id, staff: null, client: s.project_id, start: clinicInstant(tz, date, startMin), end: clinicInstant(tz, date, endMin), location: s.location! };
      return (await roomOccupancy(db, [s.workspace_id], slot))?.rooms.some((r) => norm(r.room.clockifyValue) === norm(s.room!) && r.full) ?? false;
    };
    const ways = await loadOtherWays(db, rules, found.flatMap((s) => (s.service_id ? [{ clientId: s.client_id, serviceId: s.service_id }] : [])), date);
    const prices = ways.size && seesMoney(req) ? await loadPriceList(db, tz, [therapist.workspace_id]) : null;
    const hourly = (list: PriceList, s: Found, service: string) =>
      priceSession({ workspace_id: s.workspace_id, clockify_project_id: s.project_id, task_name: service, billable: true, session_status: null, tags: [], start_at: clinicInstant(tz, date, toMin(s.start)), duration_seconds: 3600 }, list).rateCents;
    /** The same therapy somewhere else, when somebody is free for it then. */
    async function otherWaysFor(s: Found): Promise<CoverSession['otherWays']> {
      const out: CoverSession['otherWays'] = [];
      for (const w of ways.get(`${s.client_id}|${s.service_id}`) ?? []) {
        if (closedAt(closedDays, { date, startMin: toMin(s.start), endMin: toMin(s.end) }, w.location)) continue;
        const { candidates: all } = await evaluateSlot(db, config, {
          dates: [date],
          start: s.start,
          end: s.end,
          serviceId: w.serviceId,
          location: w.location,
          client: { id: s.client_id, workspace_id: s.workspace_id, clockify_project_id: s.project_id },
          cover: true,
        });
        const free = all.filter((c) => c.group === 'fits' && c.staffId !== therapist!.id);
        if (free.length) out.push({ ...w, price: prices && { now: hourly(prices, s, s.service_name!), then: hourly(prices, s, w.serviceName) }, candidates: free });
      }
      return out;
    }
    const sessions: CoverSession[] = [];
    // One at a time: the pool is shared with the other routes.
    for (const s of found) {
      const startMin = toMin(s.start);
      const endMin = toMin(s.end);
      let candidates: CoverSession['candidates'] = [];
      let others: CoverSession['others'] = [];
      let dyads: CoverDyad[] = [];
      let otherWays: CoverSession['otherWays'] = [];
      const clientAway = !!clientAwayAt(away.get(s.client_id) ?? [], date, startMin, endMin);
      const closed = closedAt(closedDays, { date, startMin, endMin }, s.location)?.name ?? null;
      if (s.service_id && !closed) {
        const result = await evaluateSlot(db, config, {
          dates: [date],
          start: s.start,
          end: s.end,
          serviceId: s.service_id,
          location: s.location,
          client: { id: s.client_id, workspace_id: s.workspace_id, clockify_project_id: s.project_id },
          cover: true,
        });
        const everyone = result.candidates.filter((c) => c.staffId !== therapist.id);
        const marked = everyone
          .map((c) => {
            const had = before.find((b) => b.clientId === s.client_id && b.staffId === c.staffId);
            const cancelledThis = backedOut.some((b) => b.client_id === s.client_id && b.staff_id === c.staffId && b.from < endMin && startMin < b.to);
            return { ...c, ...(had ? { coveredBefore: { count: had.count, lastOn: had.lastOn } } : {}), ...(cancelledThis ? { cancelledThis: true as const } : {}) };
          })
          // Last of their group: the others haven't been asked yet.
          .sort((a, b) => Number(!!a.cancelledThis) - Number(!!b.cancelledThis));
        // "Keep this therapist": nobody else is suggested, but they're listed apart, for when the family agrees to someone else.
        const suggested = (c: SlotCandidate) => c.group !== 'cant' && !c.problems.some((p) => p.kind === 'keep_therapist');
        candidates = marked.filter(suggested);
        others = marked.filter((c) => !suggested(c));
        if (!clientAway && !candidates.some((c) => c.group === 'fits')) dyads = await dyadsFor(result, everyone, s);
        if (!clientAway) otherWays = await otherWaysFor(s);
      }
      sessions.push({
        id: s.id,
        source: s.source,
        start: s.start,
        end: s.end,
        clientId: s.client_id,
        clientName: s.client_name,
        projectId: s.project_id,
        serviceName: s.service_name,
        serviceId: s.service_id,
        location: s.location,
        clientAway,
        // Whoever takes it no longer shares the room with what else the therapist has there.
        roomFull: s.source === 'booked' && !!s.location && !!s.room && !closed && (await isRoomFull(s, startMin, endMin)),
        closed,
        undecided: s.off_state === 'undecided',
        outsideTimeOff: partDay && !offHours.some((h) => toMin(h.start) < endMin && startMin < toMin(h.end)),
        candidates,
        others,
        otherWays,
        siblingsThen: (grouping.get(s.client_id)?.siblings ?? [])
          .filter((sib) => kin.some((k) => k.client_id === sib.id))
          .map((sib) => {
            named.add(sib.id);
            return sib.name;
          }),
        clientDyad: s.dyad,
        notice: !!flags.of(s.client_id)?.notice,
        keptOnly: keptFor(flags.of(s.client_id), { id: s.service_id, name: s.service_name }, rules, date)?.filter((k) => k.id !== therapist!.id).map((k) => k.name) ?? null,
        dyads,
      });
    }

    // Standing sessions that weekday with nothing booked, drafted, cancelled or deleted, for a client who still comes: not listed above, so say so.
    const {
      rows: [standing],
    } = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM standing_sessions r JOIN clients c ON c.id = r.client_id
        WHERE r.deleted_at IS NULL AND r.staff_id = $1 AND r.weekday = $2 AND r.starts_on <= $3::date AND (r.ends_on IS NULL OR r.ends_on >= $3::date) AND ${onWeekSql('r', '$3::date')}
          AND r.client_id <> ALL($4::uuid[])
          AND NOT ${deletedThatWeekSql('r', '$3::date')} AND NOT ${stoppedSql('c', 'r.service_id', '$3::date')}
          -- A client away then isn't expected to be booked.
          AND NOT EXISTS (
            SELECT 1 FROM client_time_off o
             WHERE o.client_id = r.client_id AND o.deleted_at IS NULL AND $3::date BETWEEN o.starts_on AND o.ends_on
               AND (o.start_time IS NULL OR (o.start_time < r.start_time + make_interval(mins => r.minutes) AND o.end_time > r.start_time)))`,
      [therapist.id, isoWeekday(date), date, [...[...booked, ...drafts].map((s) => s.client_id), ...covered.map((s) => s.clientId)]],
    );

    await writeAudit(db, {
      ...auditContext(req),
      action: 'cover.viewed',
      outcome: 'success',
      entityType: 'staff',
      entityId: therapist.id,
      metadata: { date, sessions: sessions.length, clients: new Set([...sessions.map((s) => s.clientId), ...covered.map((s) => s.clientId), ...settled.map((s) => s.client_id), ...named]).size, ...(covered.length ? { covered: covered.length } : {}) },
    });

    return {
      date,
      staffId: therapist.id,
      staffName: therapist.name,
      timeOff,
      alsoOff: off.filter((t) => t.staffId !== therapist.id),
      sessions,
      covered: covered.map(({ clientId: _c, ...s }) => s),
      decided: settled.map((s) => ({ id: s.id, start: s.start, end: s.end, clientName: s.client_name, serviceName: s.service_name, timeOff: offInfo.get(s.id)!.timeOff! })),
      cancelled: booked.filter((s) => s.cancelled && !s.off_state).length,
      standingNotBooked: standing!.n,
    };
  });
}
