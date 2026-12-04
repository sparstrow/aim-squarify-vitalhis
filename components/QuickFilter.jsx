// QuickFilter — VitalHIS inline filter-chip builder (Linear/Notion style). Sits
// directly in a list toolbar: a "+ Filter" command palette adds a facet, which
// drops in as an editable chip — [field] [operator] [value(s)] [✕]. Each chip's
// operator (is / is any of / is not) and value set are editable in place via
// popovers. Scales to any number of facets and values (searchable value lists,
// palette search) without ever crowding the toolbar.
//
// Controlled: the host owns `value` (Record<key, string[]>) and `operators`
// (Record<key, 'is' | 'is not'>) and gets both back from every `onChange`. It
// consumes the SAME facet-section shape as FilterDrawer, so a page can offer
// both against one filter state.

const { useState, useEffect, useRef, useLayoutEffect } = React;

/* ── inline icon set (bundle has no icon dep) ─────────────────────────── */
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' };
const ICONS = {
  filter: <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />,
  plus: <><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>,
  x: <><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>,
  check: <polyline points="20 6 9 17 4 12" />,
  search: <><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>,
  'arrow-left': <><line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 19 5 12 12 5" /></>,
  tag: <><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>,
  user: <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>,
  clipboard: <><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><rect x="8" y="2" width="8" height="4" rx="1" ry="1" /></>,
  pin: <><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></>,
  circle: <circle cx="12" cy="12" r="9" />,
  clock: <><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15 14" /></>,
  calendar: <><rect x="3" y="4" width="18" height="18" rx="2" ry="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>,
};
const Ic = ({ name, size = 14, color = 'currentColor', style }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...P} stroke={color}
    style={{ display: 'inline-flex', flexShrink: 0, ...style }}>{ICONS[name] || ICONS.circle}</svg>
);

/* ── dismiss-on-outside / Escape ──────────────────────────────────────── */
const useOutside = (open, close) => {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open, close]);
  return ref;
};

/* ── animate a popover's height as its inner content swaps ────────────── */
const AnimateHeight = ({ children }) => {
  const inner = useRef(null);
  const [h, setH] = useState('auto');
  useLayoutEffect(() => {
    if (!inner.current) return;
    const ro = new ResizeObserver((e) => setH(e[0].contentRect.height));
    ro.observe(inner.current);
    return () => ro.disconnect();
  }, []);
  return <div style={{ height: h, overflow: 'hidden', transition: 'height var(--dur-fast, .16s) var(--ease-standard, cubic-bezier(.2,0,0,1))' }}><div ref={inner}>{children}</div></div>;
};

