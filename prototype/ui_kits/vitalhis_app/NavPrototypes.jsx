// NavPrototypes.jsx — three sidebar navigation prototypes, switchable live.
// Overrides window.Sidebar (set by Navigation.jsx) with a wrapper that renders a
// floating mode switcher + the selected variant. SUBNAV / topOf come from Navigation.jsx.

const NP_SECTIONS = [
  { label: null, items: [{ id: 'dashboard', icon: 'home', label: 'Dashboard' }] },
  { label: 'Scheduling', items: [
    { id: 'calendar',     icon: 'calendar', label: 'Calendar' },
    { id: 'appointments', icon: 'clock',    label: 'Appointments' },
  ]},
  { label: 'People', items: [
    { id: 'clients', icon: 'users', label: 'Clients' },
    { id: 'staff',   icon: 'user',  label: 'Staff' },
  ]},
  { label: 'Workflows', items: [ { id: 'forms', icon: 'clipboard', label: 'Forms' } ]},
  { label: 'Facilities', items: [ { id: 'locations', icon: 'map-pin', label: 'Locations' } ]},
  { label: 'Business', items: [
    { id: 'services',  icon: 'briefcase',  label: 'Services' },
    { id: 'rates',     icon: 'dollar-sign',label: 'Rates' },
    { id: 'invoices',  icon: 'file-text',  label: 'Invoices' },
    { id: 'discounts', icon: 'tag',        label: 'Discounts' },
  ]},
];

const NP_RAIL = 56, NP_PANEL = 224;
const subsFor = (id) => (window.SUBNAV[id]?.items) || [];

// ── shared style helpers ─────────────────────────────────────────────────────
const npLabel = (open) => ({
  whiteSpace:'nowrap', overflow:'hidden',
  opacity: open ? 1 : 0, transform: open ? 'translateX(0)' : 'translateX(-4px)',
  transition:'opacity 140ms ease, transform 140ms ease',
  transitionDelay: open ? '60ms' : '0ms', pointerEvents:'none',
});
const npMainStyle = (open, active, hov) => ({
  display:'flex', alignItems:'center', gap:11, padding: open ? '7px 12px 7px 17px' : '7px 13px',
  margin:'1px 8px', fontSize:13.5, fontWeight: active ? 500 : 400, cursor:'pointer',
  color: active ? 'var(--sidebar-primary)' : (hov ? 'var(--fg)' : 'var(--sidebar-foreground)'),
  background: active ? 'var(--primary-subtle)' : (hov ? 'var(--accent)' : 'transparent'),
  borderRadius:'var(--radius-md)',
  transition:'color 140ms ease, background 140ms ease, box-shadow 140ms ease, transform 140ms ease',
  transform: hov ? 'translateY(-1px)' : 'translateY(0)', boxShadow: hov ? 'var(--shadow-sm)' : 'none',
  border:'none', width:'calc(100% - 16px)', textAlign:'left', fontFamily:'var(--font-ui)',
});
const npSubStyle = (active, hov, indent) => ({
  display:'flex', alignItems:'center', gap:9, padding:`6px 8px 6px ${indent}px`, margin:'1px 8px',
  fontSize:12.5, fontWeight: active ? 500 : 400, cursor:'pointer', whiteSpace:'nowrap', overflow:'hidden',
  color: active ? 'var(--sidebar-primary)' : (hov ? 'var(--fg)' : 'var(--sidebar-foreground)'),
  background: active ? 'var(--primary-subtle)' : (hov ? 'var(--accent)' : 'transparent'),
  borderRadius:'var(--radius-md)', border:'none', width:'calc(100% - 16px)', textAlign:'left',
  fontFamily:'var(--font-ui)', transition:'color 140ms ease, background 140ms ease',
});

const NpIcon = window.Icon;

