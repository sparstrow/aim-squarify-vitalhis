// pages/RecurrenceKit.jsx — recurring-appointment engine + the scope-picker dialog
// Loaded after CalendarKit.jsx, before AppointmentForm.jsx (needs Icon/Button, and
// everything downstream — AppointmentForm, Calendar, CalendarStaff, CalendarClient,
// Appointments — needs this).
//
// Model: a recurring appointment is *materialized* into concrete occurrence events
// at creation time (expandRecurrence), each stamped with a shared `seriesId`, its
// `seriesIndex` (0 = the originally-booked slot), and a copy of the `recurrence`
// rule. Editing/cancelling one occurrence asks which occurrences it should apply
// to — This event / This and following events / All events — the same 3-way scope
// every mainstream scheduler (Google Calendar, Outlook, Calendly) uses. Editing
// "this event only" flips `seriesException: true` on that occurrence so its "part
// of a series" note can flag it as modified/out of sync with the rest.
//
// Exports to window: RECUR_HORIZON_MONTHS, makeSeriesId, recurrenceDates,
//   expandRecurrence, applySeriesFieldUpdate, applySeriesStatus, seriesOf,
//   RecurrenceScopeDialog

const RECUR_HORIZON_MONTHS = 12; // hard safety cap so a "never ends" series can't generate forever

let _rkSeriesN = 0;
const makeSeriesId = () => 'ser' + Date.now().toString(36) + (_rkSeriesN++).toString(36);

const rkAddDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const rkAddMonths = (d, n) => { const x = new Date(d); x.setMonth(x.getMonth() + n); return x; };
const rkSameYMD = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const rkDaysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();
const rkOrdinalInMonth = (date) => Math.ceil(date.getDate() / 7); // 1st…5th occurrence of its weekday this month
const rkMonthAt = (baseY, baseM, i) => { const d = new Date(baseY, baseM + i, 1); return { y: d.getFullYear(), m: d.getMonth() }; };

const rkNthWeekdayOfMonth = (y, m, dow, ordinal) => {
  const firstDow = new Date(y, m, 1).getDay();
  let day = 1 + ((dow - firstDow + 7) % 7) + (ordinal - 1) * 7;
  const dim = rkDaysInMonth(y, m);
  if (day > dim) day -= 7; // that ordinal doesn't exist this month — fall back a week
  return new Date(y, m, day);
};
const rkLastWeekdayOfMonth = (y, m, dow) => {
  const dim = rkDaysInMonth(y, m);
  const last = new Date(y, m, dim);
  return new Date(y, m, dim - ((last.getDay() - dow + 7) % 7));
};

