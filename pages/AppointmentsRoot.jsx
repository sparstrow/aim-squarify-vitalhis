// pages/AppointmentsRoot.jsx — earlier root-level snapshot, kept for history only;
// NOT loaded anywhere. Spec/live copy is ui_kits/vitalhis_app/pages/Appointments.jsx.
// (Appointments (lifecycle table: Upcoming / Requests / Past / Cancelled))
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
const { FilterDrawer } = window.VitalHISDesignSystem_865c6e; // shared DS filter panel

const PAGE_SIZE = 10;
// Column visibility + saved views. Client is pinned (always shown, identity
// anchor for the row click target); every other column can be hidden via the
// Columns picker. Widths below feed the dynamic grid-template builders.
const ALL_COLUMNS = [
{ key: 'client', label: 'Client', width: 'minmax(150px,1fr)', locked: true },
{ key: 'date', label: 'Date', width: '84px' },
{ key: 'time', label: 'Time', width: '96px' },
{ key: 'duration', label: 'Duration', width: '76px' },
{ key: 'type', label: 'Type', width: '108px' },
{ key: 'service', label: 'Service', width: '104px' },
{ key: 'provider', label: 'Provider', width: '132px' },
{ key: 'room', label: 'Room', width: '66px' },
{ key: 'status', label: 'Status', width: '88px' },
{ key: 'notes', label: 'Notes', width: '160px' }];

const DEFAULT_COLUMNS = ALL_COLUMNS.filter((c) => !c.locked).map((c) => c.key);
const visibleColumnDefs = (cols) => ALL_COLUMNS.filter((c) => c.locked || cols.includes(c.key));
// Client column flexes with available width; every other column is fixed —
// the sum below is the floor at which the table starts scrolling horizontally
// instead of clipping Status/actions off-screen on narrower layouts. Requests'
// row action is two buttons (Approve/Decline) instead of one, so it gets a
// wider final column.
const actionColW = () => 36;
const TABLE_COLS = (tab, cols) => `20px ${visibleColumnDefs(cols).map((c) => c.width).join(' ')} ${actionColW(tab)}px`;
const TABLE_MIN_W = (tab, cols) => {
  const numeric = visibleColumnDefs(cols).filter((c) => !c.locked).reduce((s, c) => s + parseInt(c.width, 10), 0);
  return 20 + 150 + numeric + actionColW(tab) + (visibleColumnDefs(cols).length + 1) * 10;
};

// ── saved views: search + filters + date range + visible columns + tab, named
// and persisted, one of which can be flagged as the default that loads on open ──
const SAVED_VIEWS_KEY = 'vitalhis_appt_saved_views';
const loadSavedViews = () => {try {return JSON.parse(localStorage.getItem(SAVED_VIEWS_KEY)) || [];} catch (e) {return [];}};
const loadDefaultView = () => loadSavedViews().find((v) => v.isDefault) || null;
const viewSummary = (v) => {
  const bits = [];
  const f = v.filters || {};
  const FACET_LABELS = { type: 'type', practitioner: 'practitioner', client: 'client', service: 'service', room: 'room', status: 'status', duration: 'duration' };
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
{ id: 'all', label: 'All' },
{ id: 'recurring', label: 'Recurring' },
{ id: 'upcoming', label: 'Upcoming' },
{ id: 'requests', label: 'Requests' },
{ id: 'past', label: 'Past' },
{ id: 'cancelled', label: 'Cancelled' }];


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

const apptsFromISO = (s) => {const [y, m, d] = s.split('-').map(Number);return new Date(y, m - 1, d, 0, 0, 0);};
const toISOEnd = (s) => {const [y, m, d] = s.split('-').map(Number);return new Date(y, m - 1, d, 23, 59, 59);};
const fmtDateShort = (d) => `${DOW[(d.getDay() + 6) % 7]}, ${d.getDate()} ${MON_ABBR[d.getMonth()]}`;
const durationOf = (ev) => Math.round((ev.end - ev.start) / 60000);
const STATUS_OPTIONS = ['confirmed', 'pending', 'cancelled'];

const TAB_META = {
  all: { title: 'All Appointments', subtitle: 'Every booking, any status', empty: 'No appointments match these filters.' },
  recurring: { title: 'Recurring Appointments', subtitle: 'Configured series, viewed and managed as a whole', empty: 'No recurring appointments are configured yet.' },
  upcoming: { title: 'Upcoming Appointments', subtitle: 'Confirmed bookings still ahead', empty: 'No upcoming appointments match these filters.' },
  requests: { title: 'Appointment Requests', subtitle: 'Pending bookings awaiting confirmation', empty: 'No pending requests match these filters.' },
  past: { title: 'Past Appointments', subtitle: 'Completed bookings, most recent first', empty: 'No past appointments match these filters.' },
  cancelled: { title: 'Cancelled Appointments', subtitle: 'Bookings that were called off', empty: 'No cancelled appointments match these filters.' }
};

// ── small pieces ──────────────────────────────────────────────────────────────
const TypeChip = ({ type }) => {
  const c = colorFor({ type });
  const label = (CAL_TYPES.find((t) => t.id === type) || {}).label || type;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 9px', borderRadius: 9999, background: c.bg, color: c.text, fontSize: 11.5, fontWeight: 600, whiteSpace: 'nowrap' }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: c.border, flexShrink: 0 }} />
      {label}
    </span>);

};

const APPT_SORT_ACCESSORS = {
  client: (e) => e.title || '',
  date: (e) => e.start.getTime(),
  time: (e) => e.start.getTime(),
  duration: (e) => durationOf(e),
  type: (e) => (CAL_TYPES.find((t) => t.id === e.type) || {}).label || e.type || '',
  service: (e) => e.service || '',
  provider: (e) => e.staff || '',
  room: (e) => e.room || '',
  status: (e) => e.status || '',
  notes: (e) => e.notes || ''
};

