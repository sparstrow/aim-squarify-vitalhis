// TabStrip.jsx — browser-style multi-tab workspace strip that sits ABOVE the
// sidebar + header (desktop only). Each tab holds one open page ROUTE; the active
// tab drives the rendered screen. State (the tab list + active id) is owned by the
// App shell (index.html) and persisted there; this file is the presentation +
// interaction layer: select, close (× / middle-click), new (+), drag-reorder, and
// a right-click context menu (Close / Close others / Close to the right /
// Duplicate / Close all).
//
// HIPAA: tabs persist only page-route strings (e.g. "clients", "appointments.past")
// — never a patient/record identifier — so localStorage carries no PHI, same as the
// pre-existing `vitalhis_screen` key. If record-level tabs are added later, the
// stored identifier becomes a PHI locator and must follow minimum-necessary +
// audit + not be persisted in plaintext client storage (see docs/tabs/README.md).
// RBAC: a tab is just a route; every screen keeps enforcing its own role gates, and
// "+" opens the always-permitted Dashboard, so the strip adds no new access surface.
// Globals in: Icon, useHover (shared.jsx); SUBNAV, topOf, labelOf (Navigation.jsx).

// Section icon per top-level route (nicer than borrowing the first sub-item's icon).
const TAB_TOP_ICON = {
  dashboard: 'home', calendar: 'calendar', appointments: 'clock', clients: 'users',
  staff: 'user', locations: 'map-pin', forms: 'clipboard', services: 'briefcase',
  rates: 'dollar-sign', discounts: 'tag', invoices: 'file-text', settings: 'settings',
};
// Resolve a route to a tab label + icon. Sub-routes show the specific sub-page's
// label/icon; section roots show the section label + its section icon. Reads the
// live (terminology-aware) SUBNAV/labelOf so tab titles follow Settings renames.
const tabMeta = (route) => {
  const top = (window.topOf ? window.topOf(route) : (route || 'dashboard').split('.')[0]);
  const sec = window.SUBNAV && window.SUBNAV[top];
  const isRoot = route === top;
  const item = sec && sec.items && sec.items.find((i) => i.id === route);
  const icon = isRoot ? (TAB_TOP_ICON[top] || (item && item.icon) || 'square') : ((item && item.icon) || TAB_TOP_ICON[top] || 'square');
  const label = (window.labelOf ? window.labelOf(route) : route) || 'Untitled';
  const title = isRoot ? ((sec && sec.title) || label) : label;
  return { icon, title };
};

// ── right-click tab context menu ────────────────────────────────────────────────
const TabContextMenu = ({ menu, count, index, onClose, actions }) => {
  const ref = React.useRef(null);
  const [pos, setPos] = React.useState({ left: menu.x, top: menu.y });
  React.useEffect(() => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.min(menu.x, window.innerWidth - r.width - 8), top: Math.min(menu.y, window.innerHeight - r.height - 8) });
  }, []);
  React.useEffect(() => {
    const close = () => onClose();
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', close); document.addEventListener('scroll', close, true);
    window.addEventListener('resize', close); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); document.removeEventListener('keydown', key); };
  }, []);
  const Item = ({ icon, label, danger, disabled, onClick }) => (
    <button disabled={disabled} onClick={disabled ? undefined : onClick}
      style={{ display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '7px 10px', border: 'none', background: 'transparent', borderRadius: 'var(--radius-md)', cursor: disabled ? 'not-allowed' : 'pointer', textAlign: 'left', fontSize: 12.5, fontFamily: 'var(--font-ui)', color: disabled ? 'var(--fg-tertiary)' : danger ? 'var(--destructive)' : 'var(--fg)', opacity: disabled ? 0.6 : 1, transition: 'background var(--dur-instant, 90ms) var(--ease-standard, ease)' }}
      onMouseEnter={(e) => { if (!disabled) e.currentTarget.style.background = 'var(--accent)'; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}>
      <Icon name={icon} size={14} color={disabled ? 'var(--fg-tertiary)' : danger ? 'var(--destructive)' : 'var(--fg-tertiary)'} />{label}
    </button>
  );
  const divider = <div style={{ height: 1, background: 'var(--border)', margin: '5px 6px' }} />;
  return ReactDOM.createPortal(
    <div ref={ref} className="sx-modal-in" onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}
      style={{ position: 'fixed', left: pos.left, top: pos.top, zIndex: 1200, width: 210, background: 'var(--popover, var(--bg-elevated, var(--bg-surface)))', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-xl, 0 12px 32px -8px rgba(0,0,0,.3))', padding: 5 }}>
      <Item icon="copy" label="Duplicate tab" onClick={() => { actions.onDuplicate(menu.tid); onClose(); }} />
      {divider}
      <Item icon="x" label="Close tab" onClick={() => { actions.onCloseTab(menu.tid); onClose(); }} />
      <Item icon="minimize-2" label="Close other tabs" disabled={count <= 1} onClick={() => { actions.onCloseOthers(menu.tid); onClose(); }} />
      <Item icon="chevrons-right" label="Close tabs to the right" disabled={index >= count - 1} onClick={() => { actions.onCloseRight(menu.tid); onClose(); }} />
      {divider}
      <Item icon="x-square" label="Close all tabs" danger onClick={() => { actions.onCloseAll(); onClose(); }} />
    </div>, document.body);
};

