// shared.jsx — VitalHIS shared components
// Exports to window: Icon, Badge, Avatar, Button, StatCard, PageHeader, SearchBar, FilterBtn, Tabs

// Hover hook — returns [hovered, props] to spread onto any element.
// Powers the smooth elevation / color transitions used across the shell.
const useHover = () => {
  const [hovered, setHovered] = React.useState(false);
  return [hovered, {
    onMouseEnter: () => setHovered(true),
    onMouseLeave: () => setHovered(false),
  }];
};

const Icon = ({ name, size = 16, strokeWidth = 1.75, color = 'currentColor', style, ...rest }) => {
  const svg = window.feather?.icons[name]?.toSvg({ width: size, height: size, 'stroke-width': strokeWidth, color });
  if (!svg) return <span style={{ width: size, height: size, display: 'inline-flex' }} {...rest} />;
  return <span style={{ display: 'inline-flex', alignItems: 'center', lineHeight: 1, ...style }} dangerouslySetInnerHTML={{ __html: svg }} {...rest} />;
};

const BADGE_MAP = {
  confirmed:   { bg: 'var(--status-info-subtle)',    fg: 'var(--status-info)',    dot: 'var(--status-info)' },
  active:      { bg: 'var(--status-success-subtle)', fg: 'var(--status-success)', dot: 'var(--status-success)' },
  completed:   { bg: 'var(--status-success-subtle)', fg: 'var(--status-success)', dot: 'var(--status-success)' },
  pending:     { bg: 'var(--status-warning-subtle)', fg: 'var(--status-warning)', dot: 'var(--status-warning)' },
  cancelled:   { bg: 'var(--status-error-subtle)',   fg: 'var(--status-error)',   dot: 'var(--status-error)' },
  draft:       { bg: 'var(--status-neutral-subtle)', fg: 'var(--status-neutral)', dot: 'var(--status-neutral)' },
  overdue:     { bg: 'var(--status-error-subtle)',   fg: 'var(--status-error)',   dot: 'var(--status-error)' },
  paid:        { bg: 'var(--status-success-subtle)', fg: 'var(--status-success)', dot: 'var(--status-success)' },
  sent:        { bg: 'var(--status-info-subtle)',    fg: 'var(--status-info)',    dot: 'var(--status-info)' },
  consultation:{ bg: 'var(--appt-consultation-subtle)', fg: 'var(--appt-consultation)' },
  treatment:   { bg: 'var(--appt-treatment-subtle)',    fg: 'var(--appt-treatment)' },
  followup:    { bg: 'var(--appt-followup-subtle)',     fg: 'var(--appt-followup)' },
  assessment:  { bg: 'var(--appt-assessment-subtle)',   fg: 'var(--appt-assessment)' },
  group:       { bg: 'var(--appt-group-subtle)',        fg: 'var(--appt-group)' },
};

const Badge = ({ status, label, pill = true }) => {
  const s = BADGE_MAP[status] || BADGE_MAP.draft;
  return (
    <span style={{ display:'inline-flex', alignItems:'center', gap:5, padding: pill ? '3px 9px' : '3px 8px',
      borderRadius: pill ? 9999 : 4, background:s.bg, color:s.fg, fontSize:12, fontWeight:500, lineHeight:1, whiteSpace:'nowrap' }}>
      {s.dot && <span style={{ width:6, height:6, borderRadius:'50%', background:s.dot, flexShrink:0 }} />}
      {label}
    </span>
  );
};

const AV_COLORS = [
  ['#F2F2F6','#56565F'], ['#EDE9FE','#7C3AED'], ['#EBF5EF','#2E7D52'],
  ['#FEF3C7','#B45309'], ['#FCE7F3','#DB2777'], ['#FEE2E2','#C0392B'],
];