// ── date-range popover — compact "From / To" filter, same visual language as
// the mini-month / saved-views dropdowns in Calendar.jsx ─────────────────────
const DateRangeButton = ({ value, onApply }) => {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(value.from);
  const [to, setTo] = useState(value.to);
  useEffect(() => {if (open) {setFrom(value.from);setTo(value.to);}}, [open]);
  const has = value.from || value.to;
  const inputSx = { border: '1px solid var(--input)', borderRadius: 'var(--radius-md)', padding: '7px 9px', fontSize: 12.5, fontFamily: 'var(--font-ui)', color: 'var(--fg)', background: 'var(--bg-surface)', outline: 'none', width: '100%' };
  return (
    <div style={{ position: 'relative' }}>
      <Button variant="secondary" size="sm" icon="calendar" onClick={() => setOpen((o) => !o)}>
        {has ? `${value.from || '…'} → ${value.to || '…'}` : 'Date range'}
      </Button>
      {open &&
      <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
          <div className="sx-modal-in" style={{ position: 'absolute', top: 38, left: 0, zIndex: 41, width: 240, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 14 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--fg-tertiary)', textTransform: 'uppercase', letterSpacing: '.05em' }}>
                From
                <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ ...inputSx, marginTop: 5 }} />
              </label>
              <label style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--fg-tertiary)', textTransform: 'uppercase', letterSpacing: '.05em' }}>
                To
                <input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={{ ...inputSx, marginTop: 5 }} />
              </label>
              <div style={{ display: 'flex', gap: 8, marginTop: 2 }}>
                <Button variant="secondary" size="sm" style={{ flex: 1 }} onClick={() => {setFrom('');setTo('');onApply({ from: '', to: '' });setOpen(false);}}>Clear</Button>
                <Button variant="primary" size="sm" style={{ flex: 1 }} onClick={() => {onApply({ from, to });setOpen(false);}}>Apply</Button>
              </div>
            </div>
          </div>
        </>
      }
    </div>);

};

// ── column visibility picker ──────────────────────────────────────────────────
const ColumnsButton = ({ columns, onChange }) => {
  const [open, setOpen] = useState(false);
  const toggle = (key) => onChange(columns.includes(key) ? columns.filter((k) => k !== key) : [...columns, key]);
  return (
    <div style={{ position: 'relative' }}>
      <Button variant="secondary" size="sm" icon="columns" onClick={() => setOpen((o) => !o)}>Columns</Button>
      {open &&
      <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
          <div className="sx-modal-in" style={{ position: 'absolute', top: 38, left: 0, zIndex: 41, width: 220, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', padding: '0 4px 8px' }}>Show columns</div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 4px', borderRadius: 'var(--radius-md)', cursor: 'pointer' }}>
                <input type="checkbox" checked={columns.length === DEFAULT_COLUMNS.length} ref={(el) => {if (el) el.indeterminate = columns.length > 0 && columns.length < DEFAULT_COLUMNS.length;}} onChange={() => onChange(columns.length === DEFAULT_COLUMNS.length ? [] : DEFAULT_COLUMNS)} style={{ accentColor: 'var(--primary)', width: 14 }} />
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg)' }}>Select all</span>
              </label>
              <div style={{ height: 1, background: 'var(--border)', margin: '4px 0' }} />
              {ALL_COLUMNS.map((c) =>
            <label key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 4px', borderRadius: 'var(--radius-md)', cursor: c.locked ? 'default' : 'pointer' }}>
                  <input type="checkbox" checked={c.locked || columns.includes(c.key)} disabled={c.locked} onChange={() => toggle(c.key)} style={{ accentColor: 'var(--primary)', width: 14 }} />
                  <span style={{ fontSize: 12.5, color: c.locked ? 'var(--fg-tertiary)' : 'var(--fg)' }}>{c.label}</span>
                  {c.locked && <span style={{ fontSize: 10.5, color: 'var(--fg-tertiary)', marginLeft: 'auto' }}>Always shown</span>}
                </label>
            )}
            </div>
          </div>
        </>
      }
    </div>);

};

