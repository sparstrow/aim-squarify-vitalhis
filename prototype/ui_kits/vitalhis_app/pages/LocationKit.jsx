// pages/LocationKit.jsx — shared building blocks for the Locations feature
// Exports: ROOM_TYPES, ROOM_TYPE_LIST, ROOM_STATUS, ROOM_PRESETS, locStore,
//          Field, TextInput, NumberInput, Select, SectionLabel, Segmented, Chip, IconBtn,
//          snap, clamp, uid, deepClone, roomMetrics

// ── Room taxonomy ───────────────────────────────────────────────────────────
const ROOM_TYPES = {
  consultation: { label: 'Consultation', color: 'var(--ds-blue-700)',   fill: 'var(--ds-blue-100)',   icon: 'message-square' },
  exam:         { label: 'Exam',         color: 'var(--ds-teal-700)',   fill: 'var(--ds-teal-100)',   icon: 'activity' },
  treatment:    { label: 'Treatment',    color: 'var(--ds-purple-700)', fill: 'var(--ds-purple-100)', icon: 'heart' },
  office:       { label: 'Office',       color: 'var(--ds-amber-900)',  fill: 'var(--ds-amber-100)',  icon: 'briefcase' },
  waiting:      { label: 'Waiting',      color: 'var(--ds-green-700)',  fill: 'var(--ds-green-100)',  icon: 'users' },
  lab:          { label: 'Lab',          color: 'var(--ds-pink-700)',   fill: 'var(--ds-pink-100)',   icon: 'thermometer' },
  reception:    { label: 'Reception',    color: 'var(--neutral-600)',   fill: 'var(--neutral-100)',   icon: 'bell' },
  storage:      { label: 'Storage',      color: 'var(--neutral-500)',   fill: 'var(--neutral-100)',   icon: 'archive' },
  restroom:     { label: 'Restroom',     color: 'var(--neutral-500)',   fill: 'var(--neutral-100)',   icon: 'droplet' },
};
const ROOM_TYPE_LIST = Object.keys(ROOM_TYPES);

// status → reuse shared Badge statuses
const ROOM_STATUS = {
  available:   { label: 'Available',   badge: 'active' },
  'in-use':    { label: 'In use',      badge: 'confirmed' },
  maintenance: { label: 'Maintenance', badge: 'pending' },
};

// palette presets the user drags onto the canvas (w,h in canvas units)
const ROOM_PRESETS = [
  { type: 'consultation', label: 'Consult', w: 192, h: 168 },
  { type: 'exam',         label: 'Exam',    w: 192, h: 144 },
  { type: 'treatment',    label: 'Treatment', w: 240, h: 192 },
  { type: 'office',       label: 'Office',  w: 168, h: 144 },
  { type: 'waiting',      label: 'Waiting', w: 216, h: 192 },
  { type: 'lab',          label: 'Lab',     w: 192, h: 144 },
  { type: 'reception',    label: 'Reception', w: 216, h: 120 },
  { type: 'storage',      label: 'Storage', w: 120, h: 120 },
];

// ── geometry helpers ─────────────────────────────────────────────────────────
const snap = (v, g = window.GRID || 24) => Math.round(v / g) * g;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const uid = (p = 'id') => p + '-' + Math.random().toString(36).slice(2, 8);
const deepClone = (o) => JSON.parse(JSON.stringify(o));

// rough sqft estimate: treat 24 canvas units ≈ 1.0 ft → area in ft²
const roomMetrics = (r) => {
  const ft = 24; // units per foot
  const wf = r.w / ft, hf = r.h / ft;
  return { wft: Math.round(wf), hft: Math.round(hf), area: Math.round(wf * hf) };
};

// ── persistent store (localStorage-backed clone of LOCATION_TREE) ────────────
const LOC_KEY = 'vitalhis_loc_tree_v2';
const locStore = {
  load() {
    try {
      const raw = localStorage.getItem(LOC_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        // Migration guard: a cache saved before the Hours & Holidays feature
        // predates the weekly-grid `hours`/`holidays` shape (branch.hours used to
        // be a display string) — fall through to a fresh tree instead of
        // silently reading every day as closed everywhere hours are checked.
        const stale = !Array.isArray(parsed) || parsed.some((b) => !Array.isArray(b.hours) || !Array.isArray(b.holidays));
        if (!stale) return parsed;
      }
    } catch (e) {}
    return deepClone(window.LOCATION_TREE || []);
  },
  save(tree) {
    try { localStorage.setItem(LOC_KEY, JSON.stringify(tree)); } catch (e) {}
  },
  reset() {
    try { localStorage.removeItem(LOC_KEY); } catch (e) {}
    return deepClone(window.LOCATION_TREE || []);
  },
};

// ── form primitives ──────────────────────────────────────────────────────────
const FIELD_INPUT = {
  width: '100%', border: '1px solid var(--input)', borderRadius: 'var(--radius-md)',
  padding: '8px 11px', fontSize: 13, fontFamily: 'var(--font-ui)', color: 'var(--fg)',
  background: 'var(--bg-surface)', outline: 'none', boxShadow: 'var(--shadow-xs)',
};