const Avatar = ({ name = '', size = 30 }) => {
  const initials = name.split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
  const [bg, fg] = AV_COLORS[(name.charCodeAt(0) || 0) % AV_COLORS.length];
  return (
    <div style={{ width:size, height:size, borderRadius:'50%', background:bg, color:fg, flexShrink:0,
      display:'flex', alignItems:'center', justifyContent:'center', fontSize:size * 0.36, fontWeight:600 }}>
      {initials}
    </div>
  );
};

const Button = ({ children, variant='primary', size='md', icon, onClick, disabled, style: sx={} }) => {
  const [hov, hoverProps] = useHover();
  const pad = size === 'sm' ? '5px 11px' : size === 'lg' ? '9px 18px' : '7px 14px';
  const fs  = size === 'sm' ? 13 : size === 'lg' ? 15 : 14;
  const varStyles = variant === 'primary'   ? { background: hov ? 'var(--primary-hover)' : 'var(--primary)', color:'var(--primary-fg)', border:'1px solid transparent', boxShadow: hov ? 'var(--shadow-md)' : 'var(--shadow-xs)' }
                  : variant === 'secondary' ? { background: hov ? 'var(--accent)' : 'var(--bg-surface)', color:'var(--fg)', border:'1px solid var(--border)', boxShadow: hov ? 'var(--shadow-sm)' : 'var(--shadow-xs)' }
                  : variant === 'ghost'     ? { background: hov ? 'var(--accent)' : 'transparent', color:'var(--fg)', border:'1px solid transparent' }
                  : variant === 'danger'    ? { background: hov ? 'var(--destructive-hover, var(--destructive))' : 'var(--destructive)', color:'var(--destructive-foreground)', border:'1px solid transparent', boxShadow: hov ? 'var(--shadow-md)' : 'var(--shadow-xs)' }
                  :                           { background: hov ? 'var(--accent)' : 'var(--secondary)', color:'var(--secondary-foreground)', border:'1px solid transparent' };
  return (
    <button {...hoverProps} onClick={onClick} disabled={disabled} style={{ display:'inline-flex', alignItems:'center', justifyContent:'center', gap:6,
      fontFamily:'var(--font-ui)', fontWeight:500, cursor: disabled ? 'not-allowed' : 'pointer',
      whiteSpace:'nowrap', flexShrink:0,
      borderRadius:'var(--radius-md)',
      transition:'background 140ms ease, box-shadow 140ms ease, transform 140ms ease, color 140ms ease',
      transform: (!disabled && hov) ? 'translateY(-1px)' : 'translateY(0)', opacity: disabled ? 0.5 : 1,
      padding:pad, fontSize:fs, ...varStyles, ...sx }}>
      {icon && <Icon name={icon} size={14} />}
      {children}
    </button>
  );
};

const StatCard = ({ icon, value, label, delta, deltaUp = true }) => (
  <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', padding:'18px 20px', boxShadow:'var(--shadow-sm)', flex:1, minWidth:0 }}>
    {icon && (
      <div style={{ width:34, height:34, borderRadius:'var(--radius-md)', background:'var(--primary-subtle)',
        display:'flex', alignItems:'center', justifyContent:'center', marginBottom:12 }}>
        <Icon name={icon} size={16} color="var(--primary)" />
      </div>
    )}
    <div style={{ fontSize:28, fontWeight:700, color:'var(--fg)', letterSpacing:'-0.02em', lineHeight:1, marginBottom:4 }}>{value}</div>
    <div style={{ fontSize:12, color:'var(--fg-secondary)' }}>{label}</div>
    {delta && (
      <div style={{ fontSize:12, fontWeight:500, marginTop:8, display:'flex', alignItems:'center', gap:3,
        color: deltaUp ? 'var(--status-success)' : 'var(--status-error)' }}>
        <Icon name={deltaUp ? 'trending-up' : 'trending-down'} size={12} />
        {delta}
      </div>
    )}
  </div>
);

