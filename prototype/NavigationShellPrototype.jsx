// Navigation.jsx — VitalHIS sidebar + header

const NAV_SECTIONS = [
{ label: null, items: [{ id: 'dashboard', icon: 'home', label: 'Dashboard' }] },
{ label: 'Scheduling', items: [
  { id: 'calendar', icon: 'calendar', label: 'Calendar' },
  { id: 'appointments', icon: 'clock', label: 'Appointments' }]
},
{ label: 'People', items: [
  { id: 'clients', icon: 'users', label: 'Clients' },
  { id: 'staff', icon: 'user', label: 'Staff' }]
},
{ label: 'Workflows', items: [
  { id: 'forms', icon: 'clipboard', label: 'Forms' }]
},
{ label: 'Facilities', items: [
  { id: 'locations', icon: 'map-pin', label: 'Locations' }]
},
{ label: 'Business', items: [
  { id: 'services', icon: 'briefcase', label: 'Services' },
  { id: 'rates', icon: 'dollar-sign', label: 'Rates' },
  { id: 'invoices', icon: 'file-text', label: 'Invoices' },
  { id: 'discounts', icon: 'tag', label: 'Discounts' }]
}];


const RAIL_W = 56; // collapsed icon-only width
const PANEL_W = 220; // expanded width

// A single sidebar nav row — tracks its own hover for the elevation/color transition.
const SidebarItem = ({ item, current, navItemStyle, labelStyle, onNavigate }) => {
  const [hov, hoverProps] = useHover();
  const active = current === item.id;
  const iconColor = active ? 'var(--sidebar-primary)' : hov ? 'var(--fg-secondary)' : 'var(--fg-tertiary)';
  return (
    <button {...hoverProps} onClick={() => onNavigate(item.id)} style={navItemStyle(item.id, hov)} title={item.label}>
      <Icon name={item.icon} size={14} strokeWidth={active ? 2 : 1.75} color={iconColor} />
      <span style={labelStyle}>{item.label}</span>
    </button>);

};

// Nested submenu row inside the expanded sidebar — indented under its parent section.
const SidebarSubItem = ({ item, active, onNavigate }) => {
  const [hov, hoverProps] = useHover();
  const iconColor = active ? 'var(--sidebar-primary)' : hov ? 'var(--fg-secondary)' : 'var(--fg-tertiary)';
  return (
    <button {...hoverProps} onClick={() => onNavigate(item.id)} title={item.label} style={{
      display: 'flex', alignItems: 'center', gap: 9, padding: '6px 0 6px 30px', margin: '1px 8px',
      fontSize: 12.5, fontWeight: active ? 500 : 400, cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden',
      color: active ? 'var(--sidebar-primary)' : hov ? 'var(--fg)' : 'var(--sidebar-foreground)',
      background: active ? 'var(--primary-subtle)' : hov ? 'var(--accent)' : 'transparent',
      borderRadius: 'var(--radius-md)', border: 'none', width: 'calc(100% - 16px)', textAlign: 'left',
      fontFamily: 'var(--font-ui)', transition: 'color 140ms ease, background 140ms ease' }}>
      <Icon name={item.icon} size={13} strokeWidth={active ? 2 : 1.75} color={iconColor} />
      <span>{item.label}</span>
    </button>);

};

// Log out — same hover treatment, never an active state.
const LogoutItem = ({ labelStyle, open }) => {
  const [hov, hoverProps] = useHover();
  return (
    <button {...hoverProps} title="Log out" style={{
      display: 'flex', alignItems: 'center', gap: 11, padding: open ? '7px 0 7px 17px' : '7px 13px', margin: '1px 8px',
      fontSize: 13.5, color: hov ? 'var(--destructive)' : 'var(--fg-tertiary)',
      background: hov ? 'var(--accent)' : 'transparent', border: 'none',
      borderRadius: 'var(--radius-md)', width: 'calc(100% - 16px)', textAlign: 'left',
      fontFamily: 'var(--font-ui)', cursor: 'pointer',
      transition: 'color 140ms ease, background 140ms ease, box-shadow 140ms ease, transform 140ms ease',
      transform: hov ? 'translateY(-1px)' : 'translateY(0)',
      boxShadow: hov ? 'var(--shadow-sm)' : 'none' }}>
      <Icon name="log-out" size={14} strokeWidth={1.75} color={hov ? 'var(--destructive)' : 'var(--fg-tertiary)'} />
      <span style={labelStyle}>Log out</span>
    </button>);

};

