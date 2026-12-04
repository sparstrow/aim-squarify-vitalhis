// pages/Appointments.jsx — Appointments (lifecycle table: Upcoming / Requests / Past / Cancelled)
// The table counterpart to Calendar's date-first views: same appointment dataset,
// as sortable/filterable rows instead of a time grid. All four lifecycle views live
// on this one screen behind an in-page Tabs switch (see docs/appointments/README.md) —
// "Requests" is the existing `pending` status, approve/decline moves it to
// Upcoming/Cancelled respectively.
// Globals: CAL_EVENTS, CAL_NOW, CAL_TYPES, colorFor, DOW, MON_ABBR, calFmtTime (CalendarKit)
//   · PageHeader, Button, Icon, Avatar, Badge, SearchBar, Tabs, useIsMobile (shared)
//   · IconBtn (LocationKit) · AppointmentDrawer, AppointmentDetailDrawer (AppointmentForm)
//   · FilterDrawer (design system bundle)

const { useState, useMemo, useEffect } = React;
const { FilterDrawer, DateRangePicker, QuickFilter, AdvancedFilter, AdvancedFilterModel } = window.VitalHISDesignSystem_865c6e; // shared DS filter panel + date-range picker + inline quick-filter chips + advanced condition builder
// Icons + palette grouping for the inline QuickFilter (facet key → icon name).
const APPT_FILTER_ICONS = { type: 'tag', practitioner: 'user', client: 'user', service: 'clipboard', room: 'pin', status: 'circle', duration: 'clock' };
const APPT_FILTER_GROUPS = [['status', 'practitioner', 'client', 'type', 'service', 'room'], ['duration']];

const PAGE_SIZE = 50;
// Row density — how tall each table row is drawn. Purely a viewport/legibility
// preference (no effect on how much data loads — that's page size). Persisted
// per user; default keeps the original comfortable rows.
const DENSITY = {
  compact:     { label: 'Compact',     header: 34, row: 40 },
  standard:    { label: 'Standard',    header: 36, row: 47 },
  comfortable: { label: 'Comfortable', header: 38, row: 54 },
};
const DENSITY_KEY = 'vitalhis_appt_density';
const loadDensity = () => { const d = localStorage.getItem(DENSITY_KEY); return DENSITY[d] ? d : 'comfortable'; };
// Column visibility + saved views. Client is pinned (always shown, identity
// anchor for the row click target); every other column can be hidden via the
// Columns picker. Widths below feed the dynamic grid-template builders.
const ALL_COLUMNS = [
  { key: 'client',    label: 'Client',    width: 'minmax(150px,1fr)', locked: true },
  { key: 'displayNo', label: 'Appointment No.', width: '148px' },
  { key: 'date',     label: 'Date',     width: '84px' },
  { key: 'time',     label: 'Time',     width: '96px' },
  { key: 'duration', label: 'Duration', width: '76px' },
  { key: 'type',     label: 'Type',     width: '108px' },
  { key: 'service',  label: 'Service',  width: '104px' },
  { key: 'provider', label: 'Provider', width: '132px' },
  { key: 'room',     label: 'Room',     width: '66px' },
  { key: 'status',   label: 'Status',   width: '88px' },
  { key: 'notes',    label: 'Notes',    width: '160px' },
];
const DEFAULT_COLUMNS = ALL_COLUMNS.filter((c) => !c.locked).map((c) => c.key);
// Non-locked column order follows `cols` itself (drag-reorder in ColumnsButton
// splices this array), so no separate order state is needed; locked columns
// always render first, in their fixed ALL_COLUMNS position.
const visibleColumnDefs = (cols) => [...ALL_COLUMNS.filter((c) => c.locked), ...cols.map((k) => ALL_COLUMNS.find((c) => c.key === k)).filter(Boolean)];
// Terminology-aware column/facet label — client/provider/service columns follow the
// org's configured vocabulary (Settings → General); every other column keeps its fixed label.
const TERM_COL_KEYS = { client: 'client', provider: 'provider', practitioner: 'provider', service: 'service' };
const termColLabel = (key, fallback, cfg) => key === 'displayNo' ? `${term('appointment', 'singular', cfg)} No.` : TERM_COL_KEYS[key] ? term(TERM_COL_KEYS[key], 'singular', cfg) : fallback;
// Client column flexes with available width; every other column is fixed —
// the sum below is the floor at which the table starts scrolling horizontally
// instead of clipping Status off-screen on narrower layouts. No per-row "⋯"
// actions menu anymore (removed) — the final track is just a right-edge gutter.
const actionColW = () => GUTTER;
// ── column freeze / pin ─────────────────────────────────────────────────────────────────
// Any visible column can be frozen to the left or right edge (via the Display
// menu). Frozen columns stay put while the middle scrolls horizontally; the row
// checkbox is always frozen left and the row-actions column always frozen right
// so selection and the ⋯ menu never scroll out of reach. Pin state is a per-user
// view preference (persisted to localStorage, included in saved views) — no PHI,
// so no access control / audit trail needed.
const PINNED_KEY = 'vitalhis_appt_pinned';
const DEFAULT_PINNED = { client: 'left' };
const loadPinned = () => { try { const p = JSON.parse(localStorage.getItem(PINNED_KEY)); return p && typeof p === 'object' && !Array.isArray(p) ? p : { ...DEFAULT_PINNED }; } catch (e) { return { ...DEFAULT_PINNED }; } };
// Per-column resize overrides (drag the header edge). Same per-user view
// preference story as pin state — persisted, captured in saved views, no PHI.
const COLWIDTHS_KEY = 'vitalhis_appt_colwidths';
const loadColWidths = () => { try { const w = JSON.parse(localStorage.getItem(COLWIDTHS_KEY)); return w && typeof w === 'object' && !Array.isArray(w) ? w : {}; } catch (e) { return {}; } };
const CHECK_W = 20, GUTTER = 16, GAP = 10, PIN_CLIENT_W = 200, COL_MIN_W = 64;
// Resolved numeric width — an explicit resize override wins, else the flexible
// Client column reports its pinned floor and every other column its fixed width.
const colNumWidth = (c, colWidths) => (colWidths && colWidths[c.key] != null) ? colWidths[c.key] : (c.key === 'client' ? PIN_CLIENT_W : parseInt(c.width, 10));
// Grid-template width — resize override first, then the pinned-Client fixed
// collapse, else the column's declared width (Client otherwise stays flexible).
const colTemplateWidth = (c, pinned, colWidths) => {
  if (colWidths && colWidths[c.key] != null) return colWidths[c.key] + 'px';
  if (pinned[c.key] && c.key === 'client') return PIN_CLIENT_W + 'px';
  return c.width;
};
const partitionPinned = (cols, pinned) => ({
  left: cols.filter((c) => pinned[c.key] === 'left'),
  mid: cols.filter((c) => !pinned[c.key]),
  right: cols.filter((c) => pinned[c.key] === 'right'),
});
// Frozen-left columns render first, frozen-right last; middle keeps its order.
const effectiveCols = (cols, pinned) => { const p = partitionPinned(cols, pinned); return [...p.left, ...p.mid, ...p.right]; };
// Cumulative sticky offsets. The table uses NO grid column-gap (columns are
// spaced by interior padding instead), so a frozen cell's opaque background is
// flush against its neighbour and nothing shows through the seam. Offsets are
// therefore plain cumulative track widths off the 16px row gutter.
const computePinLayout = (cols, pinned, tab, colWidths) => {
  const p = partitionPinned(cols, pinned);
  const leftMap = {}, rightMap = {};
  let run = GUTTER + CHECK_W;
  p.left.forEach((c) => { leftMap[c.key] = run; run += colNumWidth(c, colWidths); });
  let rrun = GUTTER + actionColW(tab);
  for (let i = p.right.length - 1; i >= 0; i--) { rightMap[p.right[i].key] = rrun; rrun += colNumWidth(p.right[i], colWidths); }
  return { leftMap, rightMap, hasLeft: p.left.length > 0, hasRight: p.right.length > 0, lastLeftKey: p.left.length ? p.left[p.left.length - 1].key : null, firstRightKey: p.right.length ? p.right[0].key : null };
};
// Edge tracks are CHECK_W/actionColW plus GUTTER — the 16px breathing room now
// lives inside the sticky edge cells' own padding (see checkSticky/actionSticky)
// instead of outer container padding, so nothing can peek through the gutter
// while horizontally scrolled.
const TABLE_COLS = (tab, cols, pinned, colWidths) => `${CHECK_W + GUTTER}px ${effectiveCols(visibleColumnDefs(cols), pinned).map((c) => colTemplateWidth(c, pinned, colWidths)).join(' ')} ${actionColW(tab) + GUTTER}px`;
const TABLE_MIN_W = (tab, cols, pinned, colWidths) => {
  const eff = effectiveCols(visibleColumnDefs(cols), pinned);
  const sum = eff.reduce((s, c) => s + colNumWidth(c, colWidths), 0);
  return CHECK_W + sum + actionColW(tab) + GUTTER * 2;
};

// ── group-by-column (lifecycle tabs) — collapsible group headers with per-group
// counts + total booked minutes, replacing per-row pagination while active
// (collapsing is the scale strategy, mirroring the Recurring tab's existing
// group-by-client idiom). Pure view-state reorganization of rows already
// visible/permitted to the signed-in role — Notes (clinical PHI) is never
// offered as a group field. Persisted per user + captured in saved views; no
// audit trail needed (no new data exposed). Desktop only, like freeze/pin.
// See docs/appointments/README.md "Group by column".
const GROUPBY_KEY = 'vitalhis_appt_groupby';
const loadGroupBy = () => localStorage.getItem(GROUPBY_KEY) || 'none';
const groupKeyOf = (field, ev) => {
  switch (field) {
    case 'status': return ev.status || '';
    case 'practitioner': return ev.staff || '\u2014';
    case 'type': return ev.type || '';
    case 'room': return ev.room || '\u2014';
    case 'client': return ev.title || '';
    case 'date': return ev.start ? `${ev.start.getFullYear()}-${String(ev.start.getMonth() + 1).padStart(2, '0')}-${String(ev.start.getDate()).padStart(2, '0')}` : '';
    default: return '';
  }
};
// Group display order: canonical config order for status/type (matches their
// fixed-field/legend order elsewhere), chronological for date, alphabetical for
// the free-form fields (client/practitioner/room).
const orderGroupKeys = (field, keys) => {
  if (field === 'status') { const order = apptStatusValues().map((s) => s.id); return keys.slice().sort((a, b) => order.indexOf(a) - order.indexOf(b)); }
  if (field === 'type') { const order = CAL_TYPES.map((t) => t.id); return keys.slice().sort((a, b) => order.indexOf(a) - order.indexOf(b)); }
  if (field === 'date') return keys.slice().sort();
  return keys.slice().sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
};

// ── Recurring tab's own column set — same Columns-picker/table-header pattern
// as the lifecycle tabs, scoped to series-level fields instead of occurrence
// fields (no Date/Time/Duration/Notes — those vary per occurrence) ───────────
const RECUR_ALL_COLUMNS = [
  { key: 'client',    label: 'Client',          width: 'minmax(180px,1fr)', locked: true },
  { key: 'displayNo', label: 'Appointment No.', width: '148px' },
  { key: 'pattern',  label: 'Pattern',         width: '200px' },
  { key: 'next',     label: 'Next occurrence', width: '150px' },
  { key: 'provider', label: 'Provider',        width: '140px' },
  { key: 'status',   label: 'Status',          width: '130px' },
];
const RECUR_DEFAULT_COLUMNS = RECUR_ALL_COLUMNS.filter((c) => !c.locked).map((c) => c.key);
const visibleRecurColumnDefs = (cols) => RECUR_ALL_COLUMNS.filter((c) => c.locked || cols.includes(c.key));
const TABLE_COLS_RECUR = (cols) => `44px ${visibleRecurColumnDefs(cols).map((c) => c.width).join(' ')} 36px`;

// ── row density picker — Compact / Standard / Comfortable. Adjusts row height
// only (not page size); mirrors ColumnsButton's popover pattern. ─────────────
const DensityButton = ({ density, onChange }) => {
  const [open, setOpen] = useState(false);
  const bars = { compact: 6, standard: 4, comfortable: 3 };
  return (
    <div style={{ position: 'relative' }}>
      <Button variant="secondary" size="sm" icon="align-justify" onClick={() => setOpen((o) => !o)} title="Row density">Density</Button>
      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
          <div className="sx-modal-in" style={{ position: 'absolute', top: 38, left: 0, zIndex: 41, width: 210, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', padding: '0 4px 8px' }}>Row density</div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {Object.entries(DENSITY).map(([key, d]) => {
                const active = density === key;
                return (
                  <button key={key} onClick={() => { onChange(key); setOpen(false); }} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 8px', border: 'none', borderRadius: 'var(--radius-md)', background: active ? 'var(--bg-hover)' : 'transparent', cursor: 'pointer', textAlign: 'left', transition: 'background var(--dur-fast) var(--ease-standard)' }}>
                    <span aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 2, width: 18, height: 18, flexShrink: 0 }}>
                      {Array.from({ length: bars[key] }).map((_, i) => <span key={i} style={{ height: 1.5, borderRadius: 1, background: active ? 'var(--primary)' : 'var(--fg-tertiary)' }} />)}
                    </span>
                    <span style={{ flex: 1, fontSize: 12.5, fontWeight: active ? 600 : 500, color: active ? 'var(--fg)' : 'var(--fg-secondary)' }}>{d.label}</span>
                    {active && <Icon name="check" size={14} color="var(--primary)" />}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

// ── group-by-column picker — same popover idiom as Density/Columns. Notes is
// clinical PHI and is deliberately never offered as a group field (matches its
// exclusion from Columns/export/advanced-filter/search elsewhere on this screen).
const GROUPBY_FIELDS = (cfg) => ([
  { key: 'none', label: 'None' },
  { key: 'status', label: 'Status' },
  { key: 'type', label: `${term('appointment', 'singular', cfg)} type` },
  { key: 'practitioner', label: term('provider', 'singular', cfg) },
  { key: 'room', label: 'Room' },
  { key: 'client', label: term('client', 'singular', cfg) },
  { key: 'date', label: 'Date' },
]);
const GroupByButton = ({ value, onChange, cfg }) => {
  const [open, setOpen] = useState(false);
  const fields = GROUPBY_FIELDS(cfg);
  const active = fields.find((f) => f.key === value) || fields[0];
  return (
    <div style={{ position: 'relative' }}>
      <Button variant={value !== 'none' ? 'secondary' : 'ghost'} size="sm" icon="layers" onClick={() => setOpen((o) => !o)}>
        {value === 'none' ? 'Group by' : `Grouped by ${active.label}`}
      </Button>
      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
          <div className="sx-modal-in" style={{ position: 'absolute', top: 38, left: 0, zIndex: 41, width: 190, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 6 }}>
            {fields.map((f) => {
              const on = value === f.key;
              return (
                <button key={f.key} onClick={() => { onChange(f.key); setOpen(false); }}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 8px', border: 'none', borderRadius: 'var(--radius-md)', background: on ? 'var(--primary-subtle)' : 'transparent', cursor: 'pointer', textAlign: 'left', transition: 'background var(--dur-fast) var(--ease-standard)' }}>
                  <span style={{ flex: 1, fontSize: 12.5, fontWeight: on ? 600 : 500, color: on ? 'var(--primary)' : 'var(--fg)' }}>{f.label}</span>
                  {on && <Icon name="check" size={13} color="var(--primary)" />}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};

// ── saved views: search + filters + date range + visible columns + tab, named
// and persisted, one of which can be flagged as the default that loads on open ──
const SAVED_VIEWS_KEY = 'vitalhis_appt_saved_views';
const loadSavedViews = () => { try { return JSON.parse(localStorage.getItem(SAVED_VIEWS_KEY)) || []; } catch (e) { return []; } };
const loadDefaultView = () => loadSavedViews().find((v) => v.isDefault) || null;
const viewSummary = (v, cfg) => {
  const bits = [];
  const f = v.filters || {};
  const FACET_LABELS = { type: 'type', practitioner: term('provider', 'singular', cfg).toLowerCase(), client: term('client', 'singular', cfg).toLowerCase(), service: term('service', 'singular', cfg).toLowerCase(), room: 'room', status: 'status', duration: 'duration' };
  Object.entries(FACET_LABELS).forEach(([key, label]) => {
    const n = (f[key] || []).length;
    if (n) bits.push(`${n} ${label}${n > 1 ? 's' : ''}`);
  });
  if (v.dateRange && (v.dateRange.from || v.dateRange.to)) bits.push('date range');
  if (v.search) bits.push(`\u201c${v.search}\u201d`);
  const hidden = DEFAULT_COLUMNS.length - (v.columns || DEFAULT_COLUMNS).length;
  if (hidden > 0) bits.push(`${hidden} column${hidden > 1 ? 's' : ''} hidden`);
  return bits.length ? bits.join(' \u00b7 ') : 'All appointments';
};

const TAB_ITEMS = [
  { id: 'all',       label: 'All' },
  { id: 'recurring', label: 'Recurring' },
  { id: 'upcoming',  label: 'Upcoming' },
  { id: 'requests',  label: 'Requests' },
  { id: 'past',      label: 'Past' },
  { id: 'cancelled', label: 'Cancelled' },
];

// 'all' mixes every status/date — each row's action button follows its OWN
// status rather than the active tab (e.g. a pending row still gets Approve/
// Decline even while viewing All). Every other tab is uniform, so this is a
// no-op passthrough for them.
const rowActionKind = (ev, tab) => {
  if (tab !== 'all') return tab;
  if (ev.status === 'pending') return 'requests';
  if (ev.status === 'cancelled') return 'cancelled';
  return 'upcoming';
};

const apptsFromISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 0, 0, 0); };
const toISOEnd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 23, 59, 59); };
const fmtDateShort = (d) => `${DOW[(d.getDay() + 6) % 7]}, ${d.getDate()} ${MON_ABBR[d.getMonth()]}`;
const durationOf = (ev) => Math.round((ev.end - ev.start) / 60000);
// Appointment status values come from the Appointment status fixed field
// (Settings → Fixed field values → FixedFields.jsx): only ACTIVE values are offered as
// filters, while any value already on a record still renders via apptStatusMeta.
const apptStatusValues = () => (window.fixedActive ? window.fixedActive('appointment_status')
  : [{ id: 'confirmed', label: 'Confirmed' }, { id: 'pending', label: 'Requested' }, { id: 'cancelled', label: 'Cancelled' }]);
const apptStatusMeta = (id) => (window.fixedMeta ? window.fixedMeta('appointment_status', id)
  : { badge: id, label: (id || '').charAt(0).toUpperCase() + (id || '').slice(1) });

// ── exact-duplicate detection ───────────────────────────────────────────
// Two LIVE appointments are exact duplicates when every booking-defining field
// matches: client, start, end, type, service, provider, room. Record ids/numbers and
// notes are excluded — they don't change what was booked. Cancelled rows are ignored,
// so cancelling (or deleting) one copy clears the flag on the one that's left.
const apptDupKey = (e) => [e.title || '', e.start ? e.start.getTime() : '', e.end ? e.end.getTime() : '',
  e.type || '', e.service || '', e.staff || '', e.room || ''].join('|');
const buildDupIndex = (list) => {
  const m = new Map();
  (list || []).forEach((e) => {
    if (e.allDay || e.status === 'cancelled') return;
    const k = apptDupKey(e);
    m.set(k, (m.get(k) || 0) + 1);
  });
  return m;
};
// Next appointment record number, continuing the APT-<branch>-<year>-###### sequence.
const nextApptNo = (list, like) => {
  const pad = (window.RecordNo || {}).pad || ((n, w) => String(n).padStart(w, '0'));
  const prefix = String((like && like.displayNo) || 'APT-MSS-0000-000000').split('-').slice(0, 3).join('-');
  const seq = (list || []).reduce((mx, e) => {
    const n = parseInt(String(e.displayNo || '').split('-').pop(), 10);
    return isNaN(n) ? mx : Math.max(mx, n);
  }, 0) + 1;
  return prefix + '-' + pad(seq, 6);
};
// The chip that marks a row as an exact duplicate of another live row.
const DupChip = ({ count, client }) => (
  <span title={`Exact duplicate — ${count} identical appointments for ${client} at this time, with the same provider and room. Delete the extra one, or edit it if the details should differ.`}
    style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0, padding: '1px 7px 1px 5px', borderRadius: 9999,
      background: 'var(--status-warning-subtle)', color: 'var(--status-warning)', fontSize: 10.5, fontWeight: 600, lineHeight: 1.6 }}>
    <Icon name="copy" size={10} color="var(--status-warning)" />{count > 2 ? `Duplicate ×${count}` : 'Duplicate'}
  </span>
);
// The group-header value swatch — reuses each field's existing table visual
// (status Badge, type chip, avatar+name) so a group header reads as a summary
// of its own rows, not a new visual language.
const GroupSwatch = ({ field, k }) => {
  switch (field) {
    case 'status': { const m = apptStatusMeta(k); return <Badge status={m.badge} label={m.label} />; }
    case 'type': return <TypeChip type={k} />;
    case 'practitioner': case 'client': return (
      <span style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
        <Avatar name={k} size={22} /><span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k}</span>
      </span>);
    case 'date': { const [y, mo, d] = k.split('-').map(Number); return <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)' }}>{fmtDateShort(new Date(y, mo - 1, d))}</span>; }
    default: return <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)' }}>{k || '\u2014'}</span>;
  }
};
// series-level status — distinct from an occurrence's own confirmed/pending/
// cancelled, since a series is judged by whether ANY/ALL occurrences are cancelled
const SERIES_STATUS_OPTIONS = [
  { id: 'active',    label: 'Active' },
  { id: 'modified',  label: 'Has modified occurrences' },
  { id: 'cancelled', label: 'Series cancelled' },
];
const seriesStatusOf = (sr) => sr.allCancelled ? 'cancelled' : sr.modifiedCount > 0 ? 'modified' : 'active';