/* ── shared styles ────────────────────────────────────────────────────── */
const seg = { padding: '5px 9px', border: 'none', background: 'var(--muted)', color: 'var(--fg-secondary)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 12.5, whiteSpace: 'nowrap' };
const pop = { position: 'absolute', zIndex: 60, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-xl)', overflow: 'hidden' };
const row = { display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '7px 8px', border: 'none', background: 'transparent', borderRadius: 'var(--radius-sm)', cursor: 'pointer', fontSize: 12.5, color: 'var(--fg)', fontFamily: 'var(--font-ui)', transition: 'background var(--dur-instant, .1s) var(--ease-standard, ease)' };
const cbOn = { width: 15, height: 15, borderRadius: 4, background: 'var(--primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 };
const cbOff = { width: 15, height: 15, borderRadius: 4, border: '1.5px solid var(--border-strong)', flexShrink: 0 };
const hov = (on) => (e) => (e.currentTarget.style.background = on ? 'var(--bg-hover)' : 'transparent');
const labelOf = (def, v) => (def.options.find((o) => o.value === v) || {}).label || v;
const optOf = (def, v) => def.options.find((o) => o.value === v) || { value: v };

// ── per-option swatch — same treatment as FilterDrawer's, so a facet's
// checklist/chip never falls back to plain text when the field is shown with
// color/avatar elsewhere (Status column, Practitioner/Client cells).
const SWATCH_STATUS_DOT = { confirmed: 'var(--status-info)', active: 'var(--status-success)', completed: 'var(--status-success)', pending: 'var(--status-warning)', cancelled: 'var(--status-error)', draft: 'var(--status-neutral)', overdue: 'var(--status-error)', paid: 'var(--status-success)', sent: 'var(--status-info)' };
const SWATCH_AVATAR_PALETTE = [['#E3F4FC', '#0287c5'], ['#EDE9FE', '#7C3AED'], ['#EBF5EF', '#2E7D52'], ['#FEF3C7', '#B45309'], ['#FCE7F3', '#DB2777'], ['#FEE2E2', '#C0392B']];
function OptionSwatch({ swatch, name }) {
  if (!swatch) return null;
  if (swatch.kind === 'status') return <span style={{ width: 8, height: 8, borderRadius: '50%', background: SWATCH_STATUS_DOT[swatch.status] || 'var(--status-neutral)', flexShrink: 0 }} />;
  if (swatch.kind === 'dot') return <span style={{ width: 8, height: 8, borderRadius: swatch.shape === 'square' ? 3 : '50%', background: swatch.color || 'var(--fg-tertiary)', flexShrink: 0 }} />;
  if (swatch.kind === 'avatar') {
    const n = name || '';
    const initials = n.split(' ').filter((w) => !w.endsWith('.')).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
    const [bg, fg] = SWATCH_AVATAR_PALETTE[(n.charCodeAt(0) || 0) % SWATCH_AVATAR_PALETTE.length];
    return <span style={{ width: 16, height: 16, borderRadius: '50%', background: bg, color: fg, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 8, fontWeight: 700 }}>{initials}</span>;
  }
  return null;
}

/* ── a facet's value checklist (multi-select, searchable, animated) ───── */
function ValueList({ def, selected, onToggle, autoFocusSearch }) {
  const [q, setQ] = useState('');
  const searchable = def.searchable ?? def.options.length > 6;
  const chosen = selected.filter((v) => def.options.some((o) => o.value === v));
  const rest = def.options.filter((o) => !selected.includes(o.value) && (!q || (o.label || o.value).toLowerCase().includes(q.toLowerCase())));
  const Item = (o, on) => (
    <button key={o.value} onClick={() => onToggle(o.value)} style={row} onMouseEnter={hov(true)} onMouseLeave={hov(false)}>
      <span style={on ? cbOn : cbOff}>{on && <Ic name="check" size={11} color="var(--primary-fg)" />}</span>
      <OptionSwatch swatch={o.swatch} name={o.label || o.value} />
      <span style={{ flex: 1, textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{o.label || o.value}</span>
      {o.count != null && <span style={{ fontSize: 11, color: 'var(--fg-tertiary)' }}>{o.count}</span>}
    </button>
  );
  return (
    <AnimateHeight>
      {searchable && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '9px 11px', borderBottom: '1px solid var(--border)' }}>
          <Ic name="search" size={13} color="var(--fg-tertiary)" />
          <input autoFocus={autoFocusSearch} value={q} onChange={(e) => setQ(e.target.value)} placeholder={def.label}
            style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: 12.5, flex: 1, color: 'var(--fg)', fontFamily: 'var(--font-ui)' }} />
        </div>
      )}
      <div style={{ maxHeight: 260, overflowY: 'auto', padding: 5 }}>
        {chosen.map((v) => Item(def.options.find((o) => o.value === v) || { value: v }, true))}
        {chosen.length > 0 && rest.length > 0 && <div style={{ height: 1, background: 'var(--border)', margin: '5px 2px' }} />}
        {rest.map((o) => Item(o, false))}
        {chosen.length === 0 && rest.length === 0 && <div style={{ padding: '10px 8px', fontSize: 12, color: 'var(--fg-tertiary)' }}>No results found.</div>}
      </div>
    </AnimateHeight>
  );
}