// ── one tab ─────────────────────────────────────────────────────────────────────
const WorkspaceTab = ({ tab, active, dragging, elRef, onPointerDown, onSelect, onClose, onContext }) => {
  const [hov, hoverProps] = useHover();
  const { icon, title } = tabMeta(tab.route);
  const showClose = hov || active;
  return (
    <div ref={elRef} {...hoverProps}
      onPointerDown={(e) => onPointerDown(e, tab.tid)}
      onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onClose(tab.tid); } }}
      onContextMenu={(e) => { e.preventDefault(); onContext(e, tab.tid); }}
      title={title}
      style={{
        display: 'flex', alignItems: 'center', gap: 8, height: 32, flexShrink: 0,
        padding: '0 8px 0 11px', maxWidth: 210, minWidth: 116, position: 'relative',
        borderRadius: 'var(--radius-md) var(--radius-md) 0 0',
        borderWidth: '1px 1px 0 1px', borderStyle: 'solid', borderColor: active ? 'var(--border)' : 'transparent',
        background: active ? 'var(--bg-surface)' : (hov ? 'var(--accent)' : 'transparent'),
        color: active ? 'var(--fg)' : 'var(--fg-secondary)',
        cursor: dragging ? 'grabbing' : 'default', userSelect: 'none',
        opacity: dragging ? 0.75 : 1,
        boxShadow: dragging ? 'var(--shadow-md, 0 8px 20px -6px rgba(0,0,0,.28))' : 'none',
        transition: 'background var(--dur-fast, 140ms) var(--ease-standard, ease), color var(--dur-fast, 140ms) var(--ease-standard, ease), border-color var(--dur-fast, 140ms) var(--ease-standard, ease)',
      }}>
      {/* active tab's bottom edge merges into the content surface below */}
      {active && <span style={{ position: 'absolute', left: 0, right: 0, bottom: -1, height: 2, background: 'var(--bg-surface)' }} />}
      <Icon name={icon} size={13.5} strokeWidth={active ? 2 : 1.75} color={active ? 'var(--primary)' : 'var(--fg-tertiary)'} style={{ flexShrink: 0 }} />
      <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: active ? 550 : 400, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</span>
      <button onClick={(e) => { e.stopPropagation(); onClose(tab.tid); }} onPointerDown={(e) => e.stopPropagation()}
        title="Close tab" tabIndex={-1}
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center', width: 18, height: 18, flexShrink: 0,
          border: 'none', borderRadius: 'var(--radius-sm, 6px)', background: 'transparent', cursor: 'pointer',
          color: 'var(--fg-tertiary)', opacity: showClose ? 1 : 0, pointerEvents: showClose ? 'auto' : 'none',
          transition: 'opacity var(--dur-fast, 140ms) var(--ease-standard, ease), background var(--dur-instant, 90ms) var(--ease-standard, ease)',
        }}
        onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--destructive-subtle, var(--muted))'; e.currentTarget.style.color = 'var(--destructive)'; }}
        onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--fg-tertiary)'; }}>
        <Icon name="x" size={12} />
      </button>
    </div>
  );
};

