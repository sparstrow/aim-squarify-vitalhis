// pages/ClientAvailability.jsx — Client availability: the client profile's Schedule tab,
// its organization settings panel, and the booking-time fit check used by AppointmentForm.
//
// Model: a client's availability is (a) a general weekly pattern of windows, (b) optional
// scoped rules that add windows only for a given location / service / provider, and
// (c) dated exceptions (away periods). Booking resolves general ∪ matching-scoped windows
// for the day, then subtracts exceptions.
//
// Granularity (location / service / provider scoping), multi-window days, exceptions,
// client-submitted availability, freshness prompts and booking enforcement are all
// switched on/off in Settings → Scheduling → Client availability.
//
// Tracking is off by default. Switching it on asks which clients it applies to — all,
// only clients added from now on, or a hand-picked set — and every client can then be
// included or excluded individually from their Schedule tab or the roster in settings.
// See cavTracked for how the two controls resolve.
//
// HIPAA: a client's availability is PHI-adjacent scheduling data — every view of the tab
// and every change is written to the audit log (window.logAudit), edits are gated by role,
// and client-submitted changes require staff approval when configured.
//
// Globals in: shared.jsx (Icon, Badge, Button, StatCard, useHover) · LocationKit.jsx
//   (Field, TextInput, NumberInput, Select, Segmented, Chip, IconBtn, FIELD_INPUT, uid)
//   StaffKit.jsx (StaffDialog, StaffDrawer) · Settings.jsx (useTerms, term, roleStore)
//   design-system bundle (DatePicker, DateRangePicker)
// Exports to window: cavStore, useCavSettings, ClientScheduleTab, ClientAvailabilitySettings,
//   clientAvailability, clientAvailCheck, cavHasAvailability, CAV_SEED,
//   cavTracked, cavCanTrack, cavSetTracked, cavTrackedCount, cavTrackAudit

const { DatePicker: CavDatePicker, DateRangePicker: CavDateRangePicker } = window.VitalHISDesignSystem_865c6e;

// ── organization settings ─────────────────────────────────────────────────────
const CAV_KEY = 'vitalhis_client_availability_v2';
// The simple baseline: weekly windows and away periods only, booking warns rather than
// blocks. Every extra dimension — scoping by location/service/provider, multiple windows
// per day, booking preferences, client-submitted capture — is opt-in. This is both the
// untouched default and what a never-configured org lands on when tracking is enabled,
// so a solo practice is never handed structure it has no use for.
const CAV_SIMPLE = {
  byLocation: false,        // allow location-scoped rules
  byService: false,         // allow service-scoped rules
  byProvider: false,        // allow provider-scoped rules
  multiWindow: false,       // more than one window per day
  exceptions: true,         // away dates
  prefs: false,             // booking preferences card
  enforcement: 'warn',      // allow | warn | block — booking outside stated availability
  overrideMinRole: 'manager', // who may override a blocked booking
  editMinRole: 'staff',     // who may edit a client's availability
  clientSubmitted: false,   // capture via portal / intake form
  requireApproval: true,    // staff must approve client-submitted changes
  freshnessDays: 180,       // re-confirm prompt after N days (0 = never)
  overlayCalendar: true,    // shade client availability in the booking drawer
  trackMinRole: 'manager',  // who may include/exclude an individual client
};
const CAV_DEFAULTS = {
  ...CAV_SIMPLE,
  enabled: false,           // off until an administrator turns it on — the Schedule tab
                            // and every booking check are hidden while it is off
  scopeMode: 'all',         // all | new | selected — which clients tracking applies to
  configured: undefined,    // set true once a human has tuned any row (see cavIsTuned)
};
// The rows a human can tune. If none of them differ from the simple baseline, the org
// has never really configured this feature. Deriving this beats storing a flag: it is
// self-healing and needs no migration.
const CAV_TUNABLE = Object.keys(CAV_SIMPLE);
const cavIsTuned = (d) => CAV_TUNABLE.some(k => d[k] !== CAV_SIMPLE[k]);
const cavStore = {
  load() {
    try {
      const raw = localStorage.getItem(CAV_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        const d = { ...CAV_DEFAULTS, ...saved };
        d.configured = saved.configured === true || cavIsTuned(d);
        return d;
      }
    } catch (e) {}
    return { ...CAV_DEFAULTS, configured: false };
  },
  save(d) { try { localStorage.setItem(CAV_KEY, JSON.stringify(d)); } catch (e) {} window.dispatchEvent(new Event('vitalhis-cav-settings-changed')); },
};
const useCavSettings = () => {
  const [s, setS] = React.useState(() => cavStore.load());
  React.useEffect(() => {
    const h = () => setS(cavStore.load());
    window.addEventListener('vitalhis-cav-settings-changed', h);
    return () => window.removeEventListener('vitalhis-cav-settings-changed', h);
  }, []);
  return s;
};
const cavRole = () => (window.roleStore ? window.roleStore.load() : 'owner');
const cavCanEdit = (s) => window.roleAtLeast(cavRole(), s.editMinRole || 'staff');
const cavCanOverride = (s) => window.roleAtLeast(cavRole(), s.overrideMinRole || 'manager');
// Switching tracking off hides the Schedule tab for every client and stops all booking
// checks — an org-wide change, so it sits above the page's own manager gate.
const cavCanConfigure = () => window.roleAtLeast(cavRole(), 'admin');
// Including or excluding one client silently changes whether booking guards them, so it
// carries its own gate rather than riding on the (looser) availability-edit role.
const cavCanTrack = (s) => window.roleAtLeast(cavRole(), s.trackMinRole || 'manager');
const cavAllClients = () => {
  try { return (window.cliStore ? window.cliStore.load().clients : window.CLIENT_RECORDS) || []; } catch (e) { return []; }
};
const cavClientCount = () => cavAllClients().length;

// ── who tracking applies to ───────────────────────────────────────────────────
// Two controls decide whether a client is tracked, and they must never disagree:
//   · the org scope mode sets the DEFAULT for a client with no explicit flag
//   · the per-client toggle (client profile › Schedule, or the roster in settings)
//     writes an explicit `availabilityTracked` boolean, and that always wins
// 'new' works by stamping every client that exists at enable time with `false`, because
// client records carry a display-formatted `joined` string, not a comparable timestamp.
const cavTracked = (c, s) => {
  const set = s || cavStore.load();
  if (!set.enabled || !c) return false;
  if (typeof c.availabilityTracked === 'boolean') return c.availabilityTracked;
  return set.scopeMode !== 'selected';
};
const cavTrackedCount = (s) => cavAllClients().filter(c => cavTracked(c, s)).length;
const cavStampedCount = () => cavAllClients().filter(c => typeof c.availabilityTracked === 'boolean').length;
// Applies a scope choice to the per-client flags. Picking a mode is a deliberate act, so it
// resets the flags to match that mode's intent — otherwise a clinic that ran 'new clients
// only' (everyone stamped false) would switch to 'all clients' and still track nobody.
const cavApplyScope = (mode) => {
  if (!window.cliStore) return;
  const d = window.cliStore.load();
  const clients = d.clients.map(c => {
    const next = { ...c };
    if (mode === 'new') next.availabilityTracked = false;
    else delete next.availabilityTracked;
    return next;
  });
  window.cliStore.save({ ...d, clients });
  window.dispatchEvent(new Event('vitalhis-clients-changed'));
};
const cavTrackAudit = (client, tracked) => {
  if (!window.logAudit || !client) return;
  window.logAudit({ action: 'changed', resourceType: 'Clients', resource: client.name,
    page: `Clients › ${client.name} › Schedule`,
    summary: `${tracked ? 'Included' : 'Excluded'} ${client.name} ${tracked ? 'in' : 'from'} availability tracking`,
    diff: [{ field: 'Availability tracking', before: tracked ? 'Not tracked' : 'Tracked', after: tracked ? 'Tracked' : 'Not tracked' }] });
};
// Writes the flag for one or many clients straight to the client store — used by the
// settings-side roster. The client profile routes through the Clients page's own persist
// so its React state stays in step; both audit-log identically.
const cavSetTracked = (ids, tracked) => {
  if (!window.cliStore) return;
  const list = Array.isArray(ids) ? ids : [ids];
  const d = window.cliStore.load();
  window.cliStore.save({ ...d, clients: d.clients.map(c => (list.includes(c.id) ? { ...c, availabilityTracked: tracked } : c)) });
  d.clients.filter(c => list.includes(c.id)).forEach(c => cavTrackAudit(c, tracked));
  window.dispatchEvent(new Event('vitalhis-clients-changed'));
};

// Starting points offered on an empty Schedule tab so staff never face a blank grid.
// Each writes a full week in one click and stays fully editable afterwards.
const CAV_QUICKFILL = [
  { id: 'weekdays', label: 'Weekdays 9–5', days: [0, 1, 2, 3, 4], start: '09:00', end: '17:00' },
  { id: 'evenings', label: 'Weekday evenings', days: [0, 1, 2, 3, 4], start: '17:00', end: '20:00' },
  { id: 'mornings', label: 'Mornings only', days: [0, 1, 2, 3, 4], start: '08:00', end: '12:00' },
  { id: 'weekends', label: 'Weekends only', days: [5, 6], start: '09:00', end: '17:00' },
];
const cavQuickWeek = (q) => CAV_DAYS.map((_, i) => q.days.includes(i)
  ? { on: true, blocks: [{ start: q.start, end: q.end }] }
  : { on: false, blocks: [] });

// ── time helpers (Mon-first week, matching Staff schedules) ───────────────────
const CAV_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const CAV_DAY_FULL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const cavDow = (date) => (date.getDay() + 6) % 7;
const cavMin = (t) => { const [h, m] = String(t || '00:00').split(':').map(Number); return h * 60 + m; };
const cavTime = (t) => t;
const CAV_TIME_OPTS = [];
for (let h = 6; h <= 22; h++) for (const m of ['00', '15', '30', '45']) { if (h === 22 && m !== '00') continue; CAV_TIME_OPTS.push({ value: `${String(h).padStart(2, '0')}:${m}`, label: `${String(h).padStart(2, '0')}:${m}` }); }
const cavBlankWeek = () => CAV_DAYS.map(() => ({ on: false, blocks: [] }));
const cavHours = (av) => {
  if (!av) return 0;
  let mins = (av.week || []).reduce((a, d) => a + (d.on ? (d.blocks || []).reduce((b, w) => b + Math.max(0, cavMin(w.end) - cavMin(w.start)), 0) : 0), 0);
  (av.rules || []).forEach(r => { mins += (r.days || []).length * Math.max(0, cavMin(r.end) - cavMin(r.start)); });
  return Math.round(mins / 60 * 10) / 10;
};
const cavISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const cavFmtISO = (iso) => (window.fmtISO ? window.fmtISO(iso) : iso);
const cavDaysSince = (iso) => { if (!iso) return null; const t = new Date(iso + 'T00:00:00').getTime(); return Math.floor((Date.now() - t) / 86400000); };

