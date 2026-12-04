// pages/AuditLog.jsx — centralized Audit Log (HIPAA audit-controls viewer).
// Every PHI/config access or change across the app writes here via
// window.logAudit(...) (AuditLogKit.jsx owns the store + seed history).
// Action-type tabs (All/Created/Changed/Deleted/Viewed/Security) + a
// resource-type/user filter drawer, column picker, saved views, retention
// setting and CSV export — same toolbar vocabulary as Appointments.jsx.
// Globals in: Icon, Button, PageHeader, SearchBar, Tabs, Badge, useSort,
//   applySort, SortTH, useHover (shared.jsx) · FilterDrawer, DateRangePicker
//   (design system bundle) · AUDIT_* / useAuditLog / auditToCSV (AuditLogKit.jsx)

const { FilterDrawer: AuditFilterDrawer, DateRangePicker: AuditDateRangePicker } = window.VitalHISDesignSystem_865c6e;

const AUDIT_PAGE_SIZE = 50;
const AUDIT_ALL_COLUMNS = [
  { key: 'ts',           label: 'Timestamp',      width: '172px', locked: true },
  { key: 'actor',        label: 'User',           width: '150px' },
  { key: 'action',       label: 'Action',         width: '110px' },
  { key: 'resourceType', label: 'Resource type',  width: '128px' },
  { key: 'resource',     label: 'Resource',       width: '170px' },
  { key: 'page',         label: 'Page',           width: '190px' },
  { key: 'summary',      label: 'Summary',        width: 'minmax(220px,1fr)' },
];
const AUDIT_DEFAULT_COLUMNS = AUDIT_ALL_COLUMNS.filter((c) => !c.locked).map((c) => c.key);
const auditVisibleColumnDefs = (cols) => AUDIT_ALL_COLUMNS.filter((c) => c.locked || cols.includes(c.key));
const AUDIT_TABLE_COLS = (cols) => `20px ${auditVisibleColumnDefs(cols).map((c) => c.width).join(' ')}`;
const AUDIT_TABLE_MIN_W = (cols) => {
  const numeric = auditVisibleColumnDefs(cols).filter((c) => !c.locked).reduce((s, c) => s + (parseInt(c.width, 10) || 220), 0);
  return 20 + 172 + numeric + (auditVisibleColumnDefs(cols).length + 1) * 10;
};

const AUDIT_TAB_ITEMS = [
  { id: 'all', label: 'All' },
  { id: 'created', label: 'Created' },
  { id: 'changed', label: 'Changed' },
  { id: 'deleted', label: 'Deleted' },
  { id: 'viewed', label: 'Viewed' },
  { id: 'exported', label: 'Exported' },
  { id: 'security', label: 'Security' },
];

const AUDIT_SORT_ACCESSORS = {
  ts: (e) => new Date(e.ts).getTime(),
  actor: (e) => e.actor.name,
  action: (e) => e.action,
  resourceType: (e) => e.resourceType,
  resource: (e) => e.resource,
  page: (e) => e.page,
  summary: (e) => e.summary,
};

const AUDIT_SAVED_VIEWS_KEY = 'vitalhis_audit_saved_views';
const auditLoadSavedViews = () => { try { return JSON.parse(localStorage.getItem(AUDIT_SAVED_VIEWS_KEY)) || []; } catch (e) { return []; } };

const AuditActionChip = ({ action }) => {
  const m = AUDIT_ACTION_META[action] || { label: action, icon: 'circle', color: 'var(--fg-tertiary)' };
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: m.color }}>
      <Icon name={m.icon} size={12} color={m.color} />{m.label}
    </span>
  );
};