const Field = ({ label, required, hint, children, span = 2 }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, gridColumn: `span ${span}`, minWidth: 0 }}>
    {label && (
      <label style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg)' }}>
        {label}{required && <span style={{ color: 'var(--status-error)', marginLeft: 3 }}>*</span>}
      </label>
    )}
    {children}
    {hint && <span style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>{hint}</span>}
  </div>
);

const FIELD_FOCUS = { borderColor: 'var(--ring)', boxShadow: 'var(--shadow-focus)' };
const withFieldFocus = (props) => ({
  onFocus: (e) => { Object.assign(e.target.style, FIELD_FOCUS); props.onFocus && props.onFocus(e); },
  onBlur: (e) => { e.target.style.borderColor = 'var(--input)'; e.target.style.boxShadow = FIELD_INPUT.boxShadow; props.onBlur && props.onBlur(e); },
});
const TextInput = (props) => <input type="text" {...props} {...withFieldFocus(props)} style={{ ...FIELD_INPUT, ...props.style }} />;
const NumberInput = (props) => <input type="number" {...props} {...withFieldFocus(props)} style={{ ...FIELD_INPUT, ...props.style }} />;

// Inject dropdown animation once
(() => {
  if (document.getElementById('vhis-select-kf')) return;
  const s = document.createElement('style');
  s.id = 'vhis-select-kf';
  s.textContent = '@keyframes vhisSelectIn{from{opacity:0;transform:translateY(-4px) scale(.98)}to{opacity:1;transform:translateY(0) scale(1)}}';
  document.head.appendChild(s);
})();

// Hook: close panel on outside click / Escape
const useSelectOutside = (open, close) => {
  const ref = React.useRef(null);
  React.useEffect(() => {
    if (!open) return;
    // The option list is portalled to document.body (so it can escape scroll/
    // stacking contexts), which puts it outside `ref` in the DOM tree. Without
    // the closest() escape hatch below, this "outside click" listener fires on
    // mousedown for every option click too, closing (and unmounting) the portal
    // before the option's own onClick can run — so picks never actually apply.
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target) && !e.target.closest('[data-select-drop]')) close(); };
    const onEsc  = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onEsc);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onEsc); };
  }, [open, close]);
  return ref;
};

const Select = ({ value, onChange, options, placeholder = 'Select…' }) => {
  const [open, setOpen] = React.useState(false);
  const close = React.useCallback(() => setOpen(false), []);
  const ref = useSelectOutside(open, close);
  const triggerRef = React.useRef(null);
  const [dropPos, setDropPos] = React.useState({ top: 0, left: 0, width: 0 });
  const [active, setActive] = React.useState(0);
  React.useEffect(() => { if (open) setActive(0); }, [open]);

  // Normalise to { value, label }
  const items = (options || []).map((o) => typeof o === 'string' ? { value: o, label: o } : o);
  const sel = items.find((o) => String(o.value) === String(value));

  const pick = (item) => {
    // Emit a synthetic event so existing onChange={(e)=>e.target.value} handlers work unchanged
    onChange({ target: { value: item.value } });
    setOpen(false);
  };

  const onKey = (e) => {
    if (!open) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(true); } return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[active]) pick(items[active]); }
  };

  const trigBase = {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    width: '100%', height: 38, padding: '0 12px', cursor: 'pointer', textAlign: 'left',
    background: 'var(--bg-surface)', fontFamily: 'var(--font-ui)', fontSize: 14,
    border: `1px solid ${open ? 'var(--ring)' : 'var(--input)'}`,
    borderRadius: 'var(--radius-md)', outline: 'none',
    boxShadow: open ? 'var(--shadow-focus)' : 'var(--shadow-xs)',
    transition: 'border-color 140ms ease, box-shadow 140ms ease',
    color: sel ? 'var(--fg)' : 'var(--fg-tertiary)',
  };

  const handleOpen = () => {
    if (triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      setDropPos({ top: r.bottom + 6, left: r.left, width: r.width });
    }
    setOpen((o) => !o);
  };

  // Keep the portalled menu glued to the trigger while scrolling any ancestor
  // (drawer body, page, modal) — without this it was measured once on open and
  // stayed pinned at that viewport position as the trigger scrolled away from it.
  React.useEffect(() => {
    if (!open) return;
    const reposition = () => {
      if (!triggerRef.current) return;
      const r = triggerRef.current.getBoundingClientRect();
      setDropPos({ top: r.bottom + 6, left: r.left, width: r.width });
    };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => { window.removeEventListener('scroll', reposition, true); window.removeEventListener('resize', reposition); };
  }, [open]);

  return (
    <div ref={ref} style={{ position: 'relative' }} onKeyDown={onKey}>
      <button ref={triggerRef} style={trigBase} onClick={handleOpen} aria-haspopup="listbox" aria-expanded={open}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
          {sel ? sel.label : placeholder}
        </span>
        <span style={{ flexShrink: 0, color: 'var(--fg-tertiary)',
          transition: 'transform 180ms var(--ease-standard)', transform: open ? 'rotate(180deg)' : 'none' }}>
          <Icon name="chevron-down" size={16} />
        </span>
      </button>

      {open && ReactDOM.createPortal(
        <div role="listbox" data-select-drop style={{
          position: 'fixed', top: dropPos.top, left: dropPos.left, width: dropPos.width, zIndex: 9999,
          background: 'var(--bg-elevated)', border: '1px solid var(--border)',
          borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-lg)',
          padding: 4, maxHeight: 280, overflowY: 'auto',
          animation: 'vhisSelectIn 140ms var(--ease-standard)',
        }}>
          {items.map((item, i) => {
            const isSel = String(item.value) === String(value);
            return (
              <div key={item.value} role="option" aria-selected={isSel}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(item)}
                onMouseEnter={() => setActive(i)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8, height: 34, padding: '0 8px',
                  borderRadius: 'var(--radius-sm)', cursor: 'pointer', fontSize: 14,
                  background: i === active ? 'var(--accent)' : 'transparent',
                  color: 'var(--fg)', transition: 'background 100ms ease',
                }}>
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</span>
                <span style={{ flexShrink: 0, opacity: isSel ? 1 : 0, color: 'var(--primary)', transition: 'opacity 100ms' }}>
                  <Icon name="check" size={15} sw={2.5} />
                </span>
              </div>
            );
          })}
        </div>,
        document.body
      )}
    </div>
  );
};