// ── saved views: search + filters + date range + columns, named, persisted,
// one flaggable as the default that auto-loads next time the page opens ──────
const ApptViewsButton = ({ views, activeId, onApply, onDelete, onSetDefault, onSaveCurrent }) => {
  const [open, setOpen] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [name, setName] = useState('');
  const submit = () => {const n = name.trim();if (!n) return;onSaveCurrent(n);setName('');setDrafting(false);};
  return (
    <div style={{ position: 'relative' }}>
      <Button variant="secondary" size="sm" icon="bookmark" onClick={() => setOpen((o) => !o)}>Views</Button>
      {open &&
      <>
          <div onClick={() => {setOpen(false);setDrafting(false);}} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
          <div className="sx-modal-in" style={{ position: 'absolute', top: 38, left: 0, zIndex: 41, width: 288, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', padding: '0 4px 8px' }}>Saved views</div>
            {views.length === 0 && !drafting &&
          <div style={{ padding: '10px 6px 14px', fontSize: 12.5, color: 'var(--fg-tertiary)' }}>Save your search, filters and columns for quick access later.</div>
          }
            <div style={{ display: 'flex', flexDirection: 'column', gap: 1, maxHeight: 240, overflowY: 'auto' }}>
              {views.map((v) =>
            <div key={v.id} style={{ display: 'flex', alignItems: 'center', gap: 0, borderRadius: 'var(--radius-md)', background: v.id === activeId ? 'var(--primary-subtle)' : 'transparent' }}
            onMouseEnter={(e) => {if (v.id !== activeId) e.currentTarget.style.background = 'var(--bg-hover)';}}
            onMouseLeave={(e) => {if (v.id !== activeId) e.currentTarget.style.background = 'transparent';}}>
                  <button onClick={() => {onApply(v);setOpen(false);}} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 9, padding: '7px 4px 7px 8px', border: 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left' }}>
                    <Icon name="bookmark" size={14} color={v.id === activeId ? 'var(--primary)' : 'var(--fg-tertiary)'} />
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, color: v.id === activeId ? 'var(--primary)' : 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {v.name}
                        {v.isDefault && <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 700, color: 'var(--primary)', background: 'var(--primary-subtle)', padding: '1px 6px', borderRadius: 9999, textTransform: 'uppercase', letterSpacing: '.04em' }}>Default</span>}
                      </span>
                      <span style={{ display: 'block', fontSize: 11, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{viewSummary(v)}</span>
                    </span>
                  </button>
                  <button onClick={() => onSetDefault(v.id)} title={v.isDefault ? 'Unset default view' : 'Set as default'} style={{ flexShrink: 0, width: 26, height: 26, display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'transparent', color: v.isDefault ? 'var(--primary)' : 'var(--fg-tertiary)', cursor: 'pointer', borderRadius: 'var(--radius-sm)' }}>
                    <Icon name="star" size={13} />
                  </button>
                  <button onClick={() => onDelete(v.id)} title="Delete view" style={{ flexShrink: 0, width: 26, height: 26, marginRight: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'transparent', color: 'var(--fg-tertiary)', cursor: 'pointer', borderRadius: 'var(--radius-sm)' }}
              onMouseEnter={(e) => {e.currentTarget.style.color = 'var(--status-error)';}} onMouseLeave={(e) => {e.currentTarget.style.color = 'var(--fg-tertiary)';}}>
                    <Icon name="trash-2" size={13} />
                  </button>
                </div>
            )}
            </div>
            <div style={{ borderTop: views.length || drafting ? '1px solid var(--border)' : 'none', marginTop: 8, paddingTop: 8 }}>
              {drafting ?
            <div style={{ display: 'flex', gap: 6 }}>
                  <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => {if (e.key === 'Enter') submit();if (e.key === 'Escape') setDrafting(false);}}
              placeholder="View name…" style={{ flex: 1, minWidth: 0, height: 32, padding: '0 9px', borderRadius: 'var(--radius-md)', border: '1px solid var(--ring)', outline: 'none', fontSize: 12.5, fontFamily: 'var(--font-ui)', background: 'var(--bg-surface)', color: 'var(--fg)' }} />
                  <Button variant="primary" size="sm" onClick={submit}>Save</Button>
                </div> :

            <button onClick={() => setDrafting(true)} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 8px', border: 'none', background: 'transparent', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 12.5, fontWeight: 600, color: 'var(--primary)' }}
            onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'} onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
                  <Icon name="plus" size={14} /> Save current view
                </button>
            }
            </div>
          </div>
        </>
      }
    </div>);

};

// ── row-level "⋯" actions menu — Edit + the status action(s) for this row's
// own lifecycle state (rowActionKind), same set the old per-tab icon buttons
// covered, just consolidated behind one trigger ────────────────────────────────
const MenuItem = ({ icon, label, danger, onClick }) =>
<button onClick={onClick} style={{ display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '8px 10px', border: 'none', background: 'transparent', borderRadius: 'var(--radius-md)', cursor: 'pointer', textAlign: 'left', fontSize: 12.5, color: danger ? 'var(--status-error)' : 'var(--fg)' }}
onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'} onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
    <Icon name={icon} size={14} color={danger ? 'var(--status-error)' : 'var(--fg-tertiary)'} />{label}
  </button>;

const RowActionsMenu = ({ ev, tab, onEdit, onAction }) => {
  const [open, setOpen] = useState(false);
  const kind = rowActionKind(ev, tab);
  useEffect(() => {if (!open) return;const h = () => setOpen(false);document.addEventListener('mousedown', h);return () => document.removeEventListener('mousedown', h);}, [open]);
  return (
    <div style={{ position: 'relative' }} onClick={(e) => e.stopPropagation()}>
      <IconBtn icon="more-horizontal" size={28} title="More actions" onClick={() => setOpen((o) => !o)} />
      {open &&
      <div className="sx-modal-in" style={{ position: 'absolute', top: 32, right: 0, zIndex: 50, width: 184, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-xl)', padding: 5 }}>
          <MenuItem icon="edit-2" label="Edit" onClick={() => {setOpen(false);onEdit(ev);}} />
          {kind === 'requests' && <MenuItem icon="check" label="Approve" onClick={() => {setOpen(false);onAction(ev, 'confirmed', 'Approve');}} />}
          {kind === 'requests' && <MenuItem icon="x" label="Decline" danger onClick={() => {setOpen(false);onAction(ev, 'cancelled', 'Decline');}} />}
          {kind === 'cancelled' && <MenuItem icon="rotate-ccw" label="Restore" onClick={() => {setOpen(false);onAction(ev, 'confirmed', 'Restore');}} />}
          {kind !== 'requests' && kind !== 'cancelled' && <MenuItem icon="x-circle" label="Cancel" danger onClick={() => {setOpen(false);onAction(ev, 'cancelled', 'Cancel');}} />}
        </div>
      }
    </div>);

};

// ── recurring-series row actions ("Edit series" applies scope 'all' directly;
// no scope dialog needed since the row itself is already series-granular) ───
const SeriesActionsMenu = ({ series, onEdit, onCancel, onRestore }) => {
  const [open, setOpen] = useState(false);
  useEffect(() => {if (!open) return;const h = () => setOpen(false);document.addEventListener('mousedown', h);return () => document.removeEventListener('mousedown', h);}, [open]);
  return (
    <div style={{ position: 'relative' }}>
      <IconBtn icon="more-horizontal" size={28} title="Series actions" onClick={() => setOpen((o) => !o)} />
      {open &&
      <div className="sx-modal-in" style={{ position: 'absolute', top: 32, right: 0, zIndex: 50, width: 200, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-xl)', padding: 5 }}>
          <MenuItem icon="edit-2" label="Edit series" onClick={() => {setOpen(false);onEdit(series.master);}} />
          {series.allCancelled ?
        <MenuItem icon="rotate-ccw" label="Restore series" onClick={() => {setOpen(false);onRestore(series.master);}} /> :
        <MenuItem icon="x-circle" label="Cancel series" danger onClick={() => {setOpen(false);onCancel(series.master);}} />}
        </div>
      }
    </div>);

};

// ── bulk selection action bar ─────────────────────────────────────────────────
const BulkBar = ({ count, tab, onCancel, onRestore, onApprove, onDecline, onClear }) =>
<div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', background: 'var(--primary-subtle)', border: '1px solid rgba(2,135,197,.2)', borderRadius: 'var(--radius-lg)' }}>
    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--primary)' }}>{count} selected</span>
    <div style={{ flex: 1 }} />
    {tab === 'requests' && <Button variant="primary" size="sm" icon="check" onClick={onApprove}>Approve</Button>}
    {tab === 'requests' && <Button variant="secondary" size="sm" icon="x" onClick={onDecline}>Decline</Button>}
    {tab !== 'cancelled' && tab !== 'requests' && <Button variant="secondary" size="sm" icon="x-circle" onClick={onCancel}>Cancel</Button>}
    {tab === 'cancelled' && <Button variant="secondary" size="sm" icon="rotate-ccw" onClick={onRestore}>Restore</Button>}
    <Button variant="ghost" size="sm" onClick={onClear}>Clear</Button>
  </div>;


// ── screen ────────────────────────────────────────────────────────────────────
const AppointmentsScreen = ({ route }) => {
  const isMobile = useIsMobile();
  // A default saved view (if any) seeds every piece of toolbar/table state on
  // first mount — computed once, not re-read on every render.
  const dv = React.useRef(loadDefaultView()).current;
  const [tab, setTab] = useState(() => dv && dv.tab || 'upcoming');

  const [events, setEvents] = useState(() => CAL_EVENTS.filter((e) => !e.allDay));
  const [selected, setSelected] = useState(() => new Set());
  const [search, setSearch] = useState(() => (dv ? dv.search : '') || '');
  const [filters, setFilters] = useState(() => (dv ? dv.filters : null) || { type: [], practitioner: [], client: [], service: [], room: [], status: [], duration: [] });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [dateRange, setDateRange] = useState(() => (dv ? dv.dateRange : null) || { from: '', to: '' });
  const [columns, setColumns] = useState(() => (dv ? dv.columns : null) || DEFAULT_COLUMNS);
  const [savedViews, setSavedViews] = useState(loadSavedViews);
  const [activeViewId, setActiveViewId] = useState(() => dv ? dv.id : null);
  const [page, setPage] = useState(1);
  const [sort, onSort] = useSort();
  const [detailEv, setDetailEv] = useState(null);
  const [editEv, setEditEv] = useState(null);
  const [editScope, setEditScope] = useState(null);
  const [scopeDialog, setScopeDialog] = useState(null); // { ev, label, onChoose } — recurrence scope-picker
  const [expandedSeries, setExpandedSeries] = useState(() => new Set()); // Recurring tab: expanded series rows
  const [apptDraft, setApptDraft] = useState(null);

  useEffect(() => {setSelected(new Set());setPage(1);}, [tab]);
  // sidebar submenu (Upcoming/Requests/Past/Cancelled) jumps straight to that
  // tab; the plain "Appointments"/"All" entries both resolve to route==='overview'
  // and leave the tab as-is (default saved view / whatever the user last had).
  useEffect(() => {if (route && route !== 'overview' && TAB_ITEMS.some((t) => t.id === route)) {setTab(route);setActiveViewId(null);}}, [route]);
  useEffect(() => {localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(savedViews));}, [savedViews]);

  // any manual change to search/filters/date-range/columns drops the
  // "unmodified saved view" binding, same rule as Calendar's saved views
  const updateSearch = (v) => {setSearch(v);setActiveViewId(null);};
  const updateFilters = (next) => {setFilters(next);setActiveViewId(null);};
  const updateDateRange = (next) => {setDateRange(next);setActiveViewId(null);};
  const updateColumns = (next) => {setColumns(next);setActiveViewId(null);};

  const applySavedView = (v) => {
    setSearch(v.search || '');
    setFilters(v.filters || { type: [], practitioner: [], client: [], service: [], room: [], status: [], duration: [] });
    setDateRange(v.dateRange || { from: '', to: '' });
    setColumns(v.columns || DEFAULT_COLUMNS);
    if (v.tab) setTab(v.tab);
    setActiveViewId(v.id);
  };
  const saveCurrentView = (name) => {
    const v = { id: 'av' + Date.now(), name, search, filters, dateRange, columns, tab, isDefault: false };
    setSavedViews((prev) => [...prev, v]);
    setActiveViewId(v.id);
  };
  const deleteSavedView = (id) => {
    setSavedViews((prev) => prev.filter((v) => v.id !== id));
    setActiveViewId((cur) => cur === id ? null : cur);
  };
  const setDefaultView = (id) => {
    setSavedViews((prev) => prev.map((v) => ({ ...v, isDefault: v.id === id ? !v.isDefault : false })));
  };

  const meta = TAB_META[tab];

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
    cancelled: events.filter((e) => e.status === 'cancelled').length
  }), [events]);

  const matchesSearch = (ev) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [ev.title, ev.service, ev.staff, ev.room, ev.notes].filter(Boolean).some((s) => s.toLowerCase().includes(q));
  };
  const matchesFacets = (ev, f) => {
    if (f.type.length && !f.type.includes(ev.type)) return false;
    if (f.practitioner.length && !f.practitioner.includes(ev.staff)) return false;
    if (f.client.length && !f.client.includes(ev.title)) return false;
    if (f.service.length && !f.service.includes(ev.service)) return false;
    if (f.room.length && !f.room.includes(ev.room)) return false;
    if (f.status.length && !f.status.includes(ev.status)) return false;
    if (f.duration.length && !f.duration.includes(String(durationOf(ev)))) return false;
    return true;
  };
  const matchesRange = (ev) => {
    if (dateRange.from && ev.start < apptsFromISO(dateRange.from)) return false;
    if (dateRange.to && ev.start > toISOEnd(dateRange.to)) return false;
    return true;
  };

  const searchScoped = useMemo(() => base.filter(matchesSearch), [base, search]);
  const typeCounts = useMemo(() => {const m = {};searchScoped.forEach((e) => {m[e.type] = (m[e.type] || 0) + 1;});return m;}, [searchScoped]);
  const staffOptions = useMemo(() => Array.from(new Set(searchScoped.filter((e) => e.staff).map((e) => e.staff))).sort(), [searchScoped]);
  const clientOptions = useMemo(() => Array.from(new Set(searchScoped.map((e) => e.title))).sort(), [searchScoped]);
  const serviceOptions = useMemo(() => Array.from(new Set(searchScoped.filter((e) => e.service).map((e) => e.service))).sort(), [searchScoped]);
  const roomOptions = useMemo(() => Array.from(new Set(searchScoped.filter((e) => e.room).map((e) => e.room))).sort(), [searchScoped]);
  const durationOptions = useMemo(() => Array.from(new Set(searchScoped.map((e) => String(durationOf(e))))).sort((a, b) => Number(a) - Number(b)), [searchScoped]);
  const practCounts = useMemo(() => {const m = {};searchScoped.forEach((e) => {if (e.staff) m[e.staff] = (m[e.staff] || 0) + 1;});return m;}, [searchScoped]);
  const clientCounts = useMemo(() => {const m = {};searchScoped.forEach((e) => {m[e.title] = (m[e.title] || 0) + 1;});return m;}, [searchScoped]);
  const serviceCounts = useMemo(() => {const m = {};searchScoped.forEach((e) => {if (e.service) m[e.service] = (m[e.service] || 0) + 1;});return m;}, [searchScoped]);
  const roomCounts = useMemo(() => {const m = {};searchScoped.forEach((e) => {if (e.room) m[e.room] = (m[e.room] || 0) + 1;});return m;}, [searchScoped]);
  const statusCounts = useMemo(() => {const m = {};searchScoped.forEach((e) => {m[e.status] = (m[e.status] || 0) + 1;});return m;}, [searchScoped]);
  const durationCounts = useMemo(() => {const m = {};searchScoped.forEach((e) => {const d = String(durationOf(e));m[d] = (m[d] || 0) + 1;});return m;}, [searchScoped]);
  const filterSections = useMemo(() => [
  { key: 'type', label: 'Appointment type', options: CAL_TYPES.map((t) => ({ value: t.id, label: t.label, count: typeCounts[t.id] || 0 })) },
  { key: 'practitioner', label: 'Practitioner', options: staffOptions.map((s) => ({ value: s, label: s, count: practCounts[s] || 0 })) },
  { key: 'client', label: 'Client', options: clientOptions.map((c) => ({ value: c, label: c, count: clientCounts[c] || 0 })) },
  { key: 'service', label: 'Service', options: serviceOptions.map((s) => ({ value: s, label: s, count: serviceCounts[s] || 0 })) },
  { key: 'room', label: 'Room', options: roomOptions.map((r) => ({ value: r, label: r, count: roomCounts[r] || 0 })) },
  { key: 'status', label: 'Status', options: STATUS_OPTIONS.map((s) => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1), count: statusCounts[s] || 0 })) },
  { key: 'duration', label: 'Duration', options: durationOptions.map((d) => ({ value: d, label: `${d} min`, count: durationCounts[d] || 0 })) }],
  [typeCounts, staffOptions, practCounts, clientOptions, clientCounts, serviceOptions, serviceCounts, roomOptions, roomCounts, statusCounts, durationOptions, durationCounts]);
  const previewFilterCount = (draft) => searchScoped.filter((e) => matchesFacets(e, draft) && matchesRange(e)).length;

  const filtered = useMemo(() => {
    const rows = base.filter((e) => matchesSearch(e) && matchesFacets(e, filters) && matchesRange(e));
    const dateSorted = rows.sort((a, b) => tab === 'past' || tab === 'cancelled' || tab === 'all' ? b.start - a.start : a.start - b.start);
    return sort ? applySort(dateSorted, sort, APPT_SORT_ACCESSORS) : dateSorted;
  }, [base, search, filters, dateRange, tab, sort]);

  const activeFilterCount = filters.type.length + filters.practitioner.length + filters.client.length + filters.service.length + filters.room.length + filters.status.length + filters.duration.length + (dateRange.from || dateRange.to ? 1 : 0);
  const visibleCols = useMemo(() => visibleColumnDefs(columns), [columns]);

  const renderCell = (colKey, ev) => {
    switch (colKey) {
      case 'client':return (
          <div onClick={() => setDetailEv(ev)} style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, cursor: 'pointer' }}>
          <Avatar name={ev.title} size={26} />
          <span style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--fg)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.title}</span>
          {ev.seriesId && <Icon name="repeat" size={12} color="var(--fg-tertiary)" title="Recurring appointment" />}
        </div>);
      case 'date':return <div onClick={() => setDetailEv(ev)} style={{ fontSize: 12.5, color: 'var(--fg-secondary)', cursor: 'pointer' }}>{fmtDateShort(ev.start)}</div>;
      case 'time':return <div onClick={() => setDetailEv(ev)} style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: 'var(--fg-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' }}>{calFmtTime(ev.start)}</div>;
      case 'type':return <div onClick={() => setDetailEv(ev)} style={{ cursor: 'pointer' }}><TypeChip type={ev.type} /></div>;
      case 'service':return <div onClick={() => setDetailEv(ev)} style={{ fontSize: 12.5, color: 'var(--fg-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'pointer' }}>{ev.service}</div>;
      case 'provider':return (
          <div onClick={() => setDetailEv(ev)} style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, cursor: 'pointer' }}>
          <Avatar name={ev.staff} size={22} />
          <span style={{ fontSize: 12.5, color: 'var(--fg-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.staff}</span>
        </div>);
      case 'room':return <div onClick={() => setDetailEv(ev)} style={{ fontSize: 12.5, color: 'var(--fg-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'pointer' }}>{ev.room}</div>;
      case 'status':return <div onClick={() => setDetailEv(ev)} style={{ cursor: 'pointer' }}><Badge status={ev.status} label={ev.status.charAt(0).toUpperCase() + ev.status.slice(1)} /></div>;
      case 'duration':return <div onClick={() => setDetailEv(ev)} style={{ fontSize: 12.5, color: 'var(--fg-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' }}>{durationOf(ev)} min</div>;
      case 'notes':return <div onClick={() => setDetailEv(ev)} title={ev.notes || ''} style={{ fontSize: 12.5, color: ev.notes ? 'var(--fg-secondary)' : 'var(--fg-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'pointer' }}>{ev.notes || '—'}</div>;
      default:return null;
    }
  };

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageClamped = Math.min(page, totalPages);
  const pageRows = filtered.slice((pageClamped - 1) * PAGE_SIZE, pageClamped * PAGE_SIZE);

  const allOnPageSelected = pageRows.length > 0 && pageRows.every((r) => selected.has(r.id));
  const toggleAllOnPage = () => setSelected((prev) => {
    const next = new Set(prev);
    if (allOnPageSelected) pageRows.forEach((r) => next.delete(r.id));else
    pageRows.forEach((r) => next.add(r.id));
    return next;
  });
  const toggleRow = (id) => setSelected((prev) => {const next = new Set(prev);next.has(id) ? next.delete(id) : next.add(id);return next;});

  const setStatusFor = (ids, status) => setEvents((prev) => prev.map((e) => ids.has(e.id) ? { ...e, status } : e));
  const bulkCancel = () => {setStatusFor(selected, 'cancelled');setSelected(new Set());};
  const bulkRestore = () => {setStatusFor(selected, 'confirmed');setSelected(new Set());};
  const bulkApprove = () => {setStatusFor(selected, 'confirmed');setSelected(new Set());};
  const bulkDecline = () => {setStatusFor(selected, 'cancelled');setSelected(new Set());};
  // single-row status change — if the row is part of a recurring series, ask
  // which occurrences it should apply to first (This event / This and following
  // events / All events, the standard scheduler-app pattern)
  const beginStatus = (ev, status, label) => {
    if (ev.seriesId) setScopeDialog({ ev, label, onChoose: (scope) => {setEvents((prev) => applySeriesStatus(prev, ev, scope, status));setScopeDialog(null);} });else
    setEvents((prev) => prev.map((e) => e.id === ev.id ? { ...e, status } : e));
  };
  const beginEdit = (ev) => {
    if (ev.seriesId) setScopeDialog({ ev, label: 'Edit', onChoose: (scope) => {setEditScope(scope);setEditEv(ev);setScopeDialog(null);} });else
    {setEditScope(null);setEditEv(ev);}
  };

  const commitAppt = (evOrEvs) => setEvents((prev) => [...prev, ...(Array.isArray(evOrEvs) ? evOrEvs : [evOrEvs])]);
  const saveAppt = (updated) => {setEvents((prev) => editScope && editEv ? applySeriesFieldUpdate(prev, editEv, editScope, updated) : prev.map((e) => e.id === updated.id ? { ...updated, _new: false } : e));setEditScope(null);};

  // ── Recurring tab: group every occurrence by seriesId into one manageable row
  // per configured series, instead of the per-occurrence rows every other tab
  // shows ─────────────────────────────────────────────────────────────────────────────────────────────────────
  const seriesRows = useMemo(() => {
    const map = new Map();
    events.forEach((e) => {if (!e.seriesId) return;if (!map.has(e.seriesId)) map.set(e.seriesId, []);map.get(e.seriesId).push(e);});
    return Array.from(map.entries()).map(([seriesId, occs]) => {
      const sorted = occs.slice().sort((a, b) => a.seriesIndex - b.seriesIndex);
      const master = sorted[0];
      const next = sorted.find((o) => o.start >= CAL_NOW && o.status !== 'cancelled') || null;
      const activeCount = sorted.filter((o) => o.status !== 'cancelled').length;
      const modifiedCount = sorted.filter((o) => o.seriesException).length;
      return { seriesId, occurrences: sorted, master, next, total: sorted.length, activeCount, modifiedCount, allCancelled: activeCount === 0 };
    }).sort((a, b) => (a.next ? a.next.start : a.master.start) - (b.next ? b.next.start : b.master.start));
  }, [events]);
  const seriesFiltered = useMemo(() => seriesRows.filter((sr) => matchesSearch(sr.master)), [seriesRows, search]);
  const seriesTotalPages = Math.max(1, Math.ceil(seriesFiltered.length / PAGE_SIZE));
  const seriesPageClamped = Math.min(page, seriesTotalPages);
  const seriesPageRows = seriesFiltered.slice((seriesPageClamped - 1) * PAGE_SIZE, seriesPageClamped * PAGE_SIZE);
  const toggleExpandSeries = (id) => setExpandedSeries((prev) => {const next = new Set(prev);next.has(id) ? next.delete(id) : next.add(id);return next;});
  const editSeries = (master) => {setEditScope('all');setEditEv(master);};
  const cancelSeries = (master) => setEvents((prev) => applySeriesStatus(prev, master, 'all', 'cancelled'));
  const restoreSeries = (master) => setEvents((prev) => applySeriesStatus(prev, master, 'all', 'confirmed'));

  return (
    <div data-screen-label={`Appointments — ${meta.title}`} style={{ padding: isMobile ? '14px 14px 40px' : '28px 28px 40px' }}>
      <PageHeader title={meta.title} subtitle={`Downtown Wellness Center · ${meta.subtitle}`}>
        <Button variant="secondary" icon="download" size="sm">Export</Button>
        <Button variant="primary" icon="plus" size="sm" onClick={() => setApptDraft({ day: new Date(CAL_NOW) })}>New Appointment</Button>
      </PageHeader>

      {/* lifecycle switch — Upcoming / Requests / Past / Cancelled, all one page */}
      <div style={{ marginBottom: 16 }}>
        <Tabs items={TAB_ITEMS.map((t) => ({ ...t, count: tabCounts[t.id] }))} active={tab} onChange={setTab} />
      </div>

      {tab !== 'recurring' && <>
      {/* toolbar */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
        <SearchBar placeholder="Search appointments…" value={search} onChange={(e) => updateSearch(e.target.value)} style={{ width: isMobile ? '100%' : 220 }} />
        <DateRangeButton value={dateRange} onApply={updateDateRange} />
        <Button variant="secondary" size="sm" icon="sliders" onClick={() => setFiltersOpen(true)}>
          Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
        </Button>
        <ColumnsButton columns={columns} onChange={updateColumns} />
        <ApptViewsButton views={savedViews} activeId={activeViewId} onApply={applySavedView} onDelete={deleteSavedView} onSetDefault={setDefaultView} onSaveCurrent={saveCurrentView} />
        {Object.entries(filters).flatMap(([key, vals]) => vals.map((v) =>
          <span key={key + v} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 6px 5px 10px', fontSize: 12, borderRadius: 9999, background: 'var(--muted)', color: 'var(--fg-secondary)' }}>
            {key === 'type' ? (CAL_TYPES.find((t) => t.id === v) || {}).label || v : key === 'status' ? v.charAt(0).toUpperCase() + v.slice(1) : key === 'duration' ? `${v} min` : v}
            <button onClick={() => updateFilters({ ...filters, [key]: filters[key].filter((x) => x !== v) })} title="Remove filter" style={{ display: 'flex', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--fg-tertiary)', padding: 0 }}>
              <Icon name="x" size={11} />
            </button>
          </span>
          ))}
      </div>

      {selected.size > 0 &&
        <div style={{ marginBottom: 14 }}>
          <BulkBar count={selected.size} tab={tab} onCancel={bulkCancel} onRestore={bulkRestore} onApprove={bulkApprove} onDecline={bulkDecline} onClear={() => setSelected(new Set())} />
        </div>
        }

      {filtered.length === 0 ?
        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', padding: '56px 24px', textAlign: 'center' }}>
          <Icon name="calendar" size={30} color="var(--fg-tertiary)" style={{ marginBottom: 12, opacity: 0.4 }} />
          <div style={{ fontSize: 13.5, color: 'var(--fg-secondary)' }}>{meta.empty}</div>
        </div> :
        isMobile ?
        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
          {pageRows.map((ev, i) =>
          <div key={ev.id} onClick={() => setDetailEv(ev)} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '11px 14px', borderBottom: i < pageRows.length - 1 ? '1px solid var(--border)' : 'none', cursor: 'pointer' }}>
              <Avatar name={ev.title} size={32} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ev.title}</div>
                <div style={{ fontSize: 12, color: 'var(--fg-secondary)', marginTop: 2 }}>{ev.service} · {fmtDateShort(ev.start)}</div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0 }}>
                <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: 'var(--fg)' }}>{calFmtTime(ev.start)}</span>
                <Badge status={ev.status} label={ev.status.charAt(0).toUpperCase() + ev.status.slice(1)} />
              </div>
              {rowActionKind(ev, tab) === 'requests' &&
            <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                  <IconBtn icon="check" size={28} title="Approve request" onClick={() => beginStatus(ev, 'confirmed', 'Approve')} />
                  <IconBtn icon="x" size={28} title="Decline request" onClick={() => beginStatus(ev, 'cancelled', 'Decline')} />
                </div>
            }
            </div>
          )}
        </div> :

        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
          <div style={{ overflowX: 'auto' }}>
          <div style={{ display: 'grid', gridTemplateColumns: TABLE_COLS(tab, columns), minWidth: TABLE_MIN_W(tab, columns), gap: '0 10px', padding: '0 16px', height: 38, alignItems: 'center', borderBottom: '1px solid var(--border)' }}>
            <input type="checkbox" checked={allOnPageSelected} onChange={toggleAllOnPage} style={{ accentColor: 'var(--primary)', width: 14 }} />
            {visibleCols.map((c) => <SortTH key={c.key} label={c.label} sortKey={c.key} sort={sort} onSort={onSort} />)}
            <div></div>
          </div>
          {pageRows.map((ev, i) =>
            <div key={ev.id} style={{ display: 'grid', gridTemplateColumns: TABLE_COLS(tab, columns), minWidth: TABLE_MIN_W(tab, columns), gap: '0 10px', padding: '0 16px', height: 54, alignItems: 'center', borderBottom: i < pageRows.length - 1 ? '1px solid var(--border)' : 'none' }}>
              <input type="checkbox" checked={selected.has(ev.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggleRow(ev.id)} style={{ accentColor: 'var(--primary)', width: 14 }} />
              {visibleCols.map((c) => <React.Fragment key={c.key}>{renderCell(c.key, ev)}</React.Fragment>)}
              <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                <RowActionsMenu ev={ev} tab={tab} onEdit={beginEdit} onAction={beginStatus} />
              </div>
            </div>
            )}
          </div>
        </div>
        }

      {filtered.length > 0 &&
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 14, padding: '0 2px' }}>
          <span style={{ fontSize: 12, color: 'var(--fg-tertiary)' }}>
            {(pageClamped - 1) * PAGE_SIZE + 1}–{Math.min(pageClamped * PAGE_SIZE, filtered.length)} of {filtered.length}
          </span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={pageClamped === 1} style={{ width: 28, height: 28, borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)', background: 'var(--bg-surface)', cursor: pageClamped === 1 ? 'not-allowed' : 'pointer', opacity: pageClamped === 1 ? 0.5 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--fg-secondary)' }}><Icon name="chevron-left" size={13} /></button>
            <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={pageClamped === totalPages} style={{ width: 28, height: 28, borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)', background: 'var(--bg-surface)', cursor: pageClamped === totalPages ? 'not-allowed' : 'pointer', opacity: pageClamped === totalPages ? 0.5 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--fg-secondary)' }}><Icon name="chevron-right" size={13} /></button>
          </div>
        </div>
        }
      </>}

      {tab === 'recurring' &&
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <SearchBar placeholder="Search recurring appointments…" value={search} onChange={(e) => updateSearch(e.target.value)} style={{ width: isMobile ? '100%' : 260, marginBottom: 4 }} />
          {seriesFiltered.length === 0 ?
        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', padding: '56px 24px', textAlign: 'center' }}>
              <Icon name="repeat" size={30} color="var(--fg-tertiary)" style={{ marginBottom: 12, opacity: 0.4 }} />
              <div style={{ fontSize: 13.5, color: 'var(--fg-secondary)' }}>{meta.empty}</div>
            </div> :

        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
              {seriesPageRows.map((sr, i) => {
            const expanded = expandedSeries.has(sr.seriesId);
            const statusLabel = sr.allCancelled ? 'Series cancelled' : sr.activeCount < sr.total ? `${sr.activeCount}/${sr.total} active` : 'Active';
            return (
              <div key={sr.seriesId} style={{ borderBottom: i < seriesPageRows.length - 1 ? '1px solid var(--border)' : 'none' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '13px 16px', cursor: 'pointer', flexWrap: 'wrap', rowGap: 8 }} onClick={() => toggleExpandSeries(sr.seriesId)}>
                      <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={14} color="var(--fg-tertiary)" style={{ flexShrink: 0 }} />
                      <Avatar name={sr.master.title} size={30} />
                      <div style={{ flex: 1, minWidth: 160 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--fg)' }}>{sr.master.title}</span>
                          <Icon name="repeat" size={12} color="var(--fg-tertiary)" />
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--fg-tertiary)', marginTop: 2 }}>{buildRecurSummary(sr.master.recurrence || {}, sr.master.start)}</div>
                      </div>
                      <div style={{ width: 150, flexShrink: 0 }}>
                        <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--fg-tertiary)' }}>Next occurrence</div>
                        <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)', marginTop: 2 }}>{sr.next ? `${fmtDateShort(sr.next.start)} · ${calFmtTime(sr.next.start)}` : '—'}</div>
                      </div>
                      <div style={{ width: 140, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 7 }}>
                        <Avatar name={sr.master.staff} size={22} />
                        <span style={{ fontSize: 12.5, color: 'var(--fg-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sr.master.staff}</span>
                      </div>
                      <div style={{ width: 116, flexShrink: 0, fontSize: 12, color: sr.allCancelled ? 'var(--status-error)' : 'var(--fg-secondary)' }}>
                        {statusLabel}
                        {sr.modifiedCount > 0 && <div style={{ fontSize: 10.5, color: 'var(--status-warning)' }}>{sr.modifiedCount} modified</div>}
                      </div>
                      <div onClick={(e) => e.stopPropagation()}>
                        <SeriesActionsMenu series={sr} onEdit={editSeries} onCancel={cancelSeries} onRestore={restoreSeries} />
                      </div>
                    </div>
                    {expanded &&
                <div style={{ padding: '0 16px 14px 58px', display: 'flex', flexDirection: 'column', gap: 2 }}>
                        {sr.occurrences.map((occ) =>
                  <div key={occ.id} onClick={() => setDetailEv(occ)} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 10px', borderRadius: 'var(--radius-md)', cursor: 'pointer', flexWrap: 'wrap' }}
                  onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'} onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
                            <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: 'var(--fg-secondary)', width: 150, flexShrink: 0 }}>{fmtDateShort(occ.start)} · {calFmtTime(occ.start)}</span>
                            <Badge status={occ.status} label={occ.status.charAt(0).toUpperCase() + occ.status.slice(1)} />
                            {occ.seriesException && <span style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--status-warning)', background: 'var(--status-warning-subtle)', borderRadius: 9999, padding: '2px 8px' }}>Modified</span>}
                            <div style={{ flex: 1 }} />
                            <IconBtn icon="edit-2" size={26} title="Edit this occurrence" onClick={(e) => {e.stopPropagation();beginEdit(occ);}} />
                          </div>
                  )}
                      </div>
                }
                  </div>);

          })}
            </div>
        }
          {seriesFiltered.length > 0 &&
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 2px' }}>
              <span style={{ fontSize: 12, color: 'var(--fg-tertiary)' }}>
                {(seriesPageClamped - 1) * PAGE_SIZE + 1}–{Math.min(seriesPageClamped * PAGE_SIZE, seriesFiltered.length)} of {seriesFiltered.length} series
              </span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={seriesPageClamped === 1} style={{ width: 28, height: 28, borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)', background: 'var(--bg-surface)', cursor: seriesPageClamped === 1 ? 'not-allowed' : 'pointer', opacity: seriesPageClamped === 1 ? 0.5 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--fg-secondary)' }}><Icon name="chevron-left" size={13} /></button>
                <button onClick={() => setPage((p) => Math.min(seriesTotalPages, p + 1))} disabled={seriesPageClamped === seriesTotalPages} style={{ width: 28, height: 28, borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)', background: 'var(--bg-surface)', cursor: seriesPageClamped === seriesTotalPages ? 'not-allowed' : 'pointer', opacity: seriesPageClamped === seriesTotalPages ? 0.5 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--fg-secondary)' }}><Icon name="chevron-right" size={13} /></button>
              </div>
            </div>
        }
        </div>
      }

      <FilterDrawer open={filtersOpen} onClose={() => setFiltersOpen(false)} title="Filter appointments"
      sections={filterSections} value={filters} onApply={setFilters}
      previewCount={previewFilterCount} resultNoun="appointments" />

      {detailEv && <AppointmentDetailDrawer ev={detailEv} onClose={() => setDetailEv(null)} onEdit={(ev) => {setDetailEv(null);beginEdit(ev);}} />}
      {editEv && <AppointmentDrawer editEvent={editEv} editScope={editScope} events={events} onClose={() => {setEditEv(null);setEditScope(null);}} onSave={saveAppt} />}
      {apptDraft && <AppointmentDrawer prefill={apptDraft} events={events} onClose={() => setApptDraft(null)} onCreate={commitAppt} />}
      {scopeDialog && <RecurrenceScopeDialog open={true} actionLabel={scopeDialog.label} onChoose={scopeDialog.onChoose} onCancel={() => setScopeDialog(null)} />}
    </div>);

};

Object.assign(window, { AppointmentsScreen });