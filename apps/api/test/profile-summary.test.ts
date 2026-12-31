import { describe, expect, it } from 'vitest';
import {
  clientSummary,
  staffSummary,
  staffToCheck,
  type AgreedSchedule,
  type Availability,
  type CaseloadRow,
  type ClientDetail,
  type ClientSummaryInput,
  type LinkedService,
  type Note,
  type StaffMember,
  type StaffSummaryInput,
  type StandingSession,
  type TimeOff,
} from '@vitalhis/shared';

/** The Summary on a profile's Overview: plain sentences from what the page has read. */

const TODAY = '2026-12-24'; // A Thursday.
const TZ = 'America/Toronto';
const service = (id: string, name: string, x: Partial<LinkedService> = {}): LinkedService => ({ id, name, active: true, kind: 'client', source: 'user', sessions: 1, lastSessionAt: null, needsReview: false, addedBy: null, pauses: [], startsOn: null, endedOn: null, ...x });
const note = (id: string, body: string, createdAt: string, status: Note['status'] = 'valid'): Note => ({ id, entityType: 'client', entityId: 'c', body, author: { id: 'u', name: 'Dana' }, createdAt, status, invalid: null, canInvalidate: false });
const text = (lines: { key: string; text: string }[]) => Object.fromEntries(lines.map((l) => [l.key, l.text]));