// A rule matches the booking context when every scope it declares matches. An empty
// scope array means "any" — so a rule with no scope behaves like general availability.
const cavRuleMatches = (r, ctx) => {
  const has = (list, val) => !list || list.length === 0 || (val && list.includes(val));
  return has(r.locations, ctx.location) && has(r.services, ctx.service) && has(r.providers, ctx.provider)
    && (!r.effFrom || !ctx.iso || ctx.iso >= r.effFrom) && (!r.effTo || !ctx.iso || ctx.iso <= r.effTo);
};
// Every window the client can be booked into on this weekday, in this context.
const cavWindows = (av, dayIdx, ctx = {}) => {
  if (!av) return [];
  const out = [];
  const gen = (av.week || [])[dayIdx];
  if (gen && gen.on) (gen.blocks || []).forEach(b => out.push({ ...b, scope: 'general' }));
  (av.rules || []).forEach(r => {
    if ((r.days || []).includes(dayIdx) && cavRuleMatches(r, ctx)) out.push({ start: r.start, end: r.end, scope: 'rule', rule: r });
  });
  return out.sort((a, b) => cavMin(a.start) - cavMin(b.start));
};
const cavExceptionOn = (av, iso) => (av && av.exceptions || []).find(x => iso >= x.from && iso <= x.to) || null;
const cavHasAvailability = (av) => !!av && (((av.week || []).some(d => d.on && (d.blocks || []).length)) || (av.rules || []).length > 0);

// The client's availability record, falling back to the demo seed for clients whose
// record predates this feature (localStorage keeps older seeds around).
const clientAvailability = (c) => (c && (c.availability || CAV_SEED[c.id])) || null;

// Booking-time check used by the appointment drawer.
//   state: 'off' (feature disabled, or this client is not tracked) · 'none' (nothing on
//   file) · 'away' · 'outside' · 'ok'
const clientAvailCheck = (clientName, ctx = {}) => {
  const s = cavStore.load();
  if (!s.enabled) return { state: 'off' };
  const clients = (window.cliStore ? window.cliStore.load().clients : window.CLIENT_RECORDS) || [];
  const c = clients.find(x => x.name === clientName);
  // An untracked client is invisible to every booking guard — no banner, no warning, no
  // block — even when availability from an earlier arrangement is still on file.
  if (c && !cavTracked(c, s)) return { state: 'off', client: c };
  const av = clientAvailability(c);
  if (!c || !cavHasAvailability(av)) return { state: 'none', client: c || null };
  const date = ctx.date instanceof Date ? ctx.date : new Date();
  const iso = cavISO(date);
  const scope = { location: s.byLocation ? ctx.location : null, service: s.byService ? ctx.service : null, provider: s.byProvider ? ctx.provider : null, iso };
  const exception = cavExceptionOn(av, iso);
  const windows = cavWindows(av, cavDow(date), scope);
  const enforcement = (av.prefs && av.prefs.enforcement && av.prefs.enforcement !== 'inherit') ? av.prefs.enforcement : s.enforcement;
  const stale = s.freshnessDays > 0 && cavDaysSince(av.confirmedAt) != null && cavDaysSince(av.confirmedAt) > s.freshnessDays;
  const base = { client: c, av, windows, exception, enforcement, stale, day: cavDow(date) };
  if (exception) return { ...base, state: 'away' };
  if (ctx.startMin == null) return { ...base, state: windows.length ? 'ok' : 'outside', preview: true };
  const fits = windows.some(w => ctx.startMin >= cavMin(w.start) && (ctx.endMin ?? ctx.startMin) <= cavMin(w.end));
  return { ...base, state: fits ? 'ok' : 'outside' };
};

// ── demo seed (records created before this feature shipped) ───────────────────
const CAV_SEED = {
  'cl-2': {
    week: [
      { on: true, blocks: [{ start: '08:00', end: '11:00' }] },
      { on: false, blocks: [] },
      { on: true, blocks: [{ start: '08:00', end: '11:00' }, { start: '16:00', end: '19:00' }] },
      { on: false, blocks: [] },
      { on: true, blocks: [{ start: '08:00', end: '12:00' }] },
      { on: false, blocks: [] },
      { on: false, blocks: [] },
    ],
    rules: [{ id: 'car-1', days: [5], start: '09:00', end: '13:00', locations: ['Brampton Clinic'], services: ['ABA Therapy'], providers: [], note: 'Saturday ABA only, near home' }],
    exceptions: [{ id: 'cax-1', from: '2026-08-10', to: '2026-08-21', reason: 'Away — family holiday' }],
    prefs: { maxPerWeek: 2, minNoticeHours: 24, timeOfDay: 'morning', enforcement: 'inherit', note: 'Works shifts — mornings before 11:00 are easiest.' },
    source: 'staff', confirmedAt: '2026-06-14', updatedBy: 'Alex Morgan', updatedAt: '14 Jun 2026',
  },
  'cl-1': {
    week: [
      { on: false, blocks: [] }, { on: true, blocks: [{ start: '17:00', end: '20:00' }] }, { on: false, blocks: [] },
      { on: true, blocks: [{ start: '17:00', end: '20:00' }] }, { on: false, blocks: [] },
      { on: true, blocks: [{ start: '09:00', end: '13:00' }] }, { on: false, blocks: [] },
    ],
    rules: [], exceptions: [],
    prefs: { maxPerWeek: 1, minNoticeHours: 48, timeOfDay: 'evening', enforcement: 'inherit', note: '' },
    source: 'client', confirmedAt: '2025-11-02', updatedBy: 'Client portal', updatedAt: '2 Nov 2025',
    pending: { submittedAt: '28 Jul 2026', by: 'Client portal', summary: 'Adds Friday 09:00–12:00, removes Tuesday evenings' },
  },
};

// ── small building blocks ─────────────────────────────────────────────────────
const CavCard = ({ title, icon, action, children, subtitle }) => (
  <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '13px 18px', borderBottom: '1px solid var(--border)' }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, color: 'var(--fg)' }}>
          <Icon name={icon} size={14} color="var(--fg-tertiary)" />{title}
        </div>
        {subtitle && <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)', marginTop: 3, paddingLeft: 22 }}>{subtitle}</div>}
      </div>
      <div style={{ flexShrink: 0 }}>{action}</div>
    </div>
    <div style={{ padding: '14px 18px 16px' }}>{children}</div>
  </div>
);

// Searchable multi-select popover — scales past a handful of options (services and
// locations can both run into the hundreds at a network practice).
const CavPicker = ({ label, options, value = [], onChange, anyLabel = 'Any' }) => {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState('');
  const ref = React.useRef(null);
  React.useEffect(() => {
    if (!open) return;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc); document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);
  const shown = options.filter(o => o.toLowerCase().includes(q.trim().toLowerCase()));
  const toggle = (o) => onChange(value.includes(o) ? value.filter(x => x !== o) : [...value, o]);
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button onClick={() => setOpen(v => !v)} style={{ ...FIELD_INPUT, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, cursor: 'pointer', textAlign: 'left',
        borderColor: open ? 'var(--ring)' : 'var(--input)', boxShadow: open ? 'var(--shadow-focus)' : FIELD_INPUT.boxShadow, transition: 'border-color var(--dur-fast) var(--ease-standard), box-shadow var(--dur-fast) var(--ease-standard)' }}>
        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: value.length ? 'var(--fg)' : 'var(--fg-tertiary)' }}>
          {value.length === 0 ? anyLabel : value.length === 1 ? value[0] : `${value.length} selected`}
        </span>
        <Icon name="chevron-down" size={14} color="var(--fg-tertiary)" style={{ flexShrink: 0, transform: `rotate(${open ? 180 : 0}deg)`, transition: 'transform var(--dur-fast) var(--ease-standard)' }} />
      </button>
      {open && (
        <div style={{ position: 'absolute', zIndex: 40, top: 'calc(100% + 5px)', left: 0, right: 0, minWidth: 240, background: 'var(--popover, var(--bg-surface))', border: '1px solid var(--border)',
          borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-lg, var(--shadow-md))', padding: 8, animation: 'cavPop var(--dur-fast) var(--ease-decelerate)' }}>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${label.toLowerCase()}…`}
            style={{ ...FIELD_INPUT, padding: '6px 9px', fontSize: 12.5, marginBottom: 6 }} />
          <div style={{ maxHeight: 208, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 1 }}>
            {shown.length === 0 && <div style={{ padding: '10px 8px', fontSize: 12, color: 'var(--fg-tertiary)' }}>No matches.</div>}
            {shown.map(o => {
              const on = value.includes(o);
              return (
                <button key={o} onClick={() => toggle(o)} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 8px', border: 'none', borderRadius: 'var(--radius-md)', cursor: 'pointer',
                  background: on ? 'var(--primary-subtle)' : 'transparent', fontFamily: 'var(--font-ui)', fontSize: 12.5, color: 'var(--fg)', textAlign: 'left', transition: 'background var(--dur-instant) var(--ease-standard)' }}>
                  <span style={{ width: 15, height: 15, borderRadius: 'var(--radius-xs)', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                    border: `1px solid ${on ? 'var(--primary)' : 'var(--input)'}`, background: on ? 'var(--primary)' : 'var(--bg-surface)' }}>
                    {on && <Icon name="check" size={10} color="#fff" strokeWidth={3} />}
                  </span>
                  <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{o}</span>
                </button>
              );
            })}
          </div>
          {value.length > 0 && (
            <button onClick={() => onChange([])} style={{ marginTop: 6, width: '100%', padding: '6px', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', background: 'var(--bg-surface)',
              fontFamily: 'var(--font-ui)', fontSize: 12, color: 'var(--fg-secondary)', cursor: 'pointer' }}>Clear — applies to {anyLabel.toLowerCase()}</button>
          )}
        </div>
      )}
    </div>
  );
};