// ── column visibility picker (same shape as Appointments' ColumnsButton) ─────
const AuditColumnsButton = ({ columns, onChange }) => {
  const [open, setOpen] = React.useState(false);
  const toggle = (key) => onChange(columns.includes(key) ? columns.filter((k) => k !== key) : [...columns, key]);
  return (
    <div style={{ position: 'relative' }}>
      <Button variant="secondary" size="sm" icon="columns" onClick={() => setOpen((o) => !o)}>Columns</Button>
      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
          <div className="sx-modal-in" style={{ position: 'absolute', top: 38, left: 0, zIndex: 41, width: 220, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', padding: '0 4px 8px' }}>Show columns</div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {AUDIT_ALL_COLUMNS.map((c) => (
                <label key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 4px', borderRadius: 'var(--radius-md)', cursor: c.locked ? 'default' : 'pointer' }}>
                  <input type="checkbox" checked={c.locked || columns.includes(c.key)} disabled={c.locked} onChange={() => toggle(c.key)} style={{ accentColor: 'var(--primary)', width: 14 }} />
                  <span style={{ fontSize: 12.5, color: c.locked ? 'var(--fg-tertiary)' : 'var(--fg)' }}>{c.label}</span>
                  {c.locked && <span style={{ fontSize: 10.5, color: 'var(--fg-tertiary)', marginLeft: 'auto' }}>Always shown</span>}
                </label>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

// ── saved views: search + filters + date range + columns + tab, named ───────
const AuditViewsButton = ({ views, activeId, onApply, onDelete, onSetDefault, onSaveCurrent }) => {
  const [open, setOpen] = React.useState(false);
  const [drafting, setDrafting] = React.useState(false);
  const [name, setName] = React.useState('');
  const submit = () => { const n = name.trim(); if (!n) return; onSaveCurrent(n); setName(''); setDrafting(false); };
  return (
    <div style={{ position: 'relative' }}>
      <Button variant="secondary" size="sm" icon="bookmark" onClick={() => setOpen((o) => !o)}>Views</Button>
      {open && (
        <>
          <div onClick={() => { setOpen(false); setDrafting(false); }} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
          <div className="sx-modal-in" style={{ position: 'absolute', top: 38, left: 0, zIndex: 41, width: 280, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', padding: '0 4px 8px' }}>Saved views</div>
            {views.length === 0 && !drafting && (
              <div style={{ padding: '10px 6px 14px', fontSize: 12.5, color: 'var(--fg-tertiary)' }}>Save your search, filters and columns for quick access later.</div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 1, maxHeight: 240, overflowY: 'auto' }}>
              {views.map((v) => (
                <div key={v.id} style={{ display: 'flex', alignItems: 'center', borderRadius: 'var(--radius-md)', background: v.id === activeId ? 'var(--primary-subtle)' : 'transparent' }}>
                  <button onClick={() => { onApply(v); setOpen(false); }} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 9, padding: '7px 4px 7px 8px', border: 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left' }}>
                    <Icon name="bookmark" size={14} color={v.id === activeId ? 'var(--primary)' : 'var(--fg-tertiary)'} />
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, color: v.id === activeId ? 'var(--primary)' : 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {v.name}
                        {v.isDefault && <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 700, color: 'var(--primary)', background: 'var(--primary-subtle)', padding: '1px 6px', borderRadius: 9999, textTransform: 'uppercase', letterSpacing: '.04em' }}>Default</span>}
                      </span>
                    </span>
                  </button>
                  <button onClick={() => onSetDefault(v.id)} title={v.isDefault ? 'Unset default view' : 'Set as default'} style={{ flexShrink: 0, width: 26, height: 26, display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'transparent', color: v.isDefault ? 'var(--primary)' : 'var(--fg-tertiary)', cursor: 'pointer', borderRadius: 'var(--radius-sm)' }}>
                    <Icon name="star" size={13} />
                  </button>
                  <button onClick={() => onDelete(v.id)} title="Delete view" style={{ flexShrink: 0, width: 26, height: 26, marginRight: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'transparent', color: 'var(--fg-tertiary)', cursor: 'pointer', borderRadius: 'var(--radius-sm)' }}>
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
                <button onClick={() => setDrafting(true)} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 8px', border: 'none', background: 'transparent', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 12.5, fontWeight: 600, color: 'var(--primary)' }}>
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

// ── retention setting — HIPAA generally expects several years of retained log
// history, exportable on request for an audit ────────────────────────────────
const AUDIT_RETENTION_OPTIONS = ['1 year', '3 years', '7 years', '10 years', 'Indefinite'];
const AuditRetentionButton = ({ period, onChange }) => {
  const [open, setOpen] = React.useState(false);
  return (
    <div style={{ position: 'relative' }}>
      <Button variant="secondary" size="sm" icon="archive" onClick={() => setOpen((o) => !o)}>Retention: {period}</Button>
      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
          <div className="sx-modal-in" style={{ position: 'absolute', top: 38, right: 0, zIndex: 41, width: 190, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', padding: '4px 6px 8px' }}>Keep logs for</div>
            {AUDIT_RETENTION_OPTIONS.map((p) => (
              <button key={p} onClick={() => { onChange(p); setOpen(false); }} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 8px', border: 'none', background: p === period ? 'var(--primary-subtle)' : 'transparent', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 12.5, fontWeight: p === period ? 600 : 400, color: p === period ? 'var(--primary)' : 'var(--fg)' }}>
                {p === period && <Icon name="check" size={13} color="var(--primary)" />}<span style={{ marginLeft: p === period ? 0 : 21 }}>{p}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

// ── expanded row: full page path + before/after diff ────────────────────────
const AuditDetailPanel = ({ e }) => (
  <div style={{ padding: '4px 16px 16px 46px', background: 'var(--bg-subtle)', borderBottom: '1px solid var(--border)' }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 22px', fontSize: 12, color: 'var(--fg-tertiary)', marginBottom: e.diff ? 10 : 0 }}>
      <span><strong style={{ color: 'var(--fg-secondary)', fontWeight: 600 }}>User role:</strong> {e.actor.role}</span>
      <span><strong style={{ color: 'var(--fg-secondary)', fontWeight: 600 }}>Full path:</strong> {e.page}</span>
    </div>
    {e.diff ? (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 1, background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', overflow: 'hidden' }}>
        <div style={{ display: 'grid', gridTemplateColumns: '160px 1fr 1fr', gap: 10, padding: '6px 12px', background: 'var(--muted)', fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--fg-tertiary)' }}>
          <span>Field</span><span>Before</span><span>After</span>
        </div>
        {e.diff.map((c, i) => (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: '160px 1fr 1fr', gap: 10, padding: '8px 12px', borderTop: '1px solid var(--border)', fontSize: 12.5 }}>
            <span style={{ fontWeight: 600, color: 'var(--fg)' }}>{c.field}</span>
            <span style={{ color: 'var(--status-error)' }}>{c.before}</span>
            <span style={{ color: 'var(--status-success)' }}>{c.after}</span>
          </div>
        ))}
      </div>
    ) : (
      <div style={{ fontSize: 12, color: 'var(--fg-tertiary)' }}>No field-level changes recorded for this entry.</div>
    )}
  </div>
);

const AuditLogScreen = ({ role }) => {
  const allEntries = useAuditLog();
  const dv = React.useRef(auditLoadSavedViews().find((v) => v.isDefault) || null).current;
  const [tab, setTab] = React.useState(() => (dv && dv.tab) || 'all');
  const [search, setSearch] = React.useState(() => (dv ? dv.search : '') || '');
  const [filters, setFilters] = React.useState(() => (dv ? dv.filters : null) || { resourceType: [], actor: [] });
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [dateRange, setDateRange] = React.useState(() => (dv ? dv.dateRange : null) || { from: '', to: '' });
  const [columns, setColumns] = React.useState(() => (dv ? dv.columns : null) || AUDIT_DEFAULT_COLUMNS);
  const [savedViews, setSavedViews] = React.useState(auditLoadSavedViews);
  const [activeViewId, setActiveViewId] = React.useState(() => (dv ? dv.id : null));
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(AUDIT_PAGE_SIZE);
  const [sort, onSort] = useSort('ts', 'desc');
  const [expanded, setExpanded] = React.useState(() => new Set());
  const [retention, setRetention] = React.useState(() => auditRetentionStore.load().period);

  React.useEffect(() => { setPage(1); }, [tab]);
  React.useEffect(() => { localStorage.setItem(AUDIT_SAVED_VIEWS_KEY, JSON.stringify(savedViews)); }, [savedViews]);

  const updateSearch = (v) => { setSearch(v); setActiveViewId(null); };
  const updateFilters = (next) => { setFilters(next); setActiveViewId(null); };
  const updateDateRange = (next) => { setDateRange(next); setActiveViewId(null); };
  const updateColumns = (next) => { setColumns(next); setActiveViewId(null); };
  const changeRetention = (p) => { setRetention(p); auditRetentionStore.save({ period: p }); };

  const applySavedView = (v) => {
    setSearch(v.search || ''); setFilters(v.filters || { resourceType: [], actor: [] });
    setDateRange(v.dateRange || { from: '', to: '' }); setColumns(v.columns || AUDIT_DEFAULT_COLUMNS);
    if (v.tab) setTab(v.tab);
    setActiveViewId(v.id);
  };
  const saveCurrentView = (name) => {
    const v = { id: 'aav' + Date.now(), name, search, filters, dateRange, columns, tab, isDefault: false };
    setSavedViews((prev) => [...prev, v]); setActiveViewId(v.id);
  };
  const deleteSavedView = (id) => { setSavedViews((prev) => prev.filter((v) => v.id !== id)); setActiveViewId((c) => (c === id ? null : c)); };
  const setDefaultView = (id) => setSavedViews((prev) => prev.map((v) => ({ ...v, isDefault: v.id === id ? !v.isDefault : false })));

  const tabScoped = React.useMemo(() => tab === 'all' ? allEntries : allEntries.filter((e) => e.action === tab), [allEntries, tab]);
  const tabCounts = React.useMemo(() => ({
    all: allEntries.length,
    created: allEntries.filter((e) => e.action === 'created').length,
    changed: allEntries.filter((e) => e.action === 'changed').length,
    deleted: allEntries.filter((e) => e.action === 'deleted').length,
    viewed: allEntries.filter((e) => e.action === 'viewed').length,
    exported: allEntries.filter((e) => e.action === 'exported').length,
    security: allEntries.filter((e) => e.action === 'security').length,
  }), [allEntries]);

  const matchesSearch = (e) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [e.actor.name, e.resource, e.resourceType, e.summary, e.page].filter(Boolean).some((s) => s.toLowerCase().includes(q));
  };
  const matchesFacets = (e, f) => {
    if (f.resourceType.length && !f.resourceType.includes(e.resourceType)) return false;
    if (f.actor.length && !f.actor.includes(e.actor.name)) return false;
    return true;
  };
  const matchesRange = (e) => {
    const t = new Date(e.ts).getTime();
    if (dateRange.from && t < new Date(dateRange.from + 'T00:00:00').getTime()) return false;
    if (dateRange.to && t > new Date(dateRange.to + 'T23:59:59').getTime()) return false;
    return true;
  };

  const searchScoped = React.useMemo(() => tabScoped.filter(matchesSearch), [tabScoped, search]);
  const countBy = (key) => { const m = {}; searchScoped.forEach((e) => { const v = key(e); m[v] = (m[v] || 0) + 1; }); return m; };
  const resourceTypeCounts = React.useMemo(() => countBy((e) => e.resourceType), [searchScoped]);
  const actorCounts = React.useMemo(() => countBy((e) => e.actor.name), [searchScoped]);
  const actorOptions = React.useMemo(() => Array.from(new Set(searchScoped.map((e) => e.actor.name))).sort(), [searchScoped]);

  const filterSections = React.useMemo(() => [
    { key: 'resourceType', label: 'Resource type', options: AUDIT_RESOURCE_TYPES.map((r) => ({ value: r, label: r, count: resourceTypeCounts[r] || 0 })) },
    { key: 'actor', label: 'User', options: actorOptions.map((a) => ({ value: a, label: a, count: actorCounts[a] || 0 })) },
  ], [resourceTypeCounts, actorOptions, actorCounts]);
  const previewFilterCount = (draft) => searchScoped.filter((e) => matchesFacets(e, draft) && matchesRange(e)).length;

  const filtered = React.useMemo(() => {
    const rows = tabScoped.filter((e) => matchesSearch(e) && matchesFacets(e, filters) && matchesRange(e));
    return sort ? applySort(rows, sort, AUDIT_SORT_ACCESSORS) : rows;
  }, [tabScoped, search, filters, dateRange, sort]);

  const activeFilterCount = filters.resourceType.length + filters.actor.length + (dateRange.from || dateRange.to ? 1 : 0);
  const visibleCols = React.useMemo(() => auditVisibleColumnDefs(columns), [columns]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageClamped = Math.min(page, totalPages);
  const pageRows = filtered.slice((pageClamped - 1) * pageSize, pageClamped * pageSize);

  const toggleExpand = (id) => setExpanded((prev) => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; });

  const exportCSV = () => {
    const csv = auditToCSV(filtered);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const renderCell = (colKey, e) => {
    switch (colKey) {
      case 'ts': { const d = new Date(e.ts); return <div style={{ fontSize: 12, color: 'var(--fg-secondary)', whiteSpace: 'nowrap' }}>{auditFmtDate(d)} <span style={{ color: 'var(--fg-tertiary)' }}>· {auditFmtTime(d)}</span></div>; }
      case 'actor': return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <Avatar name={e.actor.name} size={24} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.actor.name}</div>
            <div style={{ fontSize: 10.5, color: 'var(--fg-tertiary)' }}>{e.actor.role}</div>
          </div>
        </div>);
      case 'action': return <AuditActionChip action={e.action} />;
      case 'resourceType': return <span style={{ fontSize: 12, padding: '3px 9px', borderRadius: 9999, background: 'var(--muted)', color: 'var(--fg-secondary)', fontWeight: 500, whiteSpace: 'nowrap' }}>{e.resourceType}</span>;
      case 'resource': return <div style={{ fontSize: 12.5, color: 'var(--fg)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.resource}</div>;
      case 'page': return <div style={{ fontSize: 12, color: 'var(--fg-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.page}</div>;
      case 'summary': return <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.summary}</div>;
      default: return null;
    }
  };

  return (
    <div data-screen-label="Settings — Audit log" style={{ padding: '28px 28px 40px' }}>
      <PageHeader title="Audit log" subtitle="Every access and change to PHI and practice data, timestamped">
        <AuditRetentionButton period={retention} onChange={changeRetention} />
        <Button variant="secondary" icon="download" size="sm" onClick={exportCSV}>Export CSV</Button>
      </PageHeader>

      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: '11px 14px', marginBottom: 18, borderRadius: 'var(--radius-lg)', background: 'var(--primary-subtle)', border: '1px solid var(--border)' }}>
        <Icon name="shield" size={14} color="var(--primary)" style={{ marginTop: 1, flexShrink: 0 }} />
        <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)', lineHeight: 1.55 }}>
          <strong style={{ color: 'var(--fg)' }}>HIPAA audit controls (§164.312(b)).</strong> Every view, create, change and delete of a PHI or config record is recorded here with who, what, when and — for changes — the before/after values. Entries are kept for the retention period above and are read-only; they cannot be edited or deleted from the UI.
        </div>
      </div>

      <div style={{ marginBottom: 16 }}>
        <Tabs items={AUDIT_TAB_ITEMS.map((t) => ({ ...t, count: tabCounts[t.id] }))} active={tab} onChange={setTab} />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
        <SearchBar placeholder="Search user, resource, summary…" value={search} onChange={(e) => updateSearch(e.target.value)} style={{ width: 240 }} />
        <AuditDateRangePicker value={dateRange} onApply={updateDateRange} />
        <Button variant="secondary" size="sm" icon="sliders" onClick={() => setFiltersOpen(true)}>
          Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
        </Button>
        <AuditColumnsButton columns={columns} onChange={updateColumns} />
        <AuditViewsButton views={savedViews} activeId={activeViewId} onApply={applySavedView} onDelete={deleteSavedView} onSetDefault={setDefaultView} onSaveCurrent={saveCurrentView} />
        {Object.entries(filters).flatMap(([key, vals]) => vals.map((v) => (
          <span key={key + v} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 6px 5px 10px', fontSize: 12, borderRadius: 9999, background: 'var(--muted)', color: 'var(--fg-secondary)' }}>
            {v}
            <button onClick={() => updateFilters({ ...filters, [key]: filters[key].filter((x) => x !== v) })} title="Remove filter" style={{ display: 'flex', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--fg-tertiary)', padding: 0 }}>
              <Icon name="x" size={11} />
            </button>
          </span>
        )))}
      </div>

      {filtered.length === 0 ? (
        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', padding: '56px 24px', textAlign: 'center' }}>
          <Icon name="activity" size={30} color="var(--fg-tertiary)" style={{ marginBottom: 12, opacity: 0.4 }} />
          <div style={{ fontSize: 13.5, color: 'var(--fg-secondary)' }}>No log entries match these filters.</div>
        </div>
      ) : (
        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
          <div style={{ overflowX: 'auto' }}>
            <div style={{ display: 'grid', gridTemplateColumns: AUDIT_TABLE_COLS(columns), minWidth: AUDIT_TABLE_MIN_W(columns), gap: '0 10px', padding: '0 16px', height: 38, alignItems: 'center', borderBottom: '1px solid var(--border)' }}>
              <div></div>
              {visibleCols.map((c) => <SortTH key={c.key} label={c.label} sortKey={c.key} sort={sort} onSort={onSort} />)}
            </div>
            {pageRows.map((e, i) => {
              const isOpen = expanded.has(e.id);
              return (
                <div key={e.id} style={{ borderBottom: i < pageRows.length - 1 ? '1px solid var(--border)' : 'none' }}>
                  <div onClick={() => toggleExpand(e.id)} style={{ display: 'grid', gridTemplateColumns: AUDIT_TABLE_COLS(columns), minWidth: AUDIT_TABLE_MIN_W(columns), gap: '0 10px', padding: '0 16px', height: 54, alignItems: 'center', cursor: 'pointer' }}>
                    <Icon name={isOpen ? 'chevron-down' : 'chevron-right'} size={14} color="var(--fg-tertiary)" style={{ flexShrink: 0 }} />
                    {visibleCols.map((c) => <React.Fragment key={c.key}>{renderCell(c.key, e)}</React.Fragment>)}
                  </div>
                  {isOpen && <AuditDetailPanel e={e} />}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {filtered.length > 0 && (
        <Pagination page={pageClamped} pageSize={pageSize} total={filtered.length}
          onPageChange={setPage} onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
          itemLabel="entries" style={{ marginTop: 14 }} />
      )}

      <AuditFilterDrawer open={filtersOpen} onClose={() => setFiltersOpen(false)} title="Filter audit log"
        sections={filterSections} value={filters} onApply={updateFilters} previewCount={previewFilterCount} resultNoun="entries" />
    </div>
  );
};

Object.assign(window, { AuditLogScreen });