// ── the strip ────────────────────────────────────────────────────────────────────
const TabStrip = ({ tabs, activeTid, actions }) => {
  const scrollRef = React.useRef(null);
  const els = React.useRef(new Map());
  const drag = React.useRef(null);
  const [dragTid, setDragTid] = React.useState(null);
  const [menu, setMenu] = React.useState(null); // { x, y, tid }

  // keep the active tab in view when it changes (e.g. via keyboard switch)
  React.useEffect(() => {
    const el = els.current.get(activeTid);
    if (el && el.scrollIntoView) el.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [activeTid, tabs.length]);

  const endDrag = (e) => {
    const d = drag.current; drag.current = null;
    window.removeEventListener('pointermove', onDragMove);
    window.removeEventListener('pointerup', endDrag);
    document.body.style.userSelect = '';
    setDragTid(null);
    if (d && !d.moved) actions.onSelect(d.tid); // a plain press = select
  };
  const onDragMove = (e) => {
    const d = drag.current; if (!d) return;
    if (!d.moved) {
      if (Math.abs(e.clientX - d.startX) < 5) return;
      d.moved = true; setDragTid(d.tid); document.body.style.userSelect = 'none';
    }
    // insertion index = number of *other* tabs whose horizontal midpoint sits left of the cursor
    const order = [...els.current.entries()]
      .map(([tid, el]) => ({ tid, mid: (() => { const r = el.getBoundingClientRect(); return r.left + r.width / 2; })() }))
      .sort((a, b) => a.mid - b.mid);
    const toIndex = order.filter((o) => o.tid !== d.tid && o.mid < e.clientX).length;
    actions.onMove(d.tid, toIndex);
  };
  const onPointerDown = (e, tid) => {
    if (e.button !== 0) return; // left button only
    drag.current = { tid, startX: e.clientX, moved: false };
    window.addEventListener('pointermove', onDragMove);
    window.addEventListener('pointerup', endDrag);
  };
  React.useEffect(() => () => { window.removeEventListener('pointermove', onDragMove); window.removeEventListener('pointerup', endDrag); }, []);

  return (
    <div style={{ display: 'flex', alignItems: 'stretch', height: 40, flexShrink: 0,
      background: 'var(--bg-base)', borderBottom: '1px solid var(--border)', paddingLeft: 8, paddingRight: 8 }}>
      <div ref={scrollRef} className="vh-tabstrip-scroll" style={{ display: 'flex', alignItems: 'flex-end', gap: 2, flex: 1, minWidth: 0, overflowX: 'auto', overflowY: 'hidden', paddingTop: 8 }}>
        {tabs.map((tab) => (
          <WorkspaceTab key={tab.tid} tab={tab} active={tab.tid === activeTid} dragging={dragTid === tab.tid}
            elRef={(n) => { if (n) els.current.set(tab.tid, n); else els.current.delete(tab.tid); }}
            onPointerDown={onPointerDown} onSelect={actions.onSelect} onClose={actions.onCloseTab}
            onContext={(e, tid) => setMenu({ x: e.clientX, y: e.clientY, tid })} />
        ))}
        <button onClick={actions.onNew} title="New tab (⌘T)"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30, flexShrink: 0, marginBottom: 1, marginLeft: 2,
            border: 'none', borderRadius: 'var(--radius-md)', background: 'transparent', color: 'var(--fg-tertiary)', cursor: 'pointer',
            transition: 'background var(--dur-fast, 140ms) var(--ease-standard, ease), color var(--dur-fast, 140ms) var(--ease-standard, ease)' }}
          onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--accent)'; e.currentTarget.style.color = 'var(--fg)'; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--fg-tertiary)'; }}>
          <Icon name="plus" size={16} />
        </button>
      </div>
      {menu && <TabContextMenu menu={menu} count={tabs.length} index={tabs.findIndex((t) => t.tid === menu.tid)} onClose={() => setMenu(null)} actions={actions} />}
    </div>
  );
};

Object.assign(window, { TabStrip, tabMeta });