const subsFor = (id) => SUBNAV[id] && SUBNAV[id].items || [];

// A nav row that pops a flyout of its sub-pages on hover (unless that section is
// already expanded inline). Reports its anchor up so the flyout can be positioned.
const FlyoutNavRow = ({ item, current, route, open, navItemStyle, labelStyle, onNavigate, onFly }) => {
  const [hov, setHov] = React.useState(false);
  const ref = React.useRef(null);
  const subs = subsFor(item.id);
  const inlineSubs = subs.filter((s) => s.id !== item.id);
  const active = current === item.id;
  const showInline = open && active && inlineSubs.length > 0;
  const iconColor = active ? 'var(--sidebar-primary)' : hov ? 'var(--fg-secondary)' : 'var(--fg-tertiary)';

  const enter = () => {
    setHov(true);
    // Fly out sub-pages for any section we are NOT already showing inline.
    if (subs.length > 0 && !showInline && ref.current) {
      const r = ref.current.getBoundingClientRect();
      onFly({ id: item.id, items: subs, top: r.top });
    } else {
      onFly(null);
    }
  };

  return (
    <div onMouseEnter={enter} onMouseLeave={() => setHov(false)}>
      <button ref={ref} onClick={() => onNavigate(item.id)} title={item.label} style={navItemStyle(item.id, hov)}>
        <Icon name={item.icon} size={14} strokeWidth={active ? 2 : 1.75} color={iconColor} />
        <span style={{ ...labelStyle, flex: 1 }}>{item.label}</span>
        {subs.length > 0 &&
        <Icon name="chevron-right" size={12} color="var(--fg-tertiary)" style={labelStyle} />
        }
      </button>
      {showInline && inlineSubs.map((s) =>
      <SidebarSubItem key={s.id} item={s} active={route === s.id} onNavigate={onNavigate} />
      )}
    </div>);

};

// Fixed popover of a section's sub-pages, anchored to the panel's right edge.
// Carries its own hover handlers so moving the cursor onto it keeps the rail open.
const SidebarFlyout = ({ fly, route, onNavigate, onEnter, onLeave }) => {
  if (!fly) return null;
  return (
    <div onMouseEnter={onEnter} onMouseLeave={onLeave}
    style={{ position: 'fixed', top: fly.top, left: PANEL_W, zIndex: 60, paddingLeft: 6 }}>
      <div style={{ minWidth: 184, background: 'var(--popover, var(--bg-surface))',
        border: '1px solid var(--border)', borderRadius: 'var(--radius-lg, 10px)',
        boxShadow: '0 12px 32px -8px rgba(0,0,0,0.28)', padding: '6px', overflow: 'hidden' }}>
        {fly.items.map((s) => {
          const active = route === s.id;
          return (
            <button key={s.id} onClick={() => onNavigate(s.id)} style={{
              display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left',
              padding: '7px 10px', margin: '1px 0', fontSize: 13, fontFamily: 'var(--font-ui)',
              fontWeight: active ? 500 : 400, cursor: 'pointer', border: 'none', borderRadius: 'var(--radius-md)',
              color: active ? 'var(--sidebar-primary)' : 'var(--sidebar-foreground)',
              background: active ? 'var(--primary-subtle)' : 'transparent',
              transition: 'background 120ms ease, color 120ms ease' }}
            onMouseEnter={(e) => {if (!active) e.currentTarget.style.background = 'var(--accent)';}}
            onMouseLeave={(e) => {if (!active) e.currentTarget.style.background = 'transparent';}}>
              <Icon name={s.icon} size={14} strokeWidth={active ? 2 : 1.75}
              color={active ? 'var(--sidebar-primary)' : 'var(--fg-tertiary)'} />
              {s.label}
            </button>);

        })}
      </div>
    </div>);

};

// Pin toggle — keeps the rail permanently expanded when on. Always visible
// (collapsed rail included) so it's discoverable without hovering first.
const PinButton = ({ pinned, onToggle, style }) => {
  const [hov, hoverProps] = useHover();
  return (
    <button {...hoverProps} onClick={onToggle} title={pinned ? 'Unpin sidebar' : 'Keep sidebar open'}
    style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30, flexShrink: 0,
      borderRadius: 'var(--radius-md)', border: '1px solid transparent', cursor: 'pointer',
      color: pinned ? 'var(--sidebar-primary)' : hov ? 'var(--fg-secondary)' : 'var(--fg-tertiary)',
      background: pinned ? 'var(--primary-subtle)' : hov ? 'var(--accent)' : 'transparent',
      transition: 'color 140ms ease, background 140ms ease, transform 140ms ease', ...style }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={pinned ? 2.2 : 1.85} strokeLinecap="round" strokeLinejoin="round"
      style={{ transform: pinned ? 'rotate(0deg)' : 'rotate(-45deg)', transition: 'transform 160ms ease' }}>
        <path d="M12 17v5" />
        <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7h1V5H8v2h1v3.76z" />
      </svg>
    </button>);

};

const Sidebar = ({ current, route, onNavigate }) => {
  const [pinned, setPinned] = React.useState(
    () => localStorage.getItem('vitalhis_sidebar_pinned') === '1'
  );
  const [hovered, setHovered] = React.useState(false);
  const [fly, setFly] = React.useState(null);
  const closeTimer = React.useRef(null);

  const open = pinned || hovered;

  // Hover-intent: a short close delay bridges the gap between the rail and the
  // flyout, so moving the cursor onto the flyout never collapses the rail.
  const cancelClose = () => {clearTimeout(closeTimer.current);};
  const openNow = () => {cancelClose();setHovered(true);};
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => {setHovered(false);setFly(null);}, 160);
  };
  React.useEffect(() => () => clearTimeout(closeTimer.current), []);

  const togglePin = () => {
    setPinned((p) => {
      const next = !p;
      localStorage.setItem('vitalhis_sidebar_pinned', next ? '1' : '0');
      if (next) setFly(null);
      return next;
    });
  };

  // Navigating closes any open flyout.
  const nav = (id) => {setFly(null);onNavigate(id);};

  // Label fades/slides in only when expanded so the collapsed rail stays icon-only.
  const labelStyle = {
    whiteSpace: 'nowrap', overflow: 'hidden',
    opacity: open ? 1 : 0,
    transform: open ? 'translateX(0)' : 'translateX(-4px)',
    transition: 'opacity 140ms ease, transform 140ms ease',
    transitionDelay: open ? '60ms' : '0ms',
    pointerEvents: 'none'
  };

  const navItemStyle = (id, hov) => {
    const active = current === id;
    return {
      display: 'flex', alignItems: 'center', gap: 11, padding: open ? '7px 12px 7px 17px' : '7px 13px',
      margin: '1px 8px', fontSize: 13.5, fontWeight: active ? 500 : 400, cursor: 'pointer',
      color: active ? 'var(--sidebar-primary)' : hov ? 'var(--fg)' : 'var(--sidebar-foreground)',
      background: active ? 'var(--primary-subtle)' : hov ? 'var(--accent)' : 'transparent',
      borderRadius: 'var(--radius-md)',
      transition: 'color 140ms ease, background 140ms ease, box-shadow 140ms ease, transform 140ms ease',
      transform: hov ? 'translateY(-1px)' : 'translateY(0)',
      boxShadow: hov ? 'var(--shadow-sm)' : 'none',
      border: 'none', width: 'calc(100% - 16px)', textAlign: 'left', fontFamily: 'var(--font-ui)'
    };
  };

  return (
    // Spacer reserves the rail's footprint. When pinned it grows to the full panel
    // width so content reflows beside it; on transient hover it stays RAIL_W and the
    // panel overlays content.
    <div style={{ width: pinned ? PANEL_W : RAIL_W, flexShrink: 0, height: '100%', position: 'relative', zIndex: 40,
      transition: 'width 180ms ease' }}>
      <div
        onMouseEnter={openNow}
        onMouseLeave={scheduleClose}
        style={{
          position: 'absolute', top: 0, left: 0, height: '100%',
          width: open ? PANEL_W : RAIL_W,
          background: 'var(--sidebar)', borderRight: '1px solid var(--sidebar-border)',
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
          transition: 'box-shadow 180ms ease, width 180ms ease',
          boxShadow: open ? '4px 0 24px -8px rgba(0,0,0,0.18)' : 'none'
        }}>

        {/* Brand + pin — ONE stable DOM structure that just restyles between
             collapsed (column: pin over logo) and open (row: logo · label · pin),
             so the panel's width transition is never interrupted by a subtree swap. */}
        <div style={{ borderBottom: '1px solid var(--sidebar-border)', marginBottom: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center',
            flexDirection: open ? 'row' : 'column',
            gap: open ? 11 : 7,
            padding: open ? '13px 9px 12px 14px' : '12px 0 11px' }}>
            <img className="brand-mark--light" src="../../assets/logo-mark.svg" width={open ? 28 : 26} height={open ? 28 : 26} alt="VitalHIS" style={{ flexShrink: 0, order: 1 }} />
            <img className="brand-mark--dark" src="../../assets/logo-mark-white.svg" width={open ? 28 : 26} height={open ? 28 : 26} alt="VitalHIS" style={{ flexShrink: 0, order: 1 }} />
            <span style={{ ...labelStyle, order: 2, flex: 1, display: open ? 'block' : 'none',
              fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 15.5,
              color: 'var(--fg)', letterSpacing: '-0.01em' }}>VitalHIS</span>
            {open && <PinButton pinned={pinned} onToggle={togglePin} style={{ order: open ? 3 : 0 }} />}
          </div>
        </div>

        {/* Nav sections */}
        <div style={{ flex: 1, paddingBottom: 8, overflowY: 'auto', overflowX: 'hidden' }}>
          {NAV_SECTIONS.map((section, si) =>
          <div key={si} style={{ marginBottom: section.label ? 4 : 0 }}>
              {section.label &&
            <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: '.09em', textTransform: 'uppercase',
              color: 'var(--fg-tertiary)', padding: '10px 16px 4px', height: open ? 'auto' : 8,
              ...labelStyle }}>
                  {section.label}
                </div>
            }
              {section.items.map((item) =>
            <FlyoutNavRow key={item.id} item={item} current={current} route={route} open={open}
            navItemStyle={navItemStyle} labelStyle={labelStyle} onNavigate={nav} onFly={setFly} />
            )}
            </div>
          )}
        </div>

        {/* Bottom */}
        <div style={{ borderTop: '1px solid var(--sidebar-border)', padding: '8px 0' }}>
          <FlyoutNavRow item={{ id: 'settings', icon: 'settings', label: 'Settings' }} current={current} route={route} open={open}
          navItemStyle={navItemStyle} labelStyle={labelStyle} onNavigate={nav} onFly={setFly} />
          <LogoutItem labelStyle={labelStyle} open={open} />
        </div>
      </div>

      {/* Flyout lives outside the rail; its own hover handlers keep the rail open. */}
      <SidebarFlyout fly={fly} route={route} onNavigate={nav}
      onEnter={cancelClose} onLeave={scheduleClose} />
    </div>);

};