describe('client summary', () => {
  const client: ClientDetail = {
    id: 'c', workspaceId: 'w', name: 'Ava Thompson (AT)', archived: false, careStatus: 'active', lastDay: null, startDate: '2025-03-10', dateOfBirth: '2019-05-04', gender: 'female',
    services: [service('aba', 'ABA Direct - Clinic'), service('ot', 'OT - Clinic')],
    priceGroup: null, rateMatch: 'none', suggestedPriceGroup: null, lastSessionAt: '2026-12-23T18:00:00Z', nextSessionAt: '2026-12-24T14:00:00Z', nextGoingAheadAt: '2026-12-24T14:00:00Z', dyad: null, missing: [],
    flags: { noticeBeforeChange: false, keepTherapist: false, keptStaff: [] }, therapistLeft: [], grouping: { sessionDays: null, siblings: [] }, sessionsLastYear: 80, recentSessions: [], rates: [],
    thisWeek: [{ serviceName: 'ABA Direct - Clinic', minutes: 180, cancelled: false }, { serviceName: 'aba direct -  clinic', minutes: 180, cancelled: true }],
  };
  const standing = (weekday: number, x: Partial<StandingSession> = {}): StandingSession => ({
    id: `s${weekday}`, clientId: 'c', serviceId: 'aba', serviceName: 'ABA Direct - Clinic', staffId: 'alex', staffName: 'Alex Rivera', weekday, start: '09:00', minutes: 180, location: 'Main Clinic', room: null, startsOn: '2026-01-05', endsOn: null, everyWeeks: 1, anchorWeek: null, checkedOn: '2026-12-28', warnings: [], ...x,
  });
  const agreed = {
    goals: [{ id: 'g', clientId: 'c', disciplineId: 'd-aba', serviceId: null, name: 'ABA', services: [{ id: 'aba', name: 'ABA Direct - Clinic' }], unit: 'hours', amount: 8, sessionMinutes: null, startsOn: '2026-01-05', endsOn: null, note: null }],
    standing: [standing(3), standing(1)], timeOff: [], excludedStaffIds: [], serviceStaff: [], missing: { therapistServiceIds: [], locationStandingIds: [], roomStandingIds: [] }, staff: [{ id: 'omar', name: 'Omar Haddad' }],
  } as unknown as AgreedSchedule;
  const run = (x: Partial<ClientSummaryInput> = {}) => clientSummary({ client, agreed, warnings: { weeks: 4, sessions: [] }, notes: [], today: TODAY, timeZone: TZ, ...x });

  it('says who they are, their usual week and this week against the goal', () => {
    expect(text(run())).toEqual({
      about: 'Ava Thompson (AT) is an active client since March 2025. They are 7 years old. They take ABA Direct - Clinic and OT - Clinic.',
      plan: 'ABA Direct - Clinic with Alex Rivera on Monday and Wednesday, 9 AM to 12 PM, at Main Clinic.',
      week: '2 sessions, 6 h in all (1 cancelled). ABA has 6 of the 8 hours agreed, counting the cancelled one. The next one is today at 9 AM.',
      look: 'Nothing right now.',
    });
  });

  it('leaves out what the reader can’t see, instead of calling it empty', () => {
    const lines = run({ agreed: null, warnings: null, notes: null });
    expect(lines.map((l) => l.key)).toEqual(['about', 'week']);
    expect(lines[0]!.tab).toBe('services');
    expect(text(lines).week).not.toContain('agreed');
  });

  it('doesn’t give a cancelled session as the next one', () => {
    const week = (nextGoingAheadAt: string | null) => text(run({ agreed: { ...agreed, goals: [] }, client: { ...client, nextGoingAheadAt } })).week;
    expect(week('2026-12-28T14:00:00Z')).toBe('2 sessions, 6 h in all (1 cancelled). The one today at 9 AM isn’t going ahead. The next one is Mon, Dec 28 at 9 AM.');
    expect(week(null)).toBe('2 sessions, 6 h in all (1 cancelled). The one today at 9 AM isn’t going ahead. Nothing else is booked ahead. The last session was Wed, Dec 23 at 1 PM.');
  });

  it('groups days, and says when a recurring session starts or ends', () => {
    const lines = run({ agreed: { ...agreed, standing: [standing(1), standing(2), standing(3), standing(4), standing(5, { startsOn: '2027-01-08', start: '13:30', minutes: 60, location: null }), standing(6, { endsOn: '2026-11-30', checkedOn: null }), standing(3, { id: 'over', start: '14:00', endsOn: '2026-12-29', checkedOn: null })] } });
    expect(text(lines).plan).toBe('ABA Direct - Clinic with Alex Rivera on Monday to Thursday, 9 AM to 12 PM, at Main Clinic. ABA Direct - Clinic with Alex Rivera on Friday, 1:30 PM to 2:30 PM, from Fri, Jan 8, 2027.');
  });

  it('says when a recurring session is every 2 weeks, and counts both weeks of a goal for 2 weeks', () => {
    const two = { everyWeeks: 2 as const, anchorWeek: '2026-12-28' };
    const lines = run({ agreed: { ...agreed, goals: [{ ...agreed.goals[0]!, everyWeeks: 2, amount: 9, otherWeek: [180] }], standing: [standing(1, two), standing(3), standing(4, { ...two, anchorWeek: '2026-12-21' })] } });
    expect(text(lines).plan).toBe(
      'ABA Direct - Clinic with Alex Rivera on Monday, 9 AM to 12 PM, every 2 weeks (next on Mon, Dec 28), at Main Clinic. ABA Direct - Clinic with Alex Rivera on Wednesday, 9 AM to 12 PM, at Main Clinic. ABA Direct - Clinic with Alex Rivera on Thursday, 9 AM to 12 PM, every 2 weeks (next on Thu, Dec 24), at Main Clinic.',
    );
    expect(text(lines).week).toContain('ABA has all 9 hours agreed for these 2 weeks, counting the cancelled one.');
  });

  it('says which services are paused now or later, and until when', () => {
    const about = (...pauses: [from: string, until: string | null, resumedOn: string | null][]) =>
      text(run({ client: { ...client, services: [service('aba', 'ABA', { pauses: pauses.map(([from, until, resumedOn], i) => ({ id: `p${i}`, from, until, resumedOn, serviceEnded: false })) }), service('ot', 'OT')] } })).about;
    expect(about(['2026-12-01', null, null])).toMatch(/They take OT\. ABA is paused, with no date to restart\.$/);
    expect(about(['2026-10-01', null, '2026-11-02'])).toMatch(/They take ABA and OT\.$/); // over
    expect(about(['2026-12-01', '2027-01-04', '2027-01-11'], ['2027-02-01', null, null])).toMatch(
      /They take OT\. ABA is paused until Mon, Jan 11, 2027\. ABA will be paused from Mon, Feb 1, 2027, with no date to restart\.$/,
    );
    expect(about(['2027-01-04', null, null])).toMatch(/They take ABA and OT\. ABA will be paused from Mon, Jan 4, 2027, with no date to restart\.$/);
  });

  it('lists what is coming up', () => {
    const lines = run({
      client: { ...client, lastDay: '2027-02-26', services: [service('aba', 'ABA Direct - Clinic', { pauses: [{ id: 'p', from: '2026-12-01', until: '2027-01-11', resumedOn: null, serviceEnded: false }] }), service('ot', 'OT - Clinic')] },
      agreed: {
        ...agreed,
        timeOff: [
          { id: 't1', startsOn: '2026-12-22', endsOn: '2026-12-28', start: null, end: null, reason: 'vacation', note: 'Private' },
          { id: 't2', startsOn: '2026-12-30', endsOn: '2026-12-30', start: '14:00', end: '24:00', reason: 'other', note: null },
        ],
        serviceStaff: [
          { serviceId: 'aba', staffId: 'a', staffName: 'Alex Rivera', keep: false, note: null, startsOn: null, endsOn: '2026-12-31' },
          { serviceId: 'aba', staffId: 'm', staffName: 'Marcus Bell', keep: false, note: null, startsOn: '2027-01-01', endsOn: null },
        ],
      },
    });
    expect(text(lines).ahead).toBe(
      'Away now, until Mon, Dec 28. Away Wed, Dec 30, 2 PM to the end of the day. Alex Rivera stops ABA Direct - Clinic with them after Thu, Dec 31. Marcus Bell starts ABA Direct - Clinic with them on Fri, Jan 1, 2027. Their last day is Fri, Feb 26, 2027.',
    );
    expect(lines.find((l) => l.key === 'ahead')!.tab).toBe('timeoff');
    expect(run().find((l) => l.key === 'plan')!.tab).toBe('recurring');
    expect(text(lines).about).toContain('They take OT - Clinic. ABA Direct - Clinic is paused until Mon, Jan 11, 2027.');
  });

  it('says what needs a look, and links it only when one tab has it', () => {
    const check = { ...agreed, standing: [standing(1, { warnings: [{ kind: 'client_excluded' }] }), standing(3, { warnings: [{ kind: 'no_hours' }] })] };
    const one = run({ agreed: check }).find((l) => l.key === 'look')!;
    expect(one).toMatchObject({ text: '1 recurring session needs checking.', tab: 'recurring', look: true });
    const all = run({
      agreed: check,
      client: { ...client, missing: ['therapistLeft', 'gender', 'dyad'], therapistLeft: [{ serviceId: 'ot', serviceName: 'OT - Clinic', staffId: 'd', staffName: 'Dana Whitfield', lastDay: '2026-12-18' }] },
      warnings: { weeks: 4, sessions: [{ startAt: '2026-12-28T14:00:00Z', warnings: [{ kind: 'client_excluded' }] }, { startAt: '2026-12-30T14:00:00Z', warnings: [] }] as never },
      warningWords: (w) => (w.kind === 'client_excluded' ? 'Can’t be booked together' : w.kind),
    }).find((l) => l.key === 'look')!;
    expect(all.tab).toBeNull();
    expect(all.text).toBe('Dana Whitfield has left, and nobody has taken over OT - Clinic. 2 appointments in the next 4 weeks have a warning, the first on Mon, Dec 28 at 9 AM (Can’t be booked together). 1 recurring session needs checking. Not filled in yet: gender and dyad.');
  });

  it('says which services have no therapist, and how many recurring sessions have no location or room', () => {
    const look = (missing: AgreedSchedule['missing'], x: Partial<ClientDetail> = {}) =>
      run({ agreed: { ...agreed, missing }, client: { ...client, missing: ['serviceTherapist', 'standingLocation', 'standingRoom'], ...x } }).find((l) => l.key === 'look')!;
    expect(look({ therapistServiceIds: ['ot'], locationServiceIds: [], locationStandingIds: ['s1'], roomStandingIds: ['s1', 's3', 's4'] })).toMatchObject({
      text: 'No therapist is picked for OT - Clinic. 1 recurring session has no location or room. 2 recurring sessions have no room.', tab: null, look: true,
    });
    // One tab has it all: the line opens it.
    expect(look({ therapistServiceIds: ['ot'], locationServiceIds: [], locationStandingIds: [], roomStandingIds: [] })).toMatchObject({ text: 'No therapist is picked for OT - Clinic.', tab: 'agreed' });
    expect(look({ therapistServiceIds: [], locationServiceIds: [], locationStandingIds: ['s1'], roomStandingIds: [] })).toMatchObject({ text: '1 recurring session has no location.', tab: 'recurring' });
    expect(look({ therapistServiceIds: ['aba', 'ot'], locationServiceIds: [], locationStandingIds: ['s1'], roomStandingIds: [] }, { missing: ['serviceTherapist', 'standingLocation', 'gender'] })).toMatchObject({
      text: 'No therapist is picked for ABA Direct - Clinic and OT - Clinic. 1 recurring session has no location. Not filled in yet: gender.', tab: null,
    });
  });

  it('keeps the family’s wishes in mind, never why a pair is kept apart', () => {
    const lines = run({
      client: { ...client, dyad: 'no_parents', flags: { noticeBeforeChange: true, keepTherapist: true, keptStaff: [{ id: 'a', name: 'Alex Rivera', services: ['ABA Direct - Clinic'] }, { id: 't', name: 'Tess Nolan', services: ['ABA Direct - Clinic'] }, { id: 'd', name: 'Dana Whitfield', services: ['OT - Clinic'] }] }, therapistLeft: [{ serviceId: 'ot', serviceName: 'OT - Clinic', staffId: 'd', staffName: 'Dana Whitfield', lastDay: null }], grouping: { sessionDays: 'stack', siblings: [{ id: 'l', name: 'Liam Wilson (LW)' }] } },
      agreed: { ...agreed, excludedStaffIds: ['omar'] },
    });
    expect(text(lines).mind).toBe('Tell the family before changing a session. Only Alex Rivera or Tess Nolan for ABA Direct - Clinic. Never book with Omar Haddad. Sibling of Liam Wilson (LW). Their therapies go on the same day. The parents said no to sharing a therapist with another client (dyad).');
  });

  it('shows the newest note that is still valid, as written', () => {
    const lines = run({ notes: [note('1', 'Older', '2026-12-01T15:00:00Z'), note('2', 'Prefers mornings.', '2026-12-20T15:00:00Z'), note('3', 'Wrong child', '2026-12-22T15:00:00Z', 'invalid')] });
    expect(text(lines).note).toBe('“Prefers mornings.” (Dana, Sun, Dec 20)');
  });

  it('doesn’t ask for a schedule once a client has stopped', () => {
    const lines = run({ client: { ...client, careStatus: 'discharged', lastDay: '2026-12-18', nextSessionAt: null, nextGoingAheadAt: null, thisWeek: [] }, agreed: { ...agreed, standing: [], goals: [] } });
    expect(text(lines)).toEqual({ about: 'Ava Thompson (AT) has stopped service. Their last day was Fri, Dec 18. They took ABA Direct - Clinic and OT - Clinic.' });
  });
});