const TAB_META = (cfg) => { const Apt = term('appointment', 'plural', cfg); const apt = Apt.toLowerCase(); const AptS = term('appointment', 'singular', cfg); return {
  all:       { title: `All ${Apt}`,       subtitle: 'Every booking, any status',                    empty: `No ${apt} match these filters.` },
  recurring: { title: `Recurring ${Apt}`, subtitle: 'Configured series, viewed and managed as a whole', empty: `No recurring ${apt} are configured yet.` },
  upcoming:  { title: `Upcoming ${Apt}`,  subtitle: 'Confirmed bookings still ahead',              empty: `No upcoming ${apt} match these filters.` },
  requests:  { title: `${AptS} Requests`,   subtitle: 'Pending bookings awaiting confirmation',      empty: 'No pending requests match these filters.' },
  past:      { title: `Past ${Apt}`,      subtitle: 'Completed bookings, most recent first',       empty: `No past ${apt} match these filters.` },
  cancelled: { title: `Cancelled ${Apt}`, subtitle: 'Bookings that were called off',                empty: `No cancelled ${apt} match these filters.` },
};};

// ── small pieces ──────────────────────────────────────────────────────────────
const TypeChip = ({ type }) => {
  const c = colorFor({ type });
  const label = (CAL_TYPES.find((t) => t.id === type) || {}).label || type;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 9px', borderRadius: 9999, background: c.bg, color: c.text, fontSize: 11.5, fontWeight: 600, whiteSpace: 'nowrap' }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: c.border, flexShrink: 0 }} />
      {label}
    </span>
  );
};

const APPT_SORT_ACCESSORS = {
  client: (e) => e.title || '',
  displayNo: (e) => e.displayNo || '',
  date: (e) => e.start.getTime(),
  time: (e) => e.start.getTime(),
  duration: (e) => durationOf(e),
  type: (e) => (CAL_TYPES.find((t) => t.id === e.type) || {}).label || e.type || '',
  service: (e) => e.service || '',
  provider: (e) => e.staff || '',
  room: (e) => e.room || '',
  status: (e) => e.status || '',
  notes: (e) => e.notes || '',
};

// Recurring tab's own sort accessors — Pattern/Status have no single-value
// scalar worth ordering by, so only Client/Next/Provider are sortable.
const RECUR_SORT_ACCESSORS = {
  client: (sr) => sr.master.title || '',
  displayNo: (sr) => sr.master.displayNo || '',
  next: (sr) => sr.next ? sr.next.start.getTime() : 0,
  provider: (sr) => sr.master.staff || '',
};

// ── multi-column sort (lifecycle table) ─ Shift-click a header to add a
// secondary/tertiary sort key; a plain click sets a single key. Kept LOCAL to
// this table — the shared useSort/applySort/SortTH stay single-key for every
// other data table in the app. sorts[0] is primary; each key cycles asc → desc
// → off. Pure presentation, no PHI. ────────────────────────────────────────────
const cycleSorts = (sorts, key, additive) => {
  const idx = sorts.findIndex((s) => s.key === key);
  if (additive) {
    if (idx === -1) return [...sorts, { key, dir: 'asc' }];
    const next = sorts.slice();
    if (next[idx].dir === 'asc') { next[idx] = { key, dir: 'desc' }; return next; }
    next.splice(idx, 1); return next; // asc → desc → removed
  }
  if (idx !== -1 && sorts.length === 1) return sorts[0].dir === 'asc' ? [{ key, dir: 'desc' }] : [];
  return [{ key, dir: 'asc' }];
};
const applyMultiSort = (rows, sorts, accessors) => {
  const active = (sorts || []).filter((s) => accessors[s.key]);
  if (!active.length) return rows;
  return rows.map((r, i) => [r, i]).sort((A, B) => {
    for (const s of active) {
      const get = accessors[s.key]; const av = get(A[0]), bv = get(B[0]);
      const c = (typeof av === 'number' && typeof bv === 'number') ? av - bv
        : String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' });
      if (c) return s.dir === 'asc' ? c : -c;
    }
    return A[1] - B[1]; // stable tiebreak on original index
  }).map((x) => x[0]);
};
// Sortable header for the lifecycle table — like SortTH but multi-key aware:
// shows the active arrow and, when >1 key is active, a small order-rank badge.
const SortHeader = ({ label, sortKey, sorts, onSort, end }) => {
  const [hov, hoverProps] = useHover();
  const idx = sorts.findIndex((s) => s.key === sortKey);
  const active = idx !== -1;
  const arrow = (
    <Icon name={active ? (sorts[idx].dir === 'asc' ? 'arrow-up' : 'arrow-down') : 'chevron-down'} size={11}
      color={active ? 'var(--primary)' : 'var(--fg-tertiary)'}
      style={{ opacity: active ? 1 : (hov ? 0.55 : 0), transition: 'opacity var(--dur-fast) var(--ease-standard)', flexShrink: 0 }} />
  );
  return (
    <button {...hoverProps} onClick={(e) => onSort(sortKey, e.shiftKey)} title="Click to sort · Shift-click to add a sort level"
      style={{ display: 'flex', alignItems: 'center', gap: 3, justifyContent: end ? 'flex-end' : 'flex-start', width: '100%', padding: 0, border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: active ? 'var(--fg)' : (hov ? 'var(--fg-secondary)' : 'var(--fg-tertiary)') }}>
      {end && arrow}
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
      {!end && arrow}
      {active && sorts.length > 1 && (
        <span style={{ fontSize: 8.5, fontWeight: 700, lineHeight: 1, color: 'var(--primary)', background: 'var(--primary-subtle)', borderRadius: 9999, minWidth: 12, height: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '0 3px', flexShrink: 0 }}>{idx + 1}</span>
      )}
    </button>
  );
};

// ── scoped CSV export (bulk PHI egress) ─ permission-gated + audit-logged. A
// real backend MUST enforce the role gate and minimum-necessary scoping
// server-side; the client gate here is advisory only. ──────────────────────────
const EXPORT_ALLOWED_ROLES = ['Administrator', 'Owner', 'Practice manager'];
const apptCanExport = (role) => EXPORT_ALLOWED_ROLES.includes(role);
// ── Role-based access (RBAC) — advisory CLIENT-side gate only; a real backend
// MUST enforce these server-side (session-backed) and scope PHI minimum-necessary.
// Manage = create / edit / approve / decline / cancel / restore (single + bulk):
// read-only roles get a view-only table (no row/bulk actions, no selection).
// Notes is clinical PHI — hidden ENTIRELY (column, CSV export, advanced-filter
// facet and free-text search matching) from roles without a clinical
// need-to-know, not merely toggled off in the Display menu.
const MANAGE_ALLOWED_ROLES = ['Administrator', 'Owner', 'Practice manager', 'Front desk', 'Practitioner'];
const NOTES_ALLOWED_ROLES = ['Administrator', 'Owner', 'Practice manager', 'Practitioner'];
const apptCanManage = (role) => MANAGE_ALLOWED_ROLES.includes(role);
const apptCanViewNotes = (role) => NOTES_ALLOWED_ROLES.includes(role);
// Deleting a scheduling record outright is narrower than managing it: only the
// admin-level roles, and always audit-logged (Cancel stays the reversible default).
const DELETE_ALLOWED_ROLES = ['Administrator', 'Owner', 'Practice manager'];
const apptCanDelete = (role) => DELETE_ALLOWED_ROLES.includes(role);
const apptCsvCell = (colKey, ev) => {
  switch (colKey) {
    case 'client': return ev.title || '';
    case 'displayNo': return ev.displayNo || '';
    case 'date': return fmtDateShort(ev.start);
    case 'time': return calFmtTime(ev.start);
    case 'duration': return durationOf(ev) + ' min';
    case 'type': return (CAL_TYPES.find((t) => t.id === ev.type) || {}).label || ev.type || '';
    case 'service': return ev.service || '';
    case 'provider': return ev.staff || '';
    case 'room': return ev.room || '';
    case 'status': return apptStatusMeta(ev.status).label;
    case 'notes': return ev.notes || '';
    default: return '';
  }
};
// Offscreen canvas text metrics — cheap, reused across measurements, no DOM
// reflow. Widths are estimates (system font stack, not the exact rendered
// font) so callers add a safety margin rather than trusting the pixel exactly.
let _measureCtx = null;
const measureTextWidth = (text, font) => {
  if (!_measureCtx) _measureCtx = document.createElement('canvas').getContext('2d');
  _measureCtx.font = font;
  return _measureCtx.measureText(String(text ?? '')).width;
};
const AUTOFIT_BODY_FONT = '12.5px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif';
const AUTOFIT_HEADER_FONT = '600 12px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif';
const AUTOFIT_MAX_W = 360; // still resizable manually beyond this — just the fit ceiling
const AUTOFIT_BADGE_COLS = new Set(['type', 'status']); // rendered as a pill (dot + padding), needs extra chrome
// Real content-based autofit: scans every row currently in view for this
// column (not just the current page) plus the header label, and returns the
// narrowest width that avoids clipping/overlap for that data. Recompute on
// demand (Autofit menu item / double-click the resize handle) rather than
// caching, so it always reflects whatever's loaded right now.
const autofitColWidth = (col, rows, cfg) => {
  const headerLabel = termColLabel(col.key, col.label, cfg);
  const chrome = AUTOFIT_BADGE_COLS.has(col.key) ? 58 : (GAP + 16);
  let max = measureTextWidth(headerLabel, AUTOFIT_HEADER_FONT) + GAP + 30; // + sort arrow/badge affordance
  for (const ev of rows) {
    const w = measureTextWidth(apptCsvCell(col.key, ev), AUTOFIT_BODY_FONT) + chrome;
    if (w > max) max = w;
  }
  return Math.max(COL_MIN_W, Math.min(AUTOFIT_MAX_W, Math.round(max)));
};
const apptRowsToCSV = (rows, colDefs, cfg) => {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = colDefs.map((c) => termColLabel(c.key, c.label, cfg));
  const body = rows.map((ev) => colDefs.map((c) => apptCsvCell(c.key, ev)).map(esc).join(','));
  return [header.map(esc).join(','), ...body].join('\n');
};
const downloadCSV = (name, csv) => {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
};
const EXPORT_FORMATS = [
  { id: 'csv', label: 'CSV', hint: 'Comma-separated \u00b7 opens in Excel, Sheets, Numbers', ready: true },
  { id: 'xlsx', label: 'Excel (.xlsx)', hint: 'Native workbook with typed columns', ready: false },
  { id: 'pdf', label: 'PDF', hint: 'Print-ready table snapshot', ready: false },
];
// Export dialog — choose scope (selected / this page / all in view) and format,
// preview the exact columns that will be written (respects visibility + order),
// then confirm. Confirming logs an `exported` audit entry via onLog.
const ApptExportDialog = ({ tabTitle, scopes, columns, user, cfg, onClose, onLog }) => {
  const scopeDefs = [
    { id: 'selected', label: 'Selected rows', rows: scopes.selected },
    { id: 'page', label: 'This page', rows: scopes.page },
    { id: 'all', label: 'All rows in this view', rows: scopes.all },
  ];
  const [scope, setScope] = useState(scopes.selected.length ? 'selected' : 'all');
  const [format, setFormat] = useState('csv');
  const active = scopeDefs.find((s) => s.id === scope) || scopeDefs[2];
  const doExport = () => {
    downloadCSV(`appointments-${new Date().toISOString().slice(0, 10)}.csv`, apptRowsToCSV(active.rows, columns, cfg));
    if (onLog) onLog(active.rows.length, active.label.toLowerCase());
    onClose();
  };
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, []);
  const RadioDot = ({ on }) => (
    <span style={{ width: 15, height: 15, borderRadius: '50%', border: `2px solid ${on ? 'var(--primary)' : 'var(--fg-tertiary)'}`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, transition: 'border-color var(--dur-fast) var(--ease-standard)' }}>{on && <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--primary)' }} />}</span>
  );
  return ReactDOM.createPortal(
    <div onMouseDown={onClose} style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.44)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div className="sx-modal-in" onMouseDown={(e) => e.stopPropagation()} style={{ width: 464, maxWidth: '100%', maxHeight: '90vh', overflow: 'auto', background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 22 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
          <div style={{ width: 34, height: 34, borderRadius: 'var(--radius-md)', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="download" size={17} color="var(--primary)" /></div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 650, color: 'var(--fg)' }}>Export {term('appointment', 'plural', cfg).toLowerCase()}</div>
            <div style={{ fontSize: 12, color: 'var(--fg-tertiary)' }}>{tabTitle}</div>
          </div>
          <div style={{ flex: 1 }} />
          <IconBtn icon="x" size={30} title="Close" onClick={onClose} />
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '10px 12px', margin: '12px 0 16px', background: 'var(--status-warning-subtle)', borderRadius: 'var(--radius-md)' }}>
          <Icon name="shield" size={14} color="var(--status-warning)" style={{ marginTop: 1, flexShrink: 0 }} />
          <div style={{ fontSize: 11.5, color: 'var(--fg-secondary)', lineHeight: 1.5 }}>Exports contain <strong style={{ color: 'var(--fg)' }}>protected health information</strong>. This download is recorded in the audit log against <strong style={{ color: 'var(--fg)' }}>{user.name}</strong>. Export only the minimum necessary and store the file securely.</div>
        </div>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', marginBottom: 8 }}>Scope</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 18 }}>
          {scopeDefs.map((s) => {
            const disabled = s.id === 'selected' && s.rows.length === 0; const on = scope === s.id;
            return (
              <button key={s.id} disabled={disabled} onClick={() => setScope(s.id)}
                style={{ display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left', padding: '10px 12px', border: `1px solid ${on ? 'var(--primary)' : 'var(--border)'}`, borderRadius: 'var(--radius-md)', background: on ? 'var(--primary-subtle)' : 'transparent', cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1, transition: 'background var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard)' }}>
                <RadioDot on={on} />
                <span style={{ flex: 1, fontSize: 13, color: 'var(--fg)' }}>{s.label}</span>
                <span style={{ fontSize: 12, fontWeight: 600, color: on ? 'var(--primary)' : 'var(--fg-tertiary)' }}>{s.rows.length.toLocaleString()}</span>
              </button>
            );
          })}
        </div>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', marginBottom: 8 }}>Format</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 18 }}>
          {EXPORT_FORMATS.map((f) => {
            const on = format === f.id;
            return (
              <button key={f.id} disabled={!f.ready} onClick={() => setFormat(f.id)}
                style={{ display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left', padding: '10px 12px', border: `1px solid ${on ? 'var(--primary)' : 'var(--border)'}`, borderRadius: 'var(--radius-md)', background: on ? 'var(--primary-subtle)' : 'transparent', cursor: f.ready ? 'pointer' : 'not-allowed', opacity: f.ready ? 1 : 0.55, transition: 'background var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard)' }}>
                <RadioDot on={on} />
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 13, color: 'var(--fg)' }}>{f.label}</span>
                  <span style={{ display: 'block', fontSize: 11, color: 'var(--fg-tertiary)' }}>{f.hint}</span>
                </span>
                <span style={{ flex: 1 }} />
                {!f.ready && <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', background: 'var(--muted)', borderRadius: 9999, padding: '2px 7px', flexShrink: 0 }}>Soon</span>}
              </button>
            );
          })}
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)', lineHeight: 1.5, marginBottom: 18 }}>
          <Icon name="columns" size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />{columns.length} column{columns.length !== 1 ? 's' : ''} in current order: <span style={{ color: 'var(--fg-secondary)' }}>{columns.map((c) => termColLabel(c.key, c.label, cfg)).join(', ')}</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="primary" size="sm" icon="download" onClick={doExport}>Export {active.rows.length.toLocaleString()} {active.rows.length === 1 ? 'row' : 'rows'}</Button>
        </div>
      </div>
    </div>, document.body);
};