// Weekly windows strip — 06:00–22:00 track per day, one bar per window.
const CAV_TL_START = 6 * 60, CAV_TL_END = 22 * 60, CAV_TL_SPAN = CAV_TL_END - CAV_TL_START;
const CAV_TL_MARKS = [6, 10, 14, 18, 22];
const CavTimeline = ({ av, ctxRules, canEdit, onEditDay }) => (
  <div>
    <div style={{ display: 'flex', paddingLeft: 76, marginBottom: 6 }}>
      {CAV_TL_MARKS.map((h, i) => (
        <span key={h} style={{ flex: i === CAV_TL_MARKS.length - 1 ? '0 0 auto' : 1, fontSize: 10.5, color: 'var(--fg-tertiary)', fontVariantNumeric: 'tabular-nums' }}>{String(h).padStart(2, '0')}:00</span>
      ))}
    </div>
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {CAV_DAYS.map((d, i) => {
        const general = ((av.week || [])[i] || {});
        const blocks = general.on ? (general.blocks || []) : [];
        const scoped = ctxRules.filter(r => (r.days || []).includes(i));
        return (
          <div key={d} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '5px 0' }}>
            <span style={{ fontSize: 12.5, color: 'var(--fg-secondary)', width: 64, flexShrink: 0 }}>{d}</span>
            <button onClick={() => canEdit && onEditDay(i)} disabled={!canEdit} title={canEdit ? `Edit ${CAV_DAY_FULL[i]} windows` : 'You do not have permission to edit availability'}
              style={{ position: 'relative', flex: 1, height: 30, borderRadius: 'var(--radius-sm)', cursor: canEdit ? 'pointer' : 'default', padding: 0, border: '1px solid transparent', font: 'inherit', textAlign: 'left',
                transition: 'border-color var(--dur-fast) var(--ease-standard)',
                background: 'repeating-linear-gradient(90deg, var(--muted) 0, var(--muted) calc(100%/16 - 1px), var(--border) calc(100%/16 - 1px), var(--border) calc(100%/16))' }}
              onMouseEnter={(e) => { if (canEdit) e.currentTarget.style.borderColor = 'var(--primary)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'transparent'; }}>
              {blocks.length === 0 && scoped.length === 0 && (
                <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: 'var(--fg-tertiary)' }}>
                  {canEdit ? 'Unavailable · click to add a window' : 'Unavailable'}
                </span>
              )}
              {blocks.map((b, bi) => {
                const left = Math.max(0, (cavMin(b.start) - CAV_TL_START) / CAV_TL_SPAN * 100);
                const width = Math.max(3, (cavMin(b.end) - cavMin(b.start)) / CAV_TL_SPAN * 100);
                return (
                  <span key={bi} style={{ position: 'absolute', top: 3, bottom: 3, left: left + '%', width: width + '%', background: 'var(--primary)', borderRadius: 'var(--radius-sm)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', minWidth: 36, boxShadow: 'var(--shadow-xs)' }}>
                    <span style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--primary-fg)', whiteSpace: 'nowrap', padding: '0 6px', fontVariantNumeric: 'tabular-nums' }}>{b.start}–{b.end}</span>
                  </span>
                );
              })}
              {scoped.map((r, ri) => {
                const left = Math.max(0, (cavMin(r.start) - CAV_TL_START) / CAV_TL_SPAN * 100);
                const width = Math.max(3, (cavMin(r.end) - cavMin(r.start)) / CAV_TL_SPAN * 100);
                return (
                  <span key={'r' + ri} title={cavRuleLabel(r)} style={{ position: 'absolute', top: 3, bottom: 3, left: left + '%', width: width + '%', borderRadius: 'var(--radius-sm)',
                    border: '1px dashed var(--primary)', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', minWidth: 36 }}>
                    <span style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--primary)', whiteSpace: 'nowrap', padding: '0 6px', fontVariantNumeric: 'tabular-nums' }}>{r.start}–{r.end}</span>
                  </span>
                );
              })}
            </button>
          </div>
        );
      })}
    </div>
  </div>
);

const cavRuleLabel = (r) => {
  const parts = [];
  if ((r.locations || []).length) parts.push(r.locations.join(', '));
  if ((r.services || []).length) parts.push(r.services.join(', '));
  if ((r.providers || []).length) parts.push(r.providers.join(', '));
  return parts.length ? parts.join(' · ') : 'Any location, any service';
};

// ── day-window editor ─────────────────────────────────────────────────────────
const CavDayDialog = ({ dayIdx, av, settings, onClose, onSave }) => {
  const start = (av.week || cavBlankWeek())[dayIdx] || { on: false, blocks: [] };
  const [on, setOn] = React.useState(!!start.on && (start.blocks || []).length > 0);
  const [blocks, setBlocks] = React.useState(() => ((start.blocks || []).length ? start.blocks.map(b => ({ ...b })) : [{ start: '09:00', end: '12:00' }]));
  const bad = blocks.findIndex(b => cavMin(b.end) <= cavMin(b.start));
  const overlap = blocks.some((b, i) => blocks.some((o, j) => j > i && cavMin(b.start) < cavMin(o.end) && cavMin(o.start) < cavMin(b.end)));
  const valid = !on || (bad < 0 && !overlap);
  const setBlock = (i, patch) => setBlocks(bs => bs.map((b, j) => j === i ? { ...b, ...patch } : b));
  return (
    <StaffDialog title={`${CAV_DAY_FULL[dayIdx]} availability`} subtitle="When can this client attend on this day?" width={460} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!valid} onClick={() => onSave({ on, blocks: on ? blocks : [] })}>Save</Button>
      </>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Segmented value={on ? 'on' : 'off'} onChange={(v) => setOn(v === 'on')} options={[{ id: 'on', label: 'Available' }, { id: 'off', label: 'Unavailable' }]} />
        {on && blocks.map((b, i) => (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 34px', gap: 10, alignItems: 'end' }}>
            <Field label={i === 0 ? 'From' : ''} span={1}><Select value={b.start} onChange={(e) => setBlock(i, { start: e?.target?.value ?? e })} options={CAV_TIME_OPTS} /></Field>
            <Field label={i === 0 ? 'To' : ''} span={1}><Select value={b.end} onChange={(e) => setBlock(i, { end: e?.target?.value ?? e })} options={CAV_TIME_OPTS} /></Field>
            {blocks.length > 1
              ? <IconBtn icon="trash-2" title="Remove window" onClick={() => setBlocks(bs => bs.filter((_, j) => j !== i))} />
              : <span />}
          </div>
        ))}
        {on && settings.multiWindow && (
          <Button variant="ghost" size="sm" icon="plus" onClick={() => setBlocks(bs => [...bs, { start: '14:00', end: '17:00' }])}>Add another window</Button>
        )}
        {!valid && <span style={{ fontSize: 12.5, color: 'var(--status-error)' }}>{bad >= 0 ? 'Each window must end after it starts.' : 'Windows on the same day cannot overlap.'}</span>}
      </div>
    </StaffDialog>
  );
};

// ── scoped-rule editor ────────────────────────────────────────────────────────
const CavRuleDrawer = ({ rule, settings, onClose, onSave }) => {
  const locations = ((window.locStore ? window.locStore.load() : window.LOCATION_TREE) || []).map(b => b.name);
  const services = ((window.svcStore && window.svcStore.load ? window.svcStore.load().services : window.SERVICES) || []).map(s => s.name);
  const providers = ((window.stfStore ? window.stfStore.load().staff : window.STAFF_MEMBERS) || []).map(s => s.name);
  const [f, setF] = React.useState(() => ({ id: rule?.id || uid('car'), days: rule?.days || [], start: rule?.start || '09:00', end: rule?.end || '12:00',
    locations: rule?.locations || [], services: rule?.services || [], providers: rule?.providers || [], effFrom: rule?.effFrom || '', effTo: rule?.effTo || '', note: rule?.note || '' }));
  const set = (patch) => setF(s => ({ ...s, ...patch }));
  const valid = f.days.length > 0 && cavMin(f.end) > cavMin(f.start);
  return (
    <StaffDrawer title={rule ? 'Edit availability rule' : 'Add availability rule'} subtitle="Extra windows that only apply to certain locations or services" onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!valid} onClick={() => onSave(f)}>{rule ? 'Save rule' : 'Add rule'}</Button>
      </>}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
        <Field label="Days" required span={2} hint="The weekdays this window repeats on.">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {CAV_DAYS.map((d, i) => (
              <Chip key={d} active={f.days.includes(i)} onClick={() => set({ days: f.days.includes(i) ? f.days.filter(x => x !== i) : [...f.days, i] })}>{d}</Chip>
            ))}
          </div>
        </Field>
        <Field label="From" span={1}><Select value={f.start} onChange={(e) => set({ start: e?.target?.value ?? e })} options={CAV_TIME_OPTS} /></Field>
        <Field label="To" span={1}><Select value={f.end} onChange={(e) => set({ end: e?.target?.value ?? e })} options={CAV_TIME_OPTS} /></Field>
        {settings.byLocation && (
          <Field label="Locations" span={2} hint="Leave empty to apply at every location.">
            <CavPicker label="locations" options={locations} value={f.locations} onChange={(v) => set({ locations: v })} anyLabel="Any location" />
          </Field>
        )}
        {settings.byService && (
          <Field label="Services" span={2} hint="Leave empty to apply to every service.">
            <CavPicker label="services" options={services} value={f.services} onChange={(v) => set({ services: v })} anyLabel="Any service" />
          </Field>
        )}
        {settings.byProvider && (
          <Field label="Providers" span={2} hint="Leave empty to apply to every provider.">
            <CavPicker label="providers" options={providers} value={f.providers} onChange={(v) => set({ providers: v })} anyLabel="Any provider" />
          </Field>
        )}
        <Field label="Effective from" span={1} hint="Optional — for temporary arrangements.">
          <CavDatePicker value={f.effFrom} onChange={(v) => set({ effFrom: v })} placeholder="Any time" />
        </Field>
        <Field label="Effective to" span={1}>
          <CavDatePicker value={f.effTo} onChange={(v) => set({ effTo: v })} placeholder="No end date" />
        </Field>
        <Field label="Note" span={2}>
          <TextInput value={f.note} onChange={(e) => set({ note: e.target.value })} placeholder="Why this window exists — e.g. school pick-up, shift work" />
        </Field>
        {!valid && <div style={{ gridColumn: 'span 2', fontSize: 12.5, color: 'var(--status-error)' }}>Pick at least one day, and an end time after the start time.</div>}
      </div>
    </StaffDrawer>
  );
};

// ── exception (away dates) editor ─────────────────────────────────────────────
const CavExceptionDialog = ({ item, onClose, onSave }) => {
  const [range, setRange] = React.useState({ from: item?.from || '', to: item?.to || '' });
  const [reason, setReason] = React.useState(item?.reason || '');
  const valid = range.from && range.to && range.to >= range.from;
  return (
    <StaffDialog title={item ? 'Edit away period' : 'Add away period'} subtitle="Dates this client cannot attend at all" width={440} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!valid} onClick={() => onSave({ id: item?.id || uid('cax'), from: range.from, to: range.to, reason: reason.trim() || 'Away' })}>Save</Button>
      </>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Field label="Dates" required span={2}>
          <CavDateRangePicker value={range} onApply={setRange} placeholder="Select dates" />
        </Field>
        <Field label="Reason" span={2} hint="Shown to staff when booking — keep it non-clinical.">
          <TextInput value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Away — family holiday" />
        </Field>
      </div>
    </StaffDialog>
  );
};