// Small ghost icon-button that deep-links to this page's settings category (Settings
// screen already role-gates edit access there — this is navigation only, no PHI/access
// change). Pass settingsCat (a SettingsCatalog id, e.g. "clients") + onNavigate.
const PageSettingsButton = ({ cat, onNavigate }) => {
  const [hov, hoverProps] = useHover();
  if (!cat || !onNavigate) return null;
  const c = (window.SETTINGS_CATALOG || []).find(x => x.id === cat);
  const label = c ? (/settings$/i.test(c.label) ? c.label : `${c.label} settings`) : 'Settings';
  const route = window.settingsRouteFromCat ? window.settingsRouteFromCat(cat) : `settings.${cat}`;
  return (
    <button {...hoverProps} onClick={() => onNavigate(route)} title={label} aria-label={label} style={{ display:'flex', alignItems:'center', justifyContent:'center', width:32, height:32, flexShrink:0,
      borderRadius:'var(--radius-md)', border:'1px solid var(--border)', background: hov ? 'var(--accent)' : 'var(--bg-surface)', cursor:'pointer',
      color: hov ? 'var(--fg)' : 'var(--fg-secondary)', transition:'color 140ms ease, background 140ms ease, box-shadow 140ms ease, transform 140ms ease',
      transform: hov ? 'translateY(-1px)' : 'translateY(0)', boxShadow: hov ? 'var(--shadow-sm)' : 'none' }}>
      <Icon name="settings" size={15} />
    </button>
  );
};

const PageHeader = ({ title, subtitle, children, settingsCat, onNavigate }) => (
  <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', gap:16, marginBottom:24 }}>
    <div style={{ minWidth:0 }}>
      <h1 style={{ fontFamily:'var(--font-display)', fontSize:22, fontWeight:600, color:'var(--fg)',
        letterSpacing:'-0.01em', lineHeight:1.2, margin:0, marginBottom: subtitle ? 4 : 0 }}>{title}</h1>
      {subtitle && <p style={{ margin:0, fontSize:13, color:'var(--fg-secondary)' }}>{subtitle}</p>}
    </div>
    {(children || settingsCat) && (
      <div style={{ display:'flex', gap:8, alignItems:'center', flexShrink:0 }}>
        <PageSettingsButton cat={settingsCat} onNavigate={onNavigate} />
        {children}
      </div>
    )}
  </div>
);

const SearchBar = ({ placeholder = 'Search…', value, onChange, style: sx = {} }) => {
  const [hov, hp] = useHover();
  return (
    <div style={{ display:'flex', alignItems:'center', gap:7, background:'var(--bg-surface)',
      border:'1px solid var(--input)', borderRadius:'var(--radius-md)', padding:'7px 11px', ...sx }}>
      <Icon name="search" size={14} color="var(--fg-tertiary)" />
      <input type="text" placeholder={placeholder} value={value} onChange={onChange} style={{ border:'none', outline:'none',
        fontFamily:'var(--font-ui)', fontSize:13, color:'var(--fg)', background:'transparent', flex:1, minWidth:0, width:'100%' }} />
      {value && (
        <button {...hp} type="button" onClick={() => onChange({ target: { value: '' } })} title="Clear search" aria-label="Clear search"
          style={{ display:'flex', alignItems:'center', justifyContent:'center', width:18, height:18, flexShrink:0, border:'none', borderRadius:'var(--radius-sm)',
            background: hov ? 'var(--bg-hover)' : 'transparent', color: hov ? 'var(--fg)' : 'var(--fg-tertiary)', cursor:'pointer',
            transition:`background var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard)` }}>
          <Icon name="x" size={12} />
        </button>
      )}
    </div>
  );
};