describe('staff summary', () => {
  const member: StaffMember = {
    id: 's', clockifyUserId: 'u', name: 'Nina', fullName: 'Nina Costa', active: true, firstSessionAt: null, lastSessionAt: null, recentSessions: 7, recentSeconds: 0, nextSessionAt: null, user: null,
    services: [service('aba', 'ABA Direct - Clinic'), service('old', 'Assessment', { endedOn: '2026-11-30' })],
    jobTitle: 'Behaviour Therapist', clinicStartOn: '2025-11-03', careerStart: { year: 2023, month: 6 }, lastDay: null, bookingStatus: 'no_new_clients', statusNote: null, minWeekHours: 20, maxWeekHours: 30, workSettings: [], gender: 'female', hoursSchedules: [],
  };
  const block = (weekday: number, start = '12:00', end = '18:00', location: string | null = 'West Clinic') => ({ weekday, start, end, location });
  const availability: Availability = {
    schedules: [
      { id: 'a', label: null, startsOn: null, endsOn: '2026-12-31', lockedUntil: null, blocks: [1, 2, 3, 4].map((d) => block(d)) },
      { id: 'b', label: null, startsOn: '2027-01-04', endsOn: null, lockedUntil: null, blocks: [block(1)] },
    ],
    primaryLocation: null, knownLocations: [], oneLocationPerDay: true, requests: [],
  };
  const session = (startAt: string, x: object = {}) => ({ startAt, endAt: new Date(Date.parse(startAt) + 3 * 3_600_000).toISOString(), status: null, ...x });
  const row = (clientId: string, clientName: string, x: Partial<CaseloadRow> = {}) => ({ clientId, clientName, serviceId: 'aba', group: 'regular', keep: false, endsOn: null, ...x }) as CaseloadRow;
  const off = (x: Partial<TimeOff>) => ({ id: 't', kind: 'vacation', status: 'approved', startsOn: '2027-01-04', endsOn: '2027-01-08', days: 5, hours: [], bookedSessions: 0, ...x }) as TimeOff;
  const run = (x: Partial<StaffSummaryInput> = {}) =>
    staffSummary({
      member, availability, timeOff: [], recurring: [], caseload: { rows: [row('c', 'Chloe Nguyen (CN)'), row('c', 'Chloe Nguyen (CN)', { serviceId: 'sup' }), row('k', 'Kai Bennett (KB)'), row('b', 'Ben Carter (BC)', { group: 'coverage' })] },
      week: [session('2026-12-21T18:00:00Z'), session('2026-12-22T18:00:00Z'), session('2026-12-23T18:00:00Z'), session('2026-12-24T18:00:00Z', { status: { label: 'Cancelled', kind: 'cancelled' } })],
      warnings: { weeks: 4, sessions: [] }, avoid: [], notes: [], missing: [], today: TODAY, timeZone: TZ, ...x,
    });

  it('says who they are, when they work, their week and their clients', () => {
    expect(text(run())).toEqual({
      about: 'Nina Costa, Behaviour Therapist, has worked at the clinic since November 2025 and has 3 years of experience. They offer ABA Direct - Clinic. They take no new clients.',
      hours: 'Monday to Thursday, 12 PM to 6 PM, at West Clinic. That’s 24 h a week. These hours end on Thu, Dec 31, and new ones start on Mon, Jan 4, 2027.',
      plan: 'No recurring sessions are entered.',
      week: '4 sessions, 12 h in all, under the goal of 20–30 h. 1 is today. 1 is cancelled.',
      clients: '2 regular clients: Chloe Nguyen (CN) and Kai Bennett (KB).',
      look: 'Nothing right now.',
      mind: 'They prefer one location a day.',
    });
  });

  it('counts their usual week, later ones apart and ended ones not at all', () => {
    const rec = (weekday: number, x: Partial<StandingSession> = {}) => ({ id: `r${weekday}`, weekday, minutes: 90, everyWeeks: 1, startsOn: '2026-01-05', checkedOn: '2026-12-28', warnings: [], ...x }) as unknown as StandingSession;
    const recurring = [rec(1), rec(2, { warnings: [{ kind: 'client_excluded' }] }), rec(3, { warnings: [{ kind: 'no_hours' }] }), rec(4, { startsOn: '2027-01-07' }), rec(5, { checkedOn: null, warnings: [{ kind: 'client_excluded' }] })];
    const lines = run({ recurring });
    expect(text(lines).plan).toBe('3 recurring sessions a week, 4.5 h in all, on Monday to Wednesday. 1 more starts later.');
    expect(text(lines).look).toBe('1 recurring session needs checking.');
    expect(lines.find((l) => l.key === 'plan')!.tab).toBe('recurring');
    // One that is every 2 weeks counts for half.
    expect(text(run({ recurring: [rec(1), rec(2, { everyWeeks: 2 })] })).plan).toBe('2 recurring sessions (1 of them every 2 weeks), about 2.3 h a week, on Monday and Tuesday.');
  });

  it('leaves out what the reader can’t see', () => {
    expect(run({ week: null, recurring: null, caseload: null, warnings: null, avoid: null, notes: null }).map((l) => l.key)).toEqual(['about', 'hours', 'mind']);
  });

  it('counts what they cancelled as cancelled, not as time off', () => {
    const status = { label: 'Therapist Cancellation', kind: 'cancelled' as const };
    const week = (timeOff: object) => text(run({ week: [session('2026-12-22T18:00:00Z', { status, timeOff })] })).week;
    expect(week({ state: 'undecided', staffId: null, therapistCancelled: true })).toMatch(/1 is cancelled\.$/);
    expect(week({ state: 'undecided', staffId: null })).toMatch(/1 is during their time off\.$/);
  });

  it('says when they are off, and what is still open', () => {
    const lines = run({
      member: { ...member, lastDay: '2027-01-29' },
      timeOff: [off({ bookedSessions: 3 }), off({ id: 'p', status: 'pending', kind: 'sick', startsOn: '2026-12-24', endsOn: '2026-12-24', hours: [{ start: '14:00', end: '16:00' }] }), off({ id: 'd', status: 'declined', startsOn: '2027-01-11', endsOn: '2027-01-11' }), off({ id: 'o', startsOn: '2026-12-01', endsOn: '2026-12-02' })],
      missing: ['gender', 'weekHours'],
      avoid: [{ clientName: 'Hana Ito (HI)' }],
    });
    const said = text(lines);
    expect(said.ahead).toBe('Off today, 2 PM to 4 PM (sick leave, waiting for approval). Off Mon, Jan 4, 2027 to Fri, Jan 8, 2027 (vacation). Their last day is Fri, Jan 29, 2027.');
    expect(said.look).toBe('2 clients still need someone else before they leave. 3 sessions during their time off still need a decision. Not filled in yet: gender and weekly hours goal.');
    expect(said.mind).toBe('Never book with Hana Ito (HI). They prefer one location a day.');
    expect(lines.find((l) => l.key === 'look')!.look).toBe(true);
  });

  it('counts the same for the buttons beside the title', () => {
    const input = {
      member: { ...member, lastDay: '2027-01-29', services: [service('aba', 'ABA Direct - Clinic', { needsReview: true })] },
      availability: { ...availability, requests: [{}] as Availability['requests'] },
      timeOff: [off({ bookedSessions: 3 }), off({ id: 'd', status: 'declined', bookedSessions: 2 }), off({ id: 'o', startsOn: '2026-12-01', endsOn: '2026-12-02', bookedSessions: 1 })],
      recurring: [{ id: 'r', weekday: 2, minutes: 90, everyWeeks: 1, startsOn: '2026-01-05', checkedOn: '2026-12-28', warnings: [{ kind: 'client_excluded' }] }] as unknown as StandingSession[],
    };
    const caseload = { rows: [row('c', 'Chloe Nguyen (CN)'), row('c', 'Chloe Nguyen (CN)', { serviceId: 'sup' }), row('k', 'Kai Bennett (KB)')] };
    expect(staffToCheck({ ...input, caseload, today: TODAY })).toEqual({ orphans: 2, undecided: 3, recurring: 1, requests: 1, review: 1 });
    expect(text(run({ ...input, caseload })).look).toBe('2 clients still need someone else before they leave. 1 recurring session needs checking. 3 sessions during their time off still need a decision. New working hours are waiting for approval. 1 service needs review.');
    // What the reader can't see counts as nothing.
    expect(staffToCheck({ member: input.member, availability: null, timeOff: null, recurring: null, caseload: null, today: TODAY })).toEqual({ orphans: 0, undecided: 0, recurring: 0, requests: 0, review: 1 });
  });

  it('keeps hours that differ by day to one sentence', () => {
    const blocks = [block(1, '08:00', '12:00'), block(2, '09:00', '12:00'), block(3, '10:00', '12:00', 'Main Clinic'), block(4, '11:00', '12:00'), block(5, '13:00', '15:00')];
    expect(text(run({ availability: { ...availability, oneLocationPerDay: false, schedules: [{ ...availability.schedules[0]!, endsOn: null, blocks }] } })).hours).toBe('Monday to Friday, 12 h a week, at West Clinic and at Main Clinic. The times differ by day.');
  });

  it('describes someone who has left without asking for a schedule', () => {
    const lines = run({ member: { ...member, active: false, lastDay: '2026-12-18', bookingStatus: 'not_bookable' }, availability: { ...availability, schedules: [], oneLocationPerDay: false }, week: [], caseload: { rows: [] } });
    expect(text(lines)).toEqual({ about: 'Nina Costa, Behaviour Therapist, has worked at the clinic since November 2025 and has 3 years of experience. They left on Fri, Dec 18.' });
  });
});
