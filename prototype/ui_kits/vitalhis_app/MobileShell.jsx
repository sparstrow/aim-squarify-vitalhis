// MobileShell.jsx — VitalHIS phone shell
// Replaces the desktop sidebar + header when the Platform tweak is "mobile".
// Fills the viewport with a phone-native layout:
//   • Top app bar   — hamburger (full nav drawer) · page title · theme · notifications
//   • Content       — the same page components render here, scrollable
//   • Bottom tabs   — 4 primary destinations + "More" (opens a bottom sheet)
//   • Left drawer   — the complete navigation (every section + sub-page)
// Globals used: Icon, Avatar, useHover (shared.jsx) · NAV_SECTIONS, SUBNAV,
//   topOf, labelOf (Navigation.jsx).

// Primary bottom-tab destinations. Everything else lives under "More".
const buildMobileTabs = (cfg) => [
  { id: 'dashboard', icon: 'home',      label: 'Home' },
  { id: 'calendar',  icon: 'calendar',  label: 'Calendar' },
  { id: 'clients',   icon: 'users',     label: term('client', 'plural', cfg) },
  { id: 'invoices',  icon: 'file-text', label: 'Invoices' },
];

// Sections/pages surfaced in the "More" sheet (all non-primary destinations).
const buildMobileMore = (cfg) => [
  { id: 'appointments', icon: 'clock',       label: term('appointment', 'plural', cfg) },
  { id: 'staff',        icon: 'user',        label: 'Staff' },
  { id: 'locations',    icon: 'map-pin',     label: 'Locations' },
  { id: 'forms',        icon: 'clipboard',   label: 'Forms' },
  { id: 'services',     icon: 'briefcase',   label: term('service', 'plural', cfg) },
  { id: 'rates',        icon: 'dollar-sign', label: 'Rates' },
  { id: 'discounts',    icon: 'tag',         label: 'Discounts' },
  { id: 'settings',     icon: 'settings',    label: 'Settings' },
];

// ── Top app bar ────────────────────────────────────────────────────────────
const MobileTopBar = ({ title, onMenu, theme, onThemeToggle }) => (
  <header style={{
    height: 54, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6,
    padding: '0 6px 0 4px', background: 'var(--bg-surface)',
    borderBottom: '1px solid var(--border)', position: 'relative', zIndex: 20 }}>
    <MobileIconBtn icon="menu" onClick={onMenu} title="Menu" size={20} />
    <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
      <span style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 600,
        color: 'var(--fg)', letterSpacing: '-0.01em', whiteSpace: 'nowrap',
        overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</span>
    </div>
    <MobileIconBtn icon={theme === 'dark' ? 'sun' : 'moon'} onClick={onThemeToggle} title="Toggle theme" />
    <MobileIconBtn icon="bell" title="Notifications" dot />
  </header>
);

const MobileIconBtn = ({ icon, onClick, title, dot, size = 18 }) => {
  const [hov, hoverProps] = useHover();
  return (
    <button {...hoverProps} onClick={onClick} title={title} style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      width: 40, height: 40, flexShrink: 0, borderRadius: 'var(--radius-md)',
      border: 'none', position: 'relative', cursor: 'pointer',
      background: hov ? 'var(--accent)' : 'transparent',
      color: hov ? 'var(--fg)' : 'var(--fg-secondary)',
      transition: 'background 140ms ease, color 140ms ease' }}>
      <Icon name={icon} size={size} />
      {dot && <span style={{ position: 'absolute', top: 9, right: 10, width: 7, height: 7,
        borderRadius: '50%', background: 'var(--destructive)', border: '1.5px solid var(--bg-surface)' }} />}
    </button>
  );
};

// ── Bottom tab bar ─────────────────────────────────────────────────────────
const MobileTab = ({ item, active, onClick }) => (
  <button onClick={onClick} style={{
    flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3,
    padding: '8px 0 6px', border: 'none', background: 'transparent', cursor: 'pointer',
    color: active ? 'var(--primary)' : 'var(--fg-tertiary)',
    transition: 'color 140ms ease' }}>
    <Icon name={item.icon} size={21} strokeWidth={active ? 2.1 : 1.75} />
    <span style={{ fontSize: 10.5, fontWeight: active ? 600 : 500, fontFamily: 'var(--font-ui)',
      letterSpacing: '0.01em' }}>{item.label}</span>
  </button>
);

const MobileTabBar = ({ current, onNavigate, onMore, moreActive, tabs }) => (
  <nav style={{
    flexShrink: 0, display: 'flex', alignItems: 'stretch',
    background: 'var(--bg-surface)', borderTop: '1px solid var(--border)',
    paddingBottom: 'env(safe-area-inset-bottom, 0px)', position: 'relative', zIndex: 20,
    boxShadow: '0 -1px 3px rgba(0,0,0,0.04)' }}>
    {tabs.map(t => (
      <MobileTab key={t.id} item={t} active={current === t.id && !moreActive}
        onClick={() => onNavigate(t.id)} />
    ))}
    <MobileTab item={{ icon: 'grid', label: 'More' }} active={moreActive} onClick={onMore} />
  </nav>
);