// ── Submenu: contextual sub-pages per top-level section ─────────────────────────
// Route id = `<top>` for the section's main page, `<top>.<sub>` for a sub-page.
const SUBNAV = {
  dashboard: { title: 'Dashboard', items: [
    { id: 'dashboard', icon: 'layout', label: 'Overview' },
    { id: 'dashboard.activity', icon: 'activity', label: 'Activity' },
    { id: 'dashboard.reports', icon: 'bar-chart-2', label: 'Reports' }]
  },
  calendar: { title: 'Calendar', items: [
    { id: 'calendar', icon: 'calendar', label: 'Schedule' },
    { id: 'calendar.floor', icon: 'grid', label: 'Floor view' },
    { id: 'calendar.staff', icon: 'users', label: 'Staff view' },
    { id: 'calendar.client', icon: 'user', label: 'Client view' },
    { id: 'calendar.availability', icon: 'clock', label: 'Availability' }]
  },
  // No sub-pages: Upcoming / Requests / Past / Cancelled are now an in-page
  // Tabs switch on the Appointments screen itself (see pages/Appointments.jsx),
  // not separate routes — so this section is intentionally absent from SUBNAV
  // (a single top-level nav item, no flyout/chevron).
  clients: { title: 'Clients', items: [
    { id: 'clients', icon: 'users', label: 'All clients' },
    { id: 'clients.segments', icon: 'pie-chart', label: 'Segments' },
    { id: 'clients.intake', icon: 'file-text', label: 'Intake forms' },
    { id: 'clients.waitlist', icon: 'list', label: 'Waitlist' }]
  },
  staff: { title: 'Staff', items: [
    { id: 'staff', icon: 'users', label: 'Directory' },
    { id: 'staff.roles', icon: 'shield', label: 'Roles & access' },
    { id: 'staff.schedules', icon: 'calendar', label: 'Schedules' },
    { id: 'staff.timeoff', icon: 'sun', label: 'Time off' }]
  },
  locations: { title: 'Locations', items: [
    { id: 'locations', icon: 'map-pin', label: 'All locations' },
    { id: 'locations.floors', icon: 'layers', label: 'Floors' },
    { id: 'locations.rooms', icon: 'box', label: 'Rooms' },
    { id: 'locations.hours', icon: 'clock', label: 'Hours & Holidays' }]
  },
  services: { title: 'Services', items: [
    { id: 'services', icon: 'briefcase', label: 'Catalog' },
    { id: 'services.categories', icon: 'folder', label: 'Categories' },
    { id: 'services.packages', icon: 'package', label: 'Packages' }]
  },
  rates: { title: 'Rates', items: [
    { id: 'rates', icon: 'dollar-sign', label: 'Price list' },
    { id: 'rates.cards', icon: 'credit-card', label: 'Rate cards' },
    { id: 'rates.tax', icon: 'percent', label: 'Tax rules' }]
  },
  discounts: { title: 'Discounts', items: [
    { id: 'discounts', icon: 'tag', label: 'Active' },
    { id: 'discounts.coupons', icon: 'gift', label: 'Coupons' },
    { id: 'discounts.expired', icon: 'archive', label: 'Expired' }]
  },
  forms: { title: 'Forms', items: [
    { id: 'forms', icon: 'file-text', label: 'Form library' },
    { id: 'forms.templates', icon: 'grid', label: 'Templates' },
    { id: 'forms.submissions', icon: 'inbox', label: 'Submissions' }]
  },
  settings: { title: 'Settings', items: [
    { id: 'settings', icon: 'sliders', label: 'General' },
    { id: 'settings.team', icon: 'users', label: 'Team' },
    { id: 'settings.billing', icon: 'credit-card', label: 'Billing' },
    { id: 'settings.notifications', icon: 'bell', label: 'Notifications' },
    { id: 'settings.integrations', icon: 'grid', label: 'Integrations' }]
  }
};

