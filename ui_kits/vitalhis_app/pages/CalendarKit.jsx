// pages/CalendarKit.jsx — shared engine for the Schedule calendar (schedule-x inspired)
// Real Date-based events spanning ~7 weeks so Day / Week / Month / Agenda all have content.
// Globals used: CLIENTS, STAFF_MEMBERS, APPT_C, Icon, Avatar, Badge, Button (shared/data) · Select (LocationKit)
// Exports to window: CAL_NOW, CAL_EVENTS, CAL_TYPES, colorFor, eventsForDay, packDay,
//   addDays, startOfWeek, sameDay, isSameMonth, startOfMonth, fmtTime, fmtHM, DOW, MONTHS,
//   MiniMonth, CalendarsPanel, EventPopover, NowBadge

// ── the demo "now" — Friday 29 May 2026, 11:20 ────────────────────────────────
const CAL_NOW = new Date(2026, 4, 29, 11, 20);

// ── date helpers ───────────────────────────────────────────────────────────────
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DOW_FULL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfWeek = (d) => { const x = new Date(d); const wd = (x.getDay() + 6) % 7; x.setDate(x.getDate() - wd); x.setHours(0, 0, 0, 0); return x; };
const startOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const isSameMonth = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
const calToMin = (d) => d.getHours() * 60 + d.getMinutes();

const calFmtTime = (d) => {
  let h = d.getHours(); const m = d.getMinutes();
  const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
  return m === 0 ? `${h} ${ap}` : `${h}:${String(m).padStart(2, '0')} ${ap}`;
};
const calFmtHM = (d) => { let h = d.getHours(); const m = d.getMinutes(); const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12; return m === 0 ? `${h}${ap}` : `${h}:${String(m).padStart(2, '0')}${ap}`; };

// ── appointment "calendars" (toggleable in the sidebar, schedule-x style) ───────
// Driven by the Appointment type fixed field (Settings → Fixed field values, via
// FixedFields.jsx): only ACTIVE values are offerable. CAL_TYPES is a live array that
// is mutated in place when those values change, so every holder (legends, filter
// facets, the calendars panel, the New-appointment chips) stays in sync.
const CAL_TYPE_FALLBACK = [
  { id: 'consultation', label: 'Guidance Call' },
  { id: 'treatment',    label: 'ABA Therapy' },
  { id: 'followup',     label: 'Speech Therapy' },
  { id: 'assessment',   label: 'Assessment' },
  { id: 'group',        label: 'Occupational Therapy' },
];
const calTypeList = () => (window.fixedActive
  ? window.fixedActive('appointment_type').map((v) => ({ id: v.id, label: v.label }))
  : CAL_TYPE_FALLBACK.map((t) => ({ ...t })));
const CAL_TYPES = calTypeList();
window.addEventListener(window.FIXED_FIELDS_EVENT || 'vh-fixed-fields-change', () => {
  const next = calTypeList();
  CAL_TYPES.length = 0;
  next.forEach((t) => CAL_TYPES.push(t));
});
// non-clinical all-day markers — theme-aware tile tones (see colors_and_type.css)
const SPECIAL = {
  closed:   { bg: 'var(--tile-error-bg)',   border: 'var(--tile-error-line)',   text: 'var(--tile-error-text)' },
  training: { bg: 'var(--tile-indigo-bg)',  border: 'var(--tile-indigo-line)',  text: 'var(--tile-indigo-text)' },
  note:     { bg: 'var(--tile-neutral-bg)', border: 'var(--tile-neutral-line)', text: 'var(--tile-neutral-text)' },
};
// Appointment colors — the --tile-* tone tokens flip with the theme: pastel fill +
// dark text in light mode, deep tinted fill + light text in dark mode, so calendar
// blocks never read as bright light "islands" on the dark grid.
const CAL_COLORS = {
  consultation: { bg: 'var(--tile-info-bg)',    border: 'var(--tile-info-line)',    text: 'var(--tile-info-text)' },
  treatment:    { bg: 'var(--tile-purple-bg)',  border: 'var(--tile-purple-line)',  text: 'var(--tile-purple-text)' },
  followup:     { bg: 'var(--tile-success-bg)', border: 'var(--tile-success-line)', text: 'var(--tile-success-text)' },
  assessment:   { bg: 'var(--tile-warning-bg)', border: 'var(--tile-warning-line)', text: 'var(--tile-warning-text)' },
  group:        { bg: 'var(--tile-pink-bg)',    border: 'var(--tile-pink-line)',    text: 'var(--tile-pink-text)' },
};
// Built-in types keep their hand-picked pastels; CUSTOM types (added in Fixed field
// values) take the pastel of the colour chosen for them there.
const colorFor = (ev) => (ev.special && SPECIAL[ev.special]) || CAL_COLORS[ev.type]
  || (window.fixedColor && ev.type ? window.fixedColor('appointment_type', ev.type) : null)
  || { bg: 'var(--muted)', border: 'var(--fg-tertiary)', text: 'var(--fg)' };

