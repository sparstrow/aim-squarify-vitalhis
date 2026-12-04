// pages/Shortcuts.jsx — keyboard-shortcut SINGLE SOURCE OF TRUTH + reference page.
//
// window.SHORTCUTS is the one registry every shortcut in the app must be listed
// in. The reference overlay (ShortcutsOverlay) renders straight from it, so it is
// ALWAYS up to date: implementing a new shortcut anywhere = adding its entry here
// in the same turn (see docs/keyboard-shortcuts/README.md and CLAUDE.md). Do not
// hand-maintain a second list of shortcuts — render from this one.
//
// Opened anywhere via the `?` key or the header keyboard button (both dispatch /
// listen for the 'vh-open-shortcuts' event); also findable in the ⌘K palette.
// Globals in: Icon (shared.jsx). Exports: SHORTCUTS, ShortcutsOverlay.

// scope: display group. page: the route this scope belongs to (used to highlight
// the section for the page you're currently on). items[].keys render as <kbd>s;
// alt = an alternative chord shown after "or"; note = a small caveat (e.g. RBAC).
window.SHORTCUTS = [
  { scope: 'Global', page: null, items: [
    { keys: ['⌘', 'K'], alt: ['Ctrl', 'K'], desc: 'Open command palette — jump to any page or record' },
    { keys: ['?'], desc: 'Open this keyboard-shortcuts reference' },
    { keys: ['Esc'], desc: 'Close the open dialog, drawer, menu, or this reference' },
  ] },
  { scope: 'Tabs', page: null, items: [
    { keys: ['⌘', 'T'], alt: ['Ctrl', 'T'], desc: 'Open a new tab (Dashboard)', note: 'Desktop workspace. In a normal browser tab this chord may be captured by the browser itself.' },
    { keys: ['⌘', 'W'], alt: ['Ctrl', 'W'], desc: 'Close the active tab', note: 'Closing the last tab reopens a fresh Dashboard tab. Browser may capture this chord.' },
    { keys: ['Ctrl', 'Tab'], desc: 'Switch to the next tab', note: 'Add Shift to go to the previous tab.' },
    { keys: ['⌘', '1'], alt: ['Ctrl', '1'], desc: 'Jump to tab by position — 1–8 select that tab, 9 selects the last' },
    { keys: ['Ctrl', '⌘-click'], desc: 'Ctrl/⌘-click or middle-click a sidebar item to open it in a new tab' },
  ] },
  { scope: 'Client form', page: 'clients', items: [
    { keys: ['⌘', 'S'], alt: ['Ctrl', 'S'], desc: 'Save the client record', note: 'While the full-page client create/edit form is open. Blocked if required fields are missing — the form jumps to the first error.' },
    { keys: ['Esc'], desc: 'Leave the client form', note: 'Prompts to discard when there are unsaved changes.' },
  ] },
  { scope: 'Appointments', page: 'appointments', items: [
    { keys: ['/'], desc: 'Focus the search box' },
    { keys: ['N'], desc: 'New appointment', note: 'Booking permission required' },
    { keys: ['J'], alt: ['↓'], desc: 'Move focus to the next row', note: 'While the detail panel is docked, also updates it to the focused row live' },
    { keys: ['K'], alt: ['↑'], desc: 'Move focus to the previous row', note: 'While the detail panel is docked, also updates it to the focused row live' },
    { keys: ['Enter'], desc: 'Open the focused appointment' },
    { keys: ['E'], desc: 'Edit the focused appointment', note: 'Booking permission required' },
    { keys: ['X'], desc: 'Select / deselect the focused row', note: 'Booking permission required' },
    { keys: ['D'], desc: 'Duplicate the focused appointment', note: 'Booking permission required. The copy is flagged as an exact duplicate until you edit or delete it.' },
    { keys: ['Delete'], alt: ['Backspace'], desc: 'Delete the selected rows, or the focused appointment', note: 'Administrator / Owner / Practice manager only — opens a confirm dialog; deletion is audit-logged.' },
  ] },
];

const Kbd = ({ children }) => (
  <kbd style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 22, height: 22, padding: '0 6px',
    fontFamily: 'var(--font-mono, monospace)', fontSize: 11.5, fontWeight: 600, color: 'var(--fg-secondary)',
    background: 'var(--bg-surface)', border: '1px solid var(--border)', borderBottomWidth: 2, borderRadius: 'var(--radius-sm, 6px)',
    boxShadow: 'var(--shadow-xs)', lineHeight: 1 }}>{children}</kbd>
);