const NpSubRow = ({ item, active, onNavigate, indent = 30 }) => {
  const [hov, hp] = window.useHover();
  const c = active ? 'var(--sidebar-primary)' : (hov ? 'var(--fg-secondary)' : 'var(--fg-tertiary)');
  return (
    <button {...hp} onClick={() => onNavigate(item.id)} title={item.label} style={npSubStyle(active, hov, indent)}>
      <NpIcon name={item.icon} size={13} strokeWidth={active ? 2 : 1.75} color={c} />
      <span>{item.label}</span>
    </button>
  );
};

// ── shared chrome ────────────────────────────────────────────────────────────
const NpBrand = ({ open }) => (
  <div style={{ display:'flex', alignItems:'center', gap:11, padding:'16px 0 15px 14px',
    borderBottom:'1px solid var(--sidebar-border)', marginBottom:6, flexShrink:0 }}>
    <img className="brand-mark--light" src="../../assets/logo-mark.svg" width="28" height="28" alt="VitalHIS" style={{ flexShrink:0 }} />
    <img className="brand-mark--dark" src="../../assets/logo-mark-white.svg" width="28" height="28" alt="VitalHIS" style={{ flexShrink:0 }} />
    <span style={{ ...npLabel(open), fontFamily:'var(--font-display)', fontWeight:600, fontSize:15.5,
      color:'var(--fg)', letterSpacing:'-0.01em' }}>VitalHIS</span>
  </div>
);

const NpFooter = ({ open, current, onNavigate }) => {
  const [h1, p1] = window.useHover();
  const [h2, p2] = window.useHover();
  return (
    <div style={{ borderTop:'1px solid var(--sidebar-border)', padding:'8px 0', flexShrink:0 }}>
      <button {...p1} onClick={() => onNavigate('settings')} title="Settings"
        style={npMainStyle(open, current === 'settings', h1)}>
        <NpIcon name="settings" size={14} strokeWidth={1.75}
          color={current === 'settings' ? 'var(--sidebar-primary)' : (h1 ? 'var(--fg-secondary)' : 'var(--fg-tertiary)')} />
        <span style={npLabel(open)}>Settings</span>
      </button>
      <button {...p2} title="Log out" style={{ ...npMainStyle(open, false, h2),
        color: h2 ? 'var(--destructive)' : 'var(--fg-tertiary)' }}>
        <NpIcon name="log-out" size={14} strokeWidth={1.75} color={h2 ? 'var(--destructive)' : 'var(--fg-tertiary)'} />
        <span style={npLabel(open)}>Log out</span>
      </button>
    </div>
  );
};

const NpShell = ({ open, setOpen, overflow = 'hidden', current, onNavigate, children }) => (
  <div style={{ width:NP_RAIL, flexShrink:0, height:'100%', position:'relative', zIndex:40 }}>
    <div onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}
      style={{ position:'absolute', top:0, left:0, height:'100%', width: open ? NP_PANEL : NP_RAIL,
        background:'var(--sidebar)', borderRight:'1px solid var(--sidebar-border)',
        display:'flex', flexDirection:'column', overflow,
        transition:'width 180ms cubic-bezier(0.4,0,0.2,1), box-shadow 180ms ease',
        boxShadow: open ? '4px 0 24px -8px rgba(0,0,0,0.18)' : 'none' }}>
      <NpBrand open={open} />
      <div style={{ flex:1, paddingBottom:8, overflowY:'auto', overflowX:'hidden' }}>{children}</div>
      <NpFooter open={open} current={current} onNavigate={onNavigate} />
    </div>
  </div>
);

const NpSectionLabel = ({ section, open }) => section.label ? (
  <div style={{ fontSize:10, fontWeight:600, letterSpacing:'.09em', textTransform:'uppercase',
    color:'var(--fg-tertiary)', padding:'10px 16px 4px', height: open ? 'auto' : 8, ...npLabel(open) }}>
    {section.label}
  </div>
) : null;