// Resolve a route ('top' or 'top.sub') to its top-level section id.
const topOf = (route) => (route || 'dashboard').split('.')[0];
// Human label for any route id.
const labelOf = (route) => {
  const sec = SUBNAV[topOf(route)];
  const item = sec && sec.items.find((i) => i.id === route);
  return item ? item.label : route;
};

// A single submenu row — tracks hover for the same elevation/color feedback.
const SubNavItem = ({ item, active, onNavigate }) => {
  const [hov, hoverProps] = useHover();
  const iconColor = active ? 'var(--sidebar-primary)' : hov ? 'var(--fg-secondary)' : 'var(--fg-tertiary)';
  return (
    <button {...hoverProps} onClick={() => onNavigate(item.id)} style={{
      display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left',
      padding: '7px 10px', margin: '1px 0', fontSize: 13, fontFamily: 'var(--font-ui)',
      fontWeight: active ? 500 : 400, cursor: 'pointer', border: 'none',
      borderRadius: 'var(--radius-md)',
      transition: 'color 140ms ease, background 140ms ease, box-shadow 140ms ease, transform 140ms ease',
      transform: hov ? 'translateY(-1px)' : 'translateY(0)',
      boxShadow: hov ? 'var(--shadow-sm)' : 'none',
      color: active ? 'var(--sidebar-primary)' : hov ? 'var(--fg)' : 'var(--sidebar-foreground)',
      background: active ? 'var(--primary-subtle)' : hov ? 'var(--accent)' : 'transparent' }}>
      <Icon name={item.icon} size={14} strokeWidth={active ? 2 : 1.75} color={iconColor} />
      {item.label}
    </button>);

};

const SubNav = ({ route, onNavigate }) => {
  const top = topOf(route);
  const section = SUBNAV[top];
  if (!section) return null;

  return (
    <div style={{ width: 216, flexShrink: 0, height: '100%', background: 'var(--bg-surface)',
      borderRight: '1px solid var(--border)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* Section header */}
      <div style={{ height: 52, flexShrink: 0, display: 'flex', alignItems: 'center', padding: '0 16px',
        borderBottom: '1px solid var(--border)' }}>
        <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 15,
          color: 'var(--fg)', letterSpacing: '-0.01em' }}>{section.title}</span>
      </div>
      {/* Items */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '10px 8px' }}>
        {section.items.map((item) =>
        <SubNavItem key={item.id} item={item} active={route === item.id} onNavigate={onNavigate} />
        )}
      </div>
    </div>);

};