// ── the Schedule tab ──────────────────────────────────────────────────────────
// Slim strip on a tracked client's Schedule tab: states that booking guards this client,
// and is the way back out. Only roles allowed to change tracking see it.
const CavTrackStrip = ({ first, onStop }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '9px 14px', borderRadius: 'var(--radius-lg)', border: '1px dashed var(--border)' }}>
    <Icon name="eye" size={13} color="var(--fg-tertiary)" style={{ flexShrink: 0 }} />
    <span style={{ flex: 1, minWidth: 0, fontSize: 11.5, color: 'var(--fg-tertiary)', lineHeight: 1.55 }}>
      Availability is tracked for {first} — booking screens check against what's below.
    </span>
    <Button variant="ghost" size="sm" icon="eye-off" onClick={onStop}>Stop tracking</Button>
  </div>
);

const CavStopTrackingDialog = ({ name, first, onClose, onConfirm }) => (
  <StaffDialog title={`Stop tracking availability for ${name}?`} subtitle="Their recorded availability is kept, but nothing will check it." width={460} onClose={onClose}
    footer={<>
      <Button variant="secondary" onClick={onClose}>Keep tracking</Button>
      <Button variant="danger" icon="eye-off" onClick={onConfirm}>Stop tracking</Button>
    </>}>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 11, fontSize: 12.5, color: 'var(--fg-secondary)', lineHeight: 1.6 }}>
      {[
        [`Booking ${first} at any time stops raising a warning or a block.`, 'calendar'],
        ['Their windows disappear from the booking drawer and the re-confirm prompt stops.', 'eye-off'],
        [`${first} is no longer asked for availability at intake or in the portal.`, 'globe'],
      ].map(([t, icon]) => (
        <div key={t} style={{ display: 'flex', alignItems: 'flex-start', gap: 9 }}>
          <Icon name={icon} size={14} color="var(--fg-tertiary)" style={{ marginTop: 2, flexShrink: 0 }} />
          <span>{t}</span>
        </div>
      ))}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: '11px 13px', marginTop: 3, borderRadius: 'var(--radius-lg)', border: '1px solid var(--border)', background: 'var(--muted)' }}>
        <Icon name="shield" size={14} color="var(--fg-tertiary)" style={{ marginTop: 2, flexShrink: 0 }} />
        <span style={{ fontSize: 12 }}>Every window, away period and preference is retained, and this change is written to the audit log against {name}'s record.</span>
      </div>
    </div>
  </StaffDialog>
);