// ════════════════════════════════════════════════════════════════════════════
// VARIANT A — Accordion toggle. Clicking a parent expands/collapses (no navigate).
// Multiple sections can be open at once. Sub-items navigate.
// ════════════════════════════════════════════════════════════════════════════
const AccordionRow = ({ item, current, route, open, expanded, onToggle, onNavigate }) => {
  const [hov, hp] = window.useHover();
  const subs = subsFor(item.id);
  const sectionActive = current === item.id;
  const c = sectionActive ? 'var(--sidebar-primary)' : (hov ? 'var(--fg-secondary)' : 'var(--fg-tertiary)');
  return (
    <div>
      <button {...hp} title={item.label}
        onClick={() => { if (!open || subs.length === 0) onNavigate(item.id); else onToggle(item.id); }}
        style={npMainStyle(open, sectionActive, hov)}>
        <NpIcon name={item.icon} size={14} strokeWidth={sectionActive ? 2 : 1.75} color={c} />
        <span style={{ ...npLabel(open), flex:1 }}>{item.label}</span>
        {subs.length > 0 && (
          <NpIcon name="chevron-right" size={13} color="var(--fg-tertiary)"
            style={{ ...npLabel(open), transform:`rotate(${expanded ? 90 : 0}deg)`, transition:'transform 160ms ease' }} />
        )}
      </button>
      {open && expanded && subs.map(s => (
        <NpSubRow key={s.id} item={s} active={route === s.id} onNavigate={onNavigate} />
      ))}
    </div>
  );
};