/* ── operator dropdown ────────────────────────────────────────────────── */
function OperatorMenu({ negated, multi, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, () => setOpen(false));
  const positive = multi ? 'is any of' : 'is';
  const opts = [{ label: positive, neg: false }, { label: 'is not', neg: true }];
  return (
    <div ref={ref} style={{ position: 'relative', display: 'flex' }}>
      <button onClick={() => setOpen((o) => !o)} style={seg} onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--fg)')} onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--fg-secondary)')}>
        {negated ? 'is not' : positive}
      </button>
      {open && (
        <div style={{ ...pop, top: 'calc(100% + 5px)', left: 0, minWidth: 104, padding: 5 }}>
          {opts.map((o) => (
            <button key={o.label} onClick={() => { onChange(o.neg); setOpen(false); }} style={{ ...row, justifyContent: 'space-between' }} onMouseEnter={hov(true)} onMouseLeave={hov(false)}>
              {o.label}{o.neg === negated && <Ic name="check" size={13} color="var(--primary)" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── value combobox on a chip ─────────────────────────────────────────── */
function ValueCombo({ def, selected, onToggle }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, () => setOpen(false));
  const label = selected.length === 1 ? labelOf(def, selected[0]) : `${selected.length} selected`;
  const single = selected.length === 1 ? optOf(def, selected[0]) : null;
  return (
    <div ref={ref} style={{ position: 'relative', display: 'flex' }}>
      <button onClick={() => setOpen((o) => !o)} style={{ ...seg, display: 'flex', alignItems: 'center', gap: 7 }} onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--fg)')} onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--fg-secondary)')}>
        {selected.length > 1 && (
          <span style={{ display: 'flex', alignItems: 'center', marginRight: -2 }}>
            {selected.slice(0, 3).map((v, i) => { const o = optOf(def, v); return <span key={v} style={{ marginLeft: i === 0 ? 0 : -5, display: 'flex' }}><OptionSwatch swatch={o.swatch} name={o.label || o.value} /></span>; })}
          </span>
        )}
        {single && <OptionSwatch swatch={single.swatch} name={single.label || single.value} />}
        <span style={{ whiteSpace: 'nowrap' }}>{label}</span>
      </button>
      {open && (
        <div style={{ ...pop, top: 'calc(100% + 5px)', left: 0, width: (def.searchable ?? def.options.length > 6) ? 232 : 200 }}>
          <ValueList def={def} selected={selected} onToggle={onToggle} autoFocusSearch />
        </div>
      )}
    </div>
  );
}

/* ── one filter chip ──────────────────────────────────────────────────── */
function Chip({ def, icon, selected, negated, onSetOp, onToggleValue, onRemove }) {
  return (
    <div style={{ display: 'flex', alignItems: 'stretch', gap: 1, fontSize: 12.5 }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 9px', background: 'var(--muted)', borderRadius: '7px 0 0 7px', color: 'var(--fg)', fontWeight: 500, whiteSpace: 'nowrap' }}>
        <Ic name={icon || 'circle'} size={13} color="var(--fg-secondary)" />{def.label}
      </span>
      <OperatorMenu negated={negated} multi={selected.length > 1} onChange={onSetOp} />
      <ValueCombo def={def} selected={selected} onToggle={onToggleValue} />
      <button onClick={onRemove} title={`Remove ${def.label} filter`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 26, border: 'none', background: 'var(--muted)', borderRadius: '0 7px 7px 0', color: 'var(--fg-tertiary)', cursor: 'pointer', transition: 'color var(--dur-instant, .1s) var(--ease-standard, ease)' }}
        onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--fg)')} onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--fg-tertiary)')}>
        <Ic name="x" size={12} />
      </button>
    </div>
  );
}