// ── Slide-over backdrop ────────────────────────────────────────────────────
const Scrim = ({ show, onClick }) => (
  <div onClick={onClick} style={{
    position: 'absolute', inset: 0, zIndex: 40,
    background: 'rgba(0,0,0,0.42)',
    opacity: show ? 1 : 0, pointerEvents: show ? 'auto' : 'none',
    transition: 'opacity 220ms ease' }} />
);

// ── Left navigation drawer (full nav) ──────────────────────────────────────
const DrawerRow = ({ item, active, onClick, indent }) => {
  const [hov, hoverProps] = useHover();
  return (
    <button {...hoverProps} onClick={onClick} style={{
      display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left',
      padding: `10px 14px 10px ${indent ? 34 : 14}px`, border: 'none', cursor: 'pointer',
      borderRadius: 'var(--radius-md)', margin: '1px 0', fontFamily: 'var(--font-ui)',
      fontSize: indent ? 13.5 : 14.5, fontWeight: active ? 600 : 450, whiteSpace: 'nowrap',
      color: active ? 'var(--sidebar-primary)' : (hov ? 'var(--fg)' : 'var(--sidebar-foreground)'),
      background: active ? 'var(--primary-subtle)' : (hov ? 'var(--accent)' : 'transparent'),
      transition: 'background 140ms ease, color 140ms ease' }}>
      <Icon name={item.icon} size={indent ? 15 : 17} strokeWidth={active ? 2 : 1.75}
        color={active ? 'var(--sidebar-primary)' : 'var(--fg-tertiary)'} />
      <span>{item.label}</span>
    </button>
  );
};

const MobileDrawer = ({ show, current, route, onNavigate, onClose }) => (
  <>
    <Scrim show={show} onClick={onClose} />
    <aside style={{
      position: 'absolute', top: 0, left: 0, bottom: 0, width: 'min(84vw, 320px)', zIndex: 50,
      background: 'var(--sidebar)', borderRight: '1px solid var(--sidebar-border)',
      display: 'flex', flexDirection: 'column',
      transform: show ? 'translateX(0)' : 'translateX(-102%)',
      transition: 'transform 260ms cubic-bezier(.32,.72,0,1)',
      boxShadow: show ? '4px 0 32px -8px rgba(0,0,0,0.3)' : 'none' }}>
      {/* Brand */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '16px 16px 14px',
        borderBottom: '1px solid var(--sidebar-border)' }}>
        <img className="brand-mark--light" src="../../assets/logo-mark.svg" width={28} height={28} alt="VitalHIS" style={{ flexShrink: 0 }} />
        <img className="brand-mark--dark" src="../../assets/logo-mark-white.svg" width={28} height={28} alt="VitalHIS" style={{ flexShrink: 0 }} />
        <span style={{ flex: 1, fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 17,
          color: 'var(--fg)', letterSpacing: '-0.01em' }}>VitalHIS</span>
        <MobileIconBtn icon="x" onClick={onClose} title="Close" size={19} />
      </div>
      {/* Nav */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '10px 10px 4px' }}>
        {NAV_SECTIONS.map((section, si) => (
          <div key={si} style={{ marginBottom: 6 }}>
            {section.label && (
              <div style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: '.08em',
                textTransform: 'uppercase', color: 'var(--fg-tertiary)', padding: '12px 14px 4px' }}>
                {section.label}
              </div>
            )}
            {section.items.map(item => (
              <DrawerRow key={item.id} item={item} active={current === item.id}
                onClick={() => onNavigate(item.id)} />
            ))}
          </div>
        ))}
      </div>
      {/* Footer: settings + logout */}
      <div style={{ borderTop: '1px solid var(--sidebar-border)', padding: '8px 10px' }}>
        <DrawerRow item={{ id: 'settings', icon: 'settings', label: 'Settings' }}
          active={current === 'settings'} onClick={() => onNavigate('settings')} />
        <LogoutRow />
      </div>
    </aside>
  </>
);

const LogoutRow = () => {
  const [hov, hoverProps] = useHover();
  return (
    <button {...hoverProps} title="Log out" style={{
      display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left',
      padding: '10px 14px', border: 'none', cursor: 'pointer', borderRadius: 'var(--radius-md)',
      margin: '1px 0', fontFamily: 'var(--font-ui)', fontSize: 14.5, fontWeight: 450, whiteSpace: 'nowrap',
      color: hov ? 'var(--destructive)' : 'var(--fg-tertiary)',
      background: hov ? 'var(--accent)' : 'transparent', transition: 'background 140ms ease, color 140ms ease' }}>
      <Icon name="log-out" size={17} color={hov ? 'var(--destructive)' : 'var(--fg-tertiary)'} />
      <span>Log out</span>
    </button>
  );
};