const FilterBtn = ({ children, icon = 'filter' }) => {
  const [hov, hoverProps] = useHover();
  return (
    <button {...hoverProps} style={{ display:'flex', alignItems:'center', gap:6, padding:'7px 12px',
      border:'1px solid var(--input)', borderRadius:'var(--radius-md)',
      background: hov ? 'var(--accent)' : 'var(--bg-surface)',
      transition:'background 140ms ease, box-shadow 140ms ease, transform 140ms ease, color 140ms ease',
      transform: hov ? 'translateY(-1px)' : 'translateY(0)',
      boxShadow: hov ? 'var(--shadow-sm)' : 'var(--shadow-xs)',
      fontFamily:'var(--font-ui)', fontSize:13, color: hov ? 'var(--fg)' : 'var(--fg-secondary)', cursor:'pointer', whiteSpace:'nowrap' }}>
      <Icon name={icon} size={13} />
      {children}
    </button>
  );
};

const Tabs = ({ items, active, onChange }) => (
  <div style={{ display:'flex', gap:2, background:'var(--muted)', padding:3, borderRadius:'var(--radius-lg)', width:'fit-content' }}>
    {items.map(item => (
      <button key={item.id} onClick={() => onChange(item.id)} style={{ padding:'6px 14px', borderRadius:'var(--radius-sm)', border:'none',
        cursor:'pointer', fontFamily:'var(--font-ui)', fontSize:13, fontWeight:500,
        background: active === item.id ? 'var(--bg-surface)' : 'transparent',
        color: active === item.id ? 'var(--fg)' : 'var(--fg-tertiary)',
        boxShadow: active === item.id ? 'var(--shadow-xs)' : 'none' }}>
        {item.label}
        {item.count != null && (
          <span style={{ marginLeft:5, fontSize:11, fontWeight:600, padding:'1px 5px', borderRadius:9999,
            background:'var(--bg-overlay)', color:'var(--fg-secondary)' }}>{item.count}</span>
        )}
      </button>
    ))}
  </div>
);

// Underline section tabs — for navigating between panels of a single record
// (a profile, a project, a detail page), as opposed to `Tabs` above which filters
// a list. Renders as a bottom-bordered row with a sliding active indicator.
const SectionTabs = ({ items, active, onChange }) => (
  <div style={{ display:'flex', gap:24, borderBottom:'1px solid var(--border)' }}>
    {items.map(item => {
      const isActive = active === item.id;
      return (
        <button key={item.id} onClick={() => onChange(item.id)} style={{
          display:'flex', alignItems:'center', gap:7, padding:'0 1px 11px', marginBottom:-1,
          border:'none', borderBottom: isActive ? '2px solid var(--primary)' : '2px solid transparent',
          background:'transparent', cursor:'pointer', fontFamily:'var(--font-ui)',
          fontSize:13.5, fontWeight: isActive ? 600 : 500,
          color: isActive ? 'var(--fg)' : 'var(--fg-tertiary)', whiteSpace:'nowrap',
          transition:'color 140ms ease, border-color 140ms ease' }}>
          {item.label}
          {item.count != null && (
            <span style={{ fontSize:11, fontWeight:600, padding:'1px 6px', borderRadius:9999,
              background: isActive ? 'var(--primary-subtle)' : 'var(--muted)',
              color: isActive ? 'var(--primary)' : 'var(--fg-tertiary)' }}>{item.count}</span>
          )}
          {item.warn && (
            <span title={typeof item.warn === 'string' ? item.warn : undefined}
              style={{ width:6, height:6, borderRadius:9999, background:'var(--status-warning)', flexShrink:0 }} />
          )}
        </button>
      );
    })}
  </div>
);