const SCREEN_LABELS = {
  dashboard: 'Dashboard', calendar: 'Calendar', appointments: 'Appointments',
  clients: 'Clients', staff: 'Staff', locations: 'Locations', rooms: 'Rooms',
  services: 'Services', rates: 'Rates', invoices: 'Invoices', discounts: 'Discounts', forms: 'Forms',
  settings: 'Settings'
};

// Header icon button (theme, notifications) — hover lifts + tints border/icon.
const HeaderIconButton = ({ icon, onClick, title, dot }) => {
  const [hov, hoverProps] = useHover();
  return (
    <button {...hoverProps} onClick={onClick} title={title} style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32,
      borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', position: 'relative',
      background: hov ? 'var(--accent)' : 'var(--bg-surface)', cursor: 'pointer',
      color: hov ? 'var(--fg)' : 'var(--fg-secondary)',
      transition: 'color 140ms ease, background 140ms ease, box-shadow 140ms ease, transform 140ms ease',
      transform: hov ? 'translateY(-1px)' : 'translateY(0)',
      boxShadow: hov ? 'var(--shadow-sm)' : 'none' }}>
      <Icon name={icon} size={15} />
      {dot && <span style={{ position: 'absolute', top: 6, right: 7, width: 6, height: 6, borderRadius: '50%',
        background: 'var(--destructive)', border: '1.5px solid var(--bg-surface)' }} />}
    </button>);

};

// User menu — hover gives the same subtle surface lift.
const UserMenu = () => {
  const [hov, hoverProps] = useHover();
  return (
    <div {...hoverProps} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 8px',
      borderRadius: 'var(--radius-md)', cursor: 'pointer',
      background: hov ? 'var(--accent)' : 'transparent',
      transition: 'background 140ms ease, box-shadow 140ms ease, transform 140ms ease',
      transform: hov ? 'translateY(-1px)' : 'translateY(0)',
      boxShadow: hov ? 'var(--shadow-sm)' : 'none' }}>
      <Avatar name="Alex Morgan" size={28} />
      <div style={{ lineHeight: 1 }}>
        <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--fg)' }}>Alex Morgan</div>
        <div style={{ fontSize: 11, color: 'var(--fg-tertiary)' }}>Administrator</div>
      </div>
      <Icon name="chevron-down" size={13} color="var(--fg-tertiary)" />
    </div>);

};

const BreadcrumbCrumb = ({ children, onClick, current }) => {
  const [hover, setHover] = React.useState(false);
  if (!onClick) return <span style={{ color: 'var(--fg)', fontWeight: 500 }}>{children}</span>;
  return (
    <span onClick={onClick} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
    style={{ cursor: 'pointer', color: hover ? 'var(--primary)' : 'var(--fg-secondary)',
      fontWeight: 400, textDecoration: 'none' }}>
      {children}
    </span>);

};

const AppHeader = ({ current, theme, onThemeToggle, onNavigate }) => {
  const top = topOf(current);
  const isSub = current !== top;
  const sectionTitle = SUBNAV[top] && SUBNAV[top].title || SCREEN_LABELS[top] || top;
  const go = (route) => onNavigate && onNavigate(route);
  return (
    <div style={{ height: 52, background: 'var(--bg-surface)', borderBottom: '1px solid var(--border)',
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 24px',
      flexShrink: 0 }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--fg-secondary)' }}>
      <BreadcrumbCrumb onClick={onNavigate ? () => go('dashboard') : null}>VitalHIS</BreadcrumbCrumb>
      <Icon name="chevron-right" size={12} color="var(--fg-tertiary)" />
      {isSub ?
        <BreadcrumbCrumb onClick={onNavigate ? () => go(top) : null}>{sectionTitle}</BreadcrumbCrumb> :

        <span style={{ color: 'var(--fg)', fontWeight: 500 }}>{sectionTitle}</span>
        }
      {isSub && <>
        <Icon name="chevron-right" size={12} color="var(--fg-tertiary)" />
        <span style={{ color: 'var(--fg)', fontWeight: 500 }}>{labelOf(current)}</span>
      </>}
    </div>
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <HeaderIconButton icon={theme === 'dark' ? 'sun' : 'moon'} onClick={onThemeToggle} title="Toggle theme" />
      <HeaderIconButton icon="bell" title="Notifications" dot />
      <UserMenu />
    </div>
  </div>);

};

Object.assign(window, { Sidebar, SubNav, AppHeader, SUBNAV, topOf, labelOf });