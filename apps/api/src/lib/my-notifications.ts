import {
  DEFAULT_MY_NOTIFICATIONS,
  isCancelledSession,
  isTherapistOff,
  startsWithAny,
  MY_NOTIFICATION_KINDS,
  PHONE_ALERT_ABOUT,
  toMinutes,
  type MyHoursNotice,
  type MyNotificationKind,
  type MyNotificationSettings,
  type MyTimeOffNotice,
  type NameRules,
  type NotificationLevel,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { loadNameRules } from './clinic-settings.ts';
import { localSpan } from './clinic-time.ts';
import { sendTo, type PushSender, type PushTarget } from './push.ts';

/**
 * Personal notifications (docs/my-notifications). Time off and hours are noted by the route that
 * changes them. Sessions change in many ways, so a database trigger queues them, and `tellAboutSessions`
 * compares each with what it was once the edits have settled.
 */

/** Wait for this long without another change, so a bulk edit is one notification... */
const SETTLE_SECONDS = 60;
/** ...but never longer than this. */
const LONGEST_WAIT_SECONDS = 300;
/** An alert nobody could be sent in this time is dropped; the notification stays in the app. */
const PHONE_GIVE_UP_HOURS = 24;

interface SettingsRow {
  levels: Partial<MyNotificationSettings['levels']> | null;
  quiet: boolean | null;
  quiet_from: string | null;
  quiet_to: string | null;
}
const SETTINGS_COLUMNS = `ns.levels, ns.quiet, left(ns.quiet_from::text, 5) AS quiet_from, left(ns.quiet_to::text, 5) AS quiet_to`;
const toSettings = (r: SettingsRow | undefined): MyNotificationSettings => {
  const d = DEFAULT_MY_NOTIFICATIONS;
  return { levels: { ...d.levels, ...r?.levels }, quiet: { on: r?.quiet ?? d.quiet.on, from: r?.quiet_from ?? d.quiet.from, to: r?.quiet_to ?? d.quiet.to } };
};
export async function loadMySettings(q: DbClient, userId: string): Promise<MyNotificationSettings> {
  return toSettings((await q.query<SettingsRow>(`SELECT ${SETTINGS_COLUMNS} FROM user_notification_settings ns WHERE ns.user_id = $1`, [userId])).rows[0]);
}

async function add(q: DbClient, userId: string, kind: MyNotificationKind, level: NotificationLevel, details: object): Promise<void> {
  if (level === 'off') return;
  await q.query(`INSERT INTO user_notifications (user_id, kind, details, phone) VALUES ($1, $2, $3, $4)`, [userId, kind, JSON.stringify(details), level === 'phone' ? 'waiting' : 'none']);
}

/** Tell a staff member's account about their time off or hours, in the change's own transaction. Not when they did it themselves. */
export async function tellStaff(tx: DbClient, staffId: string, actorId: string, news: { kind: 'time_off'; details: MyTimeOffNotice } | { kind: 'hours'; details: MyHoursNotice }): Promise<void> {
  // Tidying up time off or hours that are over isn't news.
  const { action, endsOn } = news.details;
  if (['added', 'changed', 'removed'].includes(action) && endsOn && Date.parse(endsOn) < Date.now() - 2 * 86_400_000) return;
  const { rows } = await tx.query<{ user_id: string }>(
    `SELECT s.user_id FROM staff s JOIN users u ON u.id = s.user_id AND u.is_active AND u.deleted_at IS NULL WHERE s.id = $1 AND s.user_id <> $2`,
    [staffId, actorId],
  );
  const userId = rows[0]?.user_id;
  if (!userId) return;
  // Several saves in a row (hours, day by day) are one piece of news.
  await tx.query(
    `UPDATE user_notifications SET deleted_at = now(), phone = CASE phone WHEN 'waiting' THEN 'done' ELSE phone END
      WHERE user_id = $1 AND kind = $2 AND read_at IS NULL AND deleted_at IS NULL AND created_at > now() - interval '10 minutes'
        AND details->>'action' = 'changed' AND details->>'action' = $3 AND details->>'startsOn' IS NOT DISTINCT FROM $4`,
    [userId, news.kind, news.details.action, news.details.startsOn],
  );
  await add(tx, userId, news.kind, (await loadMySettings(tx, userId)).levels[news.kind], news.details);
}

// ─── Sessions ───

interface Snapshot {
  start: string;
  end: string | null;
  projectId: string | null;
  service: string | null;
  location: string | null;
  room: string | null;
  status: string | null;
}
export type StoredPlace = Pick<Snapshot, 'start' | 'end' | 'projectId' | 'service' | 'location' | 'room'>;
export interface StoredSession {
  id: string;
  change: 'booked' | 'changed' | 'cancelled' | 'removed';
  now: StoredPlace;
  was: StoredPlace | null;
}

const placeOf = ({ start, end, projectId, service, location, room }: Snapshot): StoredPlace => ({ start, end, projectId, service, location, room });
const ms = (iso: string | null) => (iso ? Date.parse(iso) : null);
const samePlace = (a: StoredPlace, b: StoredPlace) =>
  ms(a.start) === ms(b.start) && ms(a.end) === ms(b.end) && a.projectId === b.projectId && a.service === b.service && (a.location ?? '') === (b.location ?? '') && (a.room ?? '') === (b.room ?? '');

/** What a therapist needs to hear about one session, or null. */
export function sessionNews(id: string, before: Snapshot | null, after: Snapshot | null, rules: NameRules, now = Date.now()): StoredSession | null {
  const active = (s: Snapshot | null) => (s && !isCancelledSession(s.service, rules, s.status) && !isTherapistOff(s.status, rules) ? s : null);
  const [from, to] = [active(before), active(after)];
  const ahead = (s: Snapshot) => Date.parse(s.start) > now;
  if (from && to) {
    const [was, is] = [placeOf(from), placeOf(to)];
    return (ahead(from) || ahead(to)) && !samePlace(was, is) ? { id, change: 'changed', now: is, was } : null;
  }
  if (to) return ahead(to) ? { id, change: 'booked', now: placeOf(to), was: null } : null;
  if (from && ahead(from)) {
    // Marked as their own time off, or cancelled by them: they asked for it.
    if (after && (isTherapistOff(after.status, rules) || startsWithAny(after.status, rules.therapistCancelStatuses))) return null;
    return { id, change: after ? 'cancelled' : 'removed', now: placeOf(from), was: null };
  }
  return null;
}

/** A session Clockify had to replace with a new entry is the same session to its therapist. */
export function joinReplaced(list: StoredSession[]): StoredSession[] {
  const out = [...list];
  for (const gone of list.filter((s) => s.change === 'removed')) {
    const same = (s: StoredSession) => s.change === 'booked' && s.now.projectId === gone.now.projectId && ms(s.now.start) === ms(gone.now.start);
    const next = out.find(same);
    if (!next) continue;
    out.splice(out.indexOf(gone), 1);
    if (samePlace(gone.now, next.now)) out.splice(out.indexOf(next), 1);
    else out[out.indexOf(next)] = { ...next, change: 'changed', was: gone.now };
  }
  return out;
}

const KIND_OF = { booked: 'session_booked', changed: 'session_changed', cancelled: 'session_cancelled', removed: 'session_cancelled' } as const;

/** Turn settled session changes into notifications. Returns how many were added. `settleSeconds` is for tests. */
export async function tellAboutSessions(db: Db, settleSeconds = SETTLE_SECONDS): Promise<number> {
  const { rows: due } = await db.query<{ workspace_id: string; clockify_user_id: string }>(
    `SELECT workspace_id, clockify_user_id FROM session_change_queue GROUP BY 1, 2
     HAVING max(last_at) <= clock_timestamp() - make_interval(secs => $1) OR min(first_at) <= clock_timestamp() - make_interval(secs => $2)`,
    [settleSeconds, LONGEST_WAIT_SECONDS],
  );
  if (!due.length) return 0;
  const rules = await loadNameRules(db);
  let added = 0;
  for (const who of due) {
    added += await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ entry_id: string; before: Snapshot | null; first_at: Date }>(
        `DELETE FROM session_change_queue q
          WHERE (q.entry_id, q.clockify_user_id) IN (SELECT entry_id, clockify_user_id FROM session_change_queue WHERE workspace_id = $1 AND clockify_user_id = $2 FOR UPDATE SKIP LOCKED)
          RETURNING q.entry_id, q.before, q.first_at`,
        [who.workspace_id, who.clockify_user_id],
      );
      if (!rows.length) return 0;
      // Their account, if it may see their sessions.
      const { rows: people } = await tx.query<{ id: string }>(
        `SELECT u.id FROM staff s JOIN users u ON u.id = s.user_id AND u.is_active AND u.deleted_at IS NULL
          WHERE s.workspace_id = $1 AND s.clockify_user_id = $2 AND s.deleted_at IS NULL
            AND (u.role = 'owner' OR EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role = u.role AND rp.permission IN ('appointments.read', 'appointments.read_own')))`,
        [who.workspace_id, who.clockify_user_id],
      );
      const userId = people[0]?.id;
      if (!userId) return 0;
      const { rows: entries } = await tx.query<{ id: string; after: Snapshot | null; mine: boolean }>(
        `SELECT e.id, CASE WHEN e.clockify_user_id = $2 THEN session_snapshot(e) END AS after,
                coalesce((SELECT a.actor_user_id = $3 FROM audit_log a
                           WHERE a.entity_type = 'clockify_time_entries' AND a.entity_id = e.id::text AND a.outcome = 'success'
                             AND a.action IN ('appointment.created', 'appointment.updated', 'appointment.deleted', 'appointment.time_off_decided')
                             AND a.occurred_at >= q.first_at - interval '2 minutes'
                           ORDER BY a.occurred_at DESC, a.id DESC LIMIT 1), false) AS mine
           FROM clockify_time_entries e JOIN unnest($1::uuid[], $4::timestamptz[]) AS q(id, first_at) ON q.id = e.id`,
        [rows.map((r) => r.entry_id), who.clockify_user_id, userId, rows.map((r) => r.first_at)],
      );
      const now = new Map(entries.map((e) => [e.id, e]));
      const news = joinReplaced(
        rows.flatMap((r) => {
          const e = now.get(r.entry_id);
          // Their own change isn't news to them.
          const n = e && !e.mine ? sessionNews(r.entry_id, r.before, e.after, rules) : null;
          return n ? [n] : [];
        }),
      ).sort((a, b) => Date.parse(a.now.start) - Date.parse(b.now.start));
      if (!news.length) return 0;
      const { levels } = await loadMySettings(tx, userId);
      let n = 0;
      for (const kind of MY_NOTIFICATION_KINDS) {
        const sessions = news.filter((s) => KIND_OF[s.change] === kind);
        if (!sessions.length || levels[kind] === 'off') continue;
        await add(tx, userId, kind, levels[kind], { sessions });
        n++;
      }
      return n;
    });
  }
  return added;
}

// ─── Phones ───

/** Inside these hours? `from` after `to` runs past midnight. */
export function inQuietHours({ quiet }: MyNotificationSettings, minutes: number): boolean {
  if (!quiet.on) return false;
  const [from, to] = [toMinutes(quiet.from), toMinutes(quiet.to)];
  return from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
}

/** Alert the phones of people with something new that they haven't read, one alert for each thing it is about. */
export async function sendMyAlerts(db: Db, push: PushSender | null, timeZone: string, now = new Date()): Promise<number> {
  // Read already, too old, or nothing to send with: no alert.
  await db.query(
    `UPDATE user_notifications n SET phone = 'done' WHERE n.phone = 'waiting' AND ($1 OR n.read_at IS NOT NULL OR n.deleted_at IS NOT NULL OR n.created_at < now() - make_interval(hours => $2))`,
    [!push, PHONE_GIVE_UP_HOURS],
  );
  if (!push) return 0;
  const { rows: people } = await db.query<SettingsRow & { id: string }>(
    `SELECT u.id, ${SETTINGS_COLUMNS} FROM users u LEFT JOIN user_notification_settings ns ON ns.user_id = u.id
      WHERE u.is_active AND u.deleted_at IS NULL AND EXISTS (SELECT 1 FROM user_notifications n WHERE n.user_id = u.id AND n.phone = 'waiting')`,
  );
  const minutes = localSpan(now, now, timeZone).startMin;
  const ready = people.filter((p) => !inQuietHours(toSettings(p), minutes)).map((p) => p.id);
  if (!ready.length) return 0;
  // Claimed first, so two servers never both send it.
  const { rows: claimed } = await db.query<{ user_id: string; kind: MyNotificationKind }>(
    `UPDATE user_notifications SET phone = 'done' WHERE phone = 'waiting' AND user_id = ANY($1::uuid[]) RETURNING user_id, kind`,
    [ready],
  );
  const { rows: devices } = await db.query<PushTarget & { id: string; user_id: string }>(`SELECT id, user_id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ANY($1::uuid[])`, [ready]);
  return sendTo(
    db,
    push,
    devices.flatMap(({ user_id, ...d }) =>
      [...new Set(claimed.filter((c) => c.user_id === user_id).map((c) => PHONE_ALERT_ABOUT[c.kind]))].map((about) => ({ ...d, payload: { about }, topic: about })),
    ),
  );
}

const EVERY_MS = 15_000;

/** Runs in every server; each piece of work is claimed in the database, so several don't repeat it. */
export function startMyNotifications({ db, config, push, warn }: { db: Db; config: Config; push: PushSender | null; warn: (message: string) => void }): () => Promise<void> {
  let running: Promise<void> | null = null;
  const run = async () => {
    try {
      await tellAboutSessions(db);
      await sendMyAlerts(db, push, config.timeZone);
    } catch {
      warn('my notifications: a round failed, trying again');
    }
  };
  const timer = setInterval(() => {
    running ??= run().finally(() => (running = null));
  }, EVERY_MS);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
