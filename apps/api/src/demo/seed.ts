/**
 * Builds the demo database from scratch: a made-up clinic (every person is invented) for the
 * Knowledge center screenshots. Dates are relative to the week it runs in, so re-run it before
 * taking new screenshots: `pnpm --filter @vitalhis/api demo:seed`.
 *
 * The sign-in account is the dev owner from apps/api/.env (DEV_OWNER_*). If that account exists
 * in the dev database, its current password is copied over (the hash only), so the demo takes the
 * same password as the dev app even after it was changed there.
 */
import pg from 'pg';
import { isOnWeek } from '@vitalhis/shared';
import { loadConfig } from '../config.ts';
import { createPool } from '../db/pool.ts';
import { migrate } from '../db/migrate.ts';
import { createUser } from '../users/create.ts';
import { addComingDates, loadWeekly } from '../lib/program-weeks.ts';
import { recordPrices } from '../lib/pricing.ts';
import { seedChat } from './chat.ts';
import { DEMO_WORKSPACE, demoEnv } from './env.ts';

const env = demoEnv();
const config = loadConfig(env);
const TZ = config.timeZone;

// ---------------------------------------------------------------- fresh database
const target = new URL(env.DATABASE_URL!);
const dbName = decodeURIComponent(target.pathname.slice(1));
if (!/^[a-z0-9_]+_demo$/.test(dbName)) throw new Error('Refusing: the demo database name must end in _demo.');
const admin = new URL(target);
admin.pathname = '/postgres';
const maint = new pg.Client({ connectionString: admin.toString() });
await maint.connect();
await maint.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
await maint.query(`CREATE DATABASE ${dbName}`);
await maint.end();

const db = createPool(config);
await migrate(db);
const q = async <T extends pg.QueryResultRow = { id: string }>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const one = async (sql: string, params: unknown[] = []) => (await q(sql, params))[0]!.id;