const ClientScheduleTab = ({ c, onSave, onSetTracked }) => {
  const settings = useCavSettings();
  const cfg = useTerms();
  const canEdit = cavCanEdit(settings);
  const canTrack = cavCanTrack(settings);
  const tracked = cavTracked(c, settings);
  const av = clientAvailability(c) || { week: cavBlankWeek(), rules: [], exceptions: [], prefs: {} };
  const [dayEdit, setDayEdit] = React.useState(null);
  const [ruleEdit, setRuleEdit] = React.useState(null);   // { rule } | { rule: null }
  const [excEdit, setExcEdit] = React.useState(null);
  const [requested, setRequested] = React.useState(false);
  const [confirmStop, setConfirmStop] = React.useState(false);
  const has = cavHasAvailability(av);
  const first = c.name.split(' ')[0];

  // HIPAA: viewing a client's availability is an access to their scheduling record.
  React.useEffect(() => {
    if (window.logAudit) window.logAudit({ action: 'viewed', resourceType: 'Clients', resource: c.name,
      page: `Clients › ${c.name} › Schedule`, summary: `Viewed availability for ${c.name}` });
  }, [c.id]);

  const commit = (patch, summary, diff) => {
    const next = { ...av, ...patch, updatedBy: 'Alex Morgan', updatedAt: '1 Aug 2026', confirmedAt: patch.confirmedAt || av.confirmedAt || cavISO(new Date()) };
    onSave(next, { summary, diff });
  };
  const saveDay = (dayIdx, val) => {
    const week = (av.week && av.week.length === 7 ? av.week : cavBlankWeek()).map((d, i) => i === dayIdx ? val : d);
    const label = val.on && val.blocks.length ? val.blocks.map(b => `${b.start}–${b.end}`).join(', ') : 'Unavailable';
    commit({ week }, `Set ${CAV_DAY_FULL[dayIdx]} availability for ${c.name} to ${label}`,
      [{ field: `${CAV_DAY_FULL[dayIdx]} availability`, before: describeDay(av.week && av.week[dayIdx]), after: label }]);
    setDayEdit(null);
  };
  const saveRule = (r) => {
    const rules = (av.rules || []).some(x => x.id === r.id) ? av.rules.map(x => x.id === r.id ? r : x) : [...(av.rules || []), r];
    commit({ rules }, `${(av.rules || []).some(x => x.id === r.id) ? 'Updated' : 'Added'} an availability rule for ${c.name} (${cavRuleLabel(r)})`);
    setRuleEdit(null);
  };
  const deleteRule = (r) => commit({ rules: (av.rules || []).filter(x => x.id !== r.id) }, `Removed an availability rule for ${c.name} (${cavRuleLabel(r)})`);
  const saveExc = (x) => {
    const exceptions = (av.exceptions || []).some(e => e.id === x.id) ? av.exceptions.map(e => e.id === x.id ? x : e) : [...(av.exceptions || []), x];
    commit({ exceptions }, `Recorded ${c.name} away ${cavFmtISO(x.from)} – ${cavFmtISO(x.to)}`);
    setExcEdit(null);
  };
  const deleteExc = (x) => commit({ exceptions: (av.exceptions || []).filter(e => e.id !== x.id) }, `Removed an away period for ${c.name}`);
  const setPrefs = (patch) => commit({ prefs: { ...(av.prefs || {}), ...patch } }, `Updated booking preferences for ${c.name}`);
  const reconfirm = () => commit({ confirmedAt: cavISO(new Date()) }, `Re-confirmed availability with ${c.name}`);
  const quickFill = (q) => commit({ week: cavQuickWeek(q) }, `Set ${c.name}'s availability from the “${q.label}” starting pattern`,
    [{ field: 'Weekly availability', before: 'None on record', after: `${q.label} (${q.start}–${q.end})` }]);
  const resolvePending = (approve) => commit({ pending: null, confirmedAt: approve ? cavISO(new Date()) : av.confirmedAt },
    `${approve ? 'Approved' : 'Declined'} client-submitted availability for ${c.name}`);

  const staleDays = cavDaysSince(av.confirmedAt);
  const stale = settings.freshnessDays > 0 && staleDays != null && staleDays > settings.freshnessDays;
  const hrs = cavHours(av);
  const nextWindow = nextAvailableLabel(av);
  const showRules = settings.byLocation || settings.byService || settings.byProvider;

  // Not tracked: no windows, no stale prompt, no portal request — just why, and the way in.
  // The tab itself stays put, because this panel is where the include control lives.
  if (!tracked) {
    const why = settings.scopeMode === 'selected'
      ? `Your clinic tracks availability for selected ${term('client', 'plural', cfg).toLowerCase()} only, and ${first} isn't one of them yet.`
      : settings.scopeMode === 'new'
        ? `Your clinic started tracking availability after ${first}'s record was created, so they were left out. You can add them any time.`
        : `${first} has been excluded from availability tracking.`;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ background: 'var(--bg-surface)', border: '1px dashed var(--border)', borderRadius: 'var(--radius-xl)', padding: '40px 28px', textAlign: 'center' }}>
          <span style={{ width: 46, height: 46, borderRadius: '50%', background: 'var(--muted)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 14 }}>
            <Icon name="eye-off" size={19} color="var(--fg-tertiary)" />
          </span>
          <div style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--fg)', marginBottom: 5 }}>Availability isn't tracked for {first}</div>
          <p style={{ margin: '0 auto 18px', maxWidth: 420, fontSize: 12.5, color: 'var(--fg-secondary)', lineHeight: 1.6 }}>
            {why} No booking screen checks their availability, and they are never asked to provide it.
          </p>
          {canTrack
            ? <Button variant="primary" size="sm" icon="check" onClick={() => onSetTracked && onSetTracked(true)}>Start tracking availability</Button>
            : <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>
                Ask {settings.trackMinRole === 'admin' ? 'an administrator' : 'a manager'} to include {first} — your role can't change who is tracked.
              </div>}
          {has && (
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, margin: '22px auto 0', maxWidth: 440, padding: '11px 13px', textAlign: 'left',
              borderRadius: 'var(--radius-lg)', border: '1px solid var(--border)', background: 'var(--muted)' }}>
              <Icon name="archive" size={14} color="var(--fg-tertiary)" style={{ marginTop: 2, flexShrink: 0 }} />
              <span style={{ fontSize: 11.5, color: 'var(--fg-secondary)', lineHeight: 1.6 }}>
                {(av.exceptions || []).length
                  ? `${cavHours(av)}h of weekly availability and ${av.exceptions.length} away period${av.exceptions.length === 1 ? '' : 's'} are still on file`
                  : `${cavHours(av)}h of weekly availability is still on file`}
                {av.updatedAt ? `, last updated ${av.updatedAt}` : ''}. Nothing was deleted — it comes back exactly as it was if you start tracking again.
              </span>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!has) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {canTrack && <CavTrackStrip first={first} onStop={() => setConfirmStop(true)} />}
        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', padding: '44px 28px', textAlign: 'center' }}>
          <span style={{ width: 46, height: 46, borderRadius: '50%', background: 'var(--muted)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 14 }}>
            <Icon name="clock" size={20} color="var(--fg-tertiary)" />
          </span>
          <div style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--fg)', marginBottom: 5 }}>No availability on record</div>
          <p style={{ margin: '0 auto 18px', maxWidth: 400, fontSize: 12.5, color: 'var(--fg-secondary)', lineHeight: 1.6 }}>
            Capture when {c.name.split(' ')[0]} can attend and every booking screen will check against it — so you stop offering slots that get declined.
          </p>
          <div style={{ display: 'flex', gap: 9, justifyContent: 'center', flexWrap: 'wrap' }}>
            <Button variant="primary" size="sm" icon="plus" disabled={!canEdit} onClick={() => setDayEdit(0)}>Add availability</Button>
            {settings.clientSubmitted && (
              <Button variant="secondary" size="sm" icon={requested ? 'check' : 'send'} disabled={requested}
                onClick={() => { setRequested(true); if (window.logAudit) window.logAudit({ action: 'changed', resourceType: 'Clients', resource: c.name, page: `Clients › ${c.name} › Schedule`, summary: `Sent an availability request to ${c.name}` }); }}>
                {requested ? 'Request sent' : 'Request from client'}
              </Button>
            )}
          </div>
          {canEdit && (
            <div style={{ marginTop: 22, paddingTop: 18, borderTop: '1px solid var(--border)' }}>
              <div style={{ fontSize: 11.5, fontWeight: 600, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', marginBottom: 10 }}>Or start from a common pattern</div>
              <div style={{ display: 'flex', gap: 7, justifyContent: 'center', flexWrap: 'wrap' }}>
                {CAV_QUICKFILL.map(q => (
                  <Chip key={q.id} onClick={() => quickFill(q)}>{q.label}</Chip>
                ))}
              </div>
              <p style={{ margin: '11px auto 0', maxWidth: 380, fontSize: 11.5, color: 'var(--fg-tertiary)', lineHeight: 1.55 }}>
                Fills the week so you can adjust a day or two instead of building it from scratch.
              </p>
            </div>
          )}
          {!canEdit && <div style={{ marginTop: 14, fontSize: 11.5, color: 'var(--fg-tertiary)' }}>Your role can view availability but not edit it.</div>}
        </div>
        {dayEdit != null && <CavDayDialog dayIdx={dayEdit} av={av} settings={settings} onClose={() => setDayEdit(null)} onSave={(v) => saveDay(dayEdit, v)} />}
        {confirmStop && <CavStopTrackingDialog name={c.name} first={first} onClose={() => setConfirmStop(false)}
          onConfirm={() => { setConfirmStop(false); onSetTracked && onSetTracked(false); }} />}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <style>{`@keyframes cavPop{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}@media (prefers-reduced-motion: reduce){[style*="cavPop"]{animation:none !important}}`}</style>

      {canTrack && <CavTrackStrip first={first} onStop={() => setConfirmStop(true)} />}

      {av.pending && settings.clientSubmitted && settings.requireApproval && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 11, padding: '13px 16px', borderRadius: 'var(--radius-xl)', border: '1px solid var(--primary)', background: 'var(--primary-subtle)' }}>
          <Icon name="inbox" size={15} color="var(--primary)" style={{ marginTop: 2, flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)' }}>{c.name.split(' ')[0]} submitted new availability</div>
            <div style={{ fontSize: 12, color: 'var(--fg-secondary)', lineHeight: 1.55, marginTop: 2 }}>{av.pending.summary} · {av.pending.by}, {av.pending.submittedAt}</div>
          </div>
          <div style={{ display: 'flex', gap: 7, flexShrink: 0 }}>
            <Button variant="secondary" size="sm" disabled={!canEdit} onClick={() => resolvePending(false)}>Decline</Button>
            <Button variant="primary" size="sm" icon="check" disabled={!canEdit} onClick={() => resolvePending(true)}>Approve</Button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
        <StatCard icon="clock" value={`${hrs}h`} label="Available per week" />
        <StatCard icon="calendar" value={nextWindow} label="Next window" />
        <StatCard icon="sliders" value={(av.rules || []).length} label="Scoped rules" />
        <StatCard icon="sun" value={(av.exceptions || []).length} label="Away periods" />
      </div>

      {stale && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 15px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--status-warning)', background: 'var(--status-warning-subtle)' }}>
          <Icon name="alert-triangle" size={14} color="var(--status-warning)" />
          <span style={{ flex: 1, fontSize: 12.5, color: 'var(--fg-secondary)' }}>
            Last confirmed {cavFmtISO(av.confirmedAt)} — {staleDays} days ago. Check it's still accurate at the next visit.
          </span>
          <Button variant="secondary" size="sm" icon="check" disabled={!canEdit} onClick={reconfirm}>Still accurate</Button>
        </div>
      )}

      <CavCard title="Weekly availability" icon="clock"
        subtitle={`Applies everywhere unless a rule below narrows it${settings.multiWindow ? ' · more than one window per day is allowed' : ''}`}
        action={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
          <Badge status={av.source === 'client' ? 'confirmed' : 'draft'} label={av.source === 'client' ? 'Client-provided' : 'Staff-recorded'} />
          <span style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>Confirmed {cavFmtISO(av.confirmedAt) || '—'}</span>
        </span>}>
        <CavTimeline av={av} ctxRules={av.rules || []} canEdit={canEdit} onEditDay={setDayEdit} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)', fontSize: 11.5, color: 'var(--fg-tertiary)', flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span style={{ width: 14, height: 9, borderRadius: 3, background: 'var(--primary)' }} />General availability</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span style={{ width: 14, height: 9, borderRadius: 3, border: '1px dashed var(--primary)', background: 'var(--primary-subtle)' }} />Scoped rule</span>
          <span style={{ flex: 1 }} />
          <span>Updated by {av.updatedBy || '—'}, {av.updatedAt || '—'}</span>
        </div>
      </CavCard>

      {showRules && (
        <CavCard title="Location & service rules" icon="sliders"
          subtitle="Windows that only count for certain locations, services or providers"
          action={<Button variant="ghost" size="sm" icon="plus" disabled={!canEdit} onClick={() => setRuleEdit({ rule: null })}>Add rule</Button>}>
          {(av.rules || []).length === 0
            ? <div style={{ fontSize: 12.5, color: 'var(--fg-tertiary)', lineHeight: 1.6 }}>
                No scoped rules — the weekly availability above applies to every location and {term('service', 'singular', cfg).toLowerCase()}.
                Add a rule when a client can only attend a specific branch or treatment at a certain time.
              </div>
            : <div style={{ display: 'flex', flexDirection: 'column' }}>
                {av.rules.map((r, i) => (
                  <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 0', borderBottom: i < av.rules.length - 1 ? '1px solid var(--border)' : 'none' }}>
                    <div style={{ display: 'flex', gap: 4, width: 168, flexShrink: 0, flexWrap: 'wrap' }}>
                      {CAV_DAYS.map((d, di) => (
                        <span key={d} style={{ fontSize: 10, fontWeight: 600, padding: '2px 5px', borderRadius: 'var(--radius-xs)', fontVariantNumeric: 'tabular-nums',
                          background: (r.days || []).includes(di) ? 'var(--primary-subtle)' : 'transparent', color: (r.days || []).includes(di) ? 'var(--primary)' : 'var(--fg-tertiary)' }}>{d}</span>
                      ))}
                    </div>
                    <div style={{ width: 108, flexShrink: 0, fontSize: 12.5, color: 'var(--fg)', fontVariantNumeric: 'tabular-nums' }}>{r.start}–{r.end}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cavRuleLabel(r)}</div>
                      {(r.note || r.effFrom || r.effTo) && (
                        <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {[r.note, (r.effFrom || r.effTo) ? `${r.effFrom ? cavFmtISO(r.effFrom) : 'Now'} – ${r.effTo ? cavFmtISO(r.effTo) : 'ongoing'}` : ''].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </div>
                    {canEdit && (
                      <span style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                        <IconBtn icon="edit-2" title="Edit rule" onClick={() => setRuleEdit({ rule: r })} />
                        <IconBtn icon="trash-2" title="Remove rule" danger onClick={() => deleteRule(r)} />
                      </span>
                    )}
                  </div>
                ))}
              </div>}
        </CavCard>
      )}

      {settings.exceptions && (
        <CavCard title="Away periods" icon="sun" subtitle="Dates the client cannot attend — bookings inside these dates are blocked"
          action={<Button variant="ghost" size="sm" icon="plus" disabled={!canEdit} onClick={() => setExcEdit({ item: null })}>Add dates</Button>}>
          {(av.exceptions || []).length === 0
            ? <div style={{ fontSize: 12.5, color: 'var(--fg-tertiary)' }}>No away periods on file.</div>
            : <div style={{ display: 'flex', flexDirection: 'column' }}>
                {av.exceptions.map((x, i) => (
                  <div key={x.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', borderBottom: i < av.exceptions.length - 1 ? '1px solid var(--border)' : 'none' }}>
                    <Icon name="calendar" size={14} color="var(--fg-tertiary)" />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, color: 'var(--fg)' }}>{cavFmtISO(x.from)} – {cavFmtISO(x.to)}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>{x.reason}</div>
                    </div>
                    {canEdit && (
                      <span style={{ display: 'flex', gap: 4 }}>
                        <IconBtn icon="edit-2" title="Edit" onClick={() => setExcEdit({ item: x })} />
                        <IconBtn icon="trash-2" title="Remove" danger onClick={() => deleteExc(x)} />
                      </span>
                    )}
                  </div>
                ))}
              </div>}
        </CavCard>
      )}

      {settings.prefs && (
        <CavCard title="Booking preferences" icon="settings" subtitle="Soft guidance shown to whoever books — not a hard limit unless enforcement says so">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14, pointerEvents: canEdit ? 'auto' : 'none', opacity: canEdit ? 1 : 0.65 }}>
            <Field label={`Max ${term('service', 'plural', cfg).toLowerCase()} per week`} span={1} hint="0 = no limit">
              <NumberInput min={0} max={14} value={(av.prefs || {}).maxPerWeek ?? 0} disabled={!canEdit} onChange={(e) => setPrefs({ maxPerWeek: Number(e.target.value) })} />
            </Field>
            <Field label="Minimum notice" span={1}>
              <Select value={String((av.prefs || {}).minNoticeHours ?? 0)} onChange={(e) => setPrefs({ minNoticeHours: Number(e.target.value) })}
                options={[{ value: '0', label: 'No minimum' }, { value: '24', label: '24 hours' }, { value: '48', label: '48 hours' }, { value: '72', label: '3 days' }]} />
            </Field>
            <Field label="Preferred time of day" span={1}>
              <Select value={(av.prefs || {}).timeOfDay || 'any'} onChange={(e) => setPrefs({ timeOfDay: e.target.value })}
                options={[{ value: 'any', label: 'No preference' }, { value: 'morning', label: 'Morning' }, { value: 'afternoon', label: 'Afternoon' }, { value: 'evening', label: 'Evening' }]} />
            </Field>
            <Field label="Booking outside availability" span={1} hint={`Organization default: ${{ allow: 'allow', warn: 'warn', block: 'block' }[settings.enforcement]}`}>
              <Select value={(av.prefs || {}).enforcement || 'inherit'} onChange={(e) => setPrefs({ enforcement: e.target.value })}
                options={[{ value: 'inherit', label: 'Use organization default' }, { value: 'warn', label: 'Warn the booker' }, { value: 'block', label: 'Block the booking' }]} />
            </Field>
            <Field label="Scheduling note" span={2}>
              <TextInput value={(av.prefs || {}).note || ''} disabled={!canEdit} placeholder="Context for the front desk — e.g. needs the accessible entrance, arrives by transit"
                onChange={(e) => setPrefs({ note: e.target.value })} />
            </Field>
          </div>
        </CavCard>
      )}

      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: '11px 15px', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', background: 'var(--bg-surface)' }}>
        <Icon name="shield" size={13} color="var(--fg-tertiary)" style={{ marginTop: 2, flexShrink: 0 }} />
        <span style={{ fontSize: 11.5, color: 'var(--fg-tertiary)', lineHeight: 1.6 }}>
          Availability is part of this {term('client', 'singular', cfg).toLowerCase()}'s record — every view and change is written to the audit log, and only roles with access to the chart can see it.
          What's set here is used when booking; it is never shown to other clients.
        </span>
      </div>

      {dayEdit != null && <CavDayDialog dayIdx={dayEdit} av={av} settings={settings} onClose={() => setDayEdit(null)} onSave={(v) => saveDay(dayEdit, v)} />}
      {ruleEdit && <CavRuleDrawer rule={ruleEdit.rule} settings={settings} onClose={() => setRuleEdit(null)} onSave={saveRule} />}
      {excEdit && <CavExceptionDialog item={excEdit.item} onClose={() => setExcEdit(null)} onSave={saveExc} />}
      {confirmStop && <CavStopTrackingDialog name={c.name} first={first} onClose={() => setConfirmStop(false)}
        onConfirm={() => { setConfirmStop(false); onSetTracked && onSetTracked(false); }} />}
    </div>
  );
};