// ── Sorting helpers — clickable/sortable table headers, shared by every data
// table in the app (Appointments, Clients, Staff, Services, Invoices, …) ──────
const useSort = (initialKey = null, initialDir = 'asc') => {
  const [sort, setSort] = React.useState(initialKey ? { key: initialKey, dir: initialDir } : null);
  const onSort = (key) => setSort(s => (s && s.key === key) ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' });
  return [sort, onSort];
};

const applySort = (rows, sort, accessors) => {
  if (!sort || !accessors[sort.key]) return rows;
  const get = accessors[sort.key];
  const sorted = rows.slice().sort((a, b) => {
    const av = get(a), bv = get(b);
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    if (typeof av === 'number' && typeof bv === 'number') return av - bv;
    return String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' });
  });
  return sort.dir === 'desc' ? sorted.reverse() : sorted;
};

// Clickable column header — drop-in replacement for a plain label in a table's
// header row. Shows an active up/down arrow on the sorted column, a faint hint
// arrow on hover otherwise.
const SortTH = ({ label, sortKey, sort, onSort, end }) => {
  const [hov, hoverProps] = useHover();
  const active = sort && sort.key === sortKey;
  const arrow = (
    <Icon name={active ? (sort.dir === 'asc' ? 'arrow-up' : 'arrow-down') : 'chevron-down'} size={11}
      color={active ? 'var(--primary)' : 'var(--fg-tertiary)'}
      style={{ opacity: active ? 1 : (hov ? 0.55 : 0), transition:'opacity 120ms ease', flexShrink:0 }} />
  );
  return (
    <button {...hoverProps} onClick={() => onSort(sortKey)} style={{ display:'flex', alignItems:'center', gap:3,
      justifyContent: end ? 'flex-end' : 'flex-start', width:'100%', padding:0, border:'none', background:'none', cursor:'pointer',
      fontFamily:'var(--font-ui)', fontSize:11, fontWeight:600, textTransform:'uppercase', letterSpacing:'.06em',
      color: active ? 'var(--fg)' : (hov ? 'var(--fg-secondary)' : 'var(--fg-tertiary)') }}>
      {end && arrow}{label}{!end && arrow}
    </button>
  );
};

// ── Error boundary ────────────────────────────────────────────────────────────
// Catches render errors in any screen so a single failing page never blanks the
// whole app. Shows a graceful fallback with a recover action. Reset it by giving
// it a `resetKey` (e.g. the current screen id) — changing the key clears the error.
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 40 }}>
          <div style={{ maxWidth: 420, textAlign: 'center', background: 'var(--bg-surface)', border: '1px solid var(--border)',
            borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', padding: '32px 28px' }}>
            <div style={{ width: 44, height: 44, borderRadius: 'var(--radius-md)', margin: '0 auto 16px',
              background: 'var(--status-error-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="alert-triangle" size={22} color="var(--status-error)" />
            </div>
            <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--fg)', marginBottom: 6 }}>This view ran into a problem</div>
            <p style={{ margin: '0 0 20px', fontSize: 13, color: 'var(--fg-secondary)', lineHeight: 1.5 }}>
              Something went wrong while loading this page. Your data is safe — try again or head back.
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
              <Button variant="secondary" size="sm" icon="rotate-cw" onClick={() => this.setState({ error: null })}>Try again</Button>
              {this.props.onBack && <Button variant="primary" size="sm" icon="arrow-left" onClick={this.props.onBack}>Back to safety</Button>}
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Platform context — MobileShell provides `true`; pages read via useIsMobile()
// to adapt their layout for the phone shell without affecting desktop.
const VHPlatformContext = React.createContext(false);
const useIsMobile = () => React.useContext(VHPlatformContext);


// ── Pagination — segmented "items per page · range · page N of M · prev/next"
// bar (design-system "Option E"). Controlled: the parent owns page + pageSize.
// Shared by every data table (Invoices, Appointments, Audit Log, …). Motion:
// dropdowns scale/fade + stagger items, chevrons rotate, nav icons scale on
// hover — all off the --ease-*/--dur-* tokens, muted under prefers-reduced-motion.
(() => {
  if (typeof document === 'undefined' || document.getElementById('vh-pagination-anim')) return;
  const st = document.createElement('style');
  st.id = 'vh-pagination-anim';
  st.textContent = '@keyframes vhPgMenuIn{from{opacity:0;transform:scale(.95) translateY(6px)}to{opacity:1;transform:scale(1) translateY(0)}}@keyframes vhPgItemIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}@media (prefers-reduced-motion:reduce){[data-vh-pg] *{animation-duration:.01ms!important;transition-duration:.01ms!important}}';
  document.head.appendChild(st);
})();

const PgMenuItem = ({ label, selected, index, onPick }) => {
  const [hov, hoverProps] = useHover();
  return (
    <button {...hoverProps} onClick={onPick} style={{
      minWidth: 128, height: 34, padding: '0 10px', display: 'flex', alignItems: 'center',
      justifyContent: 'space-between', gap: 14, border: 'none', borderRadius: 'var(--radius-sm)',
      background: hov ? 'var(--bg-hover)' : 'transparent', color: selected ? 'var(--primary)' : 'var(--fg)',
      fontSize: 13, fontWeight: selected ? 600 : 400, fontFamily: 'var(--font-ui)', cursor: 'pointer',
      textAlign: 'left', animation: 'vhPgItemIn var(--dur-fast) var(--ease-decelerate) ' + (index * 24) + 'ms both',
      transition: 'background var(--dur-instant) var(--ease-standard)',
    }}>
      <span>{label}</span>
      {selected && <span style={{ display: 'inline-flex', color: 'var(--primary)' }}><Icon name="check" size={14} strokeWidth={2.4} /></span>}
    </button>
  );
};

const PgMenu = ({ value, options, onChange, align = 'left' }) => {
  const [open, setOpen] = React.useState(false);
  const [dropUp, setDropUp] = React.useState(false);
  const [hov, hoverProps] = useHover();
  const ref = React.useRef(null);
  const toggle = () => {
    setOpen((o) => {
      if (!o && ref.current) {
        const r = ref.current.getBoundingClientRect();
        const menuH = Math.min(options.length * 36 + 8, 272);
        const spaceBelow = window.innerHeight - r.bottom;
        // Prefer opening downward; flip up only when there isn't room below
        // but there is above.
        setDropUp(spaceBelow < menuH + 12 && r.top > spaceBelow);
      }
      return !o;
    });
  };
  React.useEffect(() => {
    if (!open) return;
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <span ref={ref} style={{ position: 'relative', display: 'inline-flex' }}>
      <button {...hoverProps} onClick={toggle} aria-haspopup="listbox" aria-expanded={open} style={{
        height: 32, padding: '0 7px 0 11px', display: 'inline-flex', alignItems: 'center', gap: 6,
        border: '1px solid ' + (open ? 'var(--border-focus)' : 'var(--border)'), borderRadius: 'var(--radius-sm)',
        background: hov || open ? 'var(--bg-hover)' : 'var(--bg-surface)', color: 'var(--fg)',
        fontSize: 13, fontWeight: 500, fontFamily: 'var(--font-ui)', cursor: 'pointer',
        boxShadow: open ? 'var(--shadow-focus)' : 'none',
        transition: 'background var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard), box-shadow var(--dur-fast) var(--ease-standard)',
      }}>
        <span>{value}</span>
        <span style={{ display: 'inline-flex', color: 'var(--fg-secondary)', transition: 'transform var(--dur-base) var(--ease-standard)', transform: open ? 'rotate(180deg)' : 'none' }}><Icon name="chevron-down" size={13} /></span>
      </button>
      {open && (
        <div role="listbox" style={{ position: 'absolute', [dropUp ? 'bottom' : 'top']: 'calc(100% + 6px)', [align === 'right' ? 'right' : 'left']: 0,
          zIndex: 'var(--z-dropdown)', background: 'var(--bg-elevated)', border: '1px solid var(--border)',
          borderRadius: 'var(--radius-md)', boxShadow: 'var(--shadow-lg)', padding: 4, display: 'flex',
          flexDirection: 'column', gap: 2, maxHeight: 264, overflowY: 'auto',
          transformOrigin: (dropUp ? 'bottom ' : 'top ') + (align === 'right' ? 'right' : 'left'),
          animation: 'vhPgMenuIn var(--dur-fast) var(--ease-decelerate)' }}>
          {options.map((o, i) => <PgMenuItem key={o} label={o} selected={o === value} index={i} onPick={() => { onChange(o); setOpen(false); }} />)}
        </div>
      )}
    </span>
  );
};

const PgNav = ({ dir, disabled, onClick, edge }) => {
  const [hov, hoverProps] = useHover();
  return (
    <button {...hoverProps} onClick={disabled ? undefined : onClick} disabled={disabled}
      aria-label={dir === 'prev' ? 'Previous page' : 'Next page'} style={{
      width: 44, alignSelf: 'stretch', border: 'none', borderRight: edge ? '1px solid var(--border)' : 'none',
      background: hov && !disabled ? 'var(--bg-hover)' : 'transparent',
      color: disabled ? 'var(--fg-disabled)' : 'var(--fg)', cursor: disabled ? 'not-allowed' : 'pointer',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      transition: 'background var(--dur-fast) var(--ease-standard)',
    }}>
      <span style={{ display: 'inline-flex', transition: 'transform var(--dur-fast) var(--ease-standard)', transform: hov && !disabled ? 'scale(1.18)' : 'none' }}>
        <Icon name={dir === 'prev' ? 'chevron-left' : 'chevron-right'} size={15} />
      </span>
    </button>
  );
};

const Pagination = ({ page, pageSize = 50, total = 0, onPageChange, onPageSizeChange, pageSizeOptions = [50, 100, 200], itemLabel = 'items', sizeLabel = 'Rows per page:', summary = null, style = {} }) => {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const pc = Math.min(Math.max(1, page), totalPages);
  const from = total === 0 ? 0 : (pc - 1) * pageSize + 1;
  const to = Math.min(pc * pageSize, total);
  const cell = { display: 'flex', alignItems: 'center', gap: 8, padding: '0 14px', minHeight: 46, borderRight: '1px solid var(--border)' };
  const label = { fontSize: 13, color: 'var(--fg)', whiteSpace: 'nowrap' };
  return (
    <div data-vh-pg style={{ display: 'flex', alignItems: 'stretch', flexWrap: 'wrap', background: 'var(--bg-subtle)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', ...style }}>
      <div style={{ ...cell, flex: 1, minWidth: 150, flexDirection: 'column', alignItems: 'flex-start', gap: 1, justifyContent: 'center', paddingTop: 6, paddingBottom: 6 }}>
        <span style={{ ...label, color: 'var(--fg-secondary)' }}>{from}–{to} of {total} {itemLabel}</span>
        {summary && <span style={{ fontSize: 12, lineHeight: 1.45, color: 'var(--fg-tertiary)', textWrap: 'pretty' }}>{summary}</span>}
      </div>
      {onPageSizeChange && (
        <div style={cell}>
          <span style={label}>{sizeLabel}</span>
          <PgMenu value={pageSize} options={pageSizeOptions} onChange={(v) => onPageSizeChange(v)} />
        </div>
      )}
      <div style={cell}>
        <PgMenu value={pc} options={Array.from({ length: totalPages }, (_, i) => i + 1)} onChange={(v) => onPageChange(v)} align="right" />
        <span style={{ ...label, color: 'var(--fg-secondary)' }}>of {totalPages} pages</span>
      </div>
      <PgNav dir="prev" edge disabled={pc <= 1} onClick={() => onPageChange(pc - 1)} />
      <PgNav dir="next" disabled={pc >= totalPages} onClick={() => onPageChange(pc + 1)} />
    </div>
  );
};

Object.assign(window, { useHover, Icon, Badge, Avatar, Button, StatCard, PageHeader, PageSettingsButton, SearchBar, FilterBtn, Tabs, SectionTabs, BADGE_MAP, AV_COLORS, ErrorBoundary, VHPlatformContext, useIsMobile, useSort, applySort, SortTH, Pagination, PgMenu });