// ── MultiSelect ───────────────────────────────────────────────────────────────
// Searchable checkbox dropdown for "one, several, or any" fields (waitlist
// services / preferred providers, etc). `values` is an array of ids; an EMPTY
// array means "any" — the explicit first row — so callers never need a separate
// flag. Search appears past `searchThreshold` options so the control still
// works with hundreds of services/providers (see CLAUDE.md § scalability).
const MultiSelect = ({ values, onChange, options, anyLabel = 'Any', noun = 'selected', placeholder, searchThreshold = 7, disabled }) => {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState('');
  const [active, setActive] = React.useState(0);
  const close = React.useCallback(() => setOpen(false), []);
  const ref = useSelectOutside(open, close);
  const triggerRef = React.useRef(null);
  const searchRef = React.useRef(null);
  const [dropPos, setDropPos] = React.useState({ top: 0, left: 0, width: 0 });
  const items = (options || []).map((o) => typeof o === 'string' ? { value: o, label: o } : o);
  const sel = Array.isArray(values) ? values : [];
  const selItems = sel.map((v) => items.find((o) => String(o.value) === String(v))).filter(Boolean);
  const showSearch = items.length > searchThreshold;
  const shown = q ? items.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())) : items;
  const rows = [{ value: '__any', label: anyLabel, any: true }, ...shown];

  const toggle = (item) => {
    if (item.any) { onChange([]); return; }
    const has = sel.some((v) => String(v) === String(item.value));
    onChange(has ? sel.filter((v) => String(v) !== String(item.value)) : [...sel, item.value]);
  };
  const summary = sel.length === 0 ? anyLabel
    : sel.length === 1 ? (selItems[0] ? selItems[0].label : `1 ${noun}`)
    : `${sel.length} ${noun}`;

  React.useEffect(() => { if (open) { setQ(''); setActive(0); requestAnimationFrame(() => searchRef.current && searchRef.current.focus()); } }, [open]);
  React.useEffect(() => {
    if (!open) return;
    const reposition = () => {
      if (!triggerRef.current) return;
      const r = triggerRef.current.getBoundingClientRect();
      setDropPos({ top: r.bottom + 6, left: r.left, width: r.width });
    };
    reposition();
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => { window.removeEventListener('scroll', reposition, true); window.removeEventListener('resize', reposition); };
  }, [open]);

  const onKey = (e) => {
    if (!open) { if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); } return; }
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); triggerRef.current && triggerRef.current.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(rows.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (rows[active]) toggle(rows[active]); }
  };

  const trigBase = {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    width: '100%', minHeight: 38, padding: '0 12px', textAlign: 'left',
    cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.55 : 1,
    background: 'var(--bg-surface)', fontFamily: 'var(--font-ui)', fontSize: 14,
    border: `1px solid ${open ? 'var(--ring)' : 'var(--input)'}`,
    borderRadius: 'var(--radius-md)', outline: 'none',
    boxShadow: open ? 'var(--shadow-focus)' : 'var(--shadow-xs)',
    transition: 'border-color var(--dur-fast) var(--ease-standard), box-shadow var(--dur-fast) var(--ease-standard)',
    color: sel.length ? 'var(--fg)' : 'var(--fg-tertiary)',
  };

  return (
    <div ref={ref} style={{ position: 'relative' }} onKeyDown={onKey}>
      <button ref={triggerRef} type="button" disabled={disabled} style={trigBase}
        onClick={() => !disabled && setOpen((o) => !o)}
        aria-haspopup="listbox" aria-expanded={open}
        title={sel.length > 1 ? selItems.map((o) => o.label).join(', ') : undefined}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{sel.length || !placeholder ? summary : placeholder}</span>
        <span style={{ flexShrink: 0, color: 'var(--fg-tertiary)', display: 'flex',
          transition: 'transform var(--dur-base) var(--ease-standard)', transform: open ? 'rotate(180deg)' : 'none' }}>
          <Icon name="chevron-down" size={16} />
        </span>
      </button>
      {sel.length > 1 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 7 }}>
          {selItems.map((o) => (
            <span key={o.value} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 6px 3px 9px',
              background: 'var(--muted)', border: '1px solid var(--border)', borderRadius: 9999, fontSize: 12, color: 'var(--fg-secondary)' }}>
              {o.label}
              <button type="button" aria-label={`Remove ${o.label}`} onClick={() => toggle(o)}
                style={{ display: 'flex', border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', color: 'var(--fg-tertiary)' }}>
                <Icon name="x" size={12} sw={2.5} />
              </button>
            </span>
          ))}
        </div>
      )}
      {open && ReactDOM.createPortal(
        <div role="listbox" aria-multiselectable="true" data-select-drop style={{
          position: 'fixed', top: dropPos.top, left: dropPos.left, width: dropPos.width, zIndex: 9999,
          background: 'var(--bg-elevated)', border: '1px solid var(--border)',
          borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-lg)',
          display: 'flex', flexDirection: 'column', maxHeight: 300, overflow: 'hidden',
          animation: 'vhisSelectIn var(--dur-fast) var(--ease-decelerate)',
        }}>
          {showSearch && (
            <div style={{ padding: 6, borderBottom: '1px solid var(--border)' }}>
              <input ref={searchRef} value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }} placeholder="Search…"
                style={{ ...FIELD_INPUT, height: 32, padding: '0 10px', fontSize: 13, boxShadow: 'none' }} />
            </div>
          )}
          <div style={{ padding: 4, overflowY: 'auto', flex: 1 }}>
            {rows.length === 1 && q
              ? <div style={{ padding: '10px 8px', fontSize: 13, color: 'var(--fg-tertiary)' }}>No matches for “{q}”</div>
              : rows.map((item, i) => {
                const checked = item.any ? sel.length === 0 : sel.some((v) => String(v) === String(item.value));
                return (
                  <div key={item.value} role="option" aria-selected={checked}
                    onMouseDown={(e) => e.preventDefault()} onClick={() => toggle(item)} onMouseEnter={() => setActive(i)}
                    style={{ display: 'flex', alignItems: 'center', gap: 9, minHeight: 34, padding: '0 8px',
                      borderRadius: 'var(--radius-sm)', cursor: 'pointer', fontSize: 14, color: 'var(--fg)',
                      borderBottom: item.any ? '1px solid var(--border)' : 'none', marginBottom: item.any ? 4 : 0, paddingBottom: item.any ? 6 : 0,
                      background: i === active ? 'var(--accent)' : 'transparent', transition: 'background var(--dur-instant) var(--ease-standard)' }}>
                    <input type="checkbox" readOnly checked={checked} tabIndex={-1}
                      style={{ accentColor: 'var(--primary)', width: 14, height: 14, flexShrink: 0, pointerEvents: 'none' }} />
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      fontStyle: item.any ? 'italic' : 'normal', color: item.any ? 'var(--fg-secondary)' : 'var(--fg)' }}>{item.label}</span>
                  </div>
                );
              })}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
            padding: '7px 10px', borderTop: '1px solid var(--border)', fontSize: 12, color: 'var(--fg-tertiary)' }}>
            <span>{sel.length ? `${sel.length} ${noun}` : anyLabel}</span>
            <span style={{ display: 'flex', gap: 10 }}>
              <button type="button" onClick={() => onChange(shown.map((o) => o.value))}
                style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 12, color: 'var(--primary)' }}>Select all</button>
              <button type="button" onClick={() => onChange([])}
                style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 12, color: 'var(--fg-secondary)' }}>Clear</button>
            </span>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