const AccordionSidebar = ({ current, route, onNavigate }) => {
  const [open, setOpen] = React.useState(false);
  const [expanded, setExpanded] = React.useState(() => ({ [current]: true }));
  React.useEffect(() => { setExpanded(e => ({ ...e, [current]: true })); }, [current]);
  const toggle = (id) => setExpanded(e => ({ ...e, [id]: !e[id] }));
  return (
    <NpShell open={open} setOpen={setOpen} current={current} onNavigate={onNavigate}>
      {NP_SECTIONS.map((sec, i) => (
        <div key={i} style={{ marginBottom: sec.label ? 4 : 0 }}>
          <NpSectionLabel section={sec} open={open} />
          {sec.items.map(item => (
            <AccordionRow key={item.id} item={item} current={current} route={route} open={open}
              expanded={!!expanded[item.id]} onToggle={toggle} onNavigate={onNavigate} />
          ))}
        </div>
      ))}
    </NpShell>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// VARIANT B — Full tree. When expanded, every section shows all its sub-pages.
// Everything reachable in one click. Parent → overview, children → sub-pages.
// ════════════════════════════════════════════════════════════════════════════
const TreeRow = ({ item, current, route, open, onNavigate }) => {
  const [hov, hp] = window.useHover();
  const subs = subsFor(item.id).filter(s => s.id !== item.id);
  const active = open ? route === item.id : current === item.id;
  const c = (current === item.id) ? 'var(--sidebar-primary)' : (hov ? 'var(--fg-secondary)' : 'var(--fg-tertiary)');
  return (
    <div>
      <button {...hp} onClick={() => onNavigate(item.id)} title={item.label} style={npMainStyle(open, active, hov)}>
        <NpIcon name={item.icon} size={14} strokeWidth={active ? 2 : 1.75} color={c} />
        <span style={npLabel(open)}>{item.label}</span>
      </button>
      {open && subs.map(s => (
        <NpSubRow key={s.id} item={s} active={route === s.id} onNavigate={onNavigate} indent={42} />
      ))}
    </div>
  );
};

const TreeSidebar = ({ current, route, onNavigate }) => {
  const [open, setOpen] = React.useState(false);
  return (
    <NpShell open={open} setOpen={setOpen} current={current} onNavigate={onNavigate}>
      {NP_SECTIONS.map((sec, i) => (
        <div key={i} style={{ marginBottom: sec.label ? 4 : 0 }}>
          <NpSectionLabel section={sec} open={open} />
          {sec.items.map(item => (
            <TreeRow key={item.id} item={item} current={current} route={route} open={open} onNavigate={onNavigate} />
          ))}
        </div>
      ))}
    </NpShell>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// VARIANT C — Flyout. Active section expands inline; hovering ANY item pops a
// fixed flyout of its sub-pages — reachable in one click from anywhere, incl. rail.
// ════════════════════════════════════════════════════════════════════════════
const FlyoutRow = ({ item, current, route, open, onNavigate, onFly }) => {
  const [hov, setHov] = React.useState(false);
  const ref = React.useRef(null);
  const subs = subsFor(item.id);
  const inlineSubs = subs.filter(s => s.id !== item.id);
  const sectionActive = current === item.id;
  const showInline = open && sectionActive && inlineSubs.length > 0;
  const c = sectionActive ? 'var(--sidebar-primary)' : (hov ? 'var(--fg-secondary)' : 'var(--fg-tertiary)');

  const enter = () => {
    setHov(true);
    // Flyout for any section we are NOT currently showing inline.
    if (subs.length > 0 && !showInline && ref.current) {
      const r = ref.current.getBoundingClientRect();
      onFly({ id:item.id, items:subs, top:r.top, left:r.right });
    }
  };
  const leave = () => { setHov(false); onFly(null); };

  return (
    <div onMouseEnter={enter} onMouseLeave={leave}>
      <button ref={ref} onClick={() => onNavigate(item.id)} title={item.label} style={npMainStyle(open, sectionActive, hov)}>
        <NpIcon name={item.icon} size={14} strokeWidth={sectionActive ? 2 : 1.75} color={c} />
        <span style={{ ...npLabel(open), flex:1 }}>{item.label}</span>
        {subs.length > 0 && (
          <NpIcon name="chevron-right" size={12} color="var(--fg-tertiary)" style={npLabel(open)} />
        )}
      </button>
      {showInline && inlineSubs.map(s => (
        <NpSubRow key={s.id} item={s} active={route === s.id} onNavigate={onNavigate} />
      ))}
    </div>
  );
};

const NpFlyout = ({ fly, route, onNavigate }) => {
  if (!fly) return null;
  return (
    <div style={{ position:'fixed', top: fly.top, left: fly.left, zIndex:60, paddingLeft:6 }}>
      <div style={{ minWidth:184, background:'var(--popover, var(--bg-surface))',
        border:'1px solid var(--border)', borderRadius:'var(--radius-lg, 10px)',
        boxShadow:'0 12px 32px -8px rgba(0,0,0,0.28)', padding:'6px', overflow:'hidden' }}>
        {fly.items.map(s => {
          const active = route === s.id;
          return (
            <button key={s.id} onClick={() => onNavigate(s.id)} style={{
              display:'flex', alignItems:'center', gap:10, width:'100%', textAlign:'left',
              padding:'7px 10px', margin:'1px 0', fontSize:13, fontFamily:'var(--font-ui)',
              fontWeight: active ? 500 : 400, cursor:'pointer', border:'none', borderRadius:'var(--radius-md)',
              color: active ? 'var(--sidebar-primary)' : 'var(--sidebar-foreground)',
              background: active ? 'var(--primary-subtle)' : 'transparent',
              transition:'background 120ms ease, color 120ms ease' }}
              onMouseEnter={(e)=>{ if(!active) e.currentTarget.style.background='var(--accent)'; }}
              onMouseLeave={(e)=>{ if(!active) e.currentTarget.style.background='transparent'; }}>
              <NpIcon name={s.icon} size={14} strokeWidth={active ? 2 : 1.75}
                color={active ? 'var(--sidebar-primary)' : 'var(--fg-tertiary)'} />
              {s.label}
            </button>
          );
        })}
      </div>
    </div>
  );
};

const FlyoutSidebar = ({ current, route, onNavigate }) => {
  const [open, setOpen] = React.useState(false);
  const [fly, setFly] = React.useState(null);
  const nav = (id) => { setFly(null); onNavigate(id); };
  return (
    <>
      <NpShell open={open} setOpen={setOpen} current={current} onNavigate={nav}>
        {NP_SECTIONS.map((sec, i) => (
          <div key={i} style={{ marginBottom: sec.label ? 4 : 0 }}>
            <NpSectionLabel section={sec} open={open} />
            {sec.items.map(item => (
              <FlyoutRow key={item.id} item={item} current={current} route={route} open={open}
                onNavigate={nav} onFly={setFly} />
            ))}
          </div>
        ))}
      </NpShell>
      <NpFlyout fly={fly} route={route} onNavigate={nav} />
    </>
  );
};

// ── Mode switcher + wrapper ──────────────────────────────────────────────────
const NP_MODES = {
  accordion: { label:'1 · Toggle',    component: AccordionSidebar,
    blurb:'Click a section to expand its pages in place — no page load. Multiple stay open.' },
  tree:      { label:'2 · Full tree',  component: TreeSidebar,
    blurb:'Every section’s pages are always visible when open. One click to anything.' },
  flyout:    { label:'3 · Flyout',     component: FlyoutSidebar,
    blurb:'Active section expands inline; hover any other to fly its pages out — one click from anywhere.' },
};

const NpModeSwitcher = ({ mode, setMode }) => (
  <div style={{ position:'fixed', bottom:18, left:'50%', transform:'translateX(-50%)', zIndex:80,
    display:'flex', flexDirection:'column', gap:8, alignItems:'center',
    background:'var(--popover, var(--bg-surface))', border:'1px solid var(--border)',
    borderRadius:'var(--radius-lg, 12px)', boxShadow:'0 16px 40px -10px rgba(0,0,0,0.30)',
    padding:'12px 14px', width:440, maxWidth:'calc(100vw - 32px)', fontFamily:'var(--font-ui)' }}>
    <div style={{ display:'flex', alignItems:'center', gap:8, width:'100%' }}>
      <span style={{ fontSize:10.5, fontWeight:600, letterSpacing:'.08em', textTransform:'uppercase',
        color:'var(--fg-tertiary)' }}>Nav prototype</span>
      <div style={{ display:'flex', gap:4, marginLeft:'auto', background:'var(--muted, var(--accent))',
        padding:3, borderRadius:'var(--radius-md)' }}>
        {Object.entries(NP_MODES).map(([key, m]) => {
          const on = mode === key;
          return (
            <button key={key} onClick={() => setMode(key)} style={{
              padding:'5px 11px', fontSize:12.5, fontWeight: on ? 600 : 500, cursor:'pointer',
              border:'none', borderRadius:'var(--radius-sm, 6px)', fontFamily:'var(--font-ui)',
              color: on ? 'var(--primary-foreground, #fff)' : 'var(--fg-secondary)',
              background: on ? 'var(--primary)' : 'transparent',
              boxShadow: on ? 'var(--shadow-sm)' : 'none', transition:'all 140ms ease' }}>
              {m.label}
            </button>
          );
        })}
      </div>
    </div>
    <div style={{ fontSize:12, color:'var(--fg-secondary)', lineHeight:1.45, width:'100%', textAlign:'left' }}>
      {NP_MODES[mode].blurb}
    </div>
  </div>
);

const SidebarProto = ({ current, route, onNavigate }) => {
  const [mode, setMode] = React.useState(() => localStorage.getItem('vh_nav_mode') || 'flyout');
  const setM = (m) => { localStorage.setItem('vh_nav_mode', m); setMode(m); };
  const Variant = NP_MODES[mode].component;
  return (
    <>
      <NpModeSwitcher mode={mode} setMode={setM} />
      <Variant key={mode} current={current} route={route} onNavigate={onNavigate} />
    </>
  );
};

window.Sidebar = SidebarProto;