const ShortcutChord = ({ keys, alt }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
    {keys.map((k, i) => <Kbd key={i}>{k}</Kbd>)}
    {alt && <><span style={{ fontSize: 11, color: 'var(--fg-tertiary)', margin: '0 2px' }}>or</span>{alt.map((k, i) => <Kbd key={'a' + i}>{k}</Kbd>)}</>}
  </span>
);

// Full-screen reference. Rendered once at the app root; self-manages open state.
const ShortcutsOverlay = ({ current }) => {
  const [open, setOpen] = React.useState(false);
  const activeScope = (() => { const top = (current || '').split('.')[0]; const g = (window.SHORTCUTS || []).find((s) => s.page === top); return g ? g.scope : null; })();

  React.useEffect(() => {
    const typing = (t) => t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
    const onKey = (e) => {
      if (e.key === 'Escape') { setOpen(false); return; }
      if (e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e.target)) { e.preventDefault(); setOpen((o) => !o); }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('vh-open-shortcuts', onOpen);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('vh-open-shortcuts', onOpen); };
  }, []);

  if (!open) return null;
  const groups = window.SHORTCUTS || [];
  return (
    <div onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
      style={{ position: 'fixed', inset: 0, zIndex: 320, background: 'rgba(15,23,42,.42)', backdropFilter: 'blur(2px)',
        display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: '10vh',
        animation: 'ksFade var(--dur-fast, 140ms) var(--ease-decelerate, ease-out)' }}>
      <style>{`@keyframes ksFade{from{opacity:0}to{opacity:1}}@keyframes ksPop{from{opacity:0;transform:translateY(8px) scale(.985)}to{opacity:1;transform:none}}@media (prefers-reduced-motion: reduce){.ks-panel{animation:ksFade var(--dur-fast,140ms) ease-out !important}}`}</style>
      <div className="ks-panel" role="dialog" aria-label="Keyboard shortcuts" style={{ width: 'min(680px, 94vw)', maxHeight: '80vh', display: 'flex', flexDirection: 'column',
        background: 'var(--popover, var(--bg-surface))', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)',
        boxShadow: '0 24px 64px -12px rgba(0,0,0,.35)', overflow: 'hidden',
        animation: 'ksPop var(--dur-base, 200ms) var(--ease-decelerate, ease-out)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '16px 20px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <span style={{ width: 34, height: 34, borderRadius: 'var(--radius-lg)', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Icon name="command" size={17} color="var(--primary)" />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 16.5, fontWeight: 600, color: 'var(--fg)', letterSpacing: '-0.01em' }}>Keyboard shortcuts</div>
            <div style={{ fontSize: 12.5, color: 'var(--fg-tertiary)' }}>Every shortcut in VitalHIS — this list updates as new ones ship.</div>
          </div>
          <button onClick={() => setOpen(false)} title="Close" style={{ width: 30, height: 30, borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg-surface)', color: 'var(--fg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 }}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <div style={{ overflowY: 'auto', padding: '6px 20px 20px' }}>
          {groups.map((g) => {
            const isActive = g.scope === activeScope;
            return (
              <div key={g.scope} style={{ marginTop: 18 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.07em', textTransform: 'uppercase', color: isActive ? 'var(--primary)' : 'var(--fg-tertiary)' }}>{g.scope}</span>
                  {isActive && <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--primary)', background: 'var(--primary-subtle)', borderRadius: 9999, padding: '1px 8px', textTransform: 'uppercase', letterSpacing: '.04em' }}>This page</span>}
                </div>
                <div style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', overflow: 'hidden', background: 'var(--bg-surface)' }}>
                  {g.items.map((it, i) => (
                    <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '10px 14px', borderBottom: i < g.items.length - 1 ? '1px solid var(--border)' : 'none' }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, color: 'var(--fg)' }}>{it.desc}</div>
                        {it.note && <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)', marginTop: 2 }}>{it.note}</div>}
                      </div>
                      <ShortcutChord keys={it.keys} alt={it.alt} />
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

Object.assign(window, { SHORTCUTS: window.SHORTCUTS, ShortcutsOverlay });