const SectionLabel = ({ icon, children }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 7, gridColumn: 'span 2', margin: '14px 0 -2px', paddingTop: 14, borderTop: '1px solid var(--border)' }}>
    {icon && <Icon name={icon} size={13} color="var(--fg-tertiary)" />}
    <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)' }}>{children}</span>
  </div>
);

const Segmented = ({ value, onChange, options, size = 'md', disabled }) => (
  <div style={{ display: 'inline-flex', gap: 2, background: 'var(--muted)', padding: 3, borderRadius: 'var(--radius-md)', opacity: disabled ? 0.55 : 1 }}>
    {options.map((o) => {
      const on = value === o.id;
      return (
        <button key={o.id} onClick={() => !disabled && onChange(o.id)} title={o.title || o.label} disabled={disabled} aria-disabled={disabled || undefined}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: size === 'sm' ? '5px 10px' : '6px 13px',
            borderRadius: 'var(--radius-sm)', border: 'none', cursor: disabled ? 'not-allowed' : 'pointer', fontFamily: 'var(--font-ui)',
            fontSize: size === 'sm' ? 12.5 : 13, fontWeight: 500,
            transition: 'background var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard)',
            background: on ? 'var(--primary)' : 'transparent',
            color: on ? 'var(--primary-fg)' : 'var(--fg-secondary)',
            boxShadow: on ? 'var(--shadow-xs)' : 'none' }}>
          {o.icon && <Icon name={o.icon} size={14} color={on ? 'var(--primary-fg)' : 'var(--fg-secondary)'} />}
          {o.label}
        </button>
      );
    })}
  </div>
);