// ── "More" bottom sheet ────────────────────────────────────────────────────
const MoreTile = ({ item, active, onClick }) => {
  const [hov, hoverProps] = useHover();
  return (
    <button {...hoverProps} onClick={onClick} style={{
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      gap: 9, padding: '18px 8px', border: '1px solid var(--border)', cursor: 'pointer',
      borderRadius: 'var(--radius-lg)', fontFamily: 'var(--font-ui)',
      background: active ? 'var(--primary-subtle)' : (hov ? 'var(--accent)' : 'var(--bg-surface)'),
      transition: 'background 140ms ease, transform 140ms ease, box-shadow 140ms ease',
      transform: hov ? 'translateY(-2px)' : 'translateY(0)',
      boxShadow: hov ? 'var(--shadow-sm)' : 'none' }}>
      <div style={{ width: 40, height: 40, borderRadius: 'var(--radius-md)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: active ? 'var(--primary)' : 'var(--muted)' }}>
        <Icon name={item.icon} size={19}
          color={active ? 'var(--primary-fg)' : 'var(--fg-secondary)'} strokeWidth={1.9} />
      </div>
      <span style={{ fontSize: 12.5, fontWeight: 500,
        color: active ? 'var(--sidebar-primary)' : 'var(--fg)' }}>{item.label}</span>
    </button>
  );
};

const MobileMoreSheet = ({ show, current, onNavigate, onClose, items }) => (
  <>
    <Scrim show={show} onClick={onClose} />
    <section style={{
      position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 50,
      background: 'var(--bg-surface)', borderTop: '1px solid var(--border)',
      borderTopLeftRadius: 20, borderTopRightRadius: 20,
      paddingBottom: 'env(safe-area-inset-bottom, 0px)',
      transform: show ? 'translateY(0)' : 'translateY(102%)',
      transition: 'transform 300ms cubic-bezier(.32,.72,0,1)',
      boxShadow: '0 -12px 40px -8px rgba(0,0,0,0.28)' }}>
      <div style={{ display: 'flex', justifyContent: 'center', padding: '10px 0 2px' }}>
        <div style={{ width: 38, height: 4, borderRadius: 99, background: 'var(--border)' }} />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '6px 16px 10px' }}>
        <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600,
          color: 'var(--fg)' }}>More</span>
        <MobileIconBtn icon="x" onClick={onClose} title="Close" size={19} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10,
        padding: '4px 16px 20px' }}>
        {items.map(item => (
          <MoreTile key={item.id} item={item} active={current === item.id}
            onClick={() => onNavigate(item.id)} />
        ))}
      </div>
    </section>
  </>
);

// ── Shell ──────────────────────────────────────────────────────────────────
// `title` is the current section label; `children` is the rendered screen.
const MobileShell = ({ current, route, title, theme, onThemeToggle, onNavigate, children }) => {
  const cfg = useTerms();
  const mobileTabs = buildMobileTabs(cfg);
  const mobileMore = buildMobileMore(cfg);
  const [drawer, setDrawer] = React.useState(false);
  const [more, setMore] = React.useState(false);
  const mainRef = React.useRef(null);

  // Close overlays + scroll to top whenever the destination changes.
  React.useEffect(() => {
    setDrawer(false); setMore(false);
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [route]);

  const go = (id) => { onNavigate(id); setDrawer(false); setMore(false); };
  const inMore = mobileMore.some(m => m.id === current);

  return (
    <div style={{
      position: 'relative', width: '100%', height: '100%', overflow: 'hidden',
      display: 'flex', flexDirection: 'column', background: 'var(--bg-base)' }}>
      <MobileTopBar title={title} onMenu={() => setDrawer(true)}
        theme={theme} onThemeToggle={onThemeToggle} />

      <main ref={mainRef} className="vh-mobile-main" data-vh-mobile="1"
        style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', WebkitOverflowScrolling: 'touch' }}>
        <VHPlatformContext.Provider value={true}>{children}</VHPlatformContext.Provider>
      </main>

      <MobileTabBar current={current} moreActive={inMore || more} tabs={mobileTabs}
        onNavigate={go} onMore={() => setMore(m => !m)} />

      <MobileDrawer show={drawer} current={current} route={route}
        onNavigate={go} onClose={() => setDrawer(false)} />
      <MobileMoreSheet show={more} current={current} items={mobileMore}
        onNavigate={go} onClose={() => setMore(false)} />
    </div>
  );
};

window.MobileShell = MobileShell;