// ── column visibility picker ──────────────────────────────────────────────────
const ColumnsButton = ({ columns, onChange, allColumns = ALL_COLUMNS, defaultColumns = DEFAULT_COLUMNS, cfg, orderable = true }) => {
  const [open, setOpen] = useState(false);
  const [dragKey, setDragKey] = useState(null);
  const rowRefs = React.useRef({});
  const columnsRef = React.useRef(columns);
  columnsRef.current = columns;
  const toggle = (key) => onChange(columns.includes(key) ? columns.filter((k) => k !== key) : [...columns, key]);
  const lockedCols = allColumns.filter((c) => c.locked);
  const checkedCols = columns.map((k) => allColumns.find((c) => c.key === k)).filter(Boolean);
  const uncheckedCols = allColumns.filter((c) => !c.locked && !columns.includes(c.key));
  // Document-level listeners (not React pointer-capture, which some pointer
  // sources don't retarget reliably) so the drag keeps tracking even once the
  // pointer leaves the row it started on; columnsRef keeps the reorder math
  // reading the latest column order without re-subscribing every move.
  React.useEffect(() => {
    if (!dragKey) return;
    const handleMove = (e) => {
      let bestKey = null, bestDist = Infinity;
      for (const [k, el] of Object.entries(rowRefs.current)) {
        if (!el) continue;
        const r = el.getBoundingClientRect();
        const dist = Math.abs(e.clientY - (r.top + r.height / 2));
        if (dist < bestDist) { bestDist = dist; bestKey = k; }
      }
      if (bestKey && bestKey !== dragKey) {
        const cols = columnsRef.current;
        const from = cols.indexOf(dragKey), to = cols.indexOf(bestKey);
        if (from >= 0 && to >= 0 && from !== to) { const next = [...cols]; next.splice(from, 1); next.splice(to, 0, dragKey); onChange(next); }
      }
    };
    const handleUp = () => setDragKey(null);
    document.addEventListener('pointermove', handleMove);
    document.addEventListener('pointerup', handleUp);
    return () => { document.removeEventListener('pointermove', handleMove); document.removeEventListener('pointerup', handleUp); };
  }, [dragKey]);
  const onGripDown = (e, key) => { e.preventDefault(); e.stopPropagation(); setDragKey(key); };
  const Grip = ({ colKey }) => (
    <span onPointerDown={(e) => onGripDown(e, colKey)} onClick={(e) => e.stopPropagation()} title="Drag to reorder"
      style={{ display: 'flex', alignItems: 'center', color: 'var(--fg-tertiary)', cursor: dragKey === colKey ? 'grabbing' : 'grab', touchAction: 'none', flexShrink: 0 }}>
      <svg width="9" height="13" viewBox="0 0 9 13" fill="currentColor"><circle cx="2" cy="2" r="1.1" /><circle cx="7" cy="2" r="1.1" /><circle cx="2" cy="6.5" r="1.1" /><circle cx="7" cy="6.5" r="1.1" /><circle cx="2" cy="11" r="1.1" /><circle cx="7" cy="11" r="1.1" /></svg>
    </span>
  );
  return (
    <div style={{ position: 'relative' }}>
      <Button variant="secondary" size="sm" icon="columns" onClick={() => setOpen((o) => !o)}>Columns</Button>
      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
          <div className="sx-modal-in" style={{ position: 'absolute', top: 38, left: 0, zIndex: 41, width: 220, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', padding: '0 4px 8px' }}>Show columns</div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 4px', borderRadius: 'var(--radius-md)', cursor: 'pointer' }}>
                <input type="checkbox" checked={columns.length === defaultColumns.length} ref={(el) => {if (el) el.indeterminate = columns.length > 0 && columns.length < defaultColumns.length;}} onChange={() => onChange(columns.length === defaultColumns.length ? [] : defaultColumns)} style={{ accentColor: 'var(--primary)', width: 14 }} />
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg)' }}>Select all</span>
              </label>
              <div style={{ height: 1, background: 'var(--border)', margin: '4px 0' }} />
              {lockedCols.map((c) => (
                <label key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 4px', borderRadius: 'var(--radius-md)', cursor: 'default' }}>
                  <input type="checkbox" checked disabled style={{ accentColor: 'var(--primary)', width: 14 }} />
                  <span style={{ fontSize: 12.5, color: 'var(--fg-tertiary)' }}>{termColLabel(c.key, c.label, cfg)}</span>
                  <span style={{ fontSize: 10.5, color: 'var(--fg-tertiary)', marginLeft: 'auto' }}>Always shown</span>
                </label>
              ))}
              {orderable ? checkedCols.map((c) => (
                <div key={c.key} ref={(el) => { rowRefs.current[c.key] = el; }} onClick={() => toggle(c.key)}
                  style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 4px', borderRadius: 'var(--radius-md)', cursor: 'pointer', background: dragKey === c.key ? 'var(--bg-hover)' : 'transparent' }}>
                  <Grip colKey={c.key} />
                  <input type="checkbox" checked readOnly onClick={(e) => e.stopPropagation()} onChange={() => toggle(c.key)} style={{ accentColor: 'var(--primary)', width: 14 }} />
                  <span style={{ fontSize: 12.5, color: 'var(--fg)' }}>{termColLabel(c.key, c.label, cfg)}</span>
                </div>
              )) : checkedCols.map((c) => (
                <label key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 4px', borderRadius: 'var(--radius-md)', cursor: 'pointer' }}>
                  <input type="checkbox" checked onChange={() => toggle(c.key)} style={{ accentColor: 'var(--primary)', width: 14 }} />
                  <span style={{ fontSize: 12.5, color: 'var(--fg)' }}>{termColLabel(c.key, c.label, cfg)}</span>
                </label>
              ))}
              {uncheckedCols.map((c) => (
                <label key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 4px', borderRadius: 'var(--radius-md)', cursor: 'pointer' }}>
                  <input type="checkbox" checked={false} onChange={() => toggle(c.key)} style={{ accentColor: 'var(--primary)', width: 14 }} />
                  <span style={{ fontSize: 12.5, color: 'var(--fg)' }}>{termColLabel(c.key, c.label, cfg)}</span>
                </label>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

// ── unified "Display" menu ─ folds row density, column visibility + drag-order,
// AND per-column freeze (pin to the left/right edge) into a single popover, so the
// toolbar carries one Display control instead of separate Columns + Density
// buttons. All three are per-user view preferences (persisted, no PHI). ──────────
const DisplayButton = ({ columns, onChangeColumns, density, onChangeDensity, pinned, onChangePinned, cfg, hasWidths, onResetWidths, allColumns = ALL_COLUMNS, defaultColumns = DEFAULT_COLUMNS }) => {
  const [open, setOpen] = useState(false);
  const [dragKey, setDragKey] = useState(null);
  const rowRefs = React.useRef({});
  const columnsRef = React.useRef(columns);
  columnsRef.current = columns;
  const bars = { compact: 6, standard: 4, comfortable: 3 };
  const toggle = (key) => onChangeColumns(columns.includes(key) ? columns.filter((k) => k !== key) : [...columns, key]);
  const setPin = (key, side) => { const next = { ...pinned }; if (next[key] === side) delete next[key]; else next[key] = side; onChangePinned(next); };
  const lockedCols = allColumns.filter((c) => c.locked);
  const checkedCols = columns.map((k) => allColumns.find((c) => c.key === k)).filter(Boolean);
  const uncheckedCols = allColumns.filter((c) => !c.locked && !columns.includes(c.key));
  React.useEffect(() => {
    if (!dragKey) return;
    const handleMove = (e) => {
      let bestKey = null, bestDist = Infinity;
      for (const [k, el] of Object.entries(rowRefs.current)) {
        if (!el) continue;
        const r = el.getBoundingClientRect();
        const dist = Math.abs(e.clientY - (r.top + r.height / 2));
        if (dist < bestDist) { bestDist = dist; bestKey = k; }
      }
      if (bestKey && bestKey !== dragKey) {
        const cols = columnsRef.current;
        const from = cols.indexOf(dragKey), to = cols.indexOf(bestKey);
        if (from >= 0 && to >= 0 && from !== to) { const next = [...cols]; next.splice(from, 1); next.splice(to, 0, dragKey); onChangeColumns(next); }
      }
    };
    const handleUp = () => setDragKey(null);
    document.addEventListener('pointermove', handleMove);
    document.addEventListener('pointerup', handleUp);
    return () => { document.removeEventListener('pointermove', handleMove); document.removeEventListener('pointerup', handleUp); };
  }, [dragKey]);
  const onGripDown = (e, key) => { e.preventDefault(); e.stopPropagation(); setDragKey(key); };
  const Grip = ({ colKey }) => (
    <span onPointerDown={(e) => onGripDown(e, colKey)} onClick={(e) => e.stopPropagation()} title="Drag to reorder"
      style={{ display: 'flex', alignItems: 'center', color: 'var(--fg-tertiary)', cursor: dragKey === colKey ? 'grabbing' : 'grab', touchAction: 'none', flexShrink: 0 }}>
      <svg width="9" height="13" viewBox="0 0 9 13" fill="currentColor"><circle cx="2" cy="2" r="1.1" /><circle cx="7" cy="2" r="1.1" /><circle cx="2" cy="6.5" r="1.1" /><circle cx="7" cy="6.5" r="1.1" /><circle cx="2" cy="11" r="1.1" /><circle cx="7" cy="11" r="1.1" /></svg>
    </span>
  );
  const PinBtns = ({ colKey }) => (
    <span onClick={(e) => e.stopPropagation()} style={{ display: 'flex', gap: 2, marginLeft: 'auto', flexShrink: 0 }}>
      {['left', 'right'].map((side) => {
        const active = pinned[colKey] === side;
        return (
          <button key={side} title={active ? 'Unfreeze column' : `Freeze to ${side}`} onClick={(e) => { e.stopPropagation(); setPin(colKey, side); }}
            style={{ width: 22, height: 22, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--radius-sm)', border: `1px solid ${active ? 'var(--primary)' : 'var(--border)'}`, background: active ? 'var(--primary)' : 'transparent', cursor: 'pointer', padding: 0, transition: 'background var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard)' }}>
            <Icon name={side === 'left' ? 'chevrons-left' : 'chevrons-right'} size={12} color={active ? '#fff' : 'var(--fg-tertiary)'} />
          </button>
        );
      })}
    </span>
  );
  return (
    <div style={{ position: 'relative' }}>
      <Button variant="secondary" size="sm" icon="layout" onClick={() => setOpen((o) => !o)}>Display</Button>
      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
          <div className="sx-modal-in" style={{ position: 'absolute', top: 38, right: 0, zIndex: 41, width: 270, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', padding: '0 4px 8px' }}>Row density</div>
            <div style={{ display: 'flex', gap: 6, padding: '0 2px' }}>
              {Object.entries(DENSITY).map(([key, d]) => {
                const active = density === key;
                return (
                  <button key={key} onClick={() => onChangeDensity(key)} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, padding: '8px 4px', borderRadius: 'var(--radius-md)', border: `1px solid ${active ? 'var(--primary)' : 'var(--border)'}`, background: active ? 'var(--primary-subtle)' : 'transparent', cursor: 'pointer', transition: 'background var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard)' }}>
                    <span aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 2, width: 16, height: 14 }}>
                      {Array.from({ length: bars[key] }).map((_, i) => <span key={i} style={{ height: 1.5, borderRadius: 1, background: active ? 'var(--primary)' : 'var(--fg-tertiary)' }} />)}
                    </span>
                    <span style={{ fontSize: 11, fontWeight: active ? 600 : 500, color: active ? 'var(--primary)' : 'var(--fg-secondary)' }}>{d.label}</span>
                  </button>
                );
              })}
            </div>
            <div style={{ height: 1, background: 'var(--border)', margin: '10px 0 8px' }} />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px 2px' }}>
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-tertiary)' }}>Columns</span>
              <span style={{ fontSize: 10, color: 'var(--fg-tertiary)', textTransform: 'uppercase', letterSpacing: '.04em' }}>Freeze</span>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 4px', borderRadius: 'var(--radius-md)', cursor: 'pointer' }}>
              <span style={{ width: 9, flexShrink: 0 }} />
              <input type="checkbox" checked={columns.length === defaultColumns.length} ref={(el) => { if (el) el.indeterminate = columns.length > 0 && columns.length < defaultColumns.length; }} onChange={() => onChangeColumns(columns.length === defaultColumns.length ? [] : defaultColumns)} style={{ accentColor: 'var(--primary)', width: 14, flexShrink: 0 }} />
              <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg)' }}>Select all</span>
            </label>
            <div style={{ height: 1, background: 'var(--border)', margin: '4px 0' }} />
            <div style={{ display: 'flex', flexDirection: 'column', maxHeight: 258, overflowY: 'auto' }}>
              {lockedCols.map((c) => (
                <div key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 4px', borderRadius: 'var(--radius-md)', minWidth: 0 }}>
                  <span style={{ width: 9, flexShrink: 0 }} />
                  <input type="checkbox" checked disabled style={{ accentColor: 'var(--primary)', width: 14, flexShrink: 0 }} />
                  <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{termColLabel(c.key, c.label, cfg)}</span>
                  <PinBtns colKey={c.key} />
                </div>
              ))}
              {checkedCols.map((c) => (
                <div key={c.key} ref={(el) => { rowRefs.current[c.key] = el; }} onClick={() => toggle(c.key)}
                  style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 4px', borderRadius: 'var(--radius-md)', minWidth: 0, cursor: 'pointer', background: dragKey === c.key ? 'var(--bg-hover)' : 'transparent' }}>
                  <Grip colKey={c.key} />
                  <input type="checkbox" checked readOnly onClick={(e) => e.stopPropagation()} onChange={() => toggle(c.key)} style={{ accentColor: 'var(--primary)', width: 14, flexShrink: 0 }} />
                  <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{termColLabel(c.key, c.label, cfg)}</span>
                  <PinBtns colKey={c.key} />
                </div>
              ))}
              {uncheckedCols.map((c) => (
                <label key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 4px', borderRadius: 'var(--radius-md)', minWidth: 0, cursor: 'pointer' }}>
                  <span style={{ width: 9, flexShrink: 0 }} />
                  <input type="checkbox" checked={false} onChange={() => toggle(c.key)} style={{ accentColor: 'var(--primary)', width: 14, flexShrink: 0 }} />
                  <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{termColLabel(c.key, c.label, cfg)}</span>
                </label>
              ))}
            </div>
            {hasWidths && (
              <>
                <div style={{ height: 1, background: 'var(--border)', margin: '8px 0 4px' }} />
                <button onClick={() => { onResetWidths(); setOpen(false); }} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 8px', border: 'none', background: 'transparent', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 12.5, fontWeight: 600, color: 'var(--primary)' }} onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'} onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
                  <Icon name="maximize-2" size={14} /> Reset column sizes
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
};

// ── saved views: search + filters + date range + columns, named, persisted,
// one flaggable as the default that auto-loads next time the page opens ──────
const ApptViewsButton = ({ views, activeId, onApply, onDelete, onSetDefault, onSaveCurrent, cfg }) => {
  const [open, setOpen] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [name, setName] = useState('');
  const submit = () => { const n = name.trim(); if (!n) return; onSaveCurrent(n); setName(''); setDrafting(false); };
  return (
    <div style={{ position: 'relative' }}>
      <Button variant="secondary" size="sm" icon="bookmark" onClick={() => setOpen((o) => !o)}>Views</Button>
      {open && (
        <>
          <div onClick={() => { setOpen(false); setDrafting(false); }} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
          <div className="sx-modal-in" style={{ position: 'absolute', top: 38, left: 0, zIndex: 41, width: 288, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', padding: '0 4px 8px' }}>Saved views</div>
            {views.length === 0 && !drafting && (
              <div style={{ padding: '10px 6px 14px', fontSize: 12.5, color: 'var(--fg-tertiary)' }}>Save your search, filters and columns for quick access later.</div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 1, maxHeight: 240, overflowY: 'auto' }}>
              {views.map((v) => (
                <div key={v.id} style={{ display: 'flex', alignItems: 'center', gap: 0, borderRadius: 'var(--radius-md)', background: v.id === activeId ? 'var(--primary-subtle)' : 'transparent' }}
                  onMouseEnter={(e) => { if (v.id !== activeId) e.currentTarget.style.background = 'var(--bg-hover)'; }}
                  onMouseLeave={(e) => { if (v.id !== activeId) e.currentTarget.style.background = 'transparent'; }}>
                  <button onClick={() => { onApply(v); setOpen(false); }} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 9, padding: '7px 4px 7px 8px', border: 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left' }}>
                    <Icon name="bookmark" size={14} color={v.id === activeId ? 'var(--primary)' : 'var(--fg-tertiary)'} />
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, color: v.id === activeId ? 'var(--primary)' : 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {v.name}
                        {v.isDefault && <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 700, color: 'var(--primary)', background: 'var(--primary-subtle)', padding: '1px 6px', borderRadius: 9999, textTransform: 'uppercase', letterSpacing: '.04em' }}>Default</span>}
                      </span>
                      <span style={{ display: 'block', fontSize: 11, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{viewSummary(v, cfg)}</span>
                    </span>
                  </button>
                  <button onClick={() => onSetDefault(v.id)} title={v.isDefault ? 'Unset default view' : 'Set as default'} style={{ flexShrink: 0, width: 26, height: 26, display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'transparent', color: v.isDefault ? 'var(--primary)' : 'var(--fg-tertiary)', cursor: 'pointer', borderRadius: 'var(--radius-sm)' }}>
                    <Icon name="star" size={13} />
                  </button>
                  <button onClick={() => onDelete(v.id)} title="Delete view" style={{ flexShrink: 0, width: 26, height: 26, marginRight: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'transparent', color: 'var(--fg-tertiary)', cursor: 'pointer', borderRadius: 'var(--radius-sm)' }}
                    onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--status-error)'; }} onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--fg-tertiary)'; }}>
                    <Icon name="trash-2" size={13} />
                  </button>
                </div>
              ))}
            </div>
            <div style={{ borderTop: views.length || drafting ? '1px solid var(--border)' : 'none', marginTop: 8, paddingTop: 8 }}>
              {drafting ? (
                <div style={{ display: 'flex', gap: 6 }}>
                  <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') setDrafting(false); }}
                    placeholder="View name…" style={{ flex: 1, minWidth: 0, height: 32, padding: '0 9px', borderRadius: 'var(--radius-md)', border: '1px solid var(--ring)', outline: 'none', fontSize: 12.5, fontFamily: 'var(--font-ui)', background: 'var(--bg-surface)', color: 'var(--fg)' }} />
                  <Button variant="primary" size="sm" onClick={submit}>Save</Button>
                </div>
              ) : (
                <button onClick={() => setDrafting(true)} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 8px', border: 'none', background: 'transparent', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 12.5, fontWeight: 600, color: 'var(--primary)' }}
                  onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'} onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
                  <Icon name="plus" size={14} /> Save current view
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

// ── row-level "⋯" actions menu — Edit + the status action(s) for this row's
// own lifecycle state (rowActionKind), same set the old per-tab icon buttons
// covered, just consolidated behind one trigger ────────────────────────────────
const MenuItem = ({ icon, label, danger, onClick }) => (
  <button onClick={onClick} style={{ display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '8px 10px', border: 'none', background: 'transparent', borderRadius: 'var(--radius-md)', cursor: 'pointer', textAlign: 'left', fontSize: 12.5, color: danger ? 'var(--status-error)' : 'var(--fg)' }}
    onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'} onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
    <Icon name={icon} size={14} color={danger ? 'var(--status-error)' : 'var(--fg-tertiary)'} />{label}
  </button>
);
const RowActionsMenu = ({ ev, tab, onEdit, onAction }) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const anchorRef = React.useRef(null);
  const kind = rowActionKind(ev, tab);
  useEffect(() => { if (!open) return; const h = () => setOpen(false); document.addEventListener('mousedown', h); window.addEventListener('scroll', h, true); window.addEventListener('resize', h); return () => { document.removeEventListener('mousedown', h); window.removeEventListener('scroll', h, true); window.removeEventListener('resize', h); }; }, [open]);
  const toggle = () => {
    if (!open && anchorRef.current) { const r = anchorRef.current.getBoundingClientRect(); setPos({ top: r.bottom + 4, right: window.innerWidth - r.right }); }
    setOpen((o) => !o);
  };
  return (
    <div ref={anchorRef} style={{ display: 'inline-flex' }} onClick={(e) => e.stopPropagation()}>
      <IconBtn icon="more-horizontal" size={28} title="More actions" onClick={toggle} />
      {open && pos && ReactDOM.createPortal(
        <div className="sx-modal-in" onClick={(e) => e.stopPropagation()} style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 999, width: 184, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-xl)', padding: 5 }}>
          <MenuItem icon="edit-2" label="Edit" onClick={() => { setOpen(false); onEdit(ev); }} />
          {kind === 'requests' && <MenuItem icon="check" label="Approve" onClick={() => { setOpen(false); onAction(ev, 'confirmed', 'Approve'); }} />}
          {kind === 'requests' && <MenuItem icon="x" label="Decline" danger onClick={() => { setOpen(false); onAction(ev, 'cancelled', 'Decline'); }} />}
          {kind === 'cancelled' && <MenuItem icon="rotate-ccw" label="Restore" onClick={() => { setOpen(false); onAction(ev, 'confirmed', 'Restore'); }} />}
          {kind !== 'requests' && kind !== 'cancelled' && <MenuItem icon="x-circle" label="Cancel" danger onClick={() => { setOpen(false); onAction(ev, 'cancelled', 'Cancel'); }} />}
        </div>, document.body)}
    </div>
  );
};

// ── right-click row context menu — the same lifecycle actions as the \u22ef menu,
// plus Open details and Copy appointment no., positioned at the cursor. Desktop
// only. Opening/actioning PHI here follows the same audit path as the \u22ef menu. ─
const RowContextMenu = ({ menu, tab, onClose, onOpen, onEdit, onAction, onDuplicate, onDelete, onCopyCell, onCopyRow, canManage = true, canDelete = false }) => {
  const { x, y, ev, colKey } = menu;
  const kind = rowActionKind(ev, tab);
  const ref = React.useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.min(x, window.innerWidth - r.width - 8), top: Math.min(y, window.innerHeight - r.height - 8) });
  }, []);
  useEffect(() => {
    const close = () => onClose();
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', close); document.addEventListener('scroll', close, true);
    window.addEventListener('resize', close); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); document.removeEventListener('keydown', key); };
  }, []);
  const copyNo = () => { try { if (ev.displayNo && navigator.clipboard) navigator.clipboard.writeText(ev.displayNo); } catch (e) {} onClose(); };
  return ReactDOM.createPortal(
    <div ref={ref} className="sx-modal-in" onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}
      style={{ position: 'fixed', left: pos.left, top: pos.top, zIndex: 1000, width: 206, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-xl)', padding: 5 }}>
      <MenuItem icon="eye" label="Open details" onClick={() => { onClose(); onOpen(ev); }} />
      {canManage && <MenuItem icon="edit-2" label="Edit" onClick={() => { onClose(); onEdit(ev); }} />}
      {canManage && onDuplicate && <MenuItem icon="copy" label="Duplicate" onClick={() => { onClose(); onDuplicate(ev); }} />}
      {canManage && kind === 'requests' && <MenuItem icon="check" label="Approve" onClick={() => { onClose(); onAction(ev, 'confirmed', 'Approve'); }} />}
      {canManage && kind === 'requests' && <MenuItem icon="x" label="Decline" danger onClick={() => { onClose(); onAction(ev, 'cancelled', 'Decline'); }} />}
      {canManage && kind === 'cancelled' && <MenuItem icon="rotate-ccw" label="Restore" onClick={() => { onClose(); onAction(ev, 'confirmed', 'Restore'); }} />}
      {canManage && kind !== 'requests' && kind !== 'cancelled' && <MenuItem icon="x-circle" label="Cancel" danger onClick={() => { onClose(); onAction(ev, 'cancelled', 'Cancel'); }} />}
      <div style={{ height: 1, background: 'var(--border)', margin: '5px 6px' }} />
      {colKey && <MenuItem icon="copy" label="Copy cell" onClick={() => { onClose(); onCopyCell(ev, colKey); }} />}
      <MenuItem icon="copy" label="Copy row" onClick={() => { onClose(); onCopyRow(ev); }} />
      {ev.displayNo && <MenuItem icon="clipboard" label="Copy appointment no." onClick={copyNo} />}
      {canDelete && onDelete && <><div style={{ height: 1, background: 'var(--border)', margin: '5px 6px' }} /><MenuItem icon="trash-2" label="Delete permanently" danger onClick={() => { onClose(); onDelete(ev); }} /></>}
    </div>, document.body);
};