const describeDay = (d) => (d && d.on && (d.blocks || []).length ? d.blocks.map(b => `${b.start}–${b.end}`).join(', ') : 'Unavailable');
const nextAvailableLabel = (av) => {
  const today = new Date(window.CAL_NOW || Date.now());
  for (let i = 0; i < 14; i++) {
    const d = new Date(today); d.setDate(d.getDate() + i);
    if (cavExceptionOn(av, cavISO(d))) continue;
    const w = cavWindows(av, cavDow(d));
    if (w.length) return `${i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : CAV_DAYS[cavDow(d)]} ${w[0].start}`;
  }
  return 'None';
};

// ── organization settings panel ───────────────────────────────────────────────
const CavSettingRow = ({ icon, title, desc, control, danger }) => (
  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 18, padding: '15px 20px', borderTop: '1px solid var(--border)' }}>
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0 }}>
      {icon && <span style={{ width: 30, height: 30, borderRadius: 'var(--radius-md)', background: 'var(--muted)', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 1 }}>
        <Icon name={icon} size={14} color="var(--fg-secondary)" />
      </span>}
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: danger ? 'var(--destructive)' : 'var(--fg)', marginBottom: desc ? 3 : 0 }}>{title}</div>
        {desc && <p style={{ margin: 0, fontSize: 12, color: 'var(--fg-tertiary)', lineHeight: 1.55, maxWidth: 440 }}>{desc}</p>}
      </div>
    </div>
    <div style={{ flexShrink: 0 }}>{control}</div>
  </div>
);
const CavSettingsCard = ({ title, desc, children }) => (
  <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
    <div style={{ padding: '16px 20px 13px' }}>
      <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--fg)' }}>{title}</div>
      {desc && <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fg-tertiary)', lineHeight: 1.5, maxWidth: 520 }}>{desc}</p>}
    </div>
    {children}
  </div>
);
const CavToggle = ({ value, onChange, disabled }) => (
  <Segmented value={value ? 'on' : 'off'} onChange={(v) => onChange(v === 'on')} disabled={disabled} options={[{ id: 'off', label: 'Off' }, { id: 'on', label: 'On' }]} />
);

// Master switch — org-wide, so it sits outside the settings cards it governs.
const CavMasterSwitch = ({ on, canConfigure, clientTerm, clientPlural, count, trackedCount, scopeLabel, onToggle }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '18px 20px', marginBottom: 16,
    background: 'var(--bg-surface)', border: `1px solid ${on ? 'var(--primary)' : 'var(--border)'}`,
    borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', transition: `border-color var(--dur-base) var(--ease-standard)` }}>
    <span style={{ width: 38, height: 38, flexShrink: 0, borderRadius: 'var(--radius-lg)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      background: on ? 'var(--primary-subtle)' : 'var(--muted)', transition: `background var(--dur-base) var(--ease-standard)` }}>
      <Icon name="clock" size={17} color={on ? 'var(--primary)' : 'var(--fg-tertiary)'} />
    </span>
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 3 }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--fg)' }}>Availability tracking</span>
        <Badge status={on ? 'confirmed' : 'draft'} label={on ? 'On' : 'Off'} />
      </div>
      <p style={{ margin: 0, fontSize: 12, color: 'var(--fg-tertiary)', lineHeight: 1.55, maxWidth: 470 }}>
        {on
          ? `${scopeLabel} — ${(trackedCount || 0).toLocaleString()} of ${count.toLocaleString()} ${clientPlural} tracked. Their records get a Schedule tab and booking screens check against it.`
          : `No Schedule tab on any ${clientTerm} record, and booking never checks availability. Turn it on to choose which ${clientPlural} it applies to — anything already recorded is kept.`}
      </p>
    </div>
    <span style={{ flexShrink: 0 }} title={canConfigure ? undefined : 'Only an administrator or owner can switch availability tracking on or off.'}>
      <CavToggle value={on} disabled={!canConfigure} onChange={onToggle} />
    </span>
  </div>
);

// Turning tracking off is org-wide and cross-page, so it confirms and spells out the impact.
const CavDisableDialog = ({ clientTerm, clientPlural, count, onClose, onConfirm }) => (
  <StaffDialog title="Turn off availability tracking?" subtitle="This changes what every member of staff sees." width={480} onClose={onClose}
    footer={<>
      <Button variant="secondary" onClick={onClose}>Keep it on</Button>
      <Button variant="danger" icon="power" onClick={onConfirm}>Turn off</Button>
    </>}>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 11, fontSize: 12.5, color: 'var(--fg-secondary)', lineHeight: 1.6 }}>
      {[
        [`The Schedule tab disappears from every ${clientTerm} record${count ? `, including the ${count.toLocaleString()} currently tracked` : ''}.`, 'eye-off'],
        ['Booking stops checking availability — no fit banner, no warnings, no blocks.', 'calendar'],
        ['Any intake or portal step that collects availability is removed.', 'clipboard'],
      ].map(([t, icon]) => (
        <div key={t} style={{ display: 'flex', alignItems: 'flex-start', gap: 9 }}>
          <Icon name={icon} size={14} color="var(--fg-tertiary)" style={{ marginTop: 2, flexShrink: 0 }} />
          <span>{t}</span>
        </div>
      ))}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: '11px 13px', marginTop: 3, borderRadius: 'var(--radius-lg)', border: '1px solid var(--border)', background: 'var(--muted)' }}>
        <Icon name="shield" size={14} color="var(--fg-tertiary)" style={{ marginTop: 2, flexShrink: 0 }} />
        <span style={{ fontSize: 12 }}>Nothing is deleted. Every recorded window, away period and preference is retained — including for {clientPlural} who are not tracked — and comes back exactly as it was if you turn tracking on again.</span>
      </div>
    </div>
  </StaffDialog>
);

// The three answers to "who does this apply to?" — asked when tracking is switched on,
// and changeable afterwards. Each one only sets the DEFAULT; per-client toggles override it.
const cavScopeOptions = (plural, total) => [
  { id: 'all', icon: 'users', label: `All ${plural}`,
    desc: `Existing and new. All ${total.toLocaleString()} records get a Schedule tab, and every booking is checked.` },
  { id: 'new', icon: 'user-plus', label: `Only ${plural} added from now on`,
    desc: `The ${total.toLocaleString()} existing records stay untracked until someone includes them. Rolls the feature out without a backlog to fill in.` },
  { id: 'selected', icon: 'check-square', label: `Selected ${plural} only`,
    desc: 'Nobody is tracked until you pick them — from the roster in these settings, or from a record\'s Schedule tab.' },
];
const CavScopeChoice = ({ value, onChange, plural, total }) => (
  <div role="radiogroup" aria-label="Who availability tracking applies to" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
    {cavScopeOptions(plural, total).map(o => {
      const on = value === o.id;
      return (
        <button key={o.id} role="radio" aria-checked={on} onClick={() => onChange(o.id)}
          style={{ display: 'flex', alignItems: 'flex-start', gap: 11, padding: '12px 14px', textAlign: 'left', cursor: 'pointer', font: 'inherit',
            borderRadius: 'var(--radius-lg)', border: `1px solid ${on ? 'var(--primary)' : 'var(--border)'}`, background: on ? 'var(--primary-subtle)' : 'var(--bg-surface)',
            transition: 'border-color var(--dur-fast) var(--ease-standard), background var(--dur-fast) var(--ease-standard)' }}>
          <span style={{ width: 16, height: 16, marginTop: 1, borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
            border: `1px solid ${on ? 'var(--primary)' : 'var(--input)'}`, background: on ? 'var(--primary)' : 'var(--bg-surface)' }}>
            {on && <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--primary-fg)' }} />}
          </span>
          <span style={{ minWidth: 0 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, fontWeight: 600, color: 'var(--fg)' }}>
              <Icon name={o.icon} size={13} color={on ? 'var(--primary)' : 'var(--fg-tertiary)'} />{o.label}
            </span>
            <span style={{ display: 'block', marginTop: 3, fontSize: 11.5, color: 'var(--fg-tertiary)', lineHeight: 1.55 }}>{o.desc}</span>
          </span>
        </button>
      );
    })}
  </div>
);

// Switching tracking on is where the scope question is asked — picking clients first would
// be backwards, so choosing them is offered as a shortcut, never a required step.
const CavEnableDialog = ({ clientTerm, plural, total, current, stamped, onClose, onConfirm }) => {
  const [mode, setMode] = React.useState(current || 'all');
  const resets = stamped > 0 && !(mode === 'new' && current === 'new');
  return (
    <StaffDialog title="Turn on availability tracking" subtitle={`Choose which ${plural} it applies to. You can change this later.`} width={540} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        {mode === 'selected' && <Button variant="secondary" icon="users" onClick={() => onConfirm(mode, true)}>Turn on &amp; choose</Button>}
        <Button variant="primary" icon="power" onClick={() => onConfirm(mode, false)}>Turn on tracking</Button>
      </>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <CavScopeChoice value={mode} onChange={setMode} plural={plural} total={total} />
        {resets && (
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: '10px 13px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--status-warning)', background: 'var(--status-warning-subtle)' }}>
            <Icon name="alert-triangle" size={13} color="var(--status-warning)" style={{ marginTop: 2, flexShrink: 0 }} />
            <span style={{ fontSize: 11.5, color: 'var(--fg-secondary)', lineHeight: 1.6 }}>
              This resets the {stamped.toLocaleString()} individual include/exclude {stamped === 1 ? 'choice' : 'choices'} already recorded on {clientTerm} records, so the new scope starts clean. Recorded availability is untouched.
            </span>
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: '10px 13px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border)', background: 'var(--muted)' }}>
          <Icon name="info" size={13} color="var(--fg-tertiary)" style={{ marginTop: 2, flexShrink: 0 }} />
          <span style={{ fontSize: 11.5, color: 'var(--fg-secondary)', lineHeight: 1.6 }}>
            Whichever you pick, any single {clientTerm} can be included or excluded on their own record — that choice always wins over this setting.
          </span>
        </div>
      </div>
    </StaffDialog>
  );
};