/* ── "+ Filter" command palette (field list → value list) ─────────────── */
function AddFilter({ sections, groups, icons, collapsed, value, onToggleValue }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(null);
  const [q, setQ] = useState('');
  const inputRef = useRef(null);
  const ref = useOutside(open, () => close());
  const close = () => { setOpen(false); setTimeout(() => { setView(null); setQ(''); }, 160); };
  useEffect(() => { if (open) setTimeout(() => inputRef.current && inputRef.current.focus(), 20); }, [open, view]);

  const grouped = groups && groups.length ? groups : [sections.map((s) => s.key)];
  const defOf = (k) => sections.find((s) => s.key === k);
  const fieldMatch = (k) => { const d = defOf(k); return d && (!q || d.label.toLowerCase().includes(q.toLowerCase())); };
  const viewDef = view ? defOf(view) : null;
  const valueMatches = viewDef ? viewDef.options.filter((o) => !q || (o.label || o.value).toLowerCase().includes(q.toLowerCase())) : [];

  return (
    <div ref={ref} style={{ position: 'relative', display: 'flex' }}>
      <button onClick={() => (open ? close() : setOpen(true))} style={{ display: 'flex', alignItems: 'center', gap: 6, height: 30, padding: collapsed ? '0 8px' : '0 11px', border: '1px solid var(--border)', borderRadius: 7, background: 'var(--bg-surface)', color: 'var(--fg-secondary)', fontFamily: 'var(--font-ui)', fontSize: 12.5, fontWeight: 500, cursor: 'pointer', boxShadow: 'var(--shadow-xs)', transition: 'background var(--dur-instant, .1s) var(--ease-standard, ease)' }}
        onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-hover)')} onMouseLeave={(e) => (e.currentTarget.style.background = 'var(--bg-surface)')}>
        <Ic name="filter" size={13} color="var(--fg-tertiary)" />{!collapsed && 'Filter'}
      </button>
      {open && (
        <div style={{ ...pop, top: 'calc(100% + 6px)', left: 0, width: 236 }}>
          <AnimateHeight>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '9px 11px', borderBottom: '1px solid var(--border)' }}>
              {view && <button onClick={() => { setView(null); setQ(''); }} style={{ border: 'none', background: 'transparent', padding: 0, display: 'flex', cursor: 'pointer', color: 'var(--fg-tertiary)' }}><Ic name="arrow-left" size={14} /></button>}
              <Ic name="search" size={13} color="var(--fg-tertiary)" />
              <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder={view ? viewDef.label : 'Filter…'}
                style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: 12.5, flex: 1, color: 'var(--fg)', fontFamily: 'var(--font-ui)' }} />
            </div>
            <div style={{ maxHeight: 320, overflowY: 'auto', padding: 5 }}>
              {!view && grouped.map((g, gi) => {
                const items = g.filter(fieldMatch);
                if (!items.length) return null;
                const prevShown = grouped.slice(0, gi).some((pg) => pg.some(fieldMatch));
                return (
                  <React.Fragment key={gi}>
                    {gi > 0 && prevShown && <div style={{ height: 1, background: 'var(--border)', margin: '5px 2px' }} />}
                    {items.map((k) => (
                      <button key={k} onClick={() => { setView(k); setQ(''); }} style={row} onMouseEnter={hov(true)} onMouseLeave={hov(false)}>
                        <Ic name={(icons && icons[k]) || 'circle'} size={14} color="var(--fg-secondary)" />
                        <span style={{ flex: 1, textAlign: 'left' }}>{defOf(k).label}</span>
                      </button>
                    ))}
                  </React.Fragment>
                );
              })}
              {!view && !grouped.flat().some(fieldMatch) && <div style={{ padding: '10px 8px', fontSize: 12, color: 'var(--fg-tertiary)' }}>No results found.</div>}
              {view && valueMatches.map((o) => { const on = (value[view] || []).includes(o.value); return (
                <button key={o.value} onClick={() => onToggleValue(view, o.value)} style={row} onMouseEnter={hov(true)} onMouseLeave={hov(false)}>
                  <span style={on ? cbOn : cbOff}>{on && <Ic name="check" size={11} color="var(--primary-fg)" />}</span>
                  <OptionSwatch swatch={o.swatch} name={o.label || o.value} />
                  <span style={{ flex: 1, textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{o.label || o.value}</span>
                  {o.count != null && <span style={{ fontSize: 11, color: 'var(--fg-tertiary)' }}>{o.count}</span>}
                </button>
              ); })}
              {view && valueMatches.length === 0 && <div style={{ padding: '10px 8px', fontSize: 12, color: 'var(--fg-tertiary)' }}>No results found.</div>}
            </div>
          </AnimateHeight>
        </div>
      )}
    </div>
  );
}

export function QuickFilter({ sections, value, operators = {}, onChange, icons, groups, clearLabel = 'Clear' }) {
  const val = value || {};
  const empty = Object.fromEntries(sections.map((s) => [s.key, []]));
  const active = sections.filter((s) => (val[s.key] || []).length > 0);

  const emit = (nextVal, nextOps) => onChange(nextVal, nextOps || operators);
  const toggleValue = (key, v) => {
    const cur = val[key] || [];
    const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
    if (next.length === 0) { const ops = { ...operators }; delete ops[key]; emit({ ...val, [key]: [] }, ops); }
    else emit({ ...val, [key]: next });
  };
  const setOp = (key, negated) => emit(val, { ...operators, [key]: negated ? 'is not' : 'is' });
  const removeField = (key) => { const ops = { ...operators }; delete ops[key]; emit({ ...val, [key]: [] }, ops); };
  const clearAll = () => emit({ ...empty }, {});

  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      {active.map((def) => (
        <Chip key={def.key} def={def} icon={icons && icons[def.key]} selected={val[def.key]} negated={operators[def.key] === 'is not'}
          onSetOp={(neg) => setOp(def.key, neg)} onToggleValue={(v) => toggleValue(def.key, v)} onRemove={() => removeField(def.key)} />
      ))}
      {active.length > 0 && (
        <button onClick={clearAll} style={{ height: 30, padding: '0 11px', border: '1px solid var(--border)', borderRadius: 7, background: 'var(--bg-surface)', color: 'var(--fg-secondary)', fontSize: 12.5, fontWeight: 500, cursor: 'pointer', fontFamily: 'var(--font-ui)', transition: 'background var(--dur-instant, .1s) var(--ease-standard, ease)' }}
          onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-hover)')} onMouseLeave={(e) => (e.currentTarget.style.background = 'var(--bg-surface)')}>{clearLabel}</button>
      )}
      <AddFilter sections={sections} groups={groups} icons={icons} collapsed={active.length > 0} value={val} onToggleValue={toggleValue} />
    </div>
  );
}