// ── right-click column-header context menu — sort / freeze (pin) / hide / autofit
// for the clicked column (mirrors the Column Filter Options prototype). All are
// per-user VIEW preferences (no PHI) so no RBAC/audit gate is needed; column
// visibility still honours the notes clinical gate enforced upstream. Autofit
// clears the manual width override, returning the column to its content-tuned
// default width (same effect as double-clicking the resize handle).
const HeaderContextMenu = ({ menu, sorts, pinned, cfg, onClose, onSort, onPin, onHide, onAutofit, onAutofitAll }) => {
  const { x, y, col } = menu;
  const ref = React.useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.min(x, window.innerWidth - r.width - 8), top: Math.min(y, window.innerHeight - r.height - 8) });
  }, []);
  useEffect(() => {
    const close = () => onClose();
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', close); document.addEventListener('scroll', close, true);
    window.addEventListener('resize', close); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); document.removeEventListener('keydown', key); };
  }, []);
  const sortIdx = sorts.findIndex((s) => s.key === col.key);
  const single = sorts.length === 1 && sortIdx === 0;
  const side = pinned[col.key];
  const Item = ({ icon, label, note, active, disabled, onClick }) => (
    <button disabled={disabled} onClick={disabled ? undefined : onClick}
      style={{ display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '8px 10px', border: 'none', background: active ? 'var(--primary-subtle)' : 'transparent', borderRadius: 'var(--radius-md)', cursor: disabled ? 'not-allowed' : 'pointer', textAlign: 'left', fontSize: 12.5, color: disabled ? 'var(--fg-tertiary)' : active ? 'var(--primary)' : 'var(--fg)', opacity: disabled ? 0.65 : 1, transition: 'background var(--dur-instant) var(--ease-standard)' }}
      onMouseEnter={(e) => { if (!disabled && !active) e.currentTarget.style.background = 'var(--bg-hover)'; }}
      onMouseLeave={(e) => { if (!active) e.currentTarget.style.background = 'transparent'; }}>
      <Icon name={icon} size={14} color={disabled ? 'var(--fg-tertiary)' : active ? 'var(--primary)' : 'var(--fg-tertiary)'} />
      <span style={{ flex: 1, minWidth: 0 }}>{label}</span>
      {note && <span style={{ fontSize: 10.5, color: 'var(--fg-tertiary)', flexShrink: 0 }}>{note}</span>}
    </button>
  );
  const divider = <div style={{ height: 1, background: 'var(--border)', margin: '5px 6px' }} />;
  return ReactDOM.createPortal(
    <div ref={ref} className="sx-modal-in" onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}
      style={{ position: 'fixed', left: pos.left, top: pos.top, zIndex: 1000, width: 226, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-xl)', padding: 5 }}>
      <div style={{ padding: '5px 10px 6px', fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{termColLabel(col.key, col.label, cfg)}</div>
      <Item icon="arrow-up" label="Sort ascending" active={single && sorts[0].dir === 'asc'} onClick={() => { onSort(col.key, 'asc'); onClose(); }} />
      <Item icon="arrow-down" label="Sort descending" active={single && sorts[0].dir === 'desc'} onClick={() => { onSort(col.key, 'desc'); onClose(); }} />
      {sortIdx !== -1 && <Item icon="x" label="Clear sort" onClick={() => { onSort(col.key, null); onClose(); }} />}
      {divider}
      <Item icon="chevrons-left" label={side === 'left' ? 'Unpin from left' : 'Pin to left'} active={side === 'left'} onClick={() => { onPin(col.key, 'left'); onClose(); }} />
      <Item icon="chevrons-right" label={side === 'right' ? 'Unpin from right' : 'Pin to right'} active={side === 'right'} onClick={() => { onPin(col.key, 'right'); onClose(); }} />
      <Item icon="eye-off" label="Hide column" disabled={col.locked} note={col.locked ? 'Always shown' : undefined} onClick={() => { onHide(col.key); onClose(); }} />
      {divider}
      <Item icon="maximize-2" label="Autofit this column" onClick={() => { onAutofit(col.key); onClose(); }} />
      <Item icon="maximize-2" label="Autofit all columns" onClick={() => { onAutofitAll(); onClose(); }} />
    </div>, document.body);
};

// ── recurring-series row actions ("Edit series" applies scope 'all' directly;
// no scope dialog needed since the row itself is already series-granular) ───
const SeriesActionsMenu = ({ series, onEdit, onCancel, onRestore }) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const anchorRef = React.useRef(null);
  useEffect(() => { if (!open) return; const h = () => setOpen(false); document.addEventListener('mousedown', h); window.addEventListener('scroll', h, true); window.addEventListener('resize', h); return () => { document.removeEventListener('mousedown', h); window.removeEventListener('scroll', h, true); window.removeEventListener('resize', h); }; }, [open]);
  const toggle = () => {
    if (!open && anchorRef.current) { const r = anchorRef.current.getBoundingClientRect(); setPos({ top: r.bottom + 4, right: window.innerWidth - r.right }); }
    setOpen((o) => !o);
  };
  return (
    <div ref={anchorRef} style={{ display: 'inline-flex' }} onClick={(e) => e.stopPropagation()}>
      <IconBtn icon="more-horizontal" size={28} title="Series actions" onClick={toggle} />
      {open && pos && ReactDOM.createPortal(
        <div className="sx-modal-in" onClick={(e) => e.stopPropagation()} style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 999, width: 200, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-xl)', padding: 5 }}>
          <MenuItem icon="edit-2" label="Edit series" onClick={() => { setOpen(false); onEdit(series.master); }} />
          {series.allCancelled
            ? <MenuItem icon="rotate-ccw" label="Restore series" onClick={() => { setOpen(false); onRestore(series.master); }} />
            : <MenuItem icon="x-circle" label="Cancel series" danger onClick={() => { setOpen(false); onCancel(series.master); }} />}
        </div>, document.body)}
    </div>
  );
};