// Changing scope after the fact carries the same reset, so it confirms rather than applying
// straight from the settings row.
const CavScopeDialog = ({ clientTerm, plural, total, current, stamped, onClose, onConfirm }) => {
  const [mode, setMode] = React.useState(current);
  const resets = stamped > 0 && mode !== current;
  return (
    <StaffDialog title={`Who availability tracking applies to`} subtitle="Sets the default for every record without its own choice." width={540} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={mode === current} onClick={() => onConfirm(mode)}>Apply</Button>
      </>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <CavScopeChoice value={mode} onChange={setMode} plural={plural} total={total} />
        {resets && (
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: '10px 13px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--status-warning)', background: 'var(--status-warning-subtle)' }}>
            <Icon name="alert-triangle" size={13} color="var(--status-warning)" style={{ marginTop: 2, flexShrink: 0 }} />
            <span style={{ fontSize: 11.5, color: 'var(--fg-secondary)', lineHeight: 1.6 }}>
              The {stamped.toLocaleString()} individual include/exclude {stamped === 1 ? 'choice' : 'choices'} on {clientTerm} records will be cleared so the new scope applies evenly. Recorded availability is untouched.
            </span>
          </div>
        )}
      </div>
    </StaffDialog>
  );
};

// The roster: the same per-client flag as the profile toggle, seen across the whole book.
// Searchable, filterable and paged because a network practice has thousands of records,
// and bulk actions apply to every match rather than only the visible page.
const CAV_ROSTER_PAGE = 8;
const CavRosterDialog = ({ settings, clientTerm, plural, canTrack, onClose, onChanged }) => {
  const [clients, setClients] = React.useState(() => cavAllClients());
  const [q, setQ] = React.useState('');
  const [filter, setFilter] = React.useState('all');
  const [page, setPage] = React.useState(0);
  const refresh = () => { setClients(cavAllClients()); onChanged && onChanged(); };
  const matches = clients.filter(c => {
    const t = cavTracked(c, settings);
    if (filter === 'tracked' && !t) return false;
    if (filter === 'untracked' && t) return false;
    const s = q.trim().toLowerCase();
    return !s || c.name.toLowerCase().includes(s) || String(c.displayNo || '').toLowerCase().includes(s) || String(c.email || '').toLowerCase().includes(s);
  });
  const pages = Math.max(1, Math.ceil(matches.length / CAV_ROSTER_PAGE));
  const safePage = Math.min(page, pages - 1);
  const shown = matches.slice(safePage * CAV_ROSTER_PAGE, safePage * CAV_ROSTER_PAGE + CAV_ROSTER_PAGE);
  const trackedTotal = clients.filter(c => cavTracked(c, settings)).length;
  const bulk = (val) => { cavSetTracked(matches.map(c => c.id), val); refresh(); };
  const filters = [{ id: 'all', label: `All ${clients.length.toLocaleString()}` }, { id: 'tracked', label: 'Tracked' }, { id: 'untracked', label: 'Not tracked' }];

  return (
    <StaffDialog title={`Tracked ${plural}`} width={640} onClose={onClose}
      subtitle={canTrack ? `Include or exclude individual ${plural}. Overrides the scope setting.` : `Your role can view who is tracked but not change it.`}
      footer={<>
        <span style={{ flex: 1, fontSize: 12, color: 'var(--fg-tertiary)' }}>
          {trackedTotal.toLocaleString()} of {clients.length.toLocaleString()} {plural} tracked
        </span>
        <Button variant="primary" onClick={onClose}>Done</Button>
      </>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} placeholder={`Search name, record number or email…`}
            style={{ ...FIELD_INPUT, flex: 1, minWidth: 200, padding: '7px 11px', fontSize: 12.5 }} />
          <div style={{ display: 'flex', gap: 6 }}>
            {filters.map(f => <Chip key={f.id} active={filter === f.id} onClick={() => { setFilter(f.id); setPage(0); }}>{f.label}</Chip>)}
          </div>
        </div>

        {canTrack && matches.length > 0 && (q.trim() || filter !== 'all') && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '8px 12px', borderRadius: 'var(--radius-md)', background: 'var(--muted)' }}>
            <span style={{ flex: 1, fontSize: 11.5, color: 'var(--fg-secondary)' }}>{matches.length.toLocaleString()} {matches.length === 1 ? 'match' : 'matches'}</span>
            <Button variant="ghost" size="sm" icon="check" onClick={() => bulk(true)}>Track all matching</Button>
            <Button variant="ghost" size="sm" icon="eye-off" onClick={() => bulk(false)}>Exclude all matching</Button>
          </div>
        )}

        <div style={{ maxHeight: 340, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)' }}>
          {shown.length === 0
            ? <div style={{ padding: '32px 20px', textAlign: 'center', fontSize: 12.5, color: 'var(--fg-tertiary)' }}>
                {clients.length === 0 ? `No ${plural} yet.` : `No ${plural} match “${q}”.`}
              </div>
            : shown.map((c, i) => {
                const t = cavTracked(c, settings);
                const av = clientAvailability(c);
                const onFile = cavHasAvailability(av);
                return (
                  <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '9px 12px', borderTop: i ? '1px solid var(--border)' : 'none' }}>
                    <Avatar name={c.name} size={30} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {[c.displayNo, onFile ? `${cavHours(av)}h/week on file` : 'No availability on file'].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    {typeof c.availabilityTracked === 'boolean' && (
                      <span title={`Set on this ${clientTerm}'s record — overrides the scope setting`} style={{ flexShrink: 0 }}>
                        <Badge status="draft" label="Individual" />
                      </span>
                    )}
                    <span style={{ flexShrink: 0 }} title={canTrack ? undefined : `Only ${settings.trackMinRole === 'admin' ? 'an administrator' : 'a manager'} can change who is tracked.`}>
                      <CavToggle value={t} disabled={!canTrack} onChange={(v) => { cavSetTracked(c.id, v); refresh(); }} />
                    </span>
                  </div>
                );
              })}
        </div>

        {pages > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'flex-end' }}>
            <span style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>Page {safePage + 1} of {pages}</span>
            <IconBtn icon="chevron-left" size={28} title="Previous page" onClick={() => setPage(p => Math.max(0, p - 1))} />
            <IconBtn icon="chevron-right" size={28} title="Next page" onClick={() => setPage(p => Math.min(pages - 1, p + 1))} />
          </div>
        )}
      </div>
    </StaffDialog>
  );
};