// Dropdown view-switcher — replaces a wide multi-button Segmented control when there
// are 3+ mutually-exclusive view options (Split/Cards/Stack, Day/Week/Month/Agenda…).
// Trigger shows the active view; menu lists all options with a checkmark on the active one.
const ViewMenuItem = ({ option, active, onClick }) => {
  const [hov, hoverProps] = useHover();
  return (
    <button {...hoverProps} onClick={onClick} title={option.title} disabled={option.disabled} aria-disabled={option.disabled || undefined}
      style={{ display: 'flex', alignItems: 'center', gap: 9, width: '100%', textAlign: 'left', padding: '7px 10px', fontSize: 12.5,
        fontFamily: 'var(--font-ui)', cursor: option.disabled ? 'not-allowed' : 'pointer', border: 'none', borderRadius: 'var(--radius-md)',
        color: option.disabled ? 'var(--fg-tertiary)' : (active ? 'var(--fg)' : 'var(--fg-secondary)'), fontWeight: active ? 600 : 500,
        background: (hov && !option.disabled) ? 'var(--accent)' : 'transparent', opacity: option.disabled ? 0.55 : 1,
        transition: 'background var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard)' }}>
      {option.icon && <Icon name={option.icon} size={14} color={active ? 'var(--primary)' : 'var(--fg-tertiary)'} />}
      <span style={{ flex: 1 }}>{option.label || option.title}</span>
      {active && <Icon name="check" size={14} color="var(--primary)" />}
    </button>
  );
};
const ViewMenu = ({ value, onChange, options, label = 'View', size = 'md', align = 'left' }) => {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef(null);
  React.useEffect(() => {
    if (!open) return;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const active = options.find((o) => o.id === value) || options[0];
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button onClick={() => setOpen((o) => !o)} title={label}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 7, padding: size === 'sm' ? '5px 9px 5px 11px' : '6px 11px 6px 13px',
          borderRadius: 'var(--radius-md)', border: '1px solid var(--input)', background: open ? 'var(--accent)' : 'var(--bg-surface)',
          cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: size === 'sm' ? 12.5 : 13, fontWeight: 500, color: 'var(--fg)',
          transition: 'background var(--dur-fast) var(--ease-standard), box-shadow var(--dur-fast) var(--ease-standard)',
          boxShadow: open ? 'var(--shadow-xs)' : 'none' }}>
        {active && active.icon && <Icon name={active.icon} size={14} color="var(--fg-secondary)" />}
        {active ? (active.label || active.title) : label}
        <Icon name="chevron-down" size={13} color="var(--fg-tertiary)" style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .14s' }} />
      </button>
      {open && (
        <div style={{ position: 'absolute', top: 'calc(100% + 6px)', [align]: 0, zIndex: 70, minWidth: 176,
          background: 'var(--popover, var(--bg-surface))', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg, 10px)',
          boxShadow: '0 12px 32px -8px rgba(0,0,0,0.24)', padding: 6 }}>
          <div style={{ padding: '4px 10px 6px', fontSize: 10.5, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)' }}>{label}</div>
          {options.map((o) => (
            <ViewMenuItem key={o.id} option={o} active={o.id === value} onClick={() => { if (o.disabled) return; onChange(o.id); setOpen(false); }} />
          ))}
        </div>
      )}
    </div>
  );
};

const Chip = ({ active, onClick, children, icon }) => (
  <button onClick={onClick} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 11px',
    borderRadius: 9999, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 12.5, fontWeight: 500,
    border: `1px solid ${active ? 'var(--primary)' : 'var(--input)'}`,
    background: active ? 'var(--primary-subtle)' : 'var(--bg-surface)',
    color: active ? 'var(--primary)' : 'var(--fg-secondary)' }}>
    {(active && !icon) && <Icon name="check" size={12} />}
    {icon && <Icon name={icon} size={12} />}
    {children}
  </button>
);