// ── one series row: master summary + expand-to-occurrences. `nested` shrinks it
// to sit inside an expanded client group, where the client name/avatar is
// already shown by the parent row ──────────────────────────────────────────────
const SeriesRow = ({ sr, cols, expanded, onToggleExpand, onOpenOccurrence, onEditOccurrence, onEdit, onCancel, onRestore, nested, selected, onToggleSelect }) => {
  const statusLabel = sr.allCancelled ? 'Series cancelled' : sr.activeCount < sr.total ? `${sr.activeCount}/${sr.total} active` : 'Active';
  const showCol = (k) => cols.includes(k);
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: TABLE_COLS_RECUR(cols), gap: '0 10px', padding: nested ? '10px 16px 10px 34px' : '13px 16px', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input type="checkbox" checked={selected} onChange={onToggleSelect} style={{ accentColor: 'var(--primary)', width: 14, flexShrink: 0 }} />
          <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={14} color="var(--fg-tertiary)" style={{ flexShrink: 0, cursor: 'pointer' }} onClick={onToggleExpand} />
        </div>
        <div onClick={onToggleExpand} style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, cursor: 'pointer' }}>
          {!nested && <Avatar name={sr.master.title} size={28} />}
          {!nested && <span style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--fg)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sr.master.title}</span>}
          {!nested && <Icon name="repeat" size={12} color="var(--fg-tertiary)" style={{ flexShrink: 0 }} />}
          {nested && <Icon name="repeat" size={12} color="var(--fg-tertiary)" style={{ flexShrink: 0 }} />}
          {nested && <span style={{ fontSize: 12.5, color: 'var(--fg-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sr.master.service || sr.master.title}</span>}
        </div>
        {showCol('displayNo') && <div onClick={onToggleExpand} title={sr.master.displayNo || ''} style={{ fontSize: 11.5, fontFamily: 'var(--font-mono, monospace)', color: 'var(--fg-secondary)', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sr.master.displayNo || '—'}</div>}
        {showCol('pattern') && <div onClick={onToggleExpand} style={{ fontSize: 12.5, color: 'var(--fg-secondary)', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{buildRecurSummary(sr.master.recurrence || {}, sr.master.start)}</div>}
        {showCol('next') && <div onClick={onToggleExpand} style={{ fontSize: 12.5, color: 'var(--fg-secondary)', cursor: 'pointer' }}>{sr.next ? `${fmtDateShort(sr.next.start)} · ${calFmtTime(sr.next.start)}` : '—'}</div>}
        {showCol('provider') && (
          <div onClick={onToggleExpand} style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, cursor: 'pointer' }}>
            <Avatar name={sr.master.staff} size={22} />
            <span style={{ fontSize: 12.5, color: 'var(--fg-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sr.master.staff}</span>
          </div>
        )}
        {showCol('status') && (
          <div onClick={onToggleExpand} style={{ fontSize: 12, color: sr.allCancelled ? 'var(--status-error)' : 'var(--fg-secondary)', cursor: 'pointer' }}>
            {statusLabel}
            {sr.modifiedCount > 0 && <div style={{ fontSize: 10.5, color: 'var(--status-warning)' }}>{sr.modifiedCount} modified</div>}
          </div>
        )}
        <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <SeriesActionsMenu series={sr} onEdit={onEdit} onCancel={onCancel} onRestore={onRestore} />
        </div>
      </div>
      {expanded && (
        <div style={{ padding: `0 16px 14px ${nested ? 76 : 58}px`, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {sr.occurrences.map((occ) => (
            <div key={occ.id} onClick={() => onOpenOccurrence(occ)} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 10px', borderRadius: 'var(--radius-md)', cursor: 'pointer', flexWrap: 'wrap' }}
              onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'} onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
              <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: 'var(--fg-secondary)', width: 150, flexShrink: 0 }}>{fmtDateShort(occ.start)} · {calFmtTime(occ.start)}</span>
              <Badge status={apptStatusMeta(occ.status).badge} label={apptStatusMeta(occ.status).label} />
              {occ.seriesException && <span style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--status-warning)', background: 'var(--status-warning-subtle)', borderRadius: 9999, padding: '2px 8px' }}>Modified</span>}
              <div style={{ flex: 1 }} />
              <IconBtn icon="edit-2" size={26} title="Edit this occurrence" onClick={(e) => { e.stopPropagation(); onEditOccurrence(occ); }} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ── permanent-delete confirmation ───────────────────────────────────────────────
// Deleting removes the scheduling record outright, so it's deliberately harder than
// cancelling: destructive confirm, an explicit reminder that Cancel keeps the history
// (the HIPAA-safer default), and an audit entry written by the caller. Restricted to
// Administrator / Owner / Practice manager (advisory here — the backend must enforce).
// ── cancel/decline confirmation — always asks whether to notify the client,
// since a cancellation the client doesn't know about is a no-show waiting to
// happen. Covers single row, bulk, and whole-series cancellation from one dialog.
const CancelConfirmDialog = ({ target, onClose, onConfirm }) => {
  const [notify, setNotify] = useState(true);
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [onClose]);
  const isDecline = target.label === 'Decline';
  const isSeries = target.kind === 'series';
  const isSeriesBulk = target.kind === 'seriesBulk';
  const many = target.kind === 'bulk' && target.ids.size > 1;
  const count = target.kind === 'bulk' ? target.ids.size : isSeriesBulk ? target.seriesMasters.length : 1;
  const verb = isDecline ? 'Decline' : 'Cancel';
  const title = isSeriesBulk ? `Cancel ${count} series?` : isSeries ? 'Cancel this series?'
    : many ? `${verb} ${count} appointments?` : `${verb} this appointment?`;
  const ev = target.ev;
  const sub = ev ? `${ev.title} · ${fmtDateShort(ev.start)} · ${calFmtTime(ev.start)}${ev.displayNo ? ' · ' + ev.displayNo : ''}` : null;
  const plural = many || isSeriesBulk;
  return ReactDOM.createPortal(
    <div onMouseDown={onClose} style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.44)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div className="sx-modal-in" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.stopPropagation()}
        style={{ width: 440, maxWidth: '100%', background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 22 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <div style={{ width: 34, height: 34, borderRadius: 'var(--radius-md)', background: 'var(--status-error-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="x-circle" size={17} color="var(--status-error)" /></div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 650, color: 'var(--fg)' }}>{title}</div>
            {sub && !plural && <div style={{ fontSize: 12, color: 'var(--fg-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sub}</div>}
          </div>
        </div>
        <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)', lineHeight: 1.6, marginBottom: 16 }}>
          {isSeries || isSeriesBulk ? 'Every occurrence in the series' : many ? 'These appointments' : 'This appointment'} will be marked {isDecline ? 'declined' : 'cancelled'} and moved to the Cancelled list. This can be undone with Restore.
        </div>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: '10px 12px', marginBottom: 18, background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', cursor: 'pointer' }}>
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} style={{ accentColor: 'var(--primary)', width: 14, marginTop: 2, flexShrink: 0 }} />
          <span>
            <span style={{ display: 'block', fontSize: 12.5, fontWeight: 500, color: 'var(--fg)' }}>Notify client{plural ? 's' : ''} by email</span>
            <span style={{ display: 'block', fontSize: 11, color: 'var(--fg-tertiary)' }}>{isDecline ? 'Let them know their request was declined' : `Let ${plural ? 'them' : (ev ? ev.title.split(' ')[0] : 'the client')} know this ${isSeries || isSeriesBulk ? 'series' : 'appointment'} was cancelled`}</span>
          </span>
        </label>
        <div style={{ display: 'flex', gap: 10 }}>
          <Button variant="secondary" size="md" onClick={onClose} style={{ flex: 1 }}>Keep</Button>
          <Button variant="danger" size="md" icon="x-circle" onClick={() => onConfirm(notify)} style={{ flex: 1 }}>{verb} {isSeries || isSeriesBulk ? 'series' : many ? 'appointments' : 'appointment'}</Button>
        </div>
      </div>
    </div>, document.body);
};

const ApptDeleteDialog = ({ target, onClose, onConfirm, onCancelInstead }) => {
  const many = target.ids && target.ids.length > 1;
  const ev = target.ev;
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [onClose]);
  return ReactDOM.createPortal(
    <div onMouseDown={onClose} style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.44)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div className="sx-modal-in" role="dialog" aria-modal="true" aria-label="Delete appointment" onMouseDown={(e) => e.stopPropagation()}
        style={{ width: 440, maxWidth: '100%', background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 22 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <div style={{ width: 34, height: 34, borderRadius: 'var(--radius-md)', background: 'var(--status-error-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="trash-2" size={17} color="var(--status-error)" /></div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 650, color: 'var(--fg)' }}>{many ? `Delete ${target.ids.length} appointments?` : 'Delete this appointment?'}</div>
            <div style={{ fontSize: 12, color: 'var(--fg-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {many ? 'Permanent — the records are removed from the schedule' : `${ev.title} · ${fmtDateShort(ev.start)} · ${calFmtTime(ev.start)}${ev.displayNo ? ' · ' + ev.displayNo : ''}`}
            </div>
          </div>
        </div>
        <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)', lineHeight: 1.6, marginBottom: 12 }}>
          {many ? 'These appointments' : 'This appointment'} will be permanently removed from the schedule and from reporting. This can’t be undone.
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '10px 12px', marginBottom: 18, background: 'var(--status-warning-subtle)', borderRadius: 'var(--radius-md)' }}>
          <Icon name="shield" size={14} color="var(--status-warning)" style={{ marginTop: 1, flexShrink: 0 }} />
          <div style={{ fontSize: 11.5, color: 'var(--fg-secondary)', lineHeight: 1.5 }}>
            Use <strong style={{ color: 'var(--fg)' }}>Cancel</strong> instead if the visit happened or the history matters — a cancelled appointment stays on the client’s record. Deletion is recorded in the audit log.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <Button variant="secondary" size="md" onClick={onClose} style={{ flex: 1 }}>Keep</Button>
          {onCancelInstead && <Button variant="secondary" size="md" icon="x-circle" onClick={onCancelInstead} style={{ flex: 1 }}>Cancel instead</Button>}
          <Button variant="danger" size="md" icon="trash-2" onClick={onConfirm} style={{ flex: 1 }}>Delete</Button>
        </div>
      </div>
    </div>, document.body);
};

// ── bulk selection action bar ─────────────────────────────────────────────────
const BulkBar = ({ count, tab, onCancel, onRestore, onApprove, onDecline, onDuplicate, onDelete, onBulkEdit, onClear, canDelete }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', background: 'var(--primary-subtle)', border: '1px solid rgba(2,135,197,.2)', borderRadius: 'var(--radius-lg)' }}>
    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--primary)' }}>{count} selected</span>
    <div style={{ flex: 1 }} />
    {onBulkEdit && <Button variant="secondary" size="sm" icon="edit-2" onClick={onBulkEdit}>Edit</Button>}
    {tab === 'requests' && <Button variant="primary" size="sm" icon="check" onClick={onApprove}>Approve</Button>}
    {tab === 'requests' && <Button variant="secondary" size="sm" icon="x" onClick={onDecline}>Decline</Button>}
    {tab !== 'cancelled' && tab !== 'requests' && <Button variant="secondary" size="sm" icon="x-circle" onClick={onCancel}>Cancel</Button>}
    {tab === 'cancelled' && <Button variant="secondary" size="sm" icon="rotate-ccw" onClick={onRestore}>Restore</Button>}
    {onDuplicate && <Button variant="secondary" size="sm" icon="copy" onClick={onDuplicate}>Duplicate</Button>}
    {canDelete && onDelete && <Button variant="danger" size="sm" icon="trash-2" onClick={onDelete}>Delete</Button>}
    <Button variant="ghost" size="sm" onClick={onClear}>Clear</Button>
  </div>
);

// ── bulk selection action bar for the Recurring tab's series rows ────────────
const SeriesBulkBar = ({ count, onCancel, onRestore, onClear }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', background: 'var(--primary-subtle)', border: '1px solid rgba(2,135,197,.2)', borderRadius: 'var(--radius-lg)' }}>
    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--primary)' }}>{count} series selected</span>
    <div style={{ flex: 1 }} />
    <Button variant="secondary" size="sm" icon="x-circle" onClick={onCancel}>Cancel series</Button>
    <Button variant="secondary" size="sm" icon="rotate-ccw" onClick={onRestore}>Restore series</Button>
    <Button variant="ghost" size="sm" onClick={onClear}>Clear</Button>
  </div>
);

// ── bulk edit dialog (BulkBar "Edit") — checkbox-gated field overwrite across
// every selected row in one shot. Notes is excluded (clinical free text isn't
// safe to mass-overwrite) and Status can't be set to Cancelled here (Cancel is
// its own confirmed + notify-aware bulk action) — see docs/appointments/README.md.
const BulkEditDialog = ({ count, allStaffOptions, allRoomOptions, onClose, onApply }) => {
  const [fields, setFields] = useState({ status: false, provider: false, room: false });
  const [vals, setVals] = useState({ status: '', provider: '', room: '' });
  const statusOptions = apptStatusValues().filter((s) => s.id !== 'cancelled');
  const rows = [
    { key: 'status', label: 'Status', options: statusOptions.map((s) => ({ value: s.id, label: s.label })) },
    { key: 'provider', label: 'Provider', options: allStaffOptions.map((s) => ({ value: s, label: s })) },
    { key: 'room', label: 'Room', options: allRoomOptions.map((s) => ({ value: s, label: s })) },
  ];
  const canApply = rows.some((r) => fields[r.key] && vals[r.key]);
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  return ReactDOM.createPortal(
    <div className="sx-modal-in" onMouseDown={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onMouseDown={(e) => e.stopPropagation()} style={{ width: 380, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--fg)' }}>Edit {count} appointment{count > 1 ? 's' : ''}</div>
          <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)', marginTop: 2 }}>Choose which fields to overwrite across the selected rows.</div>
        </div>
        {rows.map((r) => (
          <div key={r.key} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input type="checkbox" checked={fields[r.key]} onChange={(e) => setFields((p) => ({ ...p, [r.key]: e.target.checked }))} style={{ accentColor: 'var(--primary)', width: 15, height: 15, flexShrink: 0 }} />
            <span style={{ fontSize: 13, width: 62, color: 'var(--fg)', flexShrink: 0 }}>{r.label}</span>
            <select disabled={!fields[r.key]} value={vals[r.key]} onChange={(e) => setVals((p) => ({ ...p, [r.key]: e.target.value }))}
              style={{ flex: 1, minWidth: 0, fontSize: 12.5, padding: '6px 8px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: fields[r.key] ? 'var(--bg-surface)' : 'var(--muted)', color: 'var(--fg)' }}>
              <option value="">Select…</option>
              {r.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
        ))}
        <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>Notes isn't included in bulk edit — clinical free text is edited per record. Cancelling is its own action with a client-notify confirmation.</div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="primary" size="sm" disabled={!canApply} onClick={() => onApply(fields, vals)}>Apply to {count}</Button>
        </div>
      </div>
    </div>, document.body);
};

// ── screen ────────────────────────────────────────────────────────────────────
const AppointmentsScreen = ({ route, onNavigate }) => {
  const cfg = useTerms();
  // Re-render when the fixed-field lists change (status/type values edited in Settings).
  const fixedFieldsV = useFixedFields();
  const isMobile = useIsMobile();
  // A default saved view (if any) seeds every piece of toolbar/table state on
  // first mount — computed once, not re-read on every render.
  const dv = React.useRef(loadDefaultView()).current;
  const [tab, setTab] = useState(() => (dv && dv.tab) || 'upcoming');

  const [events, setEvents] = useState(() => CAL_EVENTS.filter((e) => !e.allDay));
  const [selected, setSelected] = useState(() => new Set());
  const [search, setSearch] = useState(() => (dv ? dv.search : '') || '');
  const [filters, setFilters] = useState(() => (dv ? dv.filters : null) || { type: [], practitioner: [], client: [], service: [], room: [], status: [], duration: [] });
  const [filterOps, setFilterOps] = useState(() => (dv ? dv.filterOps : null) || {}); // per-facet operator for the inline QuickFilter: { <key>: 'is' | 'is not' }
  const [advanced, setAdvanced] = useState(() => (dv ? dv.advanced : null) || AdvancedFilterModel.EMPTY); // AND/OR condition-builder model; when it has conditions it REPLACES the quick facets (see "unified model" in docs/appointments)
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [dateRange, setDateRange] = useState(() => (dv ? dv.dateRange : null) || { from: '', to: '' });
  const [columns, setColumns] = useState(() => (dv ? dv.columns : null) || DEFAULT_COLUMNS);
  const [savedViews, setSavedViews] = useState(loadSavedViews);
  const [activeViewId, setActiveViewId] = useState(() => (dv ? dv.id : null));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [density, setDensity] = useState(loadDensity);
  const [pinned, setPinned] = useState(() => (dv && dv.pinned) || loadPinned());
  const [colWidths, setColWidths] = useState(() => (dv && dv.colWidths) || loadColWidths());
  const [groupBy, setGroupByField] = useState(() => (dv && dv.groupBy) || loadGroupBy()); // 'none' | 'status' | 'type' | 'practitioner' | 'room' | 'client' | 'date'
  const [collapsedGroups, setCollapsedGroups] = useState(() => new Set()); // group keys currently collapsed
  const [sorts, setSorts] = useState([]);
  const handleSort = (key, additive) => setSorts((s) => cycleSorts(s, key, additive));
  const onSort = (key) => handleSort(key, false); // single-key path used by the Recurring tab's SortTH
  const sort = sorts[0] || null; // primary key — drives the Recurring/series sort + any single-key consumer
  const [detailEv, setDetailEv] = useState(null);
  const toggleDetailEv = (ev) => setDetailEv((cur) => (cur && cur.id === ev.id ? null : ev));
  const [editEv, setEditEv] = useState(null);
  const [editScope, setEditScope] = useState(null);
  const [scopeDialog, setScopeDialog] = useState(null); // { ev, label, onChoose } — recurrence scope-picker
  const [expandedSeries, setExpandedSeries] = useState(() => new Set()); // Recurring tab: expanded series rows
  const [expandedClients, setExpandedClients] = useState(() => new Set()); // Recurring tab: expanded multi-series client groups
  const [groupByClient, setGroupByClient] = useState(true); // Recurring tab: fold a client's several series into one row
  const [recurFilters, setRecurFilters] = useState({ type: [], practitioner: [], service: [], room: [], status: [] }); // Recurring tab: its own facet set (series-level status, no client/duration date fields)
  const [recurColumns, setRecurColumns] = useState(RECUR_DEFAULT_COLUMNS);
  const [apptDraft, setApptDraft] = useState(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [ctxMenu, setCtxMenu] = useState(null);
  const [hdrMenu, setHdrMenu] = useState(null); // right-click column-header menu ({ x, y, col })
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const exportUser = window.AUDIT_CURRENT_USER || { name: 'You', role: 'Administrator' };
  const canExport = apptCanExport(exportUser.role);
  const canManage = apptCanManage(exportUser.role);
  const canViewNotes = apptCanViewNotes(exportUser.role);
  const canDelete = canManage && apptCanDelete(exportUser.role);
  const [delTarget, setDelTarget] = useState(null); // { ev } | { ids:[…] } permanent-delete confirm
  const [cancelConfirm, setCancelConfirm] = useState(null); // { kind:'row'|'bulk'|'series'|'seriesBulk', … } cancel/decline confirm + notify
  // Notes is clinical PHI — for roles without a need-to-know it's dropped from the
  // column universe (so the Display picker never offers it) and any lingering
  // saved-view/persisted selection is stripped from the live column state below.
  const apptAllColumns = useMemo(() => (canViewNotes ? ALL_COLUMNS : ALL_COLUMNS.filter((c) => c.key !== 'notes')), [canViewNotes]);
  const apptDefaultColumns = useMemo(() => apptAllColumns.filter((c) => !c.locked).map((c) => c.key), [apptAllColumns]);
  // keyboard-shortcut state (registry lives in pages/Shortcuts.jsx) — a roving
  // row focus for j/k/↑↓ nav, plus a ref to the search box so `/` can focus it.
  const [focusIdx, setFocusIdx] = useState(-1);
  const searchWrapRef = React.useRef(null);
  const focusRowRef = React.useRef(null);

  useEffect(() => { setSelected(new Set()); setPage(1); }, [tab]);
  // enforce Notes PHI gate on the live column set (covers saved views / persisted
  // selections created while a higher-privilege role was signed in)
  useEffect(() => { if (!canViewNotes && columns.includes('notes')) setColumns((c) => c.filter((k) => k !== 'notes')); }, [canViewNotes, columns]);
  useEffect(() => { localStorage.setItem(DENSITY_KEY, density); }, [density]);
  useEffect(() => { localStorage.setItem(PINNED_KEY, JSON.stringify(pinned)); }, [pinned]);
  useEffect(() => { localStorage.setItem(COLWIDTHS_KEY, JSON.stringify(colWidths)); }, [colWidths]);
  useEffect(() => { localStorage.setItem(GROUPBY_KEY, groupBy); }, [groupBy]);
  // sidebar submenu (Upcoming/Requests/Past/Cancelled) jumps straight to that
  // tab; the plain "Appointments"/"All" entries both resolve to route==='overview'
  // and leave the tab as-is (default saved view / whatever the user last had).
  useEffect(() => { if (route && route !== 'overview' && TAB_ITEMS.some((t) => t.id === route)) { setTab(route); setActiveViewId(null); } }, [route]);
  useEffect(() => { localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(savedViews)); }, [savedViews]);

  // any manual change to search/filters/date-range/columns drops the
  // "unmodified saved view" binding, same rule as Calendar's saved views
  const updateSearch = (v) => { setSearch(v); setActiveViewId(null); };
  const updateFilters = (next) => { setFilters(next); setActiveViewId(null); };
  const updateQuick = (next, nextOps) => { setFilters(next); setFilterOps(nextOps || {}); setActiveViewId(null); };
  const updateDateRange = (next) => { setDateRange(next); setActiveViewId(null); };
  const updateColumns = (next) => { setColumns(next); setActiveViewId(null); };
  const updatePinned = (next) => { setPinned(next); setActiveViewId(null); };
  const updateColWidths = (next) => { setColWidths(next); setActiveViewId(null); };
  const updateGroupBy = (next) => { setGroupByField(next); setCollapsedGroups(new Set()); setActiveViewId(null); };

  const applySavedView = (v) => {
    setSearch(v.search || '');
    setFilters(v.filters || { type: [], practitioner: [], client: [], service: [], room: [], status: [], duration: [] });
    setFilterOps(v.filterOps || {});
    setAdvanced(v.advanced || AdvancedFilterModel.EMPTY);
    setDateRange(v.dateRange || { from: '', to: '' });
    setColumns(v.columns || DEFAULT_COLUMNS);
    setPinned(v.pinned || { ...DEFAULT_PINNED });
    setColWidths(v.colWidths || {});
    setGroupByField(v.groupBy || 'none');
    setCollapsedGroups(new Set());
    if (v.tab) setTab(v.tab);
    setActiveViewId(v.id);
  };
  const saveCurrentView = (name) => {
    const v = { id: 'av' + Date.now(), name, search, filters, filterOps, advanced, dateRange, columns, pinned, colWidths, groupBy, tab, isDefault: false };
    setSavedViews((prev) => [...prev, v]);
    setActiveViewId(v.id);
  };
  const deleteSavedView = (id) => {
    setSavedViews((prev) => prev.filter((v) => v.id !== id));
    setActiveViewId((cur) => (cur === id ? null : cur));
  };
  const setDefaultView = (id) => {
    setSavedViews((prev) => prev.map((v) => ({ ...v, isDefault: v.id === id ? !v.isDefault : false })));
  };

  const meta = TAB_META(cfg)[tab];

  // Requests = the existing `pending` status, independent of date. Upcoming/Past
  // are `confirmed` only now, so a pending booking lives in exactly one tab
  // until it's approved (→ confirmed) or declined (→ cancelled).
  const base = useMemo(() => {
    if (tab === 'all') return events;
    if (tab === 'cancelled') return events.filter((e) => e.status === 'cancelled');
    if (tab === 'requests') return events.filter((e) => e.status === 'pending');
    if (tab === 'past') return events.filter((e) => e.status === 'confirmed' && e.start < CAL_NOW);
    return events.filter((e) => e.status === 'confirmed' && e.start >= CAL_NOW);
  }, [events, tab]);

  const tabCounts = useMemo(() => ({
    all: events.length,
    recurring: new Set(events.filter((e) => e.seriesId).map((e) => e.seriesId)).size,
    upcoming: events.filter((e) => e.status === 'confirmed' && e.start >= CAL_NOW).length,
    requests: events.filter((e) => e.status === 'pending').length,
    past: events.filter((e) => e.status === 'confirmed' && e.start < CAL_NOW).length,
    cancelled: events.filter((e) => e.status === 'cancelled').length,
  }), [events]);

  const matchesSearch = (ev) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [ev.title, ev.service, ev.staff, ev.room, ...(canViewNotes ? [ev.notes] : []), ev.displayNo].filter(Boolean).some((s) => s.toLowerCase().includes(q));
  };
  // Each active facet keeps a row when its membership test passes; a facet whose
  // operator is 'is not' (from the inline QuickFilter) inverts that test.
  const matchesFacets = (ev, f, ops = filterOps) => {
    const ok = (vals, key, member) => !vals.length || ((ops && ops[key] === 'is not') ? !member : member);
    if (!ok(f.type, 'type', f.type.includes(ev.type))) return false;
    if (!ok(f.practitioner, 'practitioner', f.practitioner.includes(ev.staff))) return false;
    if (!ok(f.client, 'client', f.client.includes(ev.title))) return false;
    if (!ok(f.service, 'service', f.service.includes(ev.service))) return false;
    if (!ok(f.room, 'room', f.room.includes(ev.room))) return false;
    if (!ok(f.status, 'status', f.status.includes(ev.status))) return false;
    if (!ok(f.duration, 'duration', f.duration.includes(String(durationOf(ev))))) return false;
    return true;
  };
  const matchesRange = (ev) => {
    if (dateRange.from && ev.start < apptsFromISO(dateRange.from)) return false;
    if (dateRange.to && ev.start > toISOEnd(dateRange.to)) return false;
    return true;
  };

  const searchScoped = useMemo(() => base.filter(matchesSearch), [base, search]);
  const typeCounts = useMemo(() => { const m = {}; searchScoped.forEach((e) => { m[e.type] = (m[e.type] || 0) + 1; }); return m; }, [searchScoped]);
  const staffOptions = useMemo(() => Array.from(new Set(searchScoped.filter((e) => e.staff).map((e) => e.staff))).sort(), [searchScoped]);
  const clientOptions = useMemo(() => Array.from(new Set(searchScoped.map((e) => e.title))).sort(), [searchScoped]);
  const serviceOptions = useMemo(() => Array.from(new Set(searchScoped.filter((e) => e.service).map((e) => e.service))).sort(), [searchScoped]);
  const roomOptions = useMemo(() => Array.from(new Set(searchScoped.filter((e) => e.room).map((e) => e.room))).sort(), [searchScoped]);
  // Full option universes (not search-scoped) for inline/bulk cell editors — a
  // search-filtered subset would hide valid choices while the user is mid-search.
  const allStaffOptions = useMemo(() => Array.from(new Set(events.filter((e) => e.staff).map((e) => e.staff))).sort(), [events]);
  const allRoomOptions = useMemo(() => Array.from(new Set(events.filter((e) => e.room).map((e) => e.room))).sort(), [events]);
  const durationOptions = useMemo(() => Array.from(new Set(searchScoped.map((e) => String(durationOf(e))))).sort((a, b) => Number(a) - Number(b)), [searchScoped]);
  const practCounts = useMemo(() => { const m = {}; searchScoped.forEach((e) => { if (e.staff) m[e.staff] = (m[e.staff] || 0) + 1; }); return m; }, [searchScoped]);
  const clientCounts = useMemo(() => { const m = {}; searchScoped.forEach((e) => { m[e.title] = (m[e.title] || 0) + 1; }); return m; }, [searchScoped]);
  const serviceCounts = useMemo(() => { const m = {}; searchScoped.forEach((e) => { if (e.service) m[e.service] = (m[e.service] || 0) + 1; }); return m; }, [searchScoped]);
  const roomCounts = useMemo(() => { const m = {}; searchScoped.forEach((e) => { if (e.room) m[e.room] = (m[e.room] || 0) + 1; }); return m; }, [searchScoped]);
  const statusCounts = useMemo(() => { const m = {}; searchScoped.forEach((e) => { m[e.status] = (m[e.status] || 0) + 1; }); return m; }, [searchScoped]);
  const durationCounts = useMemo(() => { const m = {}; searchScoped.forEach((e) => { const d = String(durationOf(e)); m[d] = (m[d] || 0) + 1; }); return m; }, [searchScoped]);
  const filterSections = useMemo(() => [
    { key: 'type', label: `${term('appointment', 'singular', cfg)} type`, options: CAL_TYPES.map((t) => ({ value: t.id, label: t.label, count: typeCounts[t.id] || 0, swatch: { kind: 'dot', color: colorFor({ type: t.id }).border } })) },
    { key: 'practitioner', label: term('provider', 'singular', cfg), options: staffOptions.map((s) => ({ value: s, label: s, count: practCounts[s] || 0, swatch: { kind: 'avatar' } })) },
    { key: 'client', label: term('client', 'singular', cfg), options: clientOptions.map((c) => ({ value: c, label: c, count: clientCounts[c] || 0, swatch: { kind: 'avatar' } })) },
    { key: 'service', label: term('service', 'singular', cfg), options: serviceOptions.map((s) => ({ value: s, label: s, count: serviceCounts[s] || 0 })) },
    { key: 'room', label: 'Room', options: roomOptions.map((r) => ({ value: r, label: r, count: roomCounts[r] || 0 })) },
    { key: 'status', label: 'Status', options: apptStatusValues().map((s) => ({ value: s.id, label: s.label, count: statusCounts[s.id] || 0, swatch: { kind: 'status', status: apptStatusMeta(s.id).badge } })) },
    { key: 'duration', label: 'Duration', options: durationOptions.map((d) => ({ value: d, label: `${d} min`, count: durationCounts[d] || 0 })) },
  ], [typeCounts, staffOptions, practCounts, clientOptions, clientCounts, serviceOptions, serviceCounts, roomOptions, roomCounts, statusCounts, durationOptions, durationCounts, fixedFieldsV]);
  const previewFilterCount = (draft) => searchScoped.filter((e) => matchesFacets(e, draft) && matchesRange(e)).length;

  // ── Advanced filter (unified model, Option B) ────────────────────────────
  // The condition builder speaks the same field vocabulary as the quick facets.
  // Enum fields come straight from filterSections; Date/Duration/Notes add the
  // typed operators (before/after/between, ranges, contains) the checklists
  // can't express. Duration is a NUMBER field here (range operators) rather
  // than the quick facet's enum — an active duration quick-chip therefore isn't
  // carried into a builder session (documented caveat).
  const advancedFields = useMemo(() => {
    const enumF = filterSections.filter((s) => s.key !== 'duration').map((s) => ({ key: s.key, label: s.label, kind: 'enum', options: s.options }));
    return [
      ...enumF,
      { key: 'date', label: 'Date', kind: 'date' },
      { key: 'duration', label: 'Duration (min)', kind: 'number', unit: 'minutes' },
      ...(canViewNotes ? [{ key: 'notes', label: 'Notes', kind: 'text' }] : []), // PHI — clinical notes; hidden from roles without a clinical need-to-know (same RBAC gate as the Notes column)
    ];
  }, [filterSections, canViewNotes]);
  const APPT_FIELD_VALUE = (ev, key) => {
    switch (key) {
      case 'practitioner': return ev.staff;
      case 'client': return ev.title;
      case 'duration': return durationOf(ev);
      case 'date': return ev.start;
      case 'notes': return ev.notes || '';
      default: return ev[key];
    }
  };
  const advActive = AdvancedFilterModel.count(advanced) > 0;
  const matchesAdv = (ev, model = advanced) => AdvancedFilterModel.matches(ev, model, advancedFields, APPT_FIELD_VALUE);
  const previewAdvancedCount = (draft) => searchScoped.filter((e) => matchesAdv(e, draft) && matchesRange(e)).length;

  const EMPTY_FACETS = { type: [], practitioner: [], client: [], service: [], room: [], status: [], duration: [] };
  const openAdvanced = () => { if (!advActive) setAdvanced(AdvancedFilterModel.fromQuick(filters, filterOps, advancedFields)); };
  const applyAdvanced = (model) => {
    setActiveViewId(null);
    if (AdvancedFilterModel.isSimple(model, advancedFields)) {
      // Round-trips cleanly to quick chips (all AND, one enum condition per field).
      const { filters: f, filterOps: o } = AdvancedFilterModel.toQuick(model, advancedFields);
      setFilters({ ...EMPTY_FACETS, ...f }); setFilterOps(o); setAdvanced(AdvancedFilterModel.EMPTY);
    } else {
      // Uses OR / rich operators — stays advanced; quick facets step aside.
      setAdvanced(model); setFilters({ ...EMPTY_FACETS }); setFilterOps({});
    }
  };
  const clearAdvanced = () => { setAdvanced(AdvancedFilterModel.EMPTY); setActiveViewId(null); };

  const advNote = (
    <span>Groups let you build <b>(A and B) or (C and D)</b> — each group has its own All/Any. This is what the quick chips can't do. A flat, all-AND, is/is-not-only filter collapses back into quick chips on apply; anything with a group, <b>Any</b>, a range, or a text match stays here.</span>
  );

  const filtered = useMemo(() => {
    const rows = base.filter((e) => matchesSearch(e) && (advActive ? matchesAdv(e) : matchesFacets(e, filters)) && matchesRange(e));
    const dateSorted = rows.sort((a, b) => tab === 'past' || tab === 'cancelled' || tab === 'all' ? b.start - a.start : a.start - b.start);
    return applyMultiSort(dateSorted, sorts, APPT_SORT_ACCESSORS);
  }, [base, search, filters, filterOps, advanced, advActive, dateRange, tab, sorts]);

  const activeFilterCount = (advActive ? AdvancedFilterModel.count(advanced) : filters.type.length + filters.practitioner.length + filters.client.length + filters.service.length + filters.room.length + filters.status.length + filters.duration.length) + (dateRange.from || dateRange.to ? 1 : 0);
  const visibleCols = useMemo(() => visibleColumnDefs(columns), [columns]);
  const eff = useMemo(() => effectiveCols(visibleCols, pinned), [visibleCols, pinned]);
  const pinLayout = useMemo(() => computePinLayout(visibleCols, pinned, tab, colWidths), [visibleCols, pinned, tab, colWidths]);
  // Freeze-pane edge shadows show only while there's off-screen content to that
  // side — recomputed on scroll, on layout change, and on window resize.
  const scrollRef = React.useRef(null);
  const [edgeShadow, setEdgeShadow] = useState({ left: false, right: false });
  const syncEdgeShadow = () => { const el = scrollRef.current; if (!el) return; setEdgeShadow({ left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 }); };
  useEffect(() => { syncEdgeShadow(); const on = () => syncEdgeShadow(); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, [visibleCols, pinned, colWidths, tab, density, pageSize, page]);
  const leftEdge = edgeShadow.left ? ', 6px 0 8px -6px rgba(0,0,0,.28)' : '';
  const rightEdge = edgeShadow.right ? ', -6px 0 8px -6px rgba(0,0,0,.28)' : '';
  const stickyCellStyle = (c, header, bg = 'var(--bg-surface)') => {
    if (pinned[c.key] === 'left') return { position: 'sticky', left: pinLayout.leftMap[c.key], zIndex: header ? 2 : 1, background: bg, boxShadow: c.key === pinLayout.lastLeftKey ? '1px 0 0 var(--border)' + leftEdge : undefined };
    if (pinned[c.key] === 'right') return { position: 'sticky', right: pinLayout.rightMap[c.key], zIndex: header ? 2 : 1, background: bg, boxShadow: c.key === pinLayout.firstRightKey ? '-1px 0 0 var(--border)' + rightEdge : undefined };
    return {};
  };
  // No grid column-gap — columns are spaced by each cell's interior paddingLeft so
  // a frozen cell's opaque background is flush with its neighbour (no seam).
  const cellWrap = { height: '100%', minWidth: 0, display: 'grid', alignItems: 'center', boxSizing: 'border-box', paddingLeft: GAP };
  // Sticky at left:0/right:0 (not GUTTER) so the frozen cell's opaque background
  // covers the full edge — the 16px breathing room is baked into the cell's own
  // padding instead of outer container padding, so no unpainted gap can appear
  // for scrolled-under content to peek through during horizontal scroll.
  const checkSticky = (header, bg = 'var(--bg-surface)') => ({ position: 'sticky', left: 0, zIndex: header ? 2 : 1, background: bg, paddingLeft: GUTTER, boxShadow: !pinLayout.hasLeft ? '1px 0 0 var(--border)' + leftEdge : undefined });
  const actionSticky = (header, bg = 'var(--bg-surface)') => ({ position: 'sticky', right: 0, zIndex: header ? 2 : 1, background: bg, paddingRight: GUTTER, boxShadow: !pinLayout.hasRight ? '-1px 0 0 var(--border)' + rightEdge : undefined });
  // Column resize — drag the header's right edge; double-click resets that column.
  const resizeRef = React.useRef(null);
  const [resizingKey, setResizingKey] = useState(null);
  const startResize = (e, c, cellEl) => {
    e.preventDefault(); e.stopPropagation();
    const startW = cellEl ? Math.round(cellEl.getBoundingClientRect().width) : colNumWidth(c, colWidths);
    resizeRef.current = { key: c.key, startX: e.clientX, startW };
    setResizingKey(c.key);
    const move = (ev) => { const r = resizeRef.current; if (!r) return; const w = Math.max(COL_MIN_W, Math.round(r.startW + (ev.clientX - r.startX))); setColWidths((prev) => ({ ...prev, [r.key]: w })); setActiveViewId(null); };
    const up = () => { resizeRef.current = null; setResizingKey(null); document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); document.body.style.userSelect = ''; };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.body.style.userSelect = 'none';
  };
  // True content-based autofit (not a reset-to-hardcoded-default): measures the
  // actual rendered text of the header + every row currently in view for this
  // column via canvas text metrics, so the fitted width tracks whatever data is
  // loaded now — future rows with longer/shorter values re-fit correctly the
  // next time the user autofits, instead of reverting to a fixed px number that
  // overlaps as soon as content (e.g. a long Type/Service label) is wider than
  // that fixed default. See docs/appointments/README.md.
  const measuredWidth = (col) => autofitColWidth(col, filtered, cfg);
  const resetColWidth = (key) => {
    const col = ALL_COLUMNS.find((c) => c.key === key);
    if (!col) return;
    setColWidths((prev) => ({ ...prev, [key]: measuredWidth(col) }));
    setActiveViewId(null);
  };
  // header context-menu actions (all per-user view prefs, no PHI)
  const sortColumn = (key, dir) => { setSorts(dir ? [{ key, dir }] : (s) => s.filter((x) => x.key !== key)); setActiveViewId(null); };
  const setColPin = (key, side) => { const next = { ...pinned }; if (next[key] === side) delete next[key]; else next[key] = side; updatePinned(next); };
  const hideColumn = (key) => updateColumns(columns.filter((k) => k !== key));
  const autofitAllColumns = () => {
    const next = {};
    eff.forEach((c) => { if (c.key !== 'client') next[c.key] = measuredWidth(c); });
    setColWidths(next);
    setActiveViewId(null);
  };

  const renderCell = (colKey, ev) => {
    switch (colKey) {
      case 'client': return (
        <div onClick={() => toggleDetailEv(ev)} style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, cursor: 'pointer' }}>
          <Avatar name={ev.title} size={26} />
          <span style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--fg)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.title}</span>
          {ev.seriesId && <Icon name="repeat" size={12} color="var(--fg-tertiary)" title="Recurring appointment" />}
          {isDup(ev) && <DupChip count={dupCount(ev)} client={ev.title} />}
        </div>);
      case 'date': return <div onClick={() => toggleDetailEv(ev)} style={{ fontSize: 12.5, color: 'var(--fg-secondary)', cursor: 'pointer' }}>{fmtDateShort(ev.start)}</div>;
      case 'time': return <div onClick={() => toggleDetailEv(ev)} style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: 'var(--fg-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' }}>{calFmtTime(ev.start)}</div>;
      case 'type': return <div onClick={() => toggleDetailEv(ev)} style={{ cursor: 'pointer' }}><TypeChip type={ev.type} /></div>;
      case 'service': return <div onClick={() => toggleDetailEv(ev)} style={{ fontSize: 12.5, color: 'var(--fg-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'pointer' }}>{ev.service}</div>;
      case 'provider': return (
        <div onClick={() => toggleDetailEv(ev)} style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, cursor: 'pointer' }}>
          <Avatar name={ev.staff} size={22} />
          <span style={{ fontSize: 12.5, color: 'var(--fg-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.staff}</span>
        </div>);
      case 'displayNo': return <div onClick={() => toggleDetailEv(ev)} title={ev.displayNo || ''} style={{ fontSize: 11.5, fontFamily: 'var(--font-mono, monospace)', color: 'var(--fg-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'pointer' }}>{ev.displayNo || '—'}</div>;
      case 'room': return <div onClick={() => toggleDetailEv(ev)} style={{ fontSize: 12.5, color: 'var(--fg-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'pointer' }}>{ev.room}</div>;
      case 'status': return <div onClick={() => toggleDetailEv(ev)} style={{ cursor: 'pointer' }}><Badge status={apptStatusMeta(ev.status).badge} label={apptStatusMeta(ev.status).label} /></div>;
      case 'duration': return <div onClick={() => toggleDetailEv(ev)} style={{ fontSize: 12.5, color: 'var(--fg-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' }}>{durationOf(ev)} min</div>;
      case 'notes': return <div onClick={() => toggleDetailEv(ev)} title={ev.notes || ''} style={{ fontSize: 12.5, color: ev.notes ? 'var(--fg-secondary)' : 'var(--fg-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'pointer' }}>{ev.notes || '—'}</div>;
      default: return null;
    }
  };

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageClamped = Math.min(page, totalPages);
  const pageRows = filtered.slice((pageClamped - 1) * pageSize, pageClamped * pageSize);

  // ── group-by-column: true per-group counts/totals come from the FULL filtered
  // set (cheap — just a reduce, no extra DOM), but the rows actually RENDERED
  // stay scoped to the current page (same as ungrouped) so the table never
  // draws more DOM than a page's worth regardless of dataset size — a group
  // spanning a page boundary just shows its header again on the next page,
  // same trade-off spreadsheet/BI grouped views make. Desktop lifecycle tabs
  // only; mobile stays flat. See docs/appointments/README.md "Group by column".
  const groupTotals = useMemo(() => {
    if (groupBy === 'none' || isMobile) return null;
    const m = new Map();
    filtered.forEach((ev) => { const k = groupKeyOf(groupBy, ev); const t = m.get(k) || { count: 0, totalMin: 0 }; t.count++; t.totalMin += durationOf(ev); m.set(k, t); });
    return m;
  }, [filtered, groupBy, isMobile]);
  const groupedPage = useMemo(() => {
    if (!groupTotals) return null;
    const map = new Map();
    pageRows.forEach((ev) => { const k = groupKeyOf(groupBy, ev); if (!map.has(k)) map.set(k, []); map.get(k).push(ev); });
    const keys = orderGroupKeys(groupBy, Array.from(map.keys()));
    return keys.map((k) => { const t = groupTotals.get(k) || { count: 0, totalMin: 0 }; return { key: k, rows: map.get(k), count: t.count, totalMin: t.totalMin }; });
  }, [pageRows, groupTotals, groupBy]);
  // Row list actually visible right now — drives keyboard row-nav and the header
  // "select all" checkbox, whether grouped (expanded groups on this page) or not
  // (just the current page, as before) — always page-scoped.
  const navRows = groupedPage ? groupedPage.flatMap((g) => collapsedGroups.has(g.key) ? [] : g.rows) : pageRows;
  const focusedRowId = focusIdx >= 0 && navRows[focusIdx] ? navRows[focusIdx].id : null;
  // Shared row renderer so the grouped and ungrouped table bodies stay in sync
  // (one place to fix instead of two near-duplicate JSX blocks).
  const renderRow = (ev, showBorder) => {
    const rowSel = detailEv && detailEv.id === ev.id;
    const rowBg = rowSel ? 'var(--row-selected)' : 'var(--bg-surface)';
    const focused = ev.id === focusedRowId;
    return (
      <div key={ev.id} ref={focused ? focusRowRef : null} onContextMenu={(e) => { e.preventDefault(); const cellEl = e.target.closest('[data-col-key]'); setCtxMenu({ x: e.clientX, y: e.clientY, ev, colKey: cellEl ? cellEl.getAttribute('data-col-key') : null }); }}
        style={{ display: 'grid', gridTemplateColumns: TABLE_COLS(tab, columns, pinned, colWidths), minWidth: TABLE_MIN_W(tab, columns, pinned, colWidths), padding: 0, height: DENSITY[density].row, alignItems: 'center', borderBottom: showBorder ? '1px solid var(--border)' : 'none', transition: 'height var(--dur-fast) var(--ease-standard), background var(--dur-fast) var(--ease-standard)', background: rowBg, boxShadow: rowSel ? 'inset 3px 0 0 var(--primary)' : 'none', outline: focused ? '2px solid var(--ring)' : 'none', outlineOffset: '-2px' }}>
        <div data-col-key="select" style={{ ...cellWrap, ...checkSticky(false, rowBg) }}>{canManage && <input type="checkbox" checked={selected.has(ev.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggleRow(ev.id)} style={{ accentColor: 'var(--primary)', width: 14 }} />}</div>
        {eff.map((c) => <div key={c.key} data-col-key={c.key} style={{ ...cellWrap, ...stickyCellStyle(c, false, rowBg) }}>{renderCell(c.key, ev)}</div>)}
      </div>
    );
  };

  // ── plain-language filter summary (folded into the pagination bar) ──────────
  // Turns the active filter STATE into a "where …" sentence so the count line
  // also explains what's being shown — see docs/appointments/README.md. Pure
  // derivation of existing state; the DS model's describe() does the grammar,
  // quick facets round-trip through fromQuick() so one describer covers both
  // quick and advanced modes. RBAC: reads only already-visible facet state,
  // and the Notes field is only in advancedFields when canViewNotes.
  const optLabelFor = (sections) => (fieldKey, v) => {
    const sec = sections.find((s) => s.key === fieldKey);
    const o = sec && sec.options.find((oo) => String(oo.value) === String(v));
    return o ? o.label : v;
  };
  const buildSummary = ({ model, fields, sections, searchText, range }) => {
    const bits = [];
    if (searchText && searchText.trim()) bits.push(`the text \u201c${searchText.trim()}\u201d appears`);
    const clause = model && typeof AdvancedFilterModel.describe === 'function' ? AdvancedFilterModel.describe(model, fields, optLabelFor(sections)) : '';
    if (clause) bits.push(clause);
    if (range && (range.from || range.to)) bits.push(`the date is ${range.from || '\u2026'} to ${range.to || '\u2026'}`);
    if (!bits.length) return null;
    return (<span>where <span style={{ color: 'var(--fg-secondary)', fontWeight: 500 }}>{bits.join('; ')}</span></span>);
  };
  const listSummary = buildSummary({
    model: advActive ? advanced : AdvancedFilterModel.fromQuick(filters, filterOps, advancedFields),
    fields: advancedFields, sections: filterSections, searchText: search, range: dateRange,
  });

  const allOnPageSelected = pageRows.length > 0 && pageRows.every((r) => selected.has(r.id));
  const toggleAllOnPage = () => setSelected((prev) => {
    const next = new Set(prev);
    if (allOnPageSelected) pageRows.forEach((r) => next.delete(r.id));
    else pageRows.forEach((r) => next.add(r.id));
    return next;
  });
  const toggleRow = (id) => setSelected((prev) => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; });

  // ── bulk edit (BulkBar "Edit") — overwrite Status/Provider/Room across every
  // selected row in one audited change. Notes is deliberately excluded (clinical
  // free text shouldn't be mass-overwritten) and Status here can't be set to
  // Cancelled (cancelling already has its own confirmed+notify bulk action).
  const bulkEditFields = (fields, vals) => {
    const ids = new Set(selected);
    const changes = [];
    if (fields.status && vals.status) changes.push({ field: 'Status', key: 'status', after: apptStatusMeta(vals.status).label, value: vals.status });
    if (fields.provider && vals.provider) changes.push({ field: 'Provider', key: 'staff', after: vals.provider, value: vals.provider });
    if (fields.room && vals.room) changes.push({ field: 'Room', key: 'room', after: vals.room, value: vals.room });
    if (!changes.length || ids.size === 0) return;
    setEvents((prev) => prev.map((e) => {
      if (!ids.has(e.id)) return e;
      const patch = {}; changes.forEach((c) => { patch[c.key] = c.value; });
      return { ...e, ...patch, ...(e.seriesId ? { seriesException: true } : {}) };
    }));
    if (window.logAudit) window.logAudit({ action: 'changed', resourceType: 'Appointments', resource: `${ids.size} appointments`,
      page: 'Appointments › ' + TAB_META(cfg)[tab].title, summary: `Bulk-edited ${ids.size} appointment${ids.size > 1 ? 's' : ''}`,
      diff: changes.map((c) => ({ field: c.field, before: '(multiple)', after: c.after })) });
    setBulkEditOpen(false); setSelected(new Set());
  };
  // ── right-click "Copy cell" / "Copy row" — plain text / TSV to the clipboard,
  // reusing the same per-column text the CSV export already derives (apptCsvCell).
  const copyToClipboard = (text) => { try { if (navigator.clipboard) navigator.clipboard.writeText(text); } catch (e) {} };
  const copyCellValue = (ev, colKey) => copyToClipboard(apptCsvCell(colKey, ev));
  const copyRowValues = (ev) => copyToClipboard(eff.map((c) => apptCsvCell(c.key, ev)).join('\t'));

  const setStatusFor = (ids, status) => setEvents((prev) => prev.map((e) => ids.has(e.id) ? { ...e, status } : e));  const auditBulkStatus = (ids, status, verb) => {
    if (!window.logAudit || ids.size === 0) return;
    const action = status === 'cancelled' ? 'deleted' : 'changed';
    window.logAudit({ action, resourceType: 'Appointments', resource: ids.size === 1 ? (events.find((e) => ids.has(e.id)) || {}).title || '—' : `${ids.size} appointments`,
      page: 'Appointments › ' + TAB_META(cfg)[tab].title, summary: `${verb} ${ids.size} appointment${ids.size > 1 ? 's' : ''}` });
  };
  const bulkCancel = () => setCancelConfirm({ kind: 'bulk', ids: selected, label: 'Cancel' });
  const bulkRestore = () => { auditBulkStatus(selected, 'confirmed', 'Restored'); setStatusFor(selected, 'confirmed'); setSelected(new Set()); };
  const bulkApprove = () => { auditBulkStatus(selected, 'confirmed', 'Approved'); setStatusFor(selected, 'confirmed'); setSelected(new Set()); };
  const bulkDecline = () => setCancelConfirm({ kind: 'bulk', ids: selected, label: 'Decline' });
  // ── duplicate / delete ────────────────────────────────────────────────────
  // Duplicate copies every booking field (so the copy IS an exact duplicate and gets
  // flagged as one) but takes a fresh id + appointment number, and is detached from any
  // recurring series — a duplicate is a standalone booking, not another occurrence.
  const dupIndex = useMemo(() => buildDupIndex(events), [events]);
  const dupCount = (ev) => (ev.allDay || ev.status === 'cancelled') ? 0 : (dupIndex.get(apptDupKey(ev)) || 0);
  const isDup = (ev) => dupCount(ev) > 1;
  const dupRowCount = useMemo(() => events.filter((e) => isDup(e)).length, [dupIndex]);
  const duplicateEvents = (list) => {
    if (!list.length) return;
    setEvents((prev) => {
      const out = [...prev];
      list.forEach((ev) => {
        out.push({ ...ev, id: 'dup-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7), displayNo: nextApptNo(out, ev),
          seriesId: null, recurrence: null, seriesException: false, _new: true });
      });
      return out;
    });
    if (window.logAudit) list.forEach((ev) => window.logAudit({ action: 'created', resourceType: 'Appointments', resource: ev.title,
      page: `Appointments › ${TAB_META(cfg)[tab].title}`, summary: `Duplicated appointment for ${ev.title}`,
      diff: [{ field: 'Duplicated from', before: ev.displayNo || '—', after: 'new appointment' }] }));
  };
  const duplicateAppt = (ev) => duplicateEvents([ev]);
  const bulkDuplicate = () => { duplicateEvents(events.filter((e) => selected.has(e.id))); setSelected(new Set()); };
  const deleteEvents = (ids) => {
    const rows = events.filter((e) => ids.includes(e.id));
    if (window.logAudit) rows.forEach((ev) => window.logAudit({ action: 'deleted', resourceType: 'Appointments', resource: ev.title,
      page: `Appointments › ${TAB_META(cfg)[tab].title}`, summary: `Permanently deleted appointment ${ev.displayNo || ''} for ${ev.title}`.replace('  ', ' '),
      diff: [{ field: 'Record', before: `${fmtDateShort(ev.start)} ${calFmtTime(ev.start)} · ${ev.staff || '—'}`, after: '(deleted)' }] }));
    setEvents((prev) => prev.filter((e) => !ids.includes(e.id)));
    setSelected((prev) => { const next = new Set(prev); ids.forEach((id) => next.delete(id)); return next; });
    if (detailEv && ids.includes(detailEv.id)) setDetailEv(null);
    setDelTarget(null);
  };
  const requestDelete = (ev) => { if (canDelete) setDelTarget({ ev, ids: [ev.id] }); };
  const requestBulkDelete = () => { if (canDelete && selected.size) setDelTarget({ ids: [...selected] }); };

  // single-row status change — if the row is part of a recurring series, ask
  // which occurrences it should apply to first (This event / This and following
  // events / All events, the standard scheduler-app pattern)
  const beginStatus = (ev, status, label) => {
    // Cancelling/declining always confirms + asks whether to notify the client first
    // (see CancelConfirmDialog) — a recurring row still resolves scope (this/following/
    // all) beforehand, same as any other series edit.
    if (status === 'cancelled') {
      if (ev.seriesId) setScopeDialog({ ev, label, onChoose: (scope) => { setScopeDialog(null); setCancelConfirm({ kind: 'row', ev, label, scope }); } });
      else setCancelConfirm({ kind: 'row', ev, label, scope: null });
      return;
    }
    if (window.logAudit) window.logAudit({ action: 'changed', resourceType: 'Appointments', resource: ev.title,
      page: `Appointments › ${ev.title}`, summary: `${label}d appointment for ${ev.title}`, diff: [{ field: 'Status', before: ev.status, after: status }] });
    if (ev.seriesId) setScopeDialog({ ev, label, onChoose: (scope) => { setEvents((prev) => applySeriesStatus(prev, ev, scope, status)); setScopeDialog(null); } });
    else setEvents((prev) => prev.map((e) => e.id === ev.id ? { ...e, status } : e));
  };
  // commits the CancelConfirmDialog's choice across all four cancel entry points,
  // logging the notify decision in the same audit entry (HIPAA: who/what/when).
  const confirmCancel = (notify) => {
    const c = cancelConfirm; if (!c) return;
    const notifyNote = notify ? 'client notified' : 'client not notified';
    if (c.kind === 'row') {
      if (window.logAudit) window.logAudit({ action: 'deleted', resourceType: 'Appointments', resource: c.ev.title,
        page: `Appointments › ${c.ev.title}`, summary: `${c.label}d appointment for ${c.ev.title} (${notifyNote})`,
        diff: [{ field: 'Status', before: c.ev.status, after: 'cancelled' }, { field: 'Client notified', before: '—', after: notify ? 'Yes' : 'No' }] });
      if (c.ev.seriesId && c.scope) setEvents((prev) => applySeriesStatus(prev, c.ev, c.scope, 'cancelled'));
      else setEvents((prev) => prev.map((e) => e.id === c.ev.id ? { ...e, status: 'cancelled' } : e));
    } else if (c.kind === 'bulk') {
      if (window.logAudit && c.ids.size) window.logAudit({ action: 'deleted', resourceType: 'Appointments',
        page: 'Appointments › ' + TAB_META(cfg)[tab].title, summary: `${c.label === 'Decline' ? 'Declined' : 'Cancelled'} ${c.ids.size} appointment${c.ids.size > 1 ? 's' : ''} (${notifyNote})` });
      setStatusFor(c.ids, 'cancelled'); setSelected(new Set());
    } else if (c.kind === 'series') {
      if (window.logAudit) window.logAudit({ action: 'deleted', resourceType: 'Appointments', resource: c.ev.title,
        page: `Appointments › ${c.ev.title}`, summary: `Cancelled recurring series for ${c.ev.title} (${notifyNote})` });
      setEvents((prev) => applySeriesStatus(prev, c.ev, 'all', 'cancelled'));
    } else if (c.kind === 'seriesBulk') {
      if (window.logAudit) window.logAudit({ action: 'deleted', resourceType: 'Appointments',
        page: 'Appointments › Recurring', summary: `Cancelled ${c.seriesMasters.length} recurring series (${notifyNote})` });
      c.seriesMasters.forEach((m) => setEvents((prev) => applySeriesStatus(prev, m, 'all', 'cancelled')));
      setSelected(new Set());
    }
    setCancelConfirm(null);
  };
  const beginEdit = (ev) => {
    if (ev.seriesId) setScopeDialog({ ev, label: 'Edit', onChoose: (scope) => { setEditScope(scope); setEditEv(ev); setScopeDialog(null); } });
    else { setEditScope(null); setEditEv(ev); }
  };

  // ── keyboard shortcuts (single source of truth: pages/Shortcuts.jsx) ─────────
  const rowNav = !isMobile && tab !== 'recurring';
  useEffect(() => { setFocusIdx(-1); }, [tab, page, pageSize, search, groupBy]);
  // Docked detail: on a roomy desktop the read-only detail panel docks beside the
  // list (pushing the table narrower) instead of overlaying it; narrow viewports and
  // mobile fall back to the overlay drawer. Recurring tab always overlays.
  const [dockNarrow, setDockNarrow] = useState(typeof window !== 'undefined' && window.innerWidth < 1180);
  useEffect(() => {
    const onResize = () => setDockNarrow(window.innerWidth < 1180);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const dockDetail = !isMobile && !dockNarrow && tab !== 'recurring';
  useEffect(() => {
    const typing = (t) => t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
    const modalOpen = (detailEv && !dockDetail) || editEv || apptDraft || exportOpen || ctxMenu || scopeDialog || filtersOpen || delTarget || cancelConfirm || bulkEditOpen;
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (typing(e.target) || modalOpen) return;
      const k = e.key;
      if (k === '/') { e.preventDefault(); const inp = searchWrapRef.current && searchWrapRef.current.querySelector('input'); if (inp) inp.focus(); return; }
      if ((k === 'n' || k === 'N') && canManage) { e.preventDefault(); setApptDraft({ day: new Date(CAL_NOW) }); return; }
      if (!rowNav || navRows.length === 0) return;
      if (k === 'j' || k === 'J' || k === 'ArrowDown') { e.preventDefault(); setFocusIdx((i) => { const n = Math.min((i < 0 ? -1 : i) + 1, navRows.length - 1); if (dockDetail) setDetailEv(navRows[n]); return n; }); }
      else if (k === 'k' || k === 'K' || k === 'ArrowUp') { e.preventDefault(); setFocusIdx((i) => { const n = Math.max((i < 0 ? navRows.length : i) - 1, 0); if (dockDetail) setDetailEv(navRows[n]); return n; }); }
      else if (k === 'Enter' && focusIdx >= 0) { e.preventDefault(); setDetailEv(navRows[focusIdx]); }
      else if ((k === 'e' || k === 'E') && focusIdx >= 0 && canManage) { e.preventDefault(); beginEdit(navRows[focusIdx]); }
      else if ((k === 'x' || k === 'X') && focusIdx >= 0 && canManage) { e.preventDefault(); toggleRow(navRows[focusIdx].id); }
      else if ((k === 'd' || k === 'D') && focusIdx >= 0 && canManage) { e.preventDefault(); duplicateAppt(navRows[focusIdx]); }
      else if ((k === 'Delete' || k === 'Backspace') && canDelete) {
        e.preventDefault();
        if (selected.size) requestBulkDelete(); else if (focusIdx >= 0) requestDelete(navRows[focusIdx]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rowNav, navRows, focusIdx, canManage, canDelete, selected, detailEv, editEv, apptDraft, exportOpen, ctxMenu, scopeDialog, filtersOpen, dockDetail, delTarget, cancelConfirm, bulkEditOpen]);
  // keep the focused row visible in the scroll region (manual — avoids scrollIntoView)
  useEffect(() => {
    const el = focusRowRef.current, sc = scrollRef.current;
    if (focusIdx < 0 || !el || !sc) return;
    const er = el.getBoundingClientRect(), sr = sc.getBoundingClientRect();
    const headH = DENSITY[density].header;
    if (er.top < sr.top + headH) sc.scrollTop -= (sr.top + headH - er.top);
    else if (er.bottom > sr.bottom) sc.scrollTop += (er.bottom - sr.bottom + 8);
  }, [focusIdx, density]);

  const commitAppt = (evOrEvs) => {
    const list = Array.isArray(evOrEvs) ? evOrEvs : [evOrEvs];
    if (window.logAudit) list.forEach((ev) => window.logAudit({ action: 'created', resourceType: 'Appointments', resource: ev.title,
      page: 'Appointments › All', summary: `Booked an appointment for ${ev.title}` }));
    setEvents((prev) => [...prev, ...list]);
  };
  const saveAppt = (updated) => {
    if (window.logAudit) window.logAudit({ action: 'changed', resourceType: 'Appointments', resource: updated.title,
      page: `Appointments › ${updated.title}`, summary: `Edited appointment for ${updated.title}` });
    setEvents((prev) => editScope && editEv ? applySeriesFieldUpdate(prev, editEv, editScope, updated) : prev.map((e) => e.id === updated.id ? { ...updated, _new: false } : e));
    setEditScope(null);
  };

  // ── Recurring tab: group every occurrence by seriesId into one manageable row
  // per configured series, instead of the per-occurrence rows every other tab
  // shows ─────────────────────────────────────────────────────────────────────────────────────────────────────
  const seriesRows = useMemo(() => {
    const map = new Map();
    events.forEach((e) => { if (!e.seriesId) return; if (!map.has(e.seriesId)) map.set(e.seriesId, []); map.get(e.seriesId).push(e); });
    return Array.from(map.entries()).map(([seriesId, occs]) => {
      const sorted = occs.slice().sort((a, b) => a.seriesIndex - b.seriesIndex);
      const master = sorted[0];
      const next = sorted.find((o) => o.start >= CAL_NOW && o.status !== 'cancelled') || null;
      const activeCount = sorted.filter((o) => o.status !== 'cancelled').length;
      const modifiedCount = sorted.filter((o) => o.seriesException).length;
      return { seriesId, occurrences: sorted, master, next, total: sorted.length, activeCount, modifiedCount, allCancelled: activeCount === 0 };
    }).sort((a, b) => (a.next ? a.next.start : a.master.start) - (b.next ? b.next.start : b.master.start));
  }, [events]);
  const matchesRecurFacets = (sr, f) => {
    if (f.type.length && !f.type.includes(sr.master.type)) return false;
    if (f.practitioner.length && !f.practitioner.includes(sr.master.staff)) return false;
    if (f.service.length && !f.service.includes(sr.master.service)) return false;
    if (f.room.length && !f.room.includes(sr.master.room)) return false;
    if (f.status.length && !f.status.includes(seriesStatusOf(sr))) return false;
    return true;
  };
  const matchesRecurRange = (sr) => {
    const anchor = sr.next ? sr.next.start : sr.master.start;
    if (dateRange.from && anchor < apptsFromISO(dateRange.from)) return false;
    if (dateRange.to && anchor > toISOEnd(dateRange.to)) return false;
    return true;
  };
  const seriesFiltered = useMemo(() => seriesRows.filter((sr) => matchesSearch(sr.master) && matchesRecurFacets(sr, recurFilters) && matchesRecurRange(sr)), [seriesRows, search, recurFilters, dateRange]);
  const seriesSorted = useMemo(() => (sort && RECUR_SORT_ACCESSORS[sort.key]) ? applySort(seriesFiltered, sort, RECUR_SORT_ACCESSORS) : seriesFiltered, [seriesFiltered, sort]);
  const recurSearchScoped = useMemo(() => seriesRows.filter((sr) => matchesSearch(sr.master)), [seriesRows, search]);
  const recurTypeCounts = useMemo(() => { const m = {}; recurSearchScoped.forEach((sr) => { m[sr.master.type] = (m[sr.master.type] || 0) + 1; }); return m; }, [recurSearchScoped]);
  const recurStaffOptions = useMemo(() => Array.from(new Set(recurSearchScoped.filter((sr) => sr.master.staff).map((sr) => sr.master.staff))).sort(), [recurSearchScoped]);
  const recurServiceOptions = useMemo(() => Array.from(new Set(recurSearchScoped.filter((sr) => sr.master.service).map((sr) => sr.master.service))).sort(), [recurSearchScoped]);
  const recurRoomOptions = useMemo(() => Array.from(new Set(recurSearchScoped.filter((sr) => sr.master.room).map((sr) => sr.master.room))).sort(), [recurSearchScoped]);
  const recurPractCounts = useMemo(() => { const m = {}; recurSearchScoped.forEach((sr) => { if (sr.master.staff) m[sr.master.staff] = (m[sr.master.staff] || 0) + 1; }); return m; }, [recurSearchScoped]);
  const recurServiceCounts = useMemo(() => { const m = {}; recurSearchScoped.forEach((sr) => { if (sr.master.service) m[sr.master.service] = (m[sr.master.service] || 0) + 1; }); return m; }, [recurSearchScoped]);
  const recurRoomCounts = useMemo(() => { const m = {}; recurSearchScoped.forEach((sr) => { if (sr.master.room) m[sr.master.room] = (m[sr.master.room] || 0) + 1; }); return m; }, [recurSearchScoped]);
  const recurStatusCounts = useMemo(() => { const m = {}; recurSearchScoped.forEach((sr) => { const s = seriesStatusOf(sr); m[s] = (m[s] || 0) + 1; }); return m; }, [recurSearchScoped]);
  const recurFilterSections = useMemo(() => [
    { key: 'type', label: `${term('appointment', 'singular', cfg)} type`, options: CAL_TYPES.map((t) => ({ value: t.id, label: t.label, count: recurTypeCounts[t.id] || 0, swatch: { kind: 'dot', color: colorFor({ type: t.id }).border } })) },
    { key: 'practitioner', label: term('provider', 'singular', cfg), options: recurStaffOptions.map((s) => ({ value: s, label: s, count: recurPractCounts[s] || 0, swatch: { kind: 'avatar' } })) },
    { key: 'service', label: term('service', 'singular', cfg), options: recurServiceOptions.map((s) => ({ value: s, label: s, count: recurServiceCounts[s] || 0 })) },
    { key: 'room', label: 'Room', options: recurRoomOptions.map((r) => ({ value: r, label: r, count: recurRoomCounts[r] || 0 })) },
    { key: 'status', label: 'Series status', options: SERIES_STATUS_OPTIONS.map((s) => ({ value: s.id, label: s.label, count: recurStatusCounts[s.id] || 0, swatch: { kind: 'dot', color: s.id === 'active' ? 'var(--status-success)' : s.id === 'cancelled' ? 'var(--status-error)' : 'var(--status-warning)' } })) },
  ], [recurTypeCounts, recurStaffOptions, recurPractCounts, recurServiceOptions, recurServiceCounts, recurRoomOptions, recurRoomCounts, recurStatusCounts]);
  const recurPreviewFilterCount = (draft) => recurSearchScoped.filter((sr) => matchesRecurFacets(sr, draft) && matchesRecurRange(sr)).length;
  const activeRecurFilterCount = recurFilters.type.length + recurFilters.practitioner.length + recurFilters.service.length + recurFilters.room.length + recurFilters.status.length + (dateRange.from || dateRange.to ? 1 : 0);
  // Recurring tab, grouped mode: fold every series belonging to the same client
  // into one parent row (a client can run several independent recurring series
  // — e.g. weekly physio + monthly consult — and today those show as unrelated
  // rows with no visual link between them).
  const clientGroups = useMemo(() => {
    const map = new Map();
    seriesSorted.forEach((sr) => { const key = sr.master.title; if (!map.has(key)) map.set(key, []); map.get(key).push(sr); });
    return Array.from(map.entries()).map(([client, list]) => {
      const nextList = list.filter((sr) => sr.next).sort((a, b) => a.next.start - b.next.start);
      return { client, list, multi: list.length > 1, next: nextList[0] ? nextList[0].next : null };
    }).sort((a, b) => sort ? 0 : (a.next ? a.next.start : a.list[0].master.start) - (b.next ? b.next.start : b.list[0].master.start));
  }, [seriesSorted, sort]);
  const recurringRows = groupByClient ? clientGroups : seriesSorted.map((sr) => ({ client: sr.master.title, list: [sr], multi: false, next: sr.next }));
  const seriesTotalPages = Math.max(1, Math.ceil(recurringRows.length / pageSize));
  const seriesPageClamped = Math.min(page, seriesTotalPages);
  const seriesPageRows = recurringRows.slice((seriesPageClamped - 1) * pageSize, seriesPageClamped * pageSize);
  const recurPageLeafIds = useMemo(() => seriesPageRows.flatMap((g) => g.list.map((sr) => sr.seriesId)), [seriesPageRows]);
  const recurEnumFields = useMemo(() => recurFilterSections.map((s) => ({ key: s.key, label: s.label, kind: 'enum', options: s.options })), [recurFilterSections]);
  const recurSummary = buildSummary({
    model: AdvancedFilterModel.fromQuick(recurFilters, {}, recurEnumFields),
    fields: recurEnumFields, sections: recurFilterSections, searchText: search, range: dateRange,
  });
  const recurAllOnPageSelected = recurPageLeafIds.length > 0 && recurPageLeafIds.every((id) => selected.has(id));
  const toggleAllRecurOnPage = () => setSelected((prev) => {
    const next = new Set(prev);
    if (recurAllOnPageSelected) recurPageLeafIds.forEach((id) => next.delete(id));
    else recurPageLeafIds.forEach((id) => next.add(id));
    return next;
  });
  const seriesById = useMemo(() => new Map(seriesRows.map((sr) => [sr.seriesId, sr])), [seriesRows]);
  const toggleExpandSeries = (id) => setExpandedSeries((prev) => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; });
  const toggleExpandClient = (key) => setExpandedClients((prev) => { const next = new Set(prev); next.has(key) ? next.delete(key) : next.add(key); return next; });
  const editSeries = (master) => { setEditScope('all'); setEditEv(master); };
  const cancelSeries = (master) => setCancelConfirm({ kind: 'series', ev: master, label: 'Cancel' });
  const restoreSeries = (master) => setEvents((prev) => applySeriesStatus(prev, master, 'all', 'confirmed'));
  const bulkCancelSeries = () => { const masters = [...selected].map((id) => { const sr = seriesById.get(id); return sr && sr.master; }).filter(Boolean); if (masters.length) setCancelConfirm({ kind: 'seriesBulk', seriesMasters: masters, label: 'Cancel' }); };
  const bulkRestoreSeries = () => { selected.forEach((id) => { const sr = seriesById.get(id); if (sr) restoreSeries(sr.master); }); setSelected(new Set()); };

  // Desktop lifecycle tabs fill the viewport height so only the table body
  // scrolls (sticky header, toolbar + pagination pinned). Recurring/mobile keep
  // natural flow and let the page (main) scroll.
  const fillTable = !isMobile && tab !== 'recurring';
  return (
    <div data-screen-label={`Appointments — ${meta.title}`} style={{ padding: isMobile ? '14px 14px 40px' : '28px 28px 40px', ...(fillTable ? { height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 } : {}) }}>
      <PageHeader title={<>{meta.title}<span style={{ fontWeight: 400, fontSize: 13, color: 'var(--fg-tertiary)', marginLeft: 10 }}>Mississauga Clinic · {meta.subtitle}</span></>} settingsCat="appointments" onNavigate={onNavigate}>
        {(() => { const reason = tab === 'recurring' ? 'Switch to a list tab (All / Upcoming / Past \u2026) to export' : !canExport ? `Your role (${exportUser.role}) doesn't permit exporting appointment data` : null; return (
          <span title={reason || `Export ${term('appointment', 'plural', cfg).toLowerCase()}`} style={{ display: 'inline-flex' }}>
            <Button variant="secondary" icon="download" size="sm" disabled={!!reason} onClick={() => { if (!reason) setExportOpen(true); }}>Export</Button>
          </span>
        ); })()}
        {canManage && <Button variant="primary" icon="plus" size="sm" onClick={() => setApptDraft({ day: new Date(CAL_NOW) })}>New {term('appointment', 'singular', cfg)}</Button>}
      </PageHeader>

      {/* lifecycle switch — recurring has no toolbar, so its tabs stand alone */}
      {tab === 'recurring' && (
        <div style={{ marginBottom: 14 }}>
          <Tabs items={TAB_ITEMS.map((t) => ({ ...t, count: tabCounts[t.id] }))} active={tab} onChange={setTab} />
        </div>
      )}

      {tab !== 'recurring' && (<>
      {/* lifecycle tabs + toolbar merged onto one row to reclaim vertical space — tabs left, query controls next, display / saved-view controls pinned right */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
        <Tabs items={TAB_ITEMS.map((t) => ({ ...t, count: tabCounts[t.id] }))} active={tab} onChange={setTab} />
        <div ref={searchWrapRef} style={{ width: isMobile ? '100%' : 200 }}><SearchBar placeholder={`Search ${term('appointment', 'plural', cfg).toLowerCase()}…`} value={search} onChange={(e) => updateSearch(e.target.value)} style={{ width: '100%' }} /></div>
        <DateRangePicker value={dateRange} onApply={updateDateRange} />
        {advActive ? (
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, height: 30, padding: '0 6px 0 11px', border: '1px solid var(--primary)', borderRadius: 7, background: 'var(--primary-subtle)', color: 'var(--primary)', fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap' }}>
            <Icon name="sliders" size={12} />
            {AdvancedFilterModel.count(advanced)} condition{AdvancedFilterModel.count(advanced) > 1 ? 's' : ''} · match {advanced.match}
            <button onClick={clearAdvanced} title="Clear advanced filter" style={{ display: 'flex', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--primary)', padding: 4, borderRadius: 'var(--radius-sm)' }}><Icon name="x" size={12} /></button>
          </span>
        ) : (
          <QuickFilter sections={filterSections} value={filters} operators={filterOps} onChange={updateQuick} icons={APPT_FILTER_ICONS} groups={APPT_FILTER_GROUPS} />
        )}
        <AdvancedFilter fields={advancedFields} value={advanced} onOpen={openAdvanced} onApply={applyAdvanced}
          previewCount={previewAdvancedCount} resultNoun={term('appointment', 'plural', cfg).toLowerCase()} note={advNote} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginLeft: isMobile ? 0 : 'auto', flexWrap: 'wrap' }}>
          {dupRowCount > 0 && tab !== 'recurring' && (
            <span title={`${dupRowCount} ${term('appointment', 'plural', cfg).toLowerCase()} are exact duplicates of another live booking (same client, time, provider and room). Look for the Duplicate tag in the table and delete the extras.`}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, height: 30, padding: '0 10px', borderRadius: 'var(--radius-md)', background: 'var(--status-warning-subtle)', color: 'var(--status-warning)', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
              <Icon name="copy" size={12} color="var(--status-warning)" />{`${dupRowCount} duplicate${dupRowCount === 1 ? '' : 's'}`}
            </span>
          )}
          <span style={{ fontSize: 12, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap' }}>{filtered.length.toLocaleString()} {filtered.length === 1 ? 'result' : 'results'}</span>
          <button onClick={() => window.dispatchEvent(new CustomEvent('vh-open-shortcuts'))} title="Keyboard shortcuts (press ?)" style={{ display: 'flex', alignItems: 'center', gap: 6, height: 30, padding: '0 9px', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', background: 'var(--bg-surface)', color: 'var(--fg-tertiary)', cursor: 'pointer', fontSize: 12, whiteSpace: 'nowrap' }} onMouseEnter={(e) => e.currentTarget.style.background = 'var(--accent)'} onMouseLeave={(e) => e.currentTarget.style.background = 'var(--bg-surface)'}>
            <Icon name="command" size={13} /><span style={{ fontFamily: 'var(--font-mono, monospace)', fontWeight: 600 }}>?</span>
          </button>
          {!isMobile && <GroupByButton value={groupBy} onChange={updateGroupBy} cfg={cfg} />}
          {!isMobile && groupBy !== 'none' && groupedPage && (
            <button onClick={() => setCollapsedGroups((prev) => prev.size === groupedPage.length ? new Set() : new Set(groupedPage.map((g) => g.key)))}
              title={collapsedGroups.size === groupedPage.length ? 'Expand all groups' : 'Collapse all groups'}
              style={{ display: 'flex', alignItems: 'center', gap: 6, height: 30, padding: '0 9px', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', background: 'var(--bg-surface)', color: 'var(--fg-secondary)', cursor: 'pointer', fontSize: 12, whiteSpace: 'nowrap' }}>
              <Icon name={collapsedGroups.size === groupedPage.length ? 'maximize-2' : 'minimize-2'} size={13} />{collapsedGroups.size === groupedPage.length ? 'Expand all' : 'Collapse all'}
            </button>
          )}
          <DisplayButton columns={columns} onChangeColumns={updateColumns} allColumns={apptAllColumns} defaultColumns={apptDefaultColumns} density={density} onChangeDensity={setDensity} pinned={pinned} onChangePinned={updatePinned} cfg={cfg} hasWidths={Object.keys(colWidths).length > 0} onResetWidths={() => updateColWidths({})} />
          <ApptViewsButton views={savedViews} activeId={activeViewId} onApply={applySavedView} onDelete={deleteSavedView} onSetDefault={setDefaultView} onSaveCurrent={saveCurrentView} cfg={cfg} />
        </div>
      </div>
      {(dateRange.from || dateRange.to) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 6px 5px 10px', fontSize: 12, borderRadius: 9999, background: 'var(--muted)', color: 'var(--fg-secondary)' }}>
            <Icon name="calendar" size={11} />{`${dateRange.from || '…'} → ${dateRange.to || '…'}`}
            <button onClick={() => updateDateRange({ from: '', to: '' })} title="Clear date range" style={{ display: 'flex', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--fg-tertiary)', padding: 0 }}>
              <Icon name="x" size={11} />
            </button>
          </span>
        </div>
      )}

      {selected.size > 0 && (
        <div style={{ marginBottom: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <BulkBar count={selected.size} tab={tab} onCancel={bulkCancel} onRestore={bulkRestore} onApprove={bulkApprove} onDecline={bulkDecline}
            onDuplicate={canManage ? bulkDuplicate : undefined} onDelete={requestBulkDelete} onBulkEdit={canManage ? () => setBulkEditOpen(true) : undefined} canDelete={canDelete} onClear={() => setSelected(new Set())} />
          {allOnPageSelected && selected.size < filtered.length && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--fg-secondary)', padding: '0 4px' }}>
              <span>All {selected.size.toLocaleString()} on this page selected.</span>
              <button onClick={() => setSelected(new Set(filtered.map((r) => r.id)))} style={{ border: 'none', background: 'transparent', color: 'var(--primary)', fontWeight: 600, cursor: 'pointer', padding: 0, fontSize: 12.5 }}>Select all {filtered.length.toLocaleString()} appointments</button>
            </div>
          )}
        </div>
      )}

      {filtered.length === 0 ? (
        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', padding: '56px 24px', textAlign: 'center' }}>
          <Icon name="calendar" size={30} color="var(--fg-tertiary)" style={{ marginBottom: 12, opacity: 0.4 }} />
          <div style={{ fontSize: 13.5, color: 'var(--fg-secondary)' }}>{meta.empty}</div>
        </div>
      ) : isMobile ? (
        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
          {pageRows.map((ev, i) => (
            <div key={ev.id} onClick={() => toggleDetailEv(ev)} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '11px 14px', borderBottom: i < pageRows.length - 1 ? '1px solid var(--border)' : 'none', cursor: 'pointer' }}>
              <Avatar name={ev.title} size={32} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <span style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ev.title}</span>
                  {isDup(ev) && <DupChip count={dupCount(ev)} client={ev.title} />}
                </div>
                <div style={{ fontSize: 12, color: 'var(--fg-secondary)', marginTop: 2 }}>{ev.service} · {fmtDateShort(ev.start)}</div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0 }}>
                <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: 'var(--fg)' }}>{calFmtTime(ev.start)}</span>
                <Badge status={apptStatusMeta(ev.status).badge} label={apptStatusMeta(ev.status).label} />
              </div>
              {canManage && rowActionKind(ev, tab) === 'requests' && (
                <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                  <IconBtn icon="check" size={44} title="Approve request" onClick={() => beginStatus(ev, 'confirmed', 'Approve')} />
                  <IconBtn icon="x" size={44} title="Decline request" onClick={() => beginStatus(ev, 'cancelled', 'Decline')} />
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: dockDetail ? 14 : 0 }}>
        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden', flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <div ref={scrollRef} onScroll={syncEdgeShadow} style={{ overflow: 'auto', flex: 1, minHeight: 0 }}>
          <div style={{ display: 'grid', gridTemplateColumns: TABLE_COLS(tab, columns, pinned, colWidths), minWidth: TABLE_MIN_W(tab, columns, pinned, colWidths), padding: 0, height: DENSITY[density].header, alignItems: 'center', borderBottom: '1px solid var(--border)', position: 'sticky', top: 0, zIndex: 3, background: 'var(--muted)' }}>
            <div style={{ ...cellWrap, ...checkSticky(true, 'var(--muted)') }}>{canManage && <input type="checkbox" checked={allOnPageSelected} onChange={toggleAllOnPage} style={{ accentColor: 'var(--primary)', width: 14 }} />}</div>
            {eff.map((c) => (
              <div key={c.key} onContextMenu={(e) => { e.preventDefault(); setHdrMenu({ x: e.clientX, y: e.clientY, col: c }); }} style={{ ...cellWrap, position: 'relative', ...stickyCellStyle(c, true, 'var(--muted)') }}>
                <SortHeader label={termColLabel(c.key, c.label, cfg)} sortKey={c.key} sorts={sorts} onSort={handleSort} />
                <div onPointerDown={(e) => startResize(e, c, e.currentTarget.parentElement)} onDoubleClick={(e) => { e.stopPropagation(); resetColWidth(c.key); }} onClick={(e) => e.stopPropagation()} title="Drag to resize · double-click to reset"
                  className={`col-resize-handle${resizingKey === c.key ? ' is-resizing' : ''}`}
                  style={{ position: 'absolute', top: 0, right: 0, height: '100%', width: 9, cursor: 'col-resize', touchAction: 'none', zIndex: 4 }} />
              </div>
            ))}
          </div>
          {groupedPage ? groupedPage.map((g, gi) => {
            const collapsed = collapsedGroups.has(g.key);
            const rowsHere = g.rows || [];
            const groupSelected = rowsHere.length > 0 && rowsHere.every((r) => selected.has(r.id));
            const groupIndeterminate = !groupSelected && rowsHere.some((r) => selected.has(r.id));
            const toggleGroupOpen = () => setCollapsedGroups((prev) => { const next = new Set(prev); next.has(g.key) ? next.delete(g.key) : next.add(g.key); return next; });
            const toggleGroupSelect = () => setSelected((prev) => { const next = new Set(prev); if (groupSelected) rowsHere.forEach((r) => next.delete(r.id)); else rowsHere.forEach((r) => next.add(r.id)); return next; });
            const hrs = Math.floor(g.totalMin / 60), mins = g.totalMin % 60;
            return (
              <React.Fragment key={g.key}>
                <div role="button" tabIndex={0} aria-expanded={!collapsed} onClick={toggleGroupOpen} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleGroupOpen(); } }} style={{ display: 'grid', gridTemplateColumns: TABLE_COLS(tab, columns, pinned, colWidths), minWidth: TABLE_MIN_W(tab, columns, pinned, colWidths), height: 40, background: 'var(--muted)', borderTop: gi > 0 ? '1px solid var(--border)' : 'none', borderBottom: '1px solid var(--border)', cursor: 'pointer', outlineOffset: -2 }}>
                  <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px', overflow: 'hidden' }}>
                    {canManage && <input type="checkbox" checked={groupSelected} ref={(el) => { if (el) el.indeterminate = groupIndeterminate; }} onClick={(e) => e.stopPropagation()} onChange={toggleGroupSelect} style={{ accentColor: 'var(--primary)', width: 14, flexShrink: 0 }} />}
                    <Icon name={collapsed ? 'chevron-right' : 'chevron-down'} size={14} color="var(--fg-tertiary)" style={{ flexShrink: 0 }} />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}><GroupSwatch field={groupBy} k={g.key} /></div>
                    <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 600, color: 'var(--fg-secondary)', background: 'var(--bg-surface)', borderRadius: 9999, padding: '2px 8px' }}>{g.count}</span>
                    <span style={{ flexShrink: 0, fontSize: 11.5, color: 'var(--fg-tertiary)' }}>{hrs > 0 ? `${hrs}h ` : ''}{mins}m total</span>
                  </div>
                </div>
                {!collapsed && rowsHere.map((ev, i) => renderRow(ev, i < rowsHere.length - 1))}
              </React.Fragment>
            );
          }) : pageRows.map((ev, i) => renderRow(ev, i < pageRows.length - 1))}
          </div>
        </div>
        {dockDetail && <AppointmentDetailDrawer docked ev={detailEv} onClose={() => setDetailEv(null)} onEdit={(ev) => { setDetailEv(null); beginEdit(ev); }}
          onDuplicate={canManage ? duplicateAppt : undefined} onDelete={canDelete ? requestDelete : undefined} />}
        </div>
      )}

      {filtered.length > 0 && (
        <Pagination page={pageClamped} pageSize={pageSize} total={filtered.length}
          onPageChange={setPage} onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
          itemLabel={term('appointment', 'plural', cfg).toLowerCase()} summary={listSummary} style={{ marginTop: 14 }} />
      )}
      </>)}

      {tab === 'recurring' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <SearchBar placeholder={`Search recurring ${term('appointment', 'plural', cfg).toLowerCase()}…`} value={search} onChange={(e) => updateSearch(e.target.value)} style={{ width: isMobile ? '100%' : 220 }} />
            <DateRangePicker value={dateRange} onApply={updateDateRange} />
            <Button variant="secondary" size="sm" icon="sliders" onClick={() => setFiltersOpen(true)}>
              Filters{activeRecurFilterCount > 0 ? ` (${activeRecurFilterCount})` : ''}
            </Button>
            <ColumnsButton columns={recurColumns} onChange={setRecurColumns} allColumns={RECUR_ALL_COLUMNS} defaultColumns={RECUR_DEFAULT_COLUMNS} cfg={cfg} orderable={false} />
            <Button variant={groupByClient ? 'secondary' : 'ghost'} size="sm" icon="users" onClick={() => setGroupByClient((g) => !g)}>Group by {term('client', 'singular', cfg).toLowerCase()}</Button>
            {Object.entries(recurFilters).flatMap(([key, vals]) => vals.map((v) => (
              <span key={key + v} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 6px 5px 10px', fontSize: 12, borderRadius: 9999, background: 'var(--muted)', color: 'var(--fg-secondary)' }}>
                {key === 'type' ? (CAL_TYPES.find((t) => t.id === v) || {}).label || v : key === 'status' ? (SERIES_STATUS_OPTIONS.find((s) => s.id === v) || {}).label || v : v}
                <button onClick={() => setRecurFilters({ ...recurFilters, [key]: recurFilters[key].filter((x) => x !== v) })} title="Remove filter" style={{ display: 'flex', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--fg-tertiary)', padding: 0 }}>
                  <Icon name="x" size={11} />
                </button>
              </span>
            )))}
          </div>

          {selected.size > 0 && (
            <SeriesBulkBar count={selected.size} onCancel={bulkCancelSeries} onRestore={bulkRestoreSeries} onClear={() => setSelected(new Set())} />
          )}

          {recurringRows.length === 0 ? (
            <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', padding: '56px 24px', textAlign: 'center' }}>
              <Icon name="repeat" size={30} color="var(--fg-tertiary)" style={{ marginBottom: 12, opacity: 0.4 }} />
              <div style={{ fontSize: 13.5, color: 'var(--fg-secondary)' }}>{meta.empty}</div>
            </div>
          ) : (
            <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
              <div style={{ display: 'grid', gridTemplateColumns: TABLE_COLS_RECUR(recurColumns), gap: '0 10px', padding: '0 16px', height: 38, alignItems: 'center', borderBottom: '1px solid var(--border)', position: 'sticky', top: 0, zIndex: 2, background: 'var(--bg-surface)' }}>
                <input type="checkbox" checked={recurAllOnPageSelected} onChange={toggleAllRecurOnPage} style={{ accentColor: 'var(--primary)', width: 14 }} />
                <SortTH label={term('client', 'singular', cfg)} sortKey="client" sort={sort} onSort={onSort} />
                {recurColumns.includes('displayNo') && <SortTH label={`${term('appointment', 'singular', cfg)} No.`} sortKey="displayNo" sort={sort} onSort={onSort} />}}
                {recurColumns.includes('pattern') && <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)' }}>Pattern</div>}
                {recurColumns.includes('next') && <SortTH label="Next occurrence" sortKey="next" sort={sort} onSort={onSort} />}
                {recurColumns.includes('provider') && <SortTH label={term('provider', 'singular', cfg)} sortKey="provider" sort={sort} onSort={onSort} />}
                {recurColumns.includes('status') && <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)' }}>Status</div>}
                <div></div>
              </div>
              {seriesPageRows.map((group, i) => {
                const clientExpanded = expandedClients.has(group.client);
                const activeSeriesCount = group.list.filter((sr) => !sr.allCancelled).length;
                return (
                  <div key={group.client} style={{ borderBottom: i < seriesPageRows.length - 1 ? '1px solid var(--border)' : 'none' }}>
                    {group.multi ? (
                      <>
                        <div style={{ display: 'grid', gridTemplateColumns: TABLE_COLS_RECUR(recurColumns), gap: '0 10px', padding: '13px 16px', alignItems: 'center', cursor: 'pointer', background: clientExpanded ? 'var(--bg-hover)' : 'transparent' }} onClick={() => toggleExpandClient(group.client)}>
                          <Icon name={clientExpanded ? 'chevron-down' : 'chevron-right'} size={14} color="var(--fg-tertiary)" style={{ flexShrink: 0 }} />
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <Avatar name={group.client} size={28} />
                            <span style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--fg)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{group.client}</span>
                            <span style={{ flexShrink: 0, fontSize: 10.5, fontWeight: 600, color: 'var(--primary)', background: 'var(--primary-subtle)', borderRadius: 9999, padding: '2px 8px' }}>{group.list.length} series</span>
                          </div>
                          {recurColumns.includes('displayNo') && <div />}
                          {recurColumns.includes('pattern') && <div />}
                          {recurColumns.includes('next') && <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)' }}>{group.next ? `${fmtDateShort(group.next.start)} · ${calFmtTime(group.next.start)}` : '—'}</div>}
                          {recurColumns.includes('provider') && <div />}
                          {recurColumns.includes('status') && <div style={{ fontSize: 12, color: 'var(--fg-secondary)' }}>{activeSeriesCount} active · {group.list.length - activeSeriesCount} cancelled</div>}
                          <div />
                        </div>
                        {clientExpanded && (
                          <div style={{ background: 'var(--bg-subtle)', borderTop: '1px solid var(--border)', display: 'flex', flexDirection: 'column' }}>
                            {group.list.map((sr, j) => (
                              <div key={sr.seriesId} style={{ borderTop: j > 0 ? '1px solid var(--border)' : 'none' }}>
                                <SeriesRow sr={sr} cols={recurColumns} selected={selected.has(sr.seriesId)} onToggleSelect={() => toggleRow(sr.seriesId)} nested expanded={expandedSeries.has(sr.seriesId)} onToggleExpand={() => toggleExpandSeries(sr.seriesId)} onOpenOccurrence={setDetailEv} onEditOccurrence={beginEdit} onEdit={editSeries} onCancel={cancelSeries} onRestore={restoreSeries} />
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <SeriesRow sr={group.list[0]} cols={recurColumns} selected={selected.has(group.list[0].seriesId)} onToggleSelect={() => toggleRow(group.list[0].seriesId)} expanded={expandedSeries.has(group.list[0].seriesId)} onToggleExpand={() => toggleExpandSeries(group.list[0].seriesId)} onOpenOccurrence={setDetailEv} onEditOccurrence={beginEdit} onEdit={editSeries} onCancel={cancelSeries} onRestore={restoreSeries} />
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {recurringRows.length > 0 && (
            <Pagination page={seriesPageClamped} pageSize={pageSize} total={recurringRows.length}
              onPageChange={setPage} onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
              itemLabel={groupByClient ? term('client', 'plural', cfg).toLowerCase() : 'series'} summary={recurSummary} />
          )}
        </div>
      )}

      <FilterDrawer open={filtersOpen} onClose={() => setFiltersOpen(false)} title={tab === 'recurring' ? `Filter recurring ${term('appointment', 'plural', cfg).toLowerCase()}` : `Filter ${term('appointment', 'plural', cfg).toLowerCase()}`}
        sections={tab === 'recurring' ? recurFilterSections : filterSections} value={tab === 'recurring' ? recurFilters : filters} onApply={tab === 'recurring' ? setRecurFilters : setFilters}
        previewCount={tab === 'recurring' ? recurPreviewFilterCount : previewFilterCount} resultNoun={tab === 'recurring' ? 'series' : term('appointment', 'plural', cfg).toLowerCase()} />

      {!dockDetail && <AppointmentDetailDrawer ev={detailEv} onClose={() => setDetailEv(null)} onEdit={(ev) => { setDetailEv(null); beginEdit(ev); }}
        onDuplicate={canManage ? duplicateAppt : undefined} onDelete={canDelete ? requestDelete : undefined} />}
      {editEv && <AppointmentDrawer editEvent={editEv} editScope={editScope} events={events} onClose={() => { setEditEv(null); setEditScope(null); }} onSave={saveAppt} />}
      {apptDraft && <AppointmentDrawer prefill={apptDraft} events={events} onClose={() => setApptDraft(null)} onCreate={commitAppt} />}
      {scopeDialog && <RecurrenceScopeDialog open={true} actionLabel={scopeDialog.label} onChoose={scopeDialog.onChoose} onCancel={() => setScopeDialog(null)} />}
      {ctxMenu && <RowContextMenu menu={ctxMenu} tab={tab} canManage={canManage} canDelete={canDelete} onClose={() => setCtxMenu(null)} onOpen={setDetailEv} onEdit={beginEdit} onAction={beginStatus} onDuplicate={duplicateAppt} onDelete={requestDelete} onCopyCell={copyCellValue} onCopyRow={copyRowValues} />}
      {bulkEditOpen && <BulkEditDialog count={selected.size} allStaffOptions={allStaffOptions} allRoomOptions={allRoomOptions} onClose={() => setBulkEditOpen(false)} onApply={bulkEditFields} />}
      {delTarget && <ApptDeleteDialog target={delTarget} onClose={() => setDelTarget(null)} onConfirm={() => deleteEvents(delTarget.ids)}
        onCancelInstead={delTarget.ev && delTarget.ev.status !== 'cancelled' ? () => { const ev = delTarget.ev; setDelTarget(null); beginStatus(ev, 'cancelled', 'Cancel'); } : undefined} />}
      {cancelConfirm && <CancelConfirmDialog target={cancelConfirm} onClose={() => setCancelConfirm(null)} onConfirm={confirmCancel} />}
      {hdrMenu && <HeaderContextMenu menu={hdrMenu} sorts={sorts} pinned={pinned} cfg={cfg} onClose={() => setHdrMenu(null)} onSort={sortColumn} onPin={setColPin} onHide={hideColumn} onAutofit={resetColWidth} onAutofitAll={autofitAllColumns} />}
      {exportOpen && <ApptExportDialog tabTitle={meta.title} cfg={cfg} user={exportUser} columns={eff}
        scopes={{ selected: events.filter((e) => selected.has(e.id)), page: pageRows, all: filtered }}
        onClose={() => setExportOpen(false)}
        onLog={(count, scopeLabel) => { if (window.logAudit) window.logAudit({ action: 'exported', resourceType: 'Appointments', resource: `${count} appointment${count !== 1 ? 's' : ''}`, page: 'Appointments \u203a ' + meta.title, summary: `Exported ${count} appointment${count !== 1 ? 's' : ''} to CSV (${scopeLabel})` }); }} />}
    </div>
  );
};

Object.assign(window, { AppointmentsScreen });