// ── deterministic generator ─────────────────────────────────────────────────────
const mulberry32 = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const hashStr = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

const SERVICE = { consultation: 'Guidance Call', treatment: 'ABA Therapy', followup: 'Speech Therapy', assessment: 'Assessment', group: 'Occupational Therapy' };
const DUR = { consultation: [30, 45], treatment: [60, 60], followup: [30, 30], assessment: [60, 90], group: [60, 90] };
const ROOMS = ['Room 1', 'Room 2', 'Room 3', 'Room 4', 'Suite A'];

const CLOSED_DAYS = ['2026-4-25']; // Victoria Day — no clinical bookings

const buildEvents = () => {
  const clients = (window.CLIENTS || []).map((c) => c.name);
  const staffRecords = ((window.stfStore ? window.stfStore.load().staff : window.STAFF_MEMBERS) || []).filter((m) => (m.roleIds || []).includes('rl-pract'));
  const staff = staffRecords.map((m) => m.name);
  if (!clients.length || !staff.length) return [];
  const out = [];
  let id = 0;
  const from = new Date(2026, 4, 1);   // 1 May 2026
  const to   = new Date(2026, 5, 21);  // 21 Jun 2026

  // per-provider appointment-type affinity, derived from each practitioner's
  // assigned services (data.jsx) instead of a hardcoded name lookup — so new
  // staff automatically get realistic demo schedules too.
  const svcType = Object.fromEntries((window.SERVICES || []).map((s) => [s.id, s.type]));
  const typesFor = (name) => {
    const rec = staffRecords.find((m) => m.name === name);
    const t = [...new Set((rec?.services || []).map((sid) => svcType[sid]).filter(Boolean))];
    return t.length ? t : ['consultation', 'followup'];
  };
  const pickStaff = (type, rnd) => {
    const cands = staff.filter((s) => typesFor(s).includes(type));
    const pool = cands.length ? cands : staff;
    return pool[Math.floor(rnd() * pool.length)];
  };
  const mk = (d, cur, end, type, staffName, rnd) => {
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(cur / 60), cur % 60);
    const endD = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(end / 60), end % 60);
    const r = rnd();
    out.push({
      id: 'e' + (id++), type, special: null,
      title: clients[Math.floor(rnd() * clients.length)], service: SERVICE[type], staff: staffName,
      room: ROOMS[Math.floor(rnd() * ROOMS.length)], start, end: endD, allDay: false,
      status: r < 0.1 ? 'pending' : r < 0.15 ? 'cancelled' : 'confirmed',
    });
  };

  for (let d = new Date(from); d <= to; d = addDays(d, 1)) {
    const dow = d.getDay(); // 0 Sun … 6 Sat
    if (dow === 0) continue;                                            // closed Sundays
    if (CLOSED_DAYS.includes(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`)) continue;
    const rnd = mulberry32(hashStr('vh' + d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate()));

    const TYPES = ['consultation', 'treatment', 'followup', 'assessment', 'group', 'consultation', 'followup'];
    const dayEnd = dow === 6 ? 13 * 60 : 17 * 60 + 30;                  // Sat half-day
    let cur = 8 * 60 + Math.floor(rnd() * 2) * 30;                       // 8:00 / 8:30
    while (cur < dayEnd) {
      if (rnd() < 0.22) { cur += 30; continue; }                        // open slot
      const type = TYPES[Math.floor(rnd() * TYPES.length)];
      const [lo, hi] = DUR[type];
      const dur = lo === hi ? lo : (lo + Math.floor(rnd() * ((hi - lo) / 15 + 1)) * 15);
      const end = Math.min(cur + dur, dayEnd);
      const prov = pickStaff(type, rnd);
      mk(d, cur, end, type, prov, rnd);
      // occasional concurrent booking with a different provider (double-column)
      if (dow !== 6 && rnd() < 0.26) {
        const t2 = TYPES[Math.floor(rnd() * TYPES.length)];
        let p2 = pickStaff(t2, rnd); if (p2 === prov) p2 = staff[(staff.indexOf(p2) + 1) % staff.length];
        const [l2, h2] = DUR[t2];
        const d2 = l2 === h2 ? l2 : (l2 + Math.floor(rnd() * ((h2 - l2) / 15 + 1)) * 15);
        mk(d, cur, Math.min(cur + d2, dayEnd), t2, p2, rnd);
      }
      cur = end + [15, 30, 30, 45][Math.floor(rnd() * 4)];
    }
  }

  // all-day / non-clinical markers
  const allDay = (y, mo, day, title, special, subtitle) => ({
    id: 'e' + (id++), type: null, special, title, service: subtitle || '', staff: '', room: '',
    start: new Date(y, mo, day, 0, 0), end: new Date(y, mo, day, 23, 59), allDay: true, status: 'confirmed',
  });
  out.push(allDay(2026, 4, 18, 'Quarterly Staff Training', 'training', 'All clinics · 9:00–13:00'));
  out.push(allDay(2026, 4, 19, 'Staff Training (cont.)', 'training', 'All clinics'));
  out.push(allDay(2026, 4, 25, 'Victoria Day — Clinic Closed', 'closed', 'Statutory holiday'));
  out.push(allDay(2026, 5, 5, 'Fire-safety Inspection', 'note', 'Mississauga · 14:00'));
  out.push(allDay(2026, 5, 12, 'New EHR Rollout', 'note', 'All staff'));

  // seeded recurring series — a few concrete configured series through the demo
  // window so the Appointments "Recurring" tab has real content on first look,
  // not just an empty state (see docs/appointments/README.md → "Recurrence")
  const seedSeries = (y, mo, d, hh, mm, dur, type, staffName, clientName, roomName, recur) => {
    const start = new Date(y, mo, d, hh, mm);
    const master = { id: 'e' + (id++), type, special: null, title: clientName, service: SERVICE[type], staff: staffName, room: roomName, start, end: new Date(start.getTime() + dur * 60000), allDay: false, status: 'confirmed' };
    out.push(...expandRecurrence(master, recur));
  };
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  seedSeries(2026, 4, 4, 9, 0, 60, 'treatment', staff[1] || staff[0], clients[0] || 'Recurring Client', 'Room 2',
    { freq: 'weekly', interval: 1, days: [1, 3], monthlyType: 'dayofmonth', endType: 'count', endDate: '', endCount: 12, sameTime: true, tz });
  seedSeries(2026, 4, 6, 14, 0, 30, 'followup', staff[0], clients[1] || clients[0] || 'Recurring Client', 'Room 1',
    { freq: 'biweekly', interval: 2, days: [3], monthlyType: 'dayofmonth', endType: 'date', endDate: '2026-08-15', endCount: 10, sameTime: true, tz });
  seedSeries(2026, 4, 12, 11, 0, 45, 'consultation', staff[2] || staff[0], clients[2] || clients[0] || 'Recurring Client', 'Suite A',
    { freq: 'monthly', interval: 1, days: [], monthlyType: 'dayofweek', endType: 'never', endDate: '', endCount: 10, sameTime: true, tz });
  // second series for the same client as the first (demonstrates a client running
  // more than one concurrent recurring series — see Appointments "Group by client")
  seedSeries(2026, 5, 10, 8, 0, 30, 'treatment', staff[1] || staff[0], clients[0] || 'Recurring Client', 'Room 2',
    { freq: 'biweekly', interval: 2, days: [3], monthlyType: 'dayofmonth', endType: 'count', endDate: '', endCount: 8, sameTime: true, tz });

  return out;
};

const CAL_EVENTS = buildEvents();

// APT display numbers (docs/record-numbering/README.md) — org-wide sequence in
// chronological order, with branch (demo: DTC) + year segments. Prototype
// stand-in for the backend's atomic per-entity counter.
{
  const pad = (window.RecordNo || {}).pad || ((n, w) => String(n).padStart(w, '0'));
  [...CAL_EVENTS].sort((a, b) => a.start - b.start)
    .forEach((e, i) => { e.displayNo = 'APT-MSS-' + e.start.getFullYear() + '-' + pad(i + 1, 6); });
}

const eventsForDay = (date) => CAL_EVENTS.filter((e) => sameDay(e.start, date));

// classic column-packing for overlapping timed events
const packDay = (events) => {
  const evs = events.filter((e) => !e.allDay).map((e) => ({ ...e, s: calToMin(e.start), e2: Math.max(calToMin(e.end), calToMin(e.start) + 15) }))
    .sort((a, b) => a.s - b.s || b.e2 - a.e2);
  const clusters = []; let cluster = []; let clusterEnd = -1;
  for (const ev of evs) {
    if (cluster.length && ev.s >= clusterEnd) { clusters.push(cluster); cluster = []; clusterEnd = -1; }
    cluster.push(ev); clusterEnd = Math.max(clusterEnd, ev.e2);
  }
  if (cluster.length) clusters.push(cluster);
  const out = [];
  for (const cl of clusters) {
    const colEnd = [];
    for (const ev of cl) {
      let placed = false;
      for (let i = 0; i < colEnd.length; i++) { if (ev.s >= colEnd[i]) { ev.col = i; colEnd[i] = ev.e2; placed = true; break; } }
      if (!placed) { ev.col = colEnd.length; colEnd.push(ev.e2); }
    }
    const ncols = colEnd.length;
    cl.forEach((ev) => { ev.cols = ncols; out.push(ev); });
  }
  return out;
};

// ── mini month date-picker (sidebar) ────────────────────────────────────────────
const MiniMonth = ({ cursor, onSelect }) => {
  const [view, setView] = React.useState(() => startOfMonth(cursor));
  React.useEffect(() => { setView(startOfMonth(cursor)); }, [cursor.getFullYear(), cursor.getMonth()]);
  const first = startOfWeek(startOfMonth(view));
  const cells = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  const shift = (n) => setView(new Date(view.getFullYear(), view.getMonth() + n, 1));
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)' }}>{MONTHS[view.getMonth()]} {view.getFullYear()}</span>
        <div style={{ display: 'flex', gap: 2 }}>
          {[['chevron-left', -1], ['chevron-right', 1]].map(([ic, n]) => (
            <button key={ic} onClick={() => shift(n)} style={{ width: 24, height: 24, borderRadius: 'var(--radius-sm)', border: 'none', background: 'transparent', color: 'var(--fg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
              <Icon name={ic} size={14} />
            </button>
          ))}
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 1 }}>
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
          <div key={i} style={{ textAlign: 'center', fontSize: 10, fontWeight: 600, color: 'var(--fg-tertiary)', padding: '3px 0' }}>{d}</div>
        ))}
        {cells.map((c, i) => {
          const muted = c.getMonth() !== view.getMonth();
          const today = sameDay(c, CAL_NOW);
          const sel = sameDay(c, cursor);
          const has = CAL_EVENTS.some((e) => sameDay(e.start, c) && !e.allDay);
          return (
            <button key={i} onClick={() => onSelect(c)} style={{ position: 'relative', height: 26, borderRadius: 'var(--radius-sm)', border: 'none', cursor: 'pointer',
              fontFamily: 'var(--font-ui)', fontSize: 11.5, fontWeight: today || sel ? 700 : 500,
              background: sel ? 'var(--primary)' : today ? 'var(--primary-subtle)' : 'transparent',
              color: sel ? 'var(--primary-fg)' : muted ? 'var(--fg-disabled)' : today ? 'var(--primary)' : 'var(--fg)' }}>
              {c.getDate()}
              {has && !sel && <span style={{ position: 'absolute', bottom: 3, left: '50%', transform: 'translateX(-50%)', width: 3, height: 3, borderRadius: '50%', background: today ? 'var(--primary)' : 'var(--fg-tertiary)' }} />}
            </button>
          );
        })}
      </div>
    </div>
  );
};

// ── sidebar "Calendars" toggle list ──────────────────────────────────────────────
const CalendarsPanel = ({ enabled, onToggle }) => {
  useFixedFields(); // follow the Appointment type fixed field
  return (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
    {CAL_TYPES.map((t) => {
      const c = colorFor({ type: t.id });
      const on = enabled[t.id] !== false;
      return (
        <button key={t.id} onClick={() => onToggle(t.id)} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 8px', borderRadius: 'var(--radius-md)', border: 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left', width: '100%' }}>
          <span style={{ width: 15, height: 15, borderRadius: 4, flexShrink: 0, border: `1.5px solid ${c.border}`, background: on ? c.border : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {on && <Icon name="check" size={11} color="var(--primary-fg)" />}
          </span>
          <span style={{ fontSize: 12.5, color: on ? 'var(--fg)' : 'var(--fg-tertiary)', fontWeight: 500 }}>{t.label}</span>
        </button>
      );
    })}
  </div>
  );
};

// ── event detail popover ─────────────────────────────────────────────────────────
const EventPopover = ({ ev, rect, onClose, onEdit, onOpen }) => {
  if (!ev || !rect) return null;
  const c = colorFor(ev);
  const W = 296;
  let left = rect.right + 10;
  if (left + W > window.innerWidth - 12) left = rect.left - W - 10;
  if (left < 12) left = Math.max(12, (window.innerWidth - W) / 2);
  let top = rect.top;
  if (top + 240 > window.innerHeight - 12) top = Math.max(12, window.innerHeight - 252);

  const row = (icon, label) => label ? (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, color: 'var(--fg-secondary)' }}>
      <Icon name={icon} size={15} color="var(--fg-tertiary)" />{label}
    </div>
  ) : null;

  return (
    <>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 60 }} />
      <div className="sx-modal-in" style={{ position: 'fixed', left, top, width: W, zIndex: 61, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', overflow: 'hidden' }}>
        <div style={{ height: 4, background: c.border }} />
        <div style={{ padding: '15px 16px 16px' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 16, fontWeight: 600, color: 'var(--fg)', letterSpacing: '-0.01em' }}>{ev.title}{ev.seriesId && <Icon name="repeat" size={13} color="var(--fg-tertiary)" title="Recurring appointment" />}</div>
              <div style={{ fontSize: 12.5, color: 'var(--fg-tertiary)', marginTop: 2 }}>
                {ev.allDay ? 'All day' : `${calFmtTime(ev.start)} – ${calFmtTime(ev.end)}`} · {MON_ABBR[ev.start.getMonth()]} {ev.start.getDate()}
              </div>
            </div>
            <button onClick={onClose} style={{ width: 26, height: 26, flexShrink: 0, borderRadius: 'var(--radius-md)', border: 'none', background: 'transparent', color: 'var(--fg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
              <Icon name="x" size={15} />
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {ev.service && row('clipboard', ev.service)}
            {ev.staff && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Avatar name={ev.staff} size={20} />
                <span style={{ fontSize: 13, color: 'var(--fg-secondary)' }}>{ev.staff}</span>
              </div>
            )}
            {row('map-pin', ev.room)}
            {!ev.allDay && (
              <div style={{ marginTop: 2 }}><Badge status={ev.status} label={ev.status[0].toUpperCase() + ev.status.slice(1)} /></div>
            )}
          </div>
          {!ev.special && (
            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <Button variant="secondary" size="sm" icon="edit-2" style={{ flex: 1 }} onClick={() => onEdit && onEdit(ev)}>Edit</Button>
              <Button variant="primary" size="sm" icon="external-link" style={{ flex: 1 }} onClick={() => onOpen && onOpen(ev)}>Open</Button>
            </div>
          )}
        </div>
      </div>
    </>
  );
};

Object.assign(window, {
  CAL_NOW, CAL_EVENTS, CAL_TYPES, colorFor, eventsForDay, packDay,
  addDays, startOfWeek, sameDay, isSameMonth, startOfMonth, calToMin, calFmtTime, calFmtHM,
  DOW, DOW_FULL, MONTHS, MON_ABBR, MiniMonth, CalendarsPanel, EventPopover,
});