const ClientAvailabilitySettings = () => {
  const [s, setS] = React.useState(() => cavStore.load());
  const [confirmOff, setConfirmOff] = React.useState(false);
  const [askEnable, setAskEnable] = React.useState(false);
  const [askScope, setAskScope] = React.useState(false);
  const [roster, setRoster] = React.useState(false);
  const [tick, setTick] = React.useState(0);            // re-read client counts after roster edits
  const cfg = useTerms();
  const clientTerm = term('client', 'singular', cfg).toLowerCase();
  const clientPlural = term('client', 'plural', cfg).toLowerCase();
  const canConfigure = cavCanConfigure();
  const canTrack = cavCanTrack(s);
  const count = cavClientCount();
  const trackedCount = React.useMemo(() => cavTrackedCount(s), [s, tick]);
  const stamped = React.useMemo(() => cavStampedCount(), [tick, s.enabled]);
  const scopeLabel = { all: `All ${clientPlural}`, new: `New ${clientPlural} only`, selected: `Selected ${clientPlural}` }[s.scopeMode] || s.scopeMode;
  const set = (patch, label) => {
    // Any hand-tuned row marks the org as configured, so a later off→on never
    // overwrites their choices with the simple baseline.
    const next = { ...s, ...patch, configured: true };
    setS(next); cavStore.save(next);
    if (window.logAudit) {
      const [k] = Object.keys(patch);
      window.logAudit({ action: 'changed', resourceType: 'Settings', resource: 'Client availability',
        page: 'Settings › Scheduling › Client availability', summary: `${label || k} updated`,
        diff: [{ field: label || k, before: String(s[k]), after: String(patch[k]) }] });
    }
  };
  // Switching tracking on or off is not tuning — neither path touches `configured`,
  // so an org that has never adjusted a row keeps reading as un-tuned (and keeps the
  // simple baseline, which is also the untouched default) however often it toggles.
  // Turning it ON always asks who it applies to, pre-selected to the last answer, and
  // applies that scope to the per-client flags so the two can never disagree.
  const flip = (on, mode) => {
    const next = { ...s, enabled: on, ...(mode ? { scopeMode: mode } : {}) };
    if (on && mode) cavApplyScope(mode);
    setS(next); cavStore.save(next); setConfirmOff(false); setAskEnable(false); setTick(t => t + 1);
    if (window.logAudit) window.logAudit({ action: 'changed', resourceType: 'Settings', resource: 'Client availability',
      page: 'Settings › Scheduling › Client availability',
      summary: `Availability tracking turned ${on ? 'on' : 'off'}${on && mode ? ` for ${{ all: `all ${clientPlural}`, new: `new ${clientPlural} only`, selected: `selected ${clientPlural}` }[mode]}` : ''}`,
      diff: [{ field: 'Availability tracking', before: on ? 'Off' : 'On', after: on ? 'On' : 'Off' },
        ...(on && mode && mode !== s.scopeMode ? [{ field: 'Applies to', before: s.scopeMode, after: mode }] : [])] });
  };
  const changeScope = (mode) => {
    cavApplyScope(mode);
    const next = { ...s, scopeMode: mode };
    setS(next); cavStore.save(next); setAskScope(false); setTick(t => t + 1);
    if (window.logAudit) window.logAudit({ action: 'changed', resourceType: 'Settings', resource: 'Client availability',
      page: 'Settings › Scheduling › Client availability',
      summary: `Availability tracking now applies to ${{ all: `all ${clientPlural}`, new: `new ${clientPlural} only`, selected: `selected ${clientPlural}` }[mode]}`,
      diff: [{ field: 'Applies to', before: s.scopeMode, after: mode }] });
  };

  const off = !s.enabled;
  const dim = { opacity: off ? 0.42 : 1, pointerEvents: off ? 'none' : 'auto', filter: off ? 'grayscale(1)' : 'none',
    transition: 'opacity var(--dur-base) var(--ease-standard), filter var(--dur-base) var(--ease-standard)' };

  return (
    <div style={{ padding: '28px 28px 44px', maxWidth: 760 }}>
      <PageHeader title="Client availability" subtitle={`Capture when each ${clientTerm} can attend, and how strictly booking follows it`} />

      <CavMasterSwitch on={s.enabled} canConfigure={canConfigure} clientTerm={clientTerm} clientPlural={clientPlural} count={count}
        trackedCount={trackedCount} scopeLabel={scopeLabel}
        onToggle={(v) => (v ? setAskEnable(true) : setConfirmOff(true))} />

      {s.enabled && !s.configured && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: '12px 15px', marginBottom: 16,
          borderRadius: 'var(--radius-lg)', border: '1px solid var(--primary)', background: 'var(--primary-subtle)' }}>
          <Icon name="info" size={14} color="var(--primary)" style={{ marginTop: 2, flexShrink: 0 }} />
          <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)', lineHeight: 1.6 }}>
            <strong style={{ fontWeight: 600, color: 'var(--fg)' }}>Running the simple setup.</strong> Staff record one window per day plus away periods, and booking warns rather than blocks.
            Scoping by location, service or provider, multiple windows a day and {clientTerm}-submitted availability are all off — turn on only what your practice actually needs. This note goes away once you change anything.
          </div>
        </div>
      )}

      {off && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '11px 15px', marginBottom: 16,
          borderRadius: 'var(--radius-lg)', border: '1px dashed var(--border)', fontSize: 12.5, color: 'var(--fg-tertiary)' }}>
          <Icon name="lock" size={14} color="var(--fg-tertiary)" style={{ flexShrink: 0 }} />
          <span>Turn availability tracking on to configure the settings below. Your previous choices are saved.</span>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, ...dim }} aria-disabled={off || undefined} inert={off ? '' : undefined}>
        <CavSettingsCard title="Who it applies to" desc={`Sets the default for every ${clientTerm} without a choice of their own. Including or excluding one ${clientTerm} on their record always wins over this.`}>
          <CavSettingRow icon="users" title="Applies to"
            desc={{ all: `Every ${clientTerm} record, existing and new.`,
              new: `Only ${clientPlural} added since tracking was switched on. Earlier records stay out until someone includes them.`,
              selected: `Nobody by default — ${clientPlural} are added one at a time or in bulk from the roster below.` }[s.scopeMode]}
            control={<Button variant="secondary" size="sm" icon="edit-2" onClick={() => setAskScope(true)}>{scopeLabel}</Button>} />
          <CavSettingRow icon="check-square" title={`Tracked ${clientPlural}`}
            desc={s.scopeMode === 'selected' && trackedCount === 0
              ? `No ${clientPlural} are tracked yet, so nothing is checked at booking. Pick who this applies to.`
              : `Search the whole book, see who is in or out, and include or exclude in bulk.${stamped ? ` ${stamped.toLocaleString()} ${stamped === 1 ? 'record has' : 'records have'} an individual choice set.` : ''}`}
            control={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 12.5, color: 'var(--fg-secondary)', fontVariantNumeric: 'tabular-nums' }}>{trackedCount.toLocaleString()} of {count.toLocaleString()}</span>
              <Button variant={s.scopeMode === 'selected' && trackedCount === 0 ? 'primary' : 'secondary'} size="sm" icon="users" onClick={() => setRoster(true)}>Manage</Button>
            </span>} />
          <CavSettingRow icon="key" title={`Who can include or exclude a ${clientTerm}`}
            desc="Excluding someone silently switches off their booking guard, so it sits above the role that edits availability. Every change is audit-logged against the record."
            control={<Select value={s.trackMinRole} onChange={(e) => set({ trackMinRole: e.target.value }, 'Tracking role')}
              options={[{ value: 'staff', label: 'Any staff' }, { value: 'manager', label: 'Manager and above' }, { value: 'admin', label: 'Administrator and above' }]} />} />
        </CavSettingsCard>

        <CavSettingsCard title="What staff can record" desc={`The building blocks of a ${clientTerm}'s Schedule tab. Each one you turn on adds a section to it.`}>
          <CavSettingRow icon="layers" title="More than one window per day"
            desc="Lets a client be available 08:00–11:00 and again 16:00–19:00 on the same day. Off keeps one simple window per day."
            control={<CavToggle value={s.multiWindow} onChange={(v) => set({ multiWindow: v }, 'Multiple windows per day')} />} />
          <CavSettingRow icon="sun" title="Away periods"
            desc="Dated ranges — holidays, work trips, hospital stays — when the client cannot attend at all."
            control={<CavToggle value={s.exceptions} onChange={(v) => set({ exceptions: v }, 'Away periods')} />} />
          <CavSettingRow icon="settings" title="Booking preferences"
            desc="Per-client soft guidance: max visits per week, minimum notice, preferred time of day, scheduling note."
            control={<CavToggle value={s.prefs} onChange={(v) => set({ prefs: v }, 'Booking preferences')} />} />
        </CavSettingsCard>

        <CavSettingsCard title="Granularity" desc="Turn on only the dimensions your practice actually varies availability by — each one you enable adds a field to the rule editor.">
          <CavSettingRow icon="map-pin" title="Location-specific availability"
            desc="A client can be available Saturdays at one branch and weekday evenings at another. Single-location practices should leave this off."
            control={<CavToggle value={s.byLocation} onChange={(v) => set({ byLocation: v }, 'Location-specific availability')} />} />
          <CavSettingRow icon="briefcase" title="Service-specific availability"
            desc="Different windows per service — e.g. a 90-minute assessment only on a day off, a 30-minute follow-up any lunchtime."
            control={<CavToggle value={s.byService} onChange={(v) => set({ byService: v }, 'Service-specific availability')} />} />
          <CavSettingRow icon="user" title="Provider-specific availability"
            desc="Windows that only apply with a named provider. Useful where a client sees several clinicians on different schedules."
            control={<CavToggle value={s.byProvider} onChange={(v) => set({ byProvider: v }, 'Provider-specific availability')} />} />
        </CavSettingsCard>

        <CavSettingsCard title="Booking enforcement" desc="What happens when someone books a client outside their stated availability.">
          <CavSettingRow icon="alert-triangle" title="Outside stated availability"
            desc="Allow books silently, Warn shows a banner but still lets you save, Block prevents saving unless an authorized role overrides it."
            control={<Segmented value={s.enforcement} onChange={(v) => set({ enforcement: v }, 'Enforcement')}
              options={[{ id: 'allow', label: 'Allow' }, { id: 'warn', label: 'Warn' }, { id: 'block', label: 'Block' }]} />} />
          <CavSettingRow icon="key" title="Who can override a block"
            desc="Overrides are always recorded in the audit log with the booker's name."
            control={<Select value={s.overrideMinRole} onChange={(e) => set({ overrideMinRole: e.target.value }, 'Override role')}
              options={[{ value: 'staff', label: 'Any staff' }, { value: 'manager', label: 'Manager and above' }, { value: 'admin', label: 'Administrator and above' }]} />} />
          <CavSettingRow icon="eye" title="Show availability in the booking drawer"
            desc="Displays the client's windows for the selected day next to the time picker."
            control={<CavToggle value={s.overlayCalendar} onChange={(v) => set({ overlayCalendar: v }, 'Booking overlay')} />} />
        </CavSettingsCard>

        <CavSettingsCard title="Who provides it" desc="Availability can come from the front desk, from the client, or both.">
          <CavSettingRow icon="edit-2" title="Who can edit availability"
            desc="Everyone with access to the chart can see it; this controls who can change it."
            control={<Select value={s.editMinRole} onChange={(e) => set({ editMinRole: e.target.value }, 'Edit role')}
              options={[{ value: 'staff', label: 'Any staff' }, { value: 'manager', label: 'Manager and above' }, { value: 'admin', label: 'Administrator and above' }]} />} />
          <CavSettingRow icon="globe" title="Collect from clients"
            desc="Adds an availability step to the intake form and the client portal so clients can state their own windows."
            control={<CavToggle value={s.clientSubmitted} onChange={(v) => set({ clientSubmitted: v }, 'Client-submitted availability')} />} />
          <CavSettingRow icon="check-square" title="Staff approval required"
            desc="Client-submitted changes wait as a pending review on the Schedule tab instead of applying immediately."
            control={<CavToggle value={s.requireApproval} onChange={(v) => set({ requireApproval: v }, 'Approval required')} />} />
          <CavSettingRow icon="refresh-cw" title="Re-confirm every"
            desc="Availability goes stale. After this many days the Schedule tab prompts staff to check it's still accurate."
            control={<Select value={String(s.freshnessDays)} onChange={(e) => set({ freshnessDays: Number(e.target.value) }, 'Freshness window')}
              options={[{ value: '0', label: 'Never' }, { value: '90', label: '90 days' }, { value: '180', label: '180 days' }, { value: '365', label: '12 months' }]} />} />
        </CavSettingsCard>
      </div>

      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: '12px 16px', marginTop: 16, border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', background: 'var(--bg-surface)' }}>
        <Icon name="shield" size={14} color="var(--fg-tertiary)" style={{ marginTop: 1, flexShrink: 0 }} />
        <div style={{ fontSize: 12, color: 'var(--fg-secondary)', lineHeight: 1.6 }}>
          Availability is scheduling data attached to a health record. Views, edits, {clientTerm} submissions, enforcement overrides and switching tracking on or off are all audit-logged,
          and away-period reasons should stay non-clinical — they surface to any staff member who books.
        </div>
      </div>

      {confirmOff && <CavDisableDialog clientTerm={clientTerm} clientPlural={clientPlural} count={trackedCount} onClose={() => setConfirmOff(false)} onConfirm={() => flip(false)} />}
      {askEnable && <CavEnableDialog clientTerm={clientTerm} plural={clientPlural} total={count} current={s.scopeMode} stamped={stamped}
        onClose={() => setAskEnable(false)} onConfirm={(mode, openRoster) => { flip(true, mode); if (openRoster) setRoster(true); }} />}
      {askScope && <CavScopeDialog clientTerm={clientTerm} plural={clientPlural} total={count} current={s.scopeMode} stamped={stamped}
        onClose={() => setAskScope(false)} onConfirm={changeScope} />}
      {roster && <CavRosterDialog settings={s} clientTerm={clientTerm} plural={clientPlural} canTrack={canTrack}
        onClose={() => setRoster(false)} onChanged={() => setTick(t => t + 1)} />}
    </div>
  );
};

Object.assign(window, {
  cavTracked, cavCanTrack, cavSetTracked, cavTrackedCount, cavTrackAudit,
  cavStore, useCavSettings, cavCanEdit, cavCanOverride, cavHours, cavWindows, cavRuleLabel, cavDow, cavMin,
  CAV_SEED, CAV_DAYS, CAV_DAY_FULL, clientAvailability, clientAvailCheck, cavHasAvailability,
  ClientScheduleTab, ClientAvailabilitySettings,
});
