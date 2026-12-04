// FilterDrawer — the VitalHIS standard filter panel for lists that can grow past
// a handful of facets/values (clients, staff, appointments…). One trigger opens a
// right-side panel where every facet is its own collapsible, independently-
// searchable section — so neither facet count nor values-per-facet ever crowd a
// toolbar. The host owns the trigger button + applied-chip row; this component
// is just the slide-over itself, driven by open / value / onApply.

const { useState, useEffect, useMemo, useRef } = React;

// ── shared drawer motion — matches the New Appointment side panel exactly ─────
// (backdrop fade + spring slide-in, reverse-eased slide-out on close). Any new
// right-side panel in the product should reuse this same rhythm.
const FilterDrawerMotion = () => (
  <style dangerouslySetInnerHTML={{ __html: `
    @keyframes fd-backdrop-in { from { opacity: 0; } to { opacity: 1; } }
    @keyframes fd-panel-in  { from { transform: translateX(28px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
    @keyframes fd-panel-out { from { transform: translateX(0); opacity: 1; } to { transform: translateX(36px); opacity: 0; } }
    @keyframes fd-facet-in  { from { opacity: 0; transform: translateY(9px); } to { opacity: 1; transform: translateY(0); } }
    .fd-backdrop { animation: fd-backdrop-in .2s ease both; }
    .fd-backdrop.is-closing { animation: fd-backdrop-in .22s ease reverse both; }
    .fd-panel { animation: fd-panel-in .34s cubic-bezier(.16,.84,.36,1) both; }
    .fd-panel.is-closing { animation: fd-panel-out .24s cubic-bezier(.4,0,.7,.3) both; }
    .fd-stagger > * { animation: fd-facet-in .4s cubic-bezier(.2,.7,.3,1) both; }
    @media (prefers-reduced-motion: reduce) { .fd-panel, .fd-backdrop, .fd-stagger > * { animation: none !important; } }
  ` }} />
);
const FD_CLOSE_MS = 240; // keep in sync with fd-panel-out duration above