// ── searchable multi-select role combobox ─────────────────────────────────────
// Scales to any number of defined roles without turning into a wall of toggle
// chips: selected roles render as removable pills inline with a type-to-filter
// input; the dropdown (portalled + position:fixed, same trick as ClientCombo)
// stays open across picks so multiple roles can be added in one go.
const RoleCombo = ({ roles, value, onChange, placeholder = 'Add a role…' }) => {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState('');
  const triggerRef = React.useRef(null);
  const [dropPos, setDropPos] = React.useState({ top: 0, left: 0, width: 260 });
  const selected = roles.filter(r => (value || []).includes(r.id));
  const matches = roles.filter(r => r.name.toLowerCase().includes(q.toLowerCase()));

  const measureAndOpen = () => {
    if (triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      setDropPos({ top: r.bottom + 5, left: r.left, width: Math.max(r.width, 220) });
    }
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const onDoc = (e) => { if (triggerRef.current && !triggerRef.current.contains(e.target) && !e.target.closest('[data-rolecombo-drop]')) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  // Re-measure on any ancestor scroll/resize so the menu tracks the trigger
  // instead of staying fixed at its open-time position (was floating away on scroll).
  React.useEffect(() => {
    if (!open) return;
    const reposition = () => {
      if (!triggerRef.current) return;
      const r = triggerRef.current.getBoundingClientRect();
      setDropPos({ top: r.bottom + 5, left: r.left, width: Math.max(r.width, 220) });
    };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => { window.removeEventListener('scroll', reposition, true); window.removeEventListener('resize', reposition); };
  }, [open]);

  React.useEffect(() => { if (!open) setQ(''); }, [open]);

  const toggle = (id) => onChange((value || []).includes(id) ? (value || []).filter(x => x !== id) : [...(value || []), id]);

  return (
    <div ref={triggerRef}>
      <div onClick={measureAndOpen} style={{ display:'flex', flexWrap:'wrap', alignItems:'center', gap:6, padding:'6px 9px', minHeight:38,
        border:`1px solid ${open ? 'var(--ring)' : 'var(--input)'}`, borderRadius:'var(--radius-md)', background:'var(--bg-surface)',
        boxShadow: open ? '0 0 0 3px var(--ring-subtle, rgba(2,135,197,.15))' : 'var(--shadow-xs)', cursor:'text' }}>
        {selected.map(r => (
          <span key={r.id} style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'3px 4px 3px 9px', borderRadius:9999,
            background:'var(--primary-subtle)', color:'var(--primary)', fontSize:12.5, fontWeight:500 }}>
            {r.name}
            <button onClick={(e) => { e.stopPropagation(); toggle(r.id); }} style={{ display:'flex', alignItems:'center', justifyContent:'center',
              width:16, height:16, borderRadius:'50%', border:'none', background:'transparent', color:'inherit', cursor:'pointer', padding:0 }}>
              <Icon name="x" size={12} />
            </button>
          </span>
        ))}
        <input autoFocus={open} value={q}
          onChange={(e) => { setQ(e.target.value); if (!open) measureAndOpen(); }}
          onFocus={() => { if (!open) measureAndOpen(); }}
          placeholder={selected.length ? '' : placeholder}
          style={{ flex:'1 1 90px', minWidth:70, border:'none', outline:'none', background:'transparent', fontFamily:'var(--font-ui)', fontSize:13, color:'var(--fg)', padding:'3px 2px' }} />
      </div>
      {open && ReactDOM.createPortal(
        <div data-rolecombo-drop style={{ position:'fixed', top:dropPos.top, left:dropPos.left, width:dropPos.width, zIndex:9999,
          maxHeight:260, overflowY:'auto', background:'var(--bg-elevated)', border:'1px solid var(--border)', borderRadius:'var(--radius-lg)',
          boxShadow:'var(--shadow-xl)', padding:5 }}>
          {matches.map(r => {
            const active = (value || []).includes(r.id);
            return (
              <button key={r.id} onMouseDown={(e) => { e.preventDefault(); toggle(r.id); }}
                style={{ width:'100%', display:'flex', alignItems:'center', gap:9, padding:'7px 9px', border:'none', borderRadius:'var(--radius-md)',
                  background: active ? 'var(--accent)' : 'transparent', cursor:'pointer', textAlign:'left' }}
                onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'}
                onMouseLeave={(e) => e.currentTarget.style.background = active ? 'var(--accent)' : 'transparent'}>
                <span style={{ width:16, height:16, borderRadius:4, border:`1px solid ${active ? 'var(--primary)' : 'var(--input)'}`,
                  background: active ? 'var(--primary)' : 'transparent', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
                  {active && <Icon name="check" size={11} color="var(--primary-fg)" />}
                </span>
                <span style={{ fontSize:13, fontWeight:500, color:'var(--fg)' }}>{r.name}</span>
              </button>
            );
          })}
          {matches.length === 0 && <div style={{ padding:'12px 10px', fontSize:12.5, color:'var(--fg-tertiary)', textAlign:'center' }}>No roles found</div>}
        </div>,
        document.body
      )}
    </div>
  );
};

const IconBtn = ({ icon, onClick, active, title, danger, size = 32 }) => (
  <button onClick={onClick} title={title} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    width: size, height: size, borderRadius: 'var(--radius-md)', cursor: 'pointer', flexShrink: 0,
    border: `1px solid ${active ? 'var(--primary)' : 'var(--border)'}`,
    background: active ? 'var(--primary-subtle)' : 'var(--bg-surface)',
    color: danger ? 'var(--status-error)' : active ? 'var(--primary)' : 'var(--fg-secondary)',
    transition: 'border-color 120ms' }}>
    <Icon name={icon} size={15} />
  </button>
);