// Generate occurrence dates (Date at local midnight) for a recurrence rule,
// always starting at `masterDate` (the originally-booked day). Capped by the
// rule's own end condition (never / on date / after N occurrences) AND the
// hard RECUR_HORIZON_MONTHS safety horizon, whichever is sooner.
const recurrenceDates = (masterDate, recur) => {
  const horizon = rkAddMonths(masterDate, RECUR_HORIZON_MONTHS);
  const endDateCap = (recur.endType === 'date' && recur.endDate) ? new Date(recur.endDate + 'T23:59:59') : null;
  const cap = endDateCap && endDateCap < horizon ? endDateCap : horizon;
  const maxCount = recur.endType === 'count' ? Math.max(1, recur.endCount || 1) : Infinity;
  const dates = [];

  if (recur.freq === 'daily') {
    const step = Math.max(1, recur.interval || 1);
    for (let d = new Date(masterDate); d <= cap && dates.length < maxCount; d = rkAddDays(d, step)) dates.push(new Date(d));

  } else if (recur.freq === 'monthly') {
    const dow = masterDate.getDay();
    const ordinal = rkOrdinalInMonth(masterDate);
    const baseY = masterDate.getFullYear(), baseM = masterDate.getMonth();
    for (let i = 0; dates.length < maxCount && i < (RECUR_HORIZON_MONTHS + 2); i++) {
      const { y, m } = rkMonthAt(baseY, baseM, i);
      const d = recur.monthlyType === 'dayofweek'
        ? (ordinal >= 5 ? rkLastWeekdayOfMonth(y, m, dow) : rkNthWeekdayOfMonth(y, m, dow, ordinal))
        : new Date(y, m, Math.min(masterDate.getDate(), rkDaysInMonth(y, m)));
      if (d > cap) break;
      if (d >= masterDate) dates.push(d);
    }

  } else if (recur.freq === 'yearly') {
    const baseM = masterDate.getMonth(), baseDate = masterDate.getDate();
    for (let i = 0; dates.length < maxCount && i < 40; i++) {
      const y = masterDate.getFullYear() + i;
      const d = new Date(y, baseM, Math.min(baseDate, rkDaysInMonth(y, baseM)));
      if (d > cap) break;
      dates.push(d);
    }

  } else { // weekly / biweekly / custom — all share the "days of week" model
    const intervalWeeks = recur.freq === 'biweekly' ? 2 : recur.freq === 'custom' ? Math.max(1, recur.interval || 1) : 1;
    const days = (recur.days && recur.days.length) ? [...recur.days].sort((a, b) => a - b) : [masterDate.getDay()];
    const weekStart0 = rkAddDays(masterDate, -masterDate.getDay()); // Sunday of master's week
    outer:
    for (let w = 0; w < RECUR_HORIZON_MONTHS * 5; w += intervalWeeks) {
      const weekDate = rkAddDays(weekStart0, w * 7);
      if (weekDate > cap) break;
      for (const dow of days) {
        const d = rkAddDays(weekDate, dow);
        if (d < masterDate) continue;
        if (d > cap || dates.length >= maxCount) break outer;
        dates.push(d);
      }
    }
  }

  if (!dates.some((d) => rkSameYMD(d, masterDate))) dates.unshift(new Date(masterDate)); // always keep the booked day
  dates.sort((a, b) => a - b);
  return maxCount === Infinity ? dates : dates.slice(0, maxCount);
};

// Expand a freshly-created master event + recurrence config into the full set of
// concrete occurrences (the master's own slot becomes seriesIndex 0).
const expandRecurrence = (master, recur) => {
  const masterDay = new Date(master.start.getFullYear(), master.start.getMonth(), master.start.getDate());
  const dates = recurrenceDates(masterDay, recur);
  const durMs = master.end - master.start;
  const seriesId = makeSeriesId();
  return dates.map((day, i) => {
    const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), master.start.getHours(), master.start.getMinutes());
    const end = new Date(start.getTime() + durMs);
    return { ...master, id: i === 0 ? master.id : master.id + '-r' + i, start, end, seriesId, seriesIndex: i, recurrence: recur, seriesException: false };
  });
};

const seriesOf = (events, seriesId) => events.filter((e) => e.seriesId === seriesId).sort((a, b) => a.seriesIndex - b.seriesIndex);

// Apply an edited occurrence (`patch` is the full updated event, same shape the
// booking drawer already produces) to the series according to scope:
//  - 'this' (or no seriesId): only the target occurrence changes, flagged as an
//    exception so it reads as "modified, no longer following the series".
//  - 'following': the target and every later occurrence split into a new series
//    (own seriesId) carrying the edited fields + the target's new time-of-day.
//  - 'all': every occurrence in the series gets the edited fields + time-of-day,
//    each keeping its own date.
const applySeriesFieldUpdate = (events, target, scope, patch) => {
  if (!target.seriesId || scope === 'this' || !scope) {
    return events.map((e) => e.id === target.id ? { ...e, ...patch, seriesException: !!target.seriesId } : e);
  }
  const startMinNew = patch.start.getHours() * 60 + patch.start.getMinutes();
  const durMs = patch.end - patch.start;
  const fieldPatch = { type: patch.type, special: patch.special, title: patch.title, service: patch.service, staff: patch.staff, room: patch.room, status: patch.status, notes: patch.notes };
  const inScope = (e) => e.seriesId === target.seriesId && (scope === 'all' || e.seriesIndex >= target.seriesIndex);
  const newSeriesId = scope === 'following' ? makeSeriesId() : target.seriesId;
  return events.map((e) => {
    if (!inScope(e)) return e;
    const start = new Date(e.start.getFullYear(), e.start.getMonth(), e.start.getDate(), Math.floor(startMinNew / 60), startMinNew % 60);
    const end = new Date(start.getTime() + durMs);
    return { ...e, ...fieldPatch, start, end, seriesId: newSeriesId, seriesException: false };
  });
};