const ChevronIcon = ({ up }) => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
    <polyline points={up ? '6 15 12 9 18 15' : '6 9 12 15 18 9'} />
  </svg>
);
const XIcon = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);
const SearchIcon = ({ size = 13 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
);

// ── per-option swatch — mirrors StatusBadge's dot colors / person avatars, so a
// facet's checklist never falls back to plain text when the field is shown with
// color/avatar elsewhere in the product (Status column, Practitioner/Client cells).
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

function FacetSection({ def, selected, onToggle, onSetAll }) {
  const [open, setOpen] = useState(def.defaultOpen === true);
  const [q, setQ] = useState('');
  const searchable = def.searchable ?? true;
  const filtered = searchable && q.trim()
    ? def.options.filter((o) => (o.label || o.value).toLowerCase().includes(q.trim().toLowerCase()))
    : def.options;

  const filteredValues = filtered.map((o) => o.value);
  const allFilteredSelected = filteredValues.length > 0 && filteredValues.every((v) => selected.includes(v));
  const someFilteredSelected = filteredValues.some((v) => selected.includes(v));
  const selectAllRef = useRef(null);
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someFilteredSelected && !allFilteredSelected;
  }, [someFilteredSelected, allFilteredSelected]);
  const handleSelectAll = () => {
    if (allFilteredSelected) {
      onSetAll(selected.filter((v) => !filteredValues.includes(v)));
    } else {
      onSetAll(Array.from(new Set([...selected, ...filteredValues])));
    }
  };

  return (
    <div style={{ borderBottom: '1px solid var(--border)', padding: '12px 2px' }}>
      <button onClick={() => setOpen((v) => !v)} style={{
        display: 'flex', width: '100%', alignItems: 'center', justifyContent: 'space-between',
        background: 'transparent', border: 'none', cursor: 'pointer', padding: '2px 4px', fontFamily: 'var(--font-ui)',
      }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg)' }}>{def.label}</span>
          {selected.length > 0 && (
            <span style={{ fontSize: 11, fontWeight: 600, padding: '1px 6px', borderRadius: 999, background: 'var(--primary-subtle)', color: 'var(--primary)' }}>
              {selected.length}
            </span>
          )}
        </span>
        <span style={{ color: 'var(--fg-tertiary)', display: 'flex' }}><ChevronIcon up={open} /></span>
      </button>
      {open && (
        <div style={{ marginTop: 8, padding: '0 4px' }}>
          {searchable && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 9px', margin: '0 2px 8px', border: '1px solid var(--input)',
              borderRadius: 'var(--radius-md)', background: 'var(--bg-base)' }}>
              <span style={{ color: 'var(--fg-tertiary)', display: 'flex' }}><SearchIcon /></span>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${def.label.toLowerCase()}…`}
                style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: 12.5, flex: 1, fontFamily: 'var(--font-ui)', color: 'var(--fg)' }} />
            </div>
          )}
          {filtered.length > 0 && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 6px', margin: '0 2px 4px', borderRadius: 'var(--radius-sm)', cursor: 'pointer', fontSize: 12.5, fontWeight: 600, color: 'var(--fg-secondary)', borderBottom: '1px solid var(--border)' }}>
              <input ref={selectAllRef} type="checkbox" checked={allFilteredSelected} onChange={handleSelectAll} style={{ margin: 0, accentColor: 'var(--primary)' }} />
              <span style={{ flex: 1 }}>Select all</span>
            </label>
          )}
          <div style={{ maxHeight: 220, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 1 }}>
            {filtered.length === 0 && <div style={{ fontSize: 12, color: 'var(--fg-tertiary)', padding: '8px 6px' }}>No matches.</div>}
            {filtered.map((o) => {
              const on = selected.includes(o.value);
              return (
                <label key={o.value} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 6px', borderRadius: 'var(--radius-sm)', cursor: 'pointer', fontSize: 12.5 }}>
                  <input type="checkbox" checked={on} onChange={() => onToggle(o.value)} style={{ margin: 0, accentColor: 'var(--primary)' }} />
                  <OptionSwatch swatch={o.swatch} name={o.label || o.value} />
                  <span style={{ flex: 1, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{o.label || o.value}</span>
                  {o.count != null && <span style={{ fontSize: 11, color: 'var(--fg-tertiary)' }}>{o.count}</span>}
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function FilterDrawer({ open, onClose, sections, value, onApply, title = 'Filters', width = 300, previewCount, resultNoun = 'results' }) {
  const [draft, setDraft] = useState(value || {});
  const wasOpen = useRef(false);

  // keep the panel mounted through its exit animation instead of vanishing the
  // instant `open` flips false — same closing-state pattern as the New
  // Appointment drawer's appt-panel/appt-backdrop.
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef(null);

  useEffect(() => {
    if (open) {
      clearTimeout(closeTimer.current);
      setMounted(true);
      setClosing(false);
    } else if (mounted) {
      setClosing(true);
      closeTimer.current = setTimeout(() => { setMounted(false); setClosing(false); }, FD_CLOSE_MS);
    }
    return () => clearTimeout(closeTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (open && !wasOpen.current) setDraft(value || {});
    wasOpen.current = open;
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const toggle = (key, v) => setDraft((s) => {
    const cur = s[key] || [];
    return { ...s, [key]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] };
  });
  const setAll = (key, vals) => setDraft((s) => ({ ...s, [key]: vals }));

  const emptyDraft = useMemo(() => Object.fromEntries(sections.map((s) => [s.key, []])), [sections]);
  const resetDraft = () => setDraft(emptyDraft);
  const count = previewCount ? previewCount(draft) : null;

  if (!mounted) return null;

  return (
    <>
      <FilterDrawerMotion />
      <div className={`fd-backdrop${closing ? ' is-closing' : ''}`} onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 300, background: 'rgba(15,23,42,.35)' }} />
      <div className={`fd-panel${closing ? ' is-closing' : ''}`} role="dialog" aria-label={title} style={{
        position: 'fixed', top: 0, right: 0, bottom: 0, width, zIndex: 301, background: 'var(--bg-surface)',
        boxShadow: '-8px 0 24px rgba(0,0,0,.14)', display: 'flex', flexDirection: 'column',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--fg)', fontFamily: 'var(--font-ui)' }}>{title}</span>
          <button onClick={onClose} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--fg-tertiary)', display: 'flex', padding: 4 }}>
            <XIcon size={16} />
          </button>
        </div>
        <div className="fd-stagger" style={{ flex: 1, overflowY: 'auto', padding: '2px 16px' }}>
          {sections.map((def, i) => (
            <div key={def.key} style={{ animationDelay: `${i * 40}ms` }}>
              <FacetSection def={def} selected={draft[def.key] || []} onToggle={(v) => toggle(def.key, v)} onSetAll={(vals) => setAll(def.key, vals)} />
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, padding: '12px 16px', borderTop: '1px solid var(--border)', alignItems: 'center', flexShrink: 0 }}>
          <button onClick={resetDraft} style={{
            padding: '8px 12px', border: '1px solid var(--input)', borderRadius: 'var(--radius-md)',
            background: 'var(--bg-surface)', color: 'var(--fg)', fontSize: 12.5, cursor: 'pointer', fontFamily: 'var(--font-ui)',
          }}>Reset</button>
          <div style={{ flex: 1 }} />
          <button onClick={() => { onApply(draft); onClose(); }} style={{
            padding: '8px 16px', border: 'none', borderRadius: 'var(--radius-md)',
            background: 'var(--primary)', color: 'var(--primary-fg)', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'var(--font-ui)',
          }}>
            {count != null ? `Show ${count} ${resultNoun}` : 'Apply filters'}
          </button>
        </div>
      </div>
    </>
  );
}