// ── Operating hours & holidays ────────────────────────────────────────────────
// Weekly hours are 7 entries Mon→Sun, shape { on, start:'HH:MM', end:'HH:MM' } —
// the same shape STAFF_MEMBERS.availByLocation already uses. A branch's `hours`
// is the default; a building's `hoursOverride` (null = inherit) replaces it
// wholesale when set. Holidays are full-day closures on top of the weekly grid,
// stored on the branch (`holidays: [{id,name,date:'YYYY-MM-DD',recurring}]`) —
// `recurring:true` matches the same month+day every year, `false` is one date only.
const DOW_LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DEFAULT_HOURS = [
  { on: true, start: '08:00', end: '18:00' }, { on: true, start: '08:00', end: '18:00' },
  { on: true, start: '08:00', end: '18:00' }, { on: true, start: '08:00', end: '18:00' },
  { on: true, start: '08:00', end: '18:00' }, { on: false, start: '09:00', end: '17:00' },
  { on: false, start: '09:00', end: '17:00' },
];
// JS Date#getDay() is 0=Sun..6=Sat; our arrays are Mon-first (0=Mon..6=Sun).
const locDowIndex = (date) => (date.getDay() + 6) % 7;
const locISO = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const locFmtHM = (t) => {
  const [h, m] = (t || '00:00').split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM'; const hh = h % 12 || 12;
  return `${hh}:${String(m).padStart(2, '0')} ${ap}`;
};
const locFmtHolDate = (iso) => {
  const d = new Date(iso + 'T00:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};
// The weekly grid actually in effect for a given branch/building (building
// override wins wholesale over the branch default; pass building=null for the
// branch's own default, e.g. when editing the branch's Hours tab itself).
const locEffectiveHours = (branch, building) =>
  (building && building.hoursOverride) ? building.hoursOverride : (branch && branch.hours) || DEFAULT_HOURS;

const locHolidayOn = (branch, date) => {
  const iso = locISO(date), mmdd = iso.slice(5);
  return (branch && branch.holidays || []).find((h) => (h.recurring ? h.date.slice(5) === mmdd : h.date === iso)) || null;
};
// Resolves whether the clinic is open at `date` (a JS Date) for this branch/building,
// checking holidays first, then the effective weekly grid for that day of week.
const locIsOpen = (branch, building, date) => {
  const holiday = locHolidayOn(branch, date);
  if (holiday) return { open: false, reason: 'holiday', holiday };
  const day = locEffectiveHours(branch, building)[locDowIndex(date)];
  if (!day || !day.on) return { open: false, reason: 'closed' };
  return { open: true, start: day.start, end: day.end };
};
// Overall min-open/max-close across the week, in minutes-from-midnight — for sizing
// a calendar's hour gutter to a branch's real hours instead of a hardcoded constant.
const locHoursSpanMinutes = (hours) => {
  const onDays = (hours || []).filter((d) => d.on);
  if (!onDays.length) return { startMin: 8 * 60, endMin: 18 * 60 };
  const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  return { startMin: Math.min(...onDays.map((d) => toMin(d.start))), endMin: Math.max(...onDays.map((d) => toMin(d.end))) };
};
const locHoursRangeLabel = (hours) => {
  const onDays = (hours || []).filter((d) => d.on);
  if (!onDays.length) return 'Closed all week';
  const starts = onDays.map((d) => d.start).sort();
  const ends = onDays.map((d) => d.end).sort();
  return `${locFmtHM(starts[0])} – ${locFmtHM(ends[ends.length - 1])}`;
};

// ── Location access — Staff ↔ Location bridge ─────────────────────────────────
// grants shape: { mode: 'all' | 'custom', branches:[branchId], floors:[floorId], rooms:[roomId] }
// A staff member's `locationAccess` uses this shape (see StaffKit.jsx withAccessDefaults).
// Building isn't a selectable grain — only Location (branch) / Floor / Room, per product decision.
const locBranchFloorIds = (branch) => branch.buildings.flatMap((bd) => bd.floors.map((f) => f.id));
const locBranchRoomIds = (branch) => branch.buildings.flatMap((bd) => bd.floors.flatMap((fl) => fl.rooms.map((r) => r.id)));
const locFloorRoomIds = (floor) => floor.rooms.map((r) => r.id);
const locFindBranch = (tree, branchId) => tree.find((b) => b.id === branchId);
const locFindFloor = (tree, floorId) => {
  for (const br of tree) for (const bd of br.buildings) {
    const fl = bd.floors.find((f) => f.id === floorId);
    if (fl) return { branch: br, building: bd, floor: fl };
  }
  return null;
};

// Does `grants` cover this exact node? Pass whichever id(s) you have.
const locAccessHas = (grants, { branchId, floorId, roomId } = {}) => {
  if (!grants || grants.mode === 'all') return true;
  if (branchId && grants.branches.includes(branchId)) return true;
  if (floorId && grants.floors.includes(floorId)) return true;
  if (roomId && grants.rooms.includes(roomId)) return true;
  return false;
};
// "Has access to something within this branch/floor" — used for the Locations-page
// "staff with access" views, where a room-only grant should still count.
const locAccessAnyOnBranch = (grants, branch) => {
  if (!grants || grants.mode === 'all') return true;
  if (grants.branches.includes(branch.id)) return true;
  return branch.buildings.some((bd) => bd.floors.some((fl) => grants.floors.includes(fl.id) || fl.rooms.some((r) => grants.rooms.includes(r.id))));
};
const locAccessAnyOnFloor = (grants, branchId, floor) => {
  if (!grants || grants.mode === 'all') return true;
  if (grants.branches.includes(branchId)) return true;
  if (grants.floors.includes(floor.id)) return true;
  return floor.rooms.some((r) => grants.rooms.includes(r.id));
};

// Tri-state for checkbox rendering: 'full' | 'partial' | 'none'
const locAccessBranchState = (grants, tree, branchId) => {
  if (!grants || grants.mode === 'all' || grants.branches.includes(branchId)) return 'full';
  const branch = locFindBranch(tree, branchId);
  if (!branch) return 'none';
  const anyFloor = locBranchFloorIds(branch).some((id) => grants.floors.includes(id));
  const anyRoom = locBranchRoomIds(branch).some((id) => grants.rooms.includes(id));
  return (anyFloor || anyRoom) ? 'partial' : 'none';
};
const locAccessFloorState = (grants, tree, branchId, floorId) => {
  if (!grants || grants.mode === 'all' || grants.branches.includes(branchId) || grants.floors.includes(floorId)) return 'full';
  const found = locFindFloor(tree, floorId);
  const anyRoom = found && found.floor.rooms.some((r) => grants.rooms.includes(r.id));
  return anyRoom ? 'partial' : 'none';
};
const locAccessRoomState = (grants, tree, branchId, floorId, roomId) => {
  if (!grants || grants.mode === 'all' || grants.branches.includes(branchId) || grants.floors.includes(floorId) || grants.rooms.includes(roomId)) return 'full';
  return 'none';
};

// Toggles — each returns a NEW grants object. Unchecking a child of a fully-granted
// parent "splits" the parent grant down to siblings, same idiom as nested folder sharing.
const locToggleBranch = (grants, tree, branchId, on) => {
  const g = { mode: grants.mode, branches: [...grants.branches], floors: [...grants.floors], rooms: [...grants.rooms] };
  const branch = locFindBranch(tree, branchId);
  const floorIds = branch ? locBranchFloorIds(branch) : [];
  const roomIds = branch ? locBranchRoomIds(branch) : [];
  g.floors = g.floors.filter((id) => !floorIds.includes(id));
  g.rooms = g.rooms.filter((id) => !roomIds.includes(id));
  g.branches = on ? [...new Set([...g.branches, branchId])] : g.branches.filter((id) => id !== branchId);
  return g;
};
const locToggleFloor = (grants, tree, branchId, floorId, on) => {
  const g = { mode: grants.mode, branches: [...grants.branches], floors: [...grants.floors], rooms: [...grants.rooms] };
  const found = locFindFloor(tree, floorId);
  const roomIds = found ? locFloorRoomIds(found.floor) : [];
  if (on) {
    if (!g.branches.includes(branchId)) g.floors = [...new Set([...g.floors, floorId])];
    g.rooms = g.rooms.filter((id) => !roomIds.includes(id));
  } else if (g.floors.includes(floorId)) {
    g.floors = g.floors.filter((id) => id !== floorId);
  } else if (g.branches.includes(branchId)) {
    const branch = locFindBranch(tree, branchId);
    const siblingFloors = locBranchFloorIds(branch).filter((id) => id !== floorId);
    g.branches = g.branches.filter((id) => id !== branchId);
    g.floors = [...new Set([...g.floors, ...siblingFloors])];
    g.rooms = g.rooms.filter((id) => !roomIds.includes(id));
  }
  return g;
};
const locToggleRoom = (grants, tree, branchId, floorId, roomId, on) => {
  const g = { mode: grants.mode, branches: [...grants.branches], floors: [...grants.floors], rooms: [...grants.rooms] };
  if (on) {
    if (!g.branches.includes(branchId) && !g.floors.includes(floorId)) g.rooms = [...new Set([...g.rooms, roomId])];
  } else if (g.rooms.includes(roomId)) {
    g.rooms = g.rooms.filter((id) => id !== roomId);
  } else if (g.floors.includes(floorId)) {
    const found = locFindFloor(tree, floorId);
    const siblingRooms = locFloorRoomIds(found.floor).filter((id) => id !== roomId);
    g.floors = g.floors.filter((id) => id !== floorId);
    g.rooms = [...new Set([...g.rooms, ...siblingRooms])];
  } else if (g.branches.includes(branchId)) {
    const branch = locFindBranch(tree, branchId);
    const found = locFindFloor(tree, floorId);
    const siblingFloors = locBranchFloorIds(branch).filter((id) => id !== floorId);
    const siblingRooms = locFloorRoomIds(found.floor).filter((id) => id !== roomId);
    g.branches = g.branches.filter((id) => id !== branchId);
    g.floors = [...new Set([...g.floors, ...siblingFloors])];
    g.rooms = [...new Set([...g.rooms, ...siblingRooms])];
  }
  return g;
};

// Counts for the summary chips in the staff-profile tree header.
const locAccessSummary = (grants, tree) => {
  let branches = 0, floors = 0, rooms = 0, tb = 0, tf = 0, tr = 0;
  tree.forEach((br) => {
    tb++;
    const branchFull = grants.mode === 'all' || grants.branches.includes(br.id);
    if (branchFull) branches++;
    br.buildings.forEach((bd) => bd.floors.forEach((fl) => {
      tf++;
      const floorFull = branchFull || grants.floors.includes(fl.id);
      if (floorFull) floors++;
      fl.rooms.forEach((r) => {
        tr++;
        if (floorFull || grants.rooms.includes(r.id)) rooms++;
      });
    }));
  });
  return { branches, tb, floors, tf, rooms, tr };
};

Object.assign(window, {
  ROOM_TYPES, ROOM_TYPE_LIST, ROOM_STATUS, ROOM_PRESETS, RoleCombo,
  snap, clamp, uid, deepClone, roomMetrics, locStore,
  FIELD_INPUT, Field, TextInput, NumberInput, Select, MultiSelect, SectionLabel, Segmented, ViewMenu, Chip, IconBtn,
  locAccessHas, locAccessAnyOnBranch, locAccessAnyOnFloor,
  locAccessBranchState, locAccessFloorState, locAccessRoomState,
  locToggleBranch, locToggleFloor, locToggleRoom, locAccessSummary,
  DOW_LABELS, DEFAULT_HOURS, locDowIndex, locISO, locFmtHM, locFmtHolDate,
  locEffectiveHours, locHolidayOn, locIsOpen, locHoursSpanMinutes, locHoursRangeLabel,
});