// ---------------------------------------------------------------- dates
/** Today in the clinic, as YYYY-MM-DD. */
const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const addDays = (d: string, n: number) => {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const isoDow = (d: string) => ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
const thisMonday = addDays(today, 1 - isoDow(today));
const lastMonday = addDays(thisMonday, -7);
const nextMonday = addDays(thisMonday, 7);
/** The date of weekday (1 = Monday) in the week starting monday. */
const dayOf = (monday: string, weekday: number) => addDays(monday, weekday - 1);

// ---------------------------------------------------------------- owner account
const email = env.DEV_OWNER_EMAIL;
const password = env.DEV_OWNER_PASSWORD;
if (!email || !password) throw new Error('Set DEV_OWNER_EMAIL and DEV_OWNER_PASSWORD in apps/api/.env first.');
const ownerId = await createUser(db, { email, name: 'Dev Owner', role: 'owner', password }, { userId: null, via: 'cli' });
{
  const dev = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await dev.connect();
  const hash = (await dev.query<{ password_hash: string }>(`SELECT password_hash FROM users WHERE lower(email) = lower($1)`, [email])).rows[0]?.password_hash;
  await dev.end();
  if (hash) await q(`UPDATE users SET password_hash = $1 WHERE id = $2 RETURNING id`, [hash, ownerId]);
}

// A made-up second owner, for scripts and tools that take the screenshots. The demo database is local only.
await createUser(db, { email: 'demo@example.test', name: 'Demo Manager', role: 'owner', password: 'demo-clinic-local' }, { userId: null, via: 'cli' });

// ---------------------------------------------------------------- clinic
await q(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Demo Clinic')`, [DEMO_WORKSPACE]);
await q(`INSERT INTO clinic_settings (id, where_they_work, ai_chat, updated_by) VALUES (true, true, true, $1)
         ON CONFLICT (id) DO UPDATE SET where_they_work = true, ai_chat = true`, [ownerId]);

const disc: Record<string, string> = {};
for (const name of ['ABA', 'Speech', 'OT'])
  disc[name] = (await q(`SELECT id FROM disciplines WHERE lower(name) = lower($1) AND deleted_at IS NULL`, [name]))[0]?.id ?? (await one(`INSERT INTO disciplines (name, created_by) VALUES ($1, $2) RETURNING id`, [name, ownerId]));

const SERVICES: [string, string | null, 'client' | 'internal', number][] = [
  ['ABA Direct - Clinic', 'ABA', 'client', 6000],
  ['ABA Direct - In home', 'ABA', 'client', 6500],
  ['ABA Direct - Online', 'ABA', 'client', 6000],
  ['ABA Supervision', 'ABA', 'client', 13000],
  ['Speech Therapy - Clinic', 'Speech', 'client', 16000],
  ['Occupational Therapy - Clinic', 'OT', 'client', 15000],
  ['Assessment - OT', 'OT', 'client', 18000],
  ['Therapy Assistance', null, 'client', 4500],
  ['Social Skills Group', 'ABA', 'client', 4000],
  ['Admin Hours', null, 'internal', 0],
];
const svc: Record<string, string> = {};
const rate: Record<string, number> = {};
for (const [name, d, kind, cents] of SERVICES) {
  svc[name] = await one(`INSERT INTO services (workspace_id, name, kind, discipline_id) VALUES ($1, $2, $3, $4) RETURNING id`, [DEMO_WORKSPACE, name, kind, d ? disc[d] : null]);
  rate[name] = cents;
}

const standard = await one(`INSERT INTO price_groups (workspace_id, name, kind, clockify_project_id, for_new_clients) VALUES ($1, 'Standard', 'template', 'demopgstandard', true) RETURNING id`, [DEMO_WORKSPACE]);
await one(`INSERT INTO price_groups (workspace_id, name, kind) VALUES ($1, 'Custom rates', 'custom') RETURNING id`, [DEMO_WORKSPACE]);
for (const [name, , kind, cents] of SERVICES)
  if (kind === 'client') await q(`INSERT INTO price_group_rates (price_group_id, service_id, rate_cents, currency) VALUES ($1, $2, $3, 'CAD')`, [standard, svc[name], cents]);

// Locations, units, rooms, hours, holidays.
const loc: Record<string, string> = {};
loc['Main Clinic'] = await one(`INSERT INTO locations (name, clockify_value, address, created_by) VALUES ('Main Clinic', 'Main Clinic', '100 Example Road', $1) RETURNING id`, [ownerId]);
loc['West Clinic'] = await one(`INSERT INTO locations (name, clockify_value, address, created_by) VALUES ('West Clinic', 'West Clinic', '25 Sample Avenue', $1) RETURNING id`, [ownerId]);
const ground = await one(`INSERT INTO location_units (location_id, name, created_by) VALUES ($1, 'Ground floor', $2) RETURNING id`, [loc['Main Clinic'], ownerId]);
const ROOMS: [string, string | null, string, number, string[]][] = [
  ['Main Clinic', ground, 'Room 1', 2, ['ABA']],
  ['Main Clinic', ground, 'Room 2', 2, ['ABA']],
  ['Main Clinic', ground, 'Gym', 3, ['OT']],
  ['West Clinic', null, 'Room A', 2, ['ABA']],
  ['West Clinic', null, 'Speech Room', 1, ['Speech']],
];
for (const [l, unit, name, cap, ds] of ROOMS)
  await q(`INSERT INTO rooms (location_id, unit_id, name, clockify_value, capacity, discipline_ids, created_by) VALUES ($1, $2, $3, $3, $4, $5, $6) RETURNING id`, [loc[l], unit, name, cap, ds.map((d) => disc[d]), ownerId]);
for (const l of Object.values(loc)) {
  for (let wd = 1; wd <= 5; wd++) await q(`INSERT INTO location_hours (location_id, weekday, opens, closes) VALUES ($1, $2, '08:30', '19:00') RETURNING location_id AS id`, [l, wd]);
  await q(`INSERT INTO location_hours (location_id, weekday, opens, closes) VALUES ($1, 6, '09:00', '14:00') RETURNING location_id AS id`, [l]);
}
for (const [md, name, start, end] of [
  ['12-24', 'Christmas Eve', '13:00', '24:00'],
  ['12-25', 'Christmas Day', null, null],
  ['12-26', 'Boxing Day', null, null],
  ['01-01', 'New Year’s Day', null, null],
] as const) {
  await q(
    `INSERT INTO clinic_holidays (name, on_date, location_id, repeats_yearly, start_time, end_time, created_by)
     VALUES ($1, $2, NULL, true, $3::time, $4::time, $5) RETURNING id`,
    [name, `${today.slice(0, 4)}-${md}`, start, end, ownerId],
  );
}

// ---------------------------------------------------------------- staff
interface StaffSeed {
  name: string;
  title: string;
  location: string | null;
  services: string[];
  settings: string[];
  hours: [number, number] | null;
  /** Weekday → [start, end, location]. */
  week: Record<number, [string, string, string | null]>;
  status?: ['no_new_clients' | 'not_bookable', string];
  lastDay?: string;
  startedYearsAgo: number;
}
const clinicDays = (from: string, to: string, l: string | null, days = [1, 2, 3, 4, 5]) => Object.fromEntries(days.map((d) => [d, [from, to, l] as [string, string, string | null]]));
const STAFF: StaffSeed[] = [
  { name: 'Alex Rivera', title: 'Behaviour Therapist', location: 'Main Clinic', services: ['ABA Direct - Clinic', 'ABA Direct - In home', 'Therapy Assistance'], settings: ['clinic', 'in_home'], hours: [25, 35], week: clinicDays('09:00', '17:00', 'Main Clinic'), startedYearsAgo: 3 },
  { name: 'Priya Shah', title: 'Clinical Supervisor (BCBA)', location: 'Main Clinic', services: ['ABA Supervision'], settings: ['clinic', 'online'], hours: [20, 30], week: clinicDays('09:00', '17:00', 'Main Clinic', [1, 2, 3, 4]), startedYearsAgo: 6 },
  { name: 'Jordan Lee', title: 'Speech-Language Pathologist', location: 'West Clinic', services: ['Speech Therapy - Clinic'], settings: ['clinic'], hours: [15, 25], week: clinicDays('09:00', '16:00', 'West Clinic'), startedYearsAgo: 2 },
  { name: 'Sam Okafor', title: 'Occupational Therapist', location: 'Main Clinic', services: ['Occupational Therapy - Clinic', 'Assessment - OT'], settings: ['clinic', 'school'], hours: [15, 25], week: clinicDays('10:00', '18:00', 'Main Clinic'), startedYearsAgo: 4 },
  { name: 'Nina Costa', title: 'Behaviour Therapist', location: 'West Clinic', services: ['ABA Direct - Clinic'], settings: ['clinic'], hours: [20, 30], week: clinicDays('12:00', '18:00', 'West Clinic', [1, 2, 3, 4]), status: ['no_new_clients', 'Caseload full until March'], startedYearsAgo: 1 },
  { name: 'Leo Martin', title: 'Behaviour Therapist', location: 'Main Clinic', services: ['ABA Direct - Clinic', 'Therapy Assistance'], settings: ['clinic'], hours: [10, 20], week: clinicDays('12:00', '17:00', 'Main Clinic'), lastDay: addDays(nextMonday, 11), startedYearsAgo: 2 },
  { name: 'Grace Kim', title: 'Behaviour Therapist', location: null, services: ['ABA Direct - In home'], settings: ['in_home'], hours: [10, 20], week: clinicDays('14:00', '19:00', null, [1, 2, 3, 4]), startedYearsAgo: 1 },
  { name: 'Omar Haddad', title: 'Behaviour Therapist', location: null, services: ['ABA Direct - Online', 'ABA Direct - Clinic'], settings: ['online', 'clinic'], hours: [10, 20], week: clinicDays('15:00', '19:00', null, [1, 2, 3, 4]), startedYearsAgo: 5 },
  { name: 'Front Desk', title: 'Office Coordinator', location: 'Main Clinic', services: ['Admin Hours'], settings: ['clinic'], hours: null, week: clinicDays('09:00', '17:00', 'Main Clinic'), startedYearsAgo: 3 },
  // Mornings only, so sick-day cover has one session with someone free and one without.
  { name: 'Tess Nolan', title: 'Behaviour Therapist', location: 'Main Clinic', services: ['ABA Direct - Clinic'], settings: ['clinic'], hours: [10, 20], week: clinicDays('08:30', '13:00', 'Main Clinic'), startedYearsAgo: 1 },
  // Not a person: the shared account group program clients are booked under (Settings: Group program accounts).
  { name: 'Group Programs', title: 'Shared account', location: 'Main Clinic', services: ['Social Skills Group'], settings: ['clinic'], hours: null, week: clinicDays('15:00', '18:00', 'Main Clinic', [1]), startedYearsAgo: 1 },
  // Two more supervisors: one to hand clients to, and one who has left with clients still theirs.
  { name: 'Marcus Bell', title: 'Clinical Supervisor (BCBA)', location: 'Main Clinic', services: ['ABA Supervision'], settings: ['clinic', 'online'], hours: [20, 30], week: clinicDays('09:00', '17:00', 'Main Clinic'), startedYearsAgo: 2 },
  { name: 'Dana Whitfield', title: 'Clinical Supervisor (BCBA)', location: 'Main Clinic', services: ['ABA Supervision'], settings: ['clinic'], hours: [20, 30], week: clinicDays('09:00', '17:00', 'Main Clinic'), lastDay: addDays(today, -4), startedYearsAgo: 4 },
];
const staff: Record<string, { id: string; user: string }> = {};
for (const [i, s] of STAFF.entries()) {
  const user = `demouser${i + 1}`;
  const id = await one(
    `INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at, active, primary_location, job_title, clinic_start_on, career_start_year,
                        last_day, booking_status, status_note, min_week_hours, max_week_hours, work_settings)
     VALUES ($1, $2, $3, now(), true, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
    [DEMO_WORKSPACE, user, s.name, s.location, s.title, addDays(today, -365 * s.startedYearsAgo - 40), Number(today.slice(0, 4)) - s.startedYearsAgo - 2,
     s.lastDay ?? null, s.status?.[0] ?? 'open', s.status?.[1] ?? null, s.hours?.[0] ?? null, s.hours?.[1] ?? null, s.settings],
  );
  staff[s.name] = { id, user };
  for (const name of s.services) await q(`INSERT INTO staff_services (staff_id, service_id, created_by, source) VALUES ($1, $2, $3, 'user') RETURNING staff_id AS id`, [id, svc[name], ownerId]);
  // Priya works on two term schedules: this term, then a shorter week from next month.
  const terms: [string | null, string | null, string | null, StaffSeed['week']][] =
    s.name === 'Priya Shah'
      ? [['This term', null, addDays(nextMonday, 12), s.week], ['Next term', addDays(nextMonday, 13), null, clinicDays('09:00', '15:00', 'Main Clinic', [1, 2, 3])]]
      : [[null, null, null, s.week]];
  for (const [label, from, to, week] of terms) {
    const sched = await one(`INSERT INTO staff_availability_schedules (staff_id, label, starts_on, ends_on, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [id, label, from, to, ownerId]);
    for (const [wd, [a, b, l]] of Object.entries(week))
      await q(`INSERT INTO staff_availability (staff_id, schedule_id, location, weekday, start_time, end_time, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [id, sched, l, Number(wd), a, b, ownerId]);
  }
}

// ---------------------------------------------------------------- clients
const CLIENTS: [string, 'new' | 'active' | 'on_hold' | 'discharged'][] = [
  ['Ava Thompson (AT)', 'active'], ['Ben Carter (BC)', 'active'], ['Chloe Nguyen (CN)', 'active'], ['Daniel Brooks (DB)', 'active'],
  ['Ella Fischer (EF)', 'active'], ['Finn Walsh (FW)', 'active'], ['Hana Ito (HI)', 'active'], ['Isaac Moreau (IM)', 'active'],
  ['Jade Wilson (JW)', 'active'], ['Kai Bennett (KB)', 'active'], ['Lily Chen (LC)', 'active'], ['Mason Reid (MR)', 'active'],
  ['Nora Patel (NP)', 'discharged'], ['Owen Clarke (OC)', 'on_hold'],
  // New client waiting for a schedule (step 11): goals and availability, no sessions yet.
  ['Maya Singh (MS)', 'new'],
  // Jade's brother (client grouping).
  ['Liam Wilson (LW)', 'active'],
];
const client: Record<string, { id: string; project: string; name: string }> = {};
for (const [i, [name, care]] of CLIENTS.entries()) {
  const project = `demoproject${i + 1}`;
  const id = await one(
    `INSERT INTO clients (workspace_id, clockify_project_id, name, price_group_id, rate_match, care_status) VALUES ($1, $2, $3, $4, 'template', $5) RETURNING id`,
    [DEMO_WORKSPACE, project, name, standard, care],
  );
  client[name.slice(-3, -1)] = { id, project, name };
}
const C = (initials: string) => client[initials]!;
// The gender rule (Settings): made-up genders. Nina and Owen are left out, so the settings page has someone
// not set. Jade's sessions with Sam break the rule: the sessions to flag.
for (const [g, names] of [['male', ['Sam Okafor', 'Omar Haddad']], ['female', ['Alex Rivera', 'Priya Shah', 'Jordan Lee', 'Leo Martin', 'Grace Kim', 'Front Desk', 'Tess Nolan']]] as const)
  for (const n of names) await q(`UPDATE staff SET gender = $2 WHERE id = $1 RETURNING id`, [staff[n]!.id, g]);
for (const [g, names] of [['male', ['BC', 'DB', 'FW', 'IM', 'KB', 'MR', 'LW']], ['female', ['AT', 'CN', 'EF', 'HI', 'JW', 'LC', 'NP', 'MS']]] as const)
  for (const c of names) await q(`UPDATE clients SET gender = $2 WHERE id = $1 RETURNING id`, [C(c).id, g]);
// Dates of birth (made up), so ages show. Counted back from this year; the rest have none yet.
for (const [c, years, day] of [['AT', 6, '03-14'], ['BC', 8, '07-02'], ['CN', 5, '11-20'], ['DB', 9, '01-28'], ['EF', 4, '05-09'], ['HI', 7, '09-17'], ['JW', 6, '02-11'], ['LW', 3, '08-30'], ['MS', 2, '10-05']] as const)
  await q(`UPDATE clients SET date_of_birth = $2::date WHERE id = $1 RETURNING id`, [C(c).id, `${Number(thisMonday.slice(0, 4)) - years}-${day}`]);
// Dyads: two who can share a therapist (sick-day cover suggests it), one each whose parents or clinician said no.
// The services come after the migration that allows dyads for these two, so say so here.
await q(`UPDATE services SET dyad_allowed = true WHERE name IN ('ABA Direct - Clinic', 'ABA Direct - In home') RETURNING id`, []);
for (const [c, dyad] of [['HI', 'yes'], ['MR', 'yes'], ['KB', 'no_parents'], ['AT', 'no_clinician']] as const)
  await q(`UPDATE clients SET dyad = $2 WHERE id = $1 RETURNING id`, [C(c).id, dyad]);

// Parents (made up, example addresses). Some clients have two, one has no email, some have none yet.
const PARENTS: [client: string, name: string, relationship: string, email: string | null][] = [
  ['AT', 'Rachel Thompson', 'Mother', 'rachel.thompson@example.com'],
  ['AT', 'David Thompson', 'Father', 'd.thompson@example.org'],
  ['BC', 'Monica Carter', 'Mother', 'monica.carter@example.com'],
  ['CN', 'Linh Nguyen', 'Mother', 'linh.nguyen@example.com'],
  ['DB', 'Peter Brooks', 'Father', null],
  ['EF', 'Anna Fischer', 'Mother', 'anna.fischer@example.org'],
  ['EF', 'Jonas Fischer', 'Father', 'jonas.fischer@example.org'],
  ['FW', 'Siobhan Walsh', 'Guardian', 'siobhan.walsh@example.com'],
  ['HI', 'Yuki Ito', 'Mother', 'yuki.ito@example.com'],
  ['JW', 'Marcus Wilson', 'Father', 'marcus.wilson@example.org'],
  ['KB', 'Dana Bennett', 'Mother', 'dana.bennett@example.com'],
  ['LC', 'Mei Chen', 'Mother', 'mei.chen@example.com'],
];
for (const [i, [c, name, relationship, email]] of PARENTS.entries())
  await q(`INSERT INTO client_contacts (client_id, name, relationship, email, phone, created_by, updated_by, created_at) VALUES ($1, $2, $3, $4, $5, $6, $6, now() - make_interval(mins => $7)) RETURNING id`,
    [C(c).id, name, relationship, email, `(555) 010-${String(i + 101).padStart(4, '0')}`, ownerId, PARENTS.length - i]);

// ---------------------------------------------------------------- standing sessions (the agreed weekly plan)
type Standing = [client: string, service: string, staff: string, days: number[], start: string, minutes: number, location: string | null, room: string | null, everyTwoWeeks?: 'this' | 'next'];
/** Every 2 weeks: a Monday of a week it's on. */
const anchorOf = (r: Standing) => (r[8] ? (r[8] === 'this' ? thisMonday : nextMonday) : null);
const isOn = (r: Standing, monday: string) => !r[8] || isOnWeek({ everyWeeks: 2, anchorWeek: anchorOf(r) }, monday);
const STANDING: Standing[] = [
  ['AT', 'ABA Direct - Clinic', 'Alex Rivera', [1, 3, 5], '09:00', 180, 'Main Clinic', 'Room 1'],
  ['BC', 'ABA Direct - Clinic', 'Alex Rivera', [2, 4], '09:00', 180, 'Main Clinic', 'Room 1'],
  ['BC', 'Speech Therapy - Clinic', 'Jordan Lee', [1], '15:00', 60, 'West Clinic', 'Speech Room'],
  ['CN', 'ABA Direct - Clinic', 'Nina Costa', [1, 3], '13:00', 180, 'West Clinic', 'Room A'],
  ['DB', 'Occupational Therapy - Clinic', 'Sam Okafor', [2, 4], '16:00', 60, 'Main Clinic', 'Gym'],
  ['EF', 'ABA Direct - In home', 'Grace Kim', [1, 2, 4], '15:00', 120, null, null],
  // One goal for all their ABA, split between home and the clinic.
  ['EF', 'ABA Direct - Clinic', 'Tess Nolan', [5], '13:00', 120, 'Main Clinic', 'Room 1'],
  ['FW', 'Speech Therapy - Clinic', 'Jordan Lee', [2, 4], '10:00', 60, 'West Clinic', 'Speech Room'],
  ['HI', 'ABA Direct - Clinic', 'Leo Martin', [1, 2, 3, 4, 5], '13:00', 120, 'Main Clinic', 'Room 2'],
  ['IM', 'ABA Direct - Online', 'Omar Haddad', [1, 3], '16:00', 60, null, null],
  ['JW', 'Occupational Therapy - Clinic', 'Sam Okafor', [1, 3], '10:00', 60, 'Main Clinic', 'Gym'],
  ['JW', 'Speech Therapy - Clinic', 'Jordan Lee', [5], '11:00', 60, 'West Clinic', 'Speech Room'],
  ['KB', 'ABA Direct - Clinic', 'Nina Costa', [2, 4], '13:00', 180, 'West Clinic', 'Room A'],
  // On Mondays Liam has ABA while his sister Jade has OT: same pick-up. On Thursdays she isn't there.
  ['LW', 'ABA Direct - Clinic', 'Tess Nolan', [1], '10:00', 60, 'Main Clinic', 'Room 1'],
  ['LW', 'Occupational Therapy - Clinic', 'Sam Okafor', [4], '11:00', 60, 'Main Clinic', 'Gym'],
  ['MR', 'ABA Direct - Clinic', 'Alex Rivera', [1, 3], '13:00', 120, 'Main Clinic', 'Room 1'],
  // Fridays Mason shares Leo with Hana: a dyad.
  ['MR', 'ABA Direct - Clinic', 'Leo Martin', [5], '13:00', 120, 'Main Clinic', 'Room 2'],
  // Every 2 weeks, on opposite weeks: Jordan has one hour on Wednesdays for the two of them.
  ['DB', 'Speech Therapy - Clinic', 'Jordan Lee', [3], '14:00', 60, 'West Clinic', 'Speech Room', 'next'],
  ['EF', 'Speech Therapy - Clinic', 'Jordan Lee', [3], '14:00', 60, 'West Clinic', 'Speech Room', 'this'],
  // Mondays: three clients at once in the social skills group, under the shared account.
  ['AT', 'Social Skills Group', 'Group Programs', [1], '16:00', 90, 'Main Clinic', 'Room 2'],
  ['KB', 'Social Skills Group', 'Group Programs', [1], '16:00', 90, 'Main Clinic', 'Room 2'],
  ['MR', 'Social Skills Group', 'Group Programs', [1], '16:00', 90, 'Main Clinic', 'Room 2'],
];
const clientServices = new Set<string>();
const addClientService = async (c: string, s: string) => {
  if (clientServices.has(`${c}|${s}`)) return;
  clientServices.add(`${c}|${s}`);
  await q(`INSERT INTO client_services (client_id, service_id, created_by, source) VALUES ($1, $2, $3, 'user') RETURNING client_id AS id`, [C(c).id, svc[s], ownerId]);
};
await q(`UPDATE clinic_settings SET group_staff_ids = ARRAY[$1::uuid] WHERE id RETURNING id::text AS id`, [staff['Group Programs']!.id]);
const startsOn = addDays(lastMonday, -56);
for (const row of STANDING) {
  const [c, s, st, days, start, minutes, l, room] = row;
  await addClientService(c, s);
  for (const wd of days)
    await q(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, room, starts_on, created_by, updated_by, every_weeks, anchor_week)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11, $12) RETURNING id`, [C(c).id, svc[s], staff[st]!.id, wd, start, minutes, l, room, startsOn, ownerId, row[8] ? 2 : 1, anchorOf(row)]);
}
await addClientService('LC', 'Assessment - OT');
await addClientService('NP', 'ABA Direct - Clinic');
await addClientService('OC', 'Speech Therapy - Clinic');

// Therapist assistant: Ben Carter needs an assistant for Speech Therapy (standing session has no
// assistant yet, and this week's booked Speech session is missing its assistant).
await addClientService('BC', 'Therapy Assistance');
for (const s of ['ABA Direct - Clinic', 'Speech Therapy - Clinic', 'Therapy Assistance']) {
  await q(`INSERT INTO client_rates (client_id, service_id, rate_cents, currency) VALUES ($1, $2, $3, 'CAD') RETURNING client_id AS id`, [C('BC').id, svc[s], rate[s]]);
}
await q(
  `INSERT INTO client_assistant_services (client_id, service_id, created_by, created_at)
   VALUES ($1, $2, $3, ($4::date)::timestamp AT TIME ZONE $5) RETURNING id`,
  [C('BC').id, svc['Speech Therapy - Clinic'], ownerId, thisMonday, TZ],
);
await q(
  `INSERT INTO client_preferred_assistants (client_id, staff_id, note, created_by)
   VALUES ($1, $2, 'Knows Ben well from ABA', $3) RETURNING id`,
  [C('BC').id, staff['Alex Rivera']!.id, ownerId],
);

// Weekly goals (the agreed schedule), each for the service's discipline.
const goalFor = (service: string) => disc[SERVICES.find(([name]) => name === service)![1]!];
const GOALS: [string, string, 'hours' | 'sessions', number, number | null][] = [
  ['AT', 'ABA Direct - Clinic', 'hours', 9, 180],
  ['BC', 'ABA Direct - Clinic', 'hours', 6, 180], ['BC', 'Speech Therapy - Clinic', 'sessions', 1, 60],
  ['CN', 'ABA Direct - Clinic', 'hours', 9, 180], ['DB', 'Occupational Therapy - Clinic', 'sessions', 2, 60],
  ['EF', 'ABA Direct - In home', 'hours', 8, 120], ['FW', 'Speech Therapy - Clinic', 'sessions', 2, 60],
  ['HI', 'ABA Direct - Clinic', 'hours', 10, 120], ['JW', 'Occupational Therapy - Clinic', 'sessions', 2, 60],
  ['KB', 'ABA Direct - Clinic', 'hours', 6, 180], ['MR', 'ABA Direct - Clinic', 'hours', 6, 120],
];
for (const [c, s, unit, amount, mins] of GOALS)
  await q(`INSERT INTO client_goals (client_id, discipline_id, unit, amount, session_minutes, starts_on, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id`, [C(c).id, goalFor(s), unit, amount, mins, startsOn, ownerId]);

// The new client: what the family agreed and when they can come (step 11a). No sessions yet.
await addClientService('MS', 'ABA Direct - Clinic');
await addClientService('MS', 'Speech Therapy - Clinic');
await q(`INSERT INTO client_goals (client_id, discipline_id, unit, amount, session_minutes, starts_on, created_by, updated_by) VALUES ($1, $2, 'hours', 6, 120, $3, $4, $4) RETURNING id`, [C('MS').id, disc['ABA'], lastMonday, ownerId]);
await q(`INSERT INTO client_goals (client_id, discipline_id, unit, amount, session_minutes, starts_on, created_by, updated_by) VALUES ($1, $2, 'sessions', 1, 60, $3, $4, $4) RETURNING id`, [C('MS').id, disc['Speech'], lastMonday, ownerId]);
// One session every 2 weeks.
for (const c of ['DB', 'EF'])
  await q(`INSERT INTO client_goals (client_id, discipline_id, unit, amount, every_weeks, session_minutes, starts_on, created_by, updated_by) VALUES ($1, $2, 'sessions', 1, 2, 60, $3, $4, $4) RETURNING id`, [C(c).id, disc['Speech'], startsOn, ownerId]);
for (const [wd, from, to] of [[1, '15:00', '19:00'], [2, '15:00', '19:00'], [3, '15:00', '19:00'], [5, '14:00', '18:00']] as const)
  await q(`INSERT INTO client_availability (client_id, weekday, start_time, end_time, setting, created_by, updated_by) VALUES ($1, $2, $3, $4, 'clinic', $5, $5) RETURNING id`, [C('MS').id, wd, from, to, ownerId]);
await q(`INSERT INTO client_service_staff (client_id, service_id, staff_id, note, created_by) VALUES ($1, $2, $3, 'Family met him at the intake', $4) RETURNING id`, [C('MS').id, svc['ABA Direct - Clinic'], staff['Leo Martin']!.id, ownerId]);
// Another new client, waiting for a schedule (Schedule Proposals: Needs a schedule).
await addClientService('LC', 'Occupational Therapy - Clinic');
await q(`INSERT INTO client_goals (client_id, discipline_id, unit, amount, session_minutes, starts_on, created_by, updated_by) VALUES ($1, $2, 'sessions', 2, 60, $3, $4, $4) RETURNING id`, [C('LC').id, disc['OT'], lastMonday, ownerId]);

// ---------------------------------------------------------------- sessions (what Clockify would hold)
let entryNo = 0;
async function entry(c: string | null, service: string, st: string, date: string, start: string, minutes: number, l: string | null, room: string | null, opts: { billable?: boolean; status?: string | null; type?: 'Standing' | 'One-time' | 'Coverage'; covers?: string; /** Its free emergency cancellation switch is on. */ free?: boolean } = {}) {
  entryNo++;
  const s = staff[st]!;
  const cl = c ? C(c) : null;
  const clockifyId = `demoentry${String(entryNo).padStart(5, '0')}`;
  const billable = opts.billable ?? service !== 'Admin Hours';
  const status = opts.status === undefined ? 'Completed' : opts.status;
  const rows = await q<{ id: string; s: Date; e: Date }>(
    `SELECT gen_random_uuid() AS id, ($1::date + $2::time) AT TIME ZONE $4 AS s, ($1::date + $2::time + make_interval(mins => $3)) AT TIME ZONE $4 AS e`,
    [date, start, minutes, TZ],
  );
  const { s: startAt, e: endAt } = rows[0]!;
  const projectId = cl?.project ?? 'demoprojectinternal';
  const projectName = cl?.name ?? 'Internal';
  const taskId = `demotask${svc[service]!.replaceAll('-', '')}`;
  const raw = {
    _id: clockifyId, userId: s.user, userName: st, projectId, projectName, taskId, taskName: service, billable, description: '',
    timeInterval: { start: startAt.toISOString(), end: endAt.toISOString(), duration: minutes * 60 },
    rate: billable ? rate[service] : 0, amount: billable ? Math.round((rate[service]! * minutes) / 60) : 0, currency: 'CAD',
    customFields: [
      { customFieldId: 'demo-location-field', value: l },
      { customFieldId: 'demo-room-field', value: room },
      ...(status ? [{ customFieldId: 'demo-status-field', value: status }] : []),
      ...(opts.type ? [{ customFieldId: 'demo-type-field', value: opts.type }] : []),
      ...(opts.free ? [{ customFieldId: 'demo-free-field', value: true }] : []),
    ],
  };
  await q(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_user_id, user_name, clockify_project_id, project_name, clockify_task_id, task_name,
       start_at, end_at, duration_seconds, billable, rate_cents, amount_cents, currency, location, room, session_status, raw, source_hash, session_type, free_cancellation)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'CAD', $15, $16, $17, $18, 'demo', $19, $20) RETURNING id`,
    [DEMO_WORKSPACE, clockifyId, s.user, st, projectId, projectName, taskId, service, startAt, endAt, minutes * 60, billable, raw.rate, raw.amount, l, room, status, raw, opts.type ?? null, opts.free ?? false],
  );
  if (opts.covers) await q(`INSERT INTO session_coverage (entry_id, covered_staff_id, created_by) SELECT id, $2, $3 FROM clockify_time_entries WHERE clockify_id = $1 RETURNING entry_id AS id`, [clockifyId, staff[opts.covers]!.id, ownerId]);
  return clockifyId;
}
// Last week and this week follow the standing plan, with a few real-life changes.
for (const monday of [lastMonday, thisMonday]) {
  for (const [c, s, st, days, start, minutes, l, room] of STANDING.filter((r) => isOn(r, monday)))
    for (const wd of days) {
      const date = dayOf(monday, wd);
      if (monday === thisMonday && c === 'KB' && wd === 4) {
        await entry(c, s, st, date, start, minutes, l, room, { status: 'Cancellation - More than 24hr Notice (Non-Billable)', billable: false, type: 'Standing' });
        continue;
      }
      if (monday === lastMonday && c === 'DB' && wd === 2) {
        await entry(c, s, st, date, start, minutes, l, room, { status: 'No Show', type: 'Standing' });
        continue;
      }
      // Alex was off last Thursday: Tess had Ben.
      if (monday === lastMonday && c === 'BC' && s === 'ABA Direct - Clinic' && wd === 4) {
        await entry(c, s, 'Tess Nolan', date, start, minutes, l, room, { type: 'Coverage', covers: 'Alex Rivera' });
        continue;
      }
      await entry(c, s, st, date, start, minutes, l, room, { type: 'Standing' });
    }
  for (let wd = 1; wd <= 5; wd++) await entry(null, 'Admin Hours', 'Front Desk', dayOf(monday, wd), '09:00', 480, 'Main Clinic', null);
}
// Supervision is recorded with a timer as it happens, never booked: some of it since the 1st, for the count on the profile.
for (const [c, start, minutes] of [['AT', '08:00', 90], ['BC', '10:00', 60], ['EF', '11:00', 45], ['HI', '13:00', 120]] as const) {
  await addClientService(c, 'ABA Supervision');
  await entry(c, 'ABA Supervision', 'Priya Shah', `${today.slice(0, 8)}01`, start, minutes, 'Main Clinic', null);
}
// A one-off assessment this week (still to be confirmed), and older sessions for a client who has since stopped.
await entry('LC', 'Assessment - OT', 'Sam Okafor', dayOf(thisMonday, 5), '14:00', 90, 'Main Clinic', 'Gym', { status: 'To Be Confirmed', type: 'One-time' });
// Tess has covered for Ava before; the family asks for her first.
await entry('AT', 'ABA Direct - Clinic', 'Tess Nolan', dayOf(addDays(lastMonday, -7), 5), '09:00', 180, 'Main Clinic', 'Room 1', { type: 'Coverage', covers: 'Alex Rivera' });
// Lily comes to Tess most weeks, and nobody has made it a standing session.
await addClientService('LC', 'ABA Direct - Clinic');
for (const n of [-14, -7, 0]) await entry('LC', 'ABA Direct - Clinic', 'Tess Nolan', dayOf(addDays(lastMonday, n + 7), 1), '11:15', 60, 'Main Clinic', 'Room 1');
// Flags: Ava's family hears before a change, and only Alex or Tess may see her for ABA.
await q(`UPDATE clients SET notice_before_change = true WHERE id = $1 RETURNING id`, [C('AT').id]);
for (const [who, note] of [['Alex Rivera', null], ['Tess Nolan', 'Settles quickly with her']] as const)
  await q(`INSERT INTO client_service_staff (client_id, service_id, staff_id, keep, note, created_by) VALUES ($1, $2, $3, true, $4, $5) RETURNING id`, [C('AT').id, svc['ABA Direct - Clinic'], staff[who]!.id, note, ownerId]);
// Jade has a different therapist for each service: Sam is kept for OT, and Jordan is preferred for speech.
for (const [service, who, keep, note] of [['Occupational Therapy - Clinic', 'Sam Okafor', true, null], ['Speech Therapy - Clinic', 'Jordan Lee', false, 'Settles well with her']] as const)
  await q(`INSERT INTO client_service_staff (client_id, service_id, staff_id, keep, note, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [C('JW').id, svc[service], staff[who]!.id, keep, note, ownerId]);
// Each client's ABA Supervision has one supervisor, and only they do it. Dana has left: Kai and Mason need someone new.
await addClientService('KB', 'ABA Supervision');
await addClientService('MR', 'ABA Supervision');
for (const [c, who] of [['AT', 'Priya Shah'], ['HI', 'Priya Shah'], ['KB', 'Dana Whitfield'], ['MR', 'Dana Whitfield']] as const)
  await q(`INSERT INTO client_service_staff (client_id, service_id, staff_id, keep, created_by) VALUES ($1, $2, $3, true, $4) RETURNING id`, [C(c).id, svc['ABA Supervision'], staff[who]!.id, ownerId]);
await q(`UPDATE staff SET active = false, last_day_done = last_day WHERE id = $1 RETURNING id`, [staff['Dana Whitfield']!.id]);
// Grouping: Jade and Liam are siblings; Jade's OT and speech belong on one day.
await q(`UPDATE clients SET sibling_group = gen_random_uuid() WHERE id = $1 RETURNING id`, [C('JW').id]);
await q(`UPDATE clients SET sibling_group = (SELECT sibling_group FROM clients WHERE id = $2) WHERE id = $1 RETURNING id`, [C('LW').id, C('JW').id]);
await q(`UPDATE clients SET session_days = 'split' WHERE id = $1 RETURNING id`, [C('JW').id]);
for (let w = 6; w <= 9; w++) await entry('NP', 'ABA Direct - Clinic', 'Leo Martin', dayOf(addDays(lastMonday, -7 * w), 2), '13:00', 120, 'Main Clinic', 'Room 2');
for (let w = 2; w <= 5; w++) await entry('OC', 'Speech Therapy - Clinic', 'Jordan Lee', dayOf(addDays(lastMonday, -7 * w), 3), '14:00', 60, 'West Clinic', 'Speech Room');
// A year of cancellations, for the Cancellations page. One digit per month, oldest first, up to this one:
// 0 a session that went ahead, 1 their free emergency cancellation, 2 that and a late one charged,
// 3 that, a late one and a no-show. n: cancelled with notice. t: the therapist cancelled.
const A_YEAR: Record<string, string> = {
  AT: '0010n0100010', BC: '01201t110211', CN: '00010000t101', DB: '100n00010000', EF: '110201101132', FW: '0000n0000000',
  HI: '01001t000100', IM: '001001n01001', JW: '10011001n010', KB: '0t00000100n0', LW: '000200000100', MR: '1010012t1102',
};
const monthBack = (n: number) => {
  const m = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1 - n;
  return `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`;
};
for (const [i, [c, year]] of Object.entries(A_YEAR).entries()) {
  const [, s, st, , , , l, room] = STANDING.find((r) => r[0] === c)!;
  for (const [at, what] of [...year].entries()) {
    const month = monthBack(11 - at);
    // Evenings on a weekday, so nothing else is booked then; nothing still to come.
    const add = async (day: number, opts: Parameters<typeof entry>[8]) => {
      let date = `${month}-${String(day).padStart(2, '0')}`;
      while (isoDow(date) > 5) date = addDays(date, 1);
      return date < today ? entry(c, s, st, date, '18:00', 60, l, room, opts) : null;
    };
    const day = 2 + ((i * 5 + at * 3) % 11);
    await add(day + 12, {});
    if (what === 'n') await add(day, { status: 'Cancellation - More than 24hr Notice (Non-Billable)', billable: false });
    if (what === 't') {
      const id = await add(day, { status: 'Therapist Cancellation', billable: false });
      if (id) await q(`INSERT INTO session_time_off_decisions (entry_id, action, decided_by) SELECT id, $2, $3 FROM clockify_time_entries WHERE clockify_id = $1 RETURNING entry_id AS id`, [id, i % 2 ? 'declined' : 'clinic_cancelled', ownerId]);
    }
    if (Number(what) >= 1) await add(day, { status: 'Cancellation - Less than 24hr Notice (Billable)', billable: false, free: true });
    if (Number(what) >= 2) await add(day + 4, { status: 'Cancellation - Less than 24hr Notice (Billable)' });
    if (Number(what) >= 3) await add(day + 8, { status: 'No Show' });
  }
}
// Nina cancelled one this week, and nobody has decided about it yet.
await entry('CN', 'ABA Direct - Clinic', 'Nina Costa', addDays(today, -1), '17:00', 60, 'West Clinic', 'Room A', { status: 'Therapist Cancellation', billable: false });
await q(`UPDATE client_services cs SET session_count = x.n, last_session_at = x.last
           FROM (SELECT c.id AS client_id, s.id AS service_id, count(*)::int AS n, max(e.start_at) AS last
                   FROM clockify_time_entries e JOIN clients c ON c.clockify_project_id = e.clockify_project_id JOIN services s ON s.name = e.task_name
                  GROUP BY 1, 2) x
          WHERE cs.client_id = x.client_id AND cs.service_id = x.service_id RETURNING cs.client_id AS id`);
await q(`UPDATE staff_services ss SET session_count = x.n, last_session_at = x.last
           FROM (SELECT st.id AS staff_id, s.id AS service_id, count(*)::int AS n, max(e.start_at) AS last
                   FROM clockify_time_entries e JOIN staff st ON st.clockify_user_id = e.clockify_user_id JOIN services s ON s.name = e.task_name
                  GROUP BY 1, 2) x
          WHERE ss.staff_id = x.staff_id AND ss.service_id = x.service_id RETURNING ss.staff_id AS id`);

// ---------------------------------------------------------------- time off
const timeOff = async (st: string, kind: string, from: string, to: string, status: 'approved' | 'pending', note: string | null, hours?: [string, string]) => {
  const id = await one(
    `INSERT INTO staff_time_off (staff_id, kind, starts_on, ends_on, note, status, created_by, decided_by, decided_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [staff[st]!.id, kind, from, to, note, status, ownerId, status === 'approved' ? ownerId : null, status === 'approved' ? new Date() : null],
  );
  if (hours) await q(`INSERT INTO staff_time_off_hours (time_off_id, start_time, end_time) VALUES ($1, $2, $3) RETURNING id`, [id, hours[0], hours[1]]);
};
await timeOff('Alex Rivera', 'vacation', dayOf(nextMonday, 3), dayOf(nextMonday, 5), 'approved', 'Family trip');
await timeOff('Priya Shah', 'training', dayOf(thisMonday, 4), dayOf(thisMonday, 4), 'approved', 'Workshop', ['13:00', '17:00']);
await timeOff('Jordan Lee', 'personal', dayOf(nextMonday, 5), dayOf(nextMonday, 5), 'pending', null);
await timeOff('Sam Okafor', 'sick', dayOf(nextMonday, 2), dayOf(nextMonday, 2), 'pending', 'Appointment in the morning', ['09:00', '12:00']);
// Grace is off the week after next: Omar already has Ella's Tuesday, and Thursday still needs someone.
const graceWeek = addDays(nextMonday, 7);
await timeOff('Grace Kim', 'vacation', dayOf(graceWeek, 2), dayOf(graceWeek, 4), 'approved', null);
await entry('EF', 'ABA Direct - In home', 'Omar Haddad', dayOf(graceWeek, 2), '15:00', 120, null, null, { status: 'Scheduled', type: 'Coverage', covers: 'Grace Kim' });
await entry('EF', 'ABA Direct - In home', 'Grace Kim', dayOf(graceWeek, 4), '15:00', 120, null, null, { status: 'Scheduled', type: 'Standing' });
// Alex is off that Monday too, and it's mostly sorted out: one session still needs a decision.
const alexOff = dayOf(graceWeek, 1);
await timeOff('Alex Rivera', 'personal', alexOff, alexOff, 'approved', null);
const offStatus = { status: 'Therapist time off', billable: false, type: 'Standing' } as const;
const abaClinic = 'ABA Direct - Clinic';
const mainRoom = ['Main Clinic', 'Room 1'] as const;
const decided = async (original: string, action: 'cover' | 'move' | 'declined', replacement: string | null) =>
  q(
    `INSERT INTO session_time_off_decisions (entry_id, action, replacement_id, decided_by)
     SELECT o.id, $2, r.id, $4 FROM clockify_time_entries o LEFT JOIN clockify_time_entries r ON r.clockify_id = $3 WHERE o.clockify_id = $1 RETURNING entry_id AS id`,
    [original, action, replacement, ownerId],
  );
await entry('CN', abaClinic, 'Alex Rivera', alexOff, '13:00', 120, ...mainRoom, offStatus);
await decided(
  await entry('BC', abaClinic, 'Alex Rivera', alexOff, '11:15', 60, ...mainRoom, offStatus),
  'cover',
  await entry('BC', abaClinic, 'Tess Nolan', alexOff, '11:15', 60, ...mainRoom, { type: 'Coverage', covers: 'Alex Rivera' }),
);
await decided(
  await entry('KB', abaClinic, 'Alex Rivera', alexOff, '09:00', 120, ...mainRoom, offStatus),
  'cover',
  await entry('KB', abaClinic, 'Leo Martin', dayOf(graceWeek, 3), '10:00', 120, 'Main Clinic', 'Room 2', { type: 'Coverage', covers: 'Alex Rivera' }),
);
await decided(await entry('MR', abaClinic, 'Alex Rivera', alexOff, '15:15', 60, ...mainRoom, offStatus), 'declined', null);
await decided(
  await entry('HI', abaClinic, 'Alex Rivera', alexOff, '16:30', 60, ...mainRoom, offStatus),
  'move',
  await entry('HI', abaClinic, 'Alex Rivera', dayOf(graceWeek, 5), '15:00', 60, ...mainRoom, { type: 'One-time' }),
);
// Jordan asked for that Thursday, and two sessions are booked then: approving asks what to do with them.
await timeOff('Jordan Lee', 'vacation', dayOf(graceWeek, 4), dayOf(graceWeek, 4), 'pending', null);
await entry('FW', 'Speech Therapy - Clinic', 'Jordan Lee', dayOf(graceWeek, 4), '14:00', 60, 'West Clinic', 'Speech Room', { type: 'Standing' });
await entry('BC', 'Speech Therapy - Clinic', 'Jordan Lee', dayOf(graceWeek, 4), '15:15', 60, 'West Clinic', 'Speech Room', { type: 'Standing' });
// A sick call today, for "Also off" on sick-day cover.
await timeOff('Jordan Lee', 'sick', today, today, 'approved', null);
await q(`INSERT INTO client_time_off (client_id, starts_on, ends_on, reason, note, created_by, updated_by) VALUES ($1, $2, $3, 'vacation', 'Family holiday', $4, $4) RETURNING id`,
  [C('FW').id, dayOf(nextMonday, 2), dayOf(nextMonday, 4), ownerId]);

// A client who has left: calendars mark their days after the last one.
await q(`UPDATE clients SET last_day = $2 WHERE id = $1 RETURNING id`, [C('NP').id, dayOf(thisMonday, 3)]);

// ---------------------------------------------------------------- avoid list
await q(`INSERT INTO staff_client_exclusions (staff_id, client_id, reason, note, created_by, updated_by) VALUES ($1, $2, 'family_request', $3, $4, $4) RETURNING id`,
  [staff['Omar Haddad']!.id, C('CN').id, 'Family asked for a different therapist (email to the front desk, early in the month).', ownerId]);

// ---------------------------------------------------------------- next week's draft, from the standing plan
const week = await one(`INSERT INTO schedule_weeks (week_start, status, source, created_by, updated_by) VALUES ($1, 'draft', 'standing', $2, $2) RETURNING id`, [nextMonday, ownerId]);
const standingRows = await q<{ id: string; client_id: string; service_id: string; staff_id: string; weekday: number; start_time: string; minutes: number; location: string | null; room: string | null }>(
  `SELECT id, client_id, service_id, staff_id, weekday, start_time::text, minutes, location, room FROM standing_sessions WHERE deleted_at IS NULL AND (every_weeks = 1 OR ((anchor_week - $1::date) / 7) % 2 = 0)`,
  [nextMonday],
);
const away = new Set([2, 3, 4].map((wd) => `${C('FW').id}|${dayOf(nextMonday, wd)}`));
for (const r of standingRows) {
  const date = dayOf(nextMonday, r.weekday);
  if (away.has(`${r.client_id}|${date}`)) continue;
  await q(`INSERT INTO draft_sessions (week_id, standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11) RETURNING id`,
    [week, r.id, r.client_id, r.service_id, r.staff_id, date, r.start_time, r.minutes, r.location, r.room, ownerId]);
}

// ---------------------------------------------------------------- notice rule and new hours (step 9)
// Priya's current term is locked; Omar sent new hours for later in the month, which clash with
// sessions already booked then. The demo sign-in is linked to Omar, so My hours has something.
await q(`UPDATE staff_availability_schedules SET locked_until = ends_on WHERE label = 'This term' RETURNING id`);
await q(`UPDATE staff SET user_id = $1 WHERE id = $2 RETURNING id`, [ownerId, staff['Omar Haddad']!.id]);
const omarFrom = addDays(nextMonday, 14);
// Booked in one go before weekly bookings made standing sessions: an old series, which "Add to standing sessions" turns into one.
const imSeries = String(await one(`SELECT gen_random_uuid() AS id`));
for (let w = 2; w <= 5; w++)
  for (const wd of [1, 3]) {
    const clockifyId = await entry('IM', 'ABA Direct - Online', 'Omar Haddad', dayOf(addDays(nextMonday, 7 * (w - 1)), wd), '16:00', 60, null, null);
    await q(`INSERT INTO booked_series_entries (workspace_id, clockify_entry_id, series_id, created_by) VALUES ($1, $2, $3, $4) RETURNING series_id`, [DEMO_WORKSPACE, clockifyId, imSeries, ownerId]);
  }
const omarReq = await one(
  `INSERT INTO staff_availability_schedules (staff_id, label, starts_on, status, note, created_by, created_at)
   VALUES ($1, 'Winter term', $2, 'pending', 'Evening classes start in January, so I can only work later.', $3, now() - interval '2 days') RETURNING id`,
  [staff['Omar Haddad']!.id, omarFrom, ownerId],
);
for (const wd of [1, 2, 3, 4])
  await q(`INSERT INTO staff_availability (staff_id, schedule_id, location, weekday, start_time, end_time, created_by) VALUES ($1, $2, NULL, $3, '17:00', '20:00', $4) RETURNING id`, [staff['Omar Haddad']!.id, omarReq, wd, ownerId]);

// ---------------------------------------------------------------- programs & events
svc['Holiday Camp'] = await one(`INSERT INTO services (workspace_id, name, kind, discipline_id) VALUES ($1, 'Holiday Camp', 'client', NULL) RETURNING id`, [DEMO_WORKSPACE]);
await q(`INSERT INTO price_group_rates (price_group_id, service_id, rate_cents, currency) VALUES ($1, $2, 0, 'CAD')`, [standard, svc['Holiday Camp']]);
const demoCampId = await one(
  `INSERT INTO clients (workspace_id, clockify_project_id, name, price_group_id, rate_match, care_status) VALUES ($1, 'demoprojectcamp', 'Demo Camp', $2, 'template', 'active') RETURNING id`,
  [DEMO_WORKSPACE, standard],
);
await q(`INSERT INTO client_services (client_id, service_id, created_by, source) VALUES ($1, $2, $3, 'user') RETURNING client_id AS id`, [demoCampId, svc['Holiday Camp'], ownerId]);

const holidayCampId = await one(
  `INSERT INTO programs (name, client_id, service_id, location, room, created_by, updated_by)
   VALUES ('Holiday Camp', $1, $2, 'Main Clinic', 'Gym', $3, $3) RETURNING id`,
  [demoCampId, svc['Holiday Camp'], ownerId],
);
const campPrepaid = ['AT', 'BC', 'DB', 'EF', 'FW'] as const;
const campSession = ['HI', 'MR'] as const;
const campUnchosen = ['KB'] as const;
const campClientId: Record<string, string> = {};
for (const [list, billing] of [[campPrepaid, 'prepaid'], [campSession, 'session'], [campUnchosen, null]] as const) {
  for (const c of list) {
    campClientId[c] = await one(
      `INSERT INTO program_clients (program_id, client_id, billing, created_by, updated_by) VALUES ($1, $2, $3, $4, $4) RETURNING id`,
      [holidayCampId, C(c).id, billing, ownerId],
    );
  }
}
for (const wd of [1, 2, 3, 4]) {
  const dayId = await one(
    `INSERT INTO program_days (program_id, on_date, start_time, minutes, label, created_by, updated_by)
     VALUES ($1, $2, '13:00', 180, $3, $4, $4) RETURNING id`,
    [holidayCampId, dayOf(nextMonday, wd), wd === 4 ? 'Holiday event' : null, ownerId],
  );
  for (const st of ['Alex Rivera', 'Leo Martin']) {
    await q(`INSERT INTO program_day_staff (day_id, staff_id, created_by, updated_by) VALUES ($1, $2, $3, $3) RETURNING id`, [dayId, staff[st]!.id, ownerId]);
  }
  for (const c of campPrepaid) {
    await q(`INSERT INTO program_day_clients (day_id, program_client_id, created_by, updated_by) VALUES ($1, $2, $3, $3) RETURNING id`, [dayId, campClientId[c], ownerId]);
  }
  if (wd === 4) {
    for (const c of campSession) {
      await q(
        `INSERT INTO program_day_clients (day_id, program_client_id, staff_id, service_id, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $5) RETURNING id`,
        [dayId, campClientId[c], staff['Leo Martin']!.id, svc['ABA Direct - Clinic'], ownerId],
      );
    }
    for (const c of campUnchosen) {
      await q(`INSERT INTO program_day_clients (day_id, program_client_id, created_by, updated_by) VALUES ($1, $2, $3, $3) RETURNING id`, [dayId, campClientId[c], ownerId]);
    }
  }
}

// A group that repeats every week: Mondays, led by Sam, with the same clients. Not booked yet.
svc['Group Program'] = await one(`INSERT INTO services (workspace_id, name, kind, discipline_id) VALUES ($1, 'Group Program', 'client', NULL) RETURNING id`, [DEMO_WORKSPACE]);
await q(`INSERT INTO price_group_rates (price_group_id, service_id, rate_cents, currency) VALUES ($1, $2, 0, 'CAD')`, [standard, svc['Group Program']]);
const demoGroupsId = await one(
  `INSERT INTO clients (workspace_id, clockify_project_id, name, price_group_id, rate_match, care_status) VALUES ($1, 'demoprojectgroups', 'Demo Groups', $2, 'template', 'active') RETURNING id`,
  [DEMO_WORKSPACE, standard],
);
await q(`INSERT INTO client_services (client_id, service_id, created_by, source) VALUES ($1, $2, $3, 'user') RETURNING client_id AS id`, [demoGroupsId, svc['Group Program'], ownerId]);
const groupStart = addDays(thisMonday, -21);
const skillsId = await one(
  `INSERT INTO programs (name, client_id, service_id, location, room, weekday, weekly_start, weekly_minutes, weekly_starts_on, lead_staff_id, created_by, updated_by)
   VALUES ('School Skills Group', $1, $2, 'Main Clinic', 'Gym', 1, '16:30', 60, $3, $4, $5, $5) RETURNING id`,
  [demoGroupsId, svc['Group Program'], groupStart, staff['Sam Okafor']!.id, ownerId],
);
await addClientService('FW', 'Social Skills Group');
// Where each client has each service: where their recurring sessions are. Daniel's isn't picked yet, so the app suggests one.
await q(`UPDATE client_services cs SET location_id = x.location_id, no_fixed_location = x.location_id IS NULL
           FROM (SELECT ss.client_id, ss.service_id, min(l.id::text)::uuid AS location_id
                   FROM standing_sessions ss LEFT JOIN locations l ON l.clockify_value = ss.location GROUP BY 1, 2) x
          WHERE cs.client_id = x.client_id AND cs.service_id = x.service_id AND cs.client_id <> $1 RETURNING cs.client_id AS id`, [C('DB').id]);
for (const [c, billing] of [['DB', 'prepaid'], ['JW', 'prepaid'], ['FW', 'session']] as const) {
  await q(`INSERT INTO program_clients (program_id, client_id, billing, staff_id, service_id, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`, [
    skillsId, C(c).id, billing, billing === 'session' ? staff['Group Programs']!.id : null, billing === 'session' ? svc['Social Skills Group'] : null, ownerId,
  ]);
}
for (let w = 0; w < 3; w++) {
  const dayId = await one(
    `INSERT INTO program_days (program_id, on_date, weekly_on, start_time, minutes, created_by, updated_by) VALUES ($1, $2, $2, '16:30', 60, $3, $3) RETURNING id`,
    [skillsId, addDays(groupStart, 7 * w), ownerId],
  );
  await q(`INSERT INTO program_day_staff (day_id, staff_id, created_by, updated_by) VALUES ($1, $2, $3, $3) RETURNING id`, [dayId, staff['Sam Okafor']!.id, ownerId]);
  await q(`INSERT INTO program_day_clients (day_id, program_client_id, staff_id, service_id, created_by, updated_by) SELECT $1, id, staff_id, service_id, $3, $3 FROM program_clients WHERE program_id = $2 RETURNING id`, [dayId, skillsId, ownerId]);
}
await addComingDates(db, config, (await loadWeekly(db, skillsId))!, { actorUserId: ownerId });

// ---------------------------------------------------------------- a session for a service not offered
// Tess takes one in-home session, which isn't on her services.
const coverDay = dayOf(nextMonday, 2);
await entry('EF', 'ABA Direct - In home', 'Tess Nolan', coverDay, '10:00', 120, null, null, { status: 'Scheduled', type: 'One-time' });
await q(`INSERT INTO notifications (workspace_id, kind, subject_type, subject_id, service_id, details) VALUES ($1, 'service_not_offered', 'staff', $2, $3, $4) RETURNING id`, [
  DEMO_WORKSPACE, staff['Tess Nolan']!.id, svc['ABA Direct - In home'], JSON.stringify({ sessions: 1, firstOn: coverDay, lastOn: coverDay }),
]);

// ---------------------------------------------------------------- a service to review
await q(`INSERT INTO notifications (workspace_id, kind, subject_type, subject_id, service_id) VALUES ($1, 'service_review', 'client', $2, $3) RETURNING id`, [DEMO_WORKSPACE, C('OC').id, svc['Speech Therapy - Clinic']]);

// ---------------------------------------------------------------- prices, for the Amounts check (the sync does this in the real app)
await recordPrices(db, DEMO_WORKSPACE, today);

// ---------------------------------------------------------------- team chat
await seedChat(db);

await db.end();
console.log(`Demo database ${dbName} is ready: ${Object.keys(staff).length} staff, ${CLIENTS.length} clients, ${entryNo} sessions. Week of ${thisMonday}.`);