// Cancel / restore / approve / decline one occurrence, per scope — same 3-way
// scoping as above but only the `status` field changes (dates untouched).
const applySeriesStatus = (events, target, scope, status) => {
  if (!target.seriesId || scope === 'this' || !scope) {
    return events.map((e) => e.id === target.id ? { ...e, status } : e);
  }
  const inScope = (e) => e.seriesId === target.seriesId && (scope === 'all' || e.seriesIndex >= target.seriesIndex);
  return events.map((e) => inScope(e) ? { ...e, status } : e);
};

// ── the scope-picker dialog (This event / This and following / All events) ─────
const RecurrenceScopeDialog = ({ open, actionLabel, onChoose, onCancel }) => {
  const [scope, setScope] = React.useState('this');
  React.useEffect(() => { if (open) setScope('this'); }, [open]);
  if (!open) return null;
  const OPTIONS = [
    { id: 'this', label: 'This event', sub: 'Only this occurrence' },
    { id: 'following', label: 'This and following events', sub: 'This occurrence and every one after it' },
    { id: 'all', label: 'All events', sub: 'Every occurrence in the series' },
  ];
  return (
    <>
      <div onClick={onCancel} style={{ position: 'fixed', inset: 0, zIndex: 300, background: 'rgba(15,23,42,.42)', backdropFilter: 'blur(2px)' }} />
      <div role="dialog" aria-label="Recurring appointment" style={{ position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%,-50%)', zIndex: 301, width: 'min(360px,92vw)', background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', overflow: 'hidden' }}>
        <div style={{ padding: '18px 20px 4px', display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ width: 32, height: 32, borderRadius: 'var(--radius-md)', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Icon name="repeat" size={16} color="var(--primary)" />
          </span>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 15.5, fontWeight: 600, color: 'var(--fg)' }}>{actionLabel} recurring appointment</div>
        </div>
        <div style={{ padding: '10px 20px 4px', fontSize: 12.5, color: 'var(--fg-tertiary)' }}>This appointment is part of a recurring series. Which events should this apply to?</div>
        <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {OPTIONS.map((o) => (
            <button key={o.id} onClick={() => setScope(o.id)} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 'var(--radius-md)', cursor: 'pointer', textAlign: 'left',
              border: `1px solid ${scope === o.id ? 'var(--primary)' : 'var(--border)'}`, background: scope === o.id ? 'var(--primary-subtle)' : 'var(--bg-surface)' }}>
              <span style={{ width: 16, height: 16, borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                border: `2px solid ${scope === o.id ? 'var(--primary)' : 'var(--border)'}`, background: scope === o.id ? 'var(--primary)' : 'transparent' }}>
                {scope === o.id && <span style={{ width: 5, height: 5, borderRadius: '50%', background: '#fff' }} />}
              </span>
              <span>
                <span style={{ display: 'block', fontSize: 13, fontWeight: 500, color: scope === o.id ? 'var(--primary)' : 'var(--fg)' }}>{o.label}</span>
                <span style={{ display: 'block', fontSize: 11.5, color: 'var(--fg-tertiary)' }}>{o.sub}</span>
              </span>
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 10, padding: '14px 20px', borderTop: '1px solid var(--border)', background: 'var(--bg-surface)' }}>
          <Button variant="secondary" size="md" onClick={onCancel} style={{ flex: 1 }}>Cancel</Button>
          <Button variant="primary" size="md" onClick={() => onChoose(scope)} style={{ flex: 1 }}>Continue</Button>
        </div>
      </div>
    </>
  );
};

Object.assign(window, { RECUR_HORIZON_MONTHS, makeSeriesId, recurrenceDates, expandRecurrence, applySeriesFieldUpdate, applySeriesStatus, seriesOf, RecurrenceScopeDialog });
