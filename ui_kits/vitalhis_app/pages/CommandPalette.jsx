// pages/CommandPalette.jsx — global search (⌘K / Ctrl+K), Geist command-menu
// behavior: empty state shows a default page set, results are grouped, and
// the query searches PAGES (every nav destination incl. sub-pages, from
// window.SUBNAV) plus every entity's record number (displayNo — see
// docs/record-numbering/README.md) and name/title, navigating straight there. Client (patient) results are PHI: opening one is logged to
// the central audit trail via window.logAudit, and in production this lookup
// is auth-gated + role-scoped server-side (minimum-necessary access).
// Globals in: Icon (shared.jsx) · data.jsx arrays · CAL_EVENTS (CalendarKit)
//   · formStore (FormsKit) · locStore (LocationKit) · logAudit (AuditLogKit)
// Exports to window: CommandPalette

const cpMono = { fontFamily:'var(--font-mono, monospace)' };

// Build the searchable index lazily each time the palette opens, so it always
// reflects the current stores. Prototype: in production this is a server-side
// indexed lookup on the displayNo unique index, RBAC/branch-scope filtered.
const cpBuildIndex = () => {
  const out = [];
  const push = (group, icon, no, title, sub, route, jump, phi) => { if (no) out.push({ group, icon, no, title, sub, route, jump, phi }); };
  // Clients/waitlist/intake: index the SAME persisted store the Clients screen
  // renders (cliStore hydrates displayNo), so deleted/added records stay in sync.
  const cli = window.cliStore ? window.cliStore.load() : { clients: window.CLIENT_RECORDS || [], waitlist: window.CLIENT_WAITLIST || [], intake: window.CLIENT_INTAKE || [] };
  (cli.clients || []).forEach((c) => push('Clients', 'user', c.displayNo, c.name, c.location, 'clients', { type:'client', id:c.id }, true));
  const stf = window.stfStore ? window.stfStore.load() : { staff: window.STAFF_MEMBERS || [], timeoff: window.STAFF_TIMEOFF || [] };
  (stf.staff || []).forEach((m) => push('Staff', 'users', m.displayNo, m.name, m.title, 'staff', { type:'staff', id:m.id }));
  (window.CAL_EVENTS || []).forEach((e) => push('Appointments', 'calendar', e.displayNo, e.title, e.service, 'appointments', null, true));
  (window.INVOICES || []).forEach((inv) => push('Invoices', 'file-text', inv.displayNo || inv.num, inv.client, inv.amount, 'invoices', null, true));
  (window.SERVICES || []).forEach((s) => push('Services', 'briefcase', s.displayNo, s.name, s.code, 'services'));
  (window.SERVICE_PACKAGES || []).forEach((p) => push('Packages', 'package', p.displayNo, p.name, '', 'services.packages'));
  const tree = window.locStore ? window.locStore.load() : (window.LOCATION_TREE || []);
  if (window.RecordNo) window.RecordNo.assignLocationNos(tree);
  tree.forEach((br) => {
    push('Locations', 'map-pin', br.displayNo, br.name, br.code, 'locations');
    (br.buildings || []).forEach((bd) => (bd.floors || []).forEach((fl) => (fl.rooms || []).forEach((r) =>
      push('Rooms', 'box', r.displayNo, r.name, `${br.code} · ${bd.name} · ${fl.name}`, 'locations.rooms'))));
  });
  const cliName = (id) => (((cli.clients || []).find((c) => c.id === id)) || {}).name || '—';
  (cli.waitlist || []).forEach((w) => push('Waitlist', 'list', w.displayNo, cliName(w.clientId), w.window, 'clients.waitlist', null, true));
  (cli.intake || []).forEach((s) => push('Submissions', 'inbox', s.displayNo, s.form, cliName(s.clientId), 'clients.intake', null, true));
  (stf.timeoff || []).forEach((t) => {
    const m = (stf.staff || []).find((x) => x.id === t.staffId);
    push('Time off', 'sun', t.displayNo, m ? m.name : '—', t.type, 'staff.timeoff');
  });
  (window.REFERRAL_EVENTS || []).forEach((r) => push('Referrals', 'share-2', r.displayNo, `${cliName(r.referrer)} → ${cliName(r.referee)}`, r.status, 'discounts.referrals', null, true));
  (window.formStore ? window.formStore.load() : []).forEach((f, i) => push('Forms', 'file-text', f.displayNo || ('FRM-' + String(i + 1).padStart(3, '0')), f.name, '', 'forms'));
  return out;
};

// Every navigable page (top-level + sub-pages) from the nav shell's SUBNAV map.
// RBAC note: in production this list is filtered to the pages the current
// role can access — search must never reveal a page the user can't open.
const cpPageIndex = () => {
  const out = [];
  const sub = window.SUBNAV || {};
  Object.keys(sub).forEach((top) => {
    const sec = sub[top];
    (sec.items || []).forEach((it) => out.push({ group:'Pages', icon: it.icon, no:'', title: it.id === top ? sec.title : `${sec.title} — ${it.label}`, sub:'', route: it.id, top }));
  });
  // Top-level nav items without a SUBNAV key (e.g. Invoices) + Settings fallback.
  [{ id:'invoices', icon:'file-text', label:'Invoices' }, { id:'settings', icon:'settings', label:'Settings' }]
    .forEach((p) => { if (!sub[p.id]) out.push({ group:'Pages', icon:p.icon, no:'', title:p.label, sub:'', route:p.id, top:p.id }); });
  // Keyboard-shortcut reference (opens the overlay rather than navigating).
  out.push({ group:'Pages', icon:'command', no:'', title:'Keyboard shortcuts', sub:'', route:'__shortcuts', top:'__shortcuts' });
  return out;
};

const CommandPalette = ({ onNavigate }) => {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState('');
  const [sel, setSel] = React.useState(0);
  const [tick, setTick] = React.useState(0); // bumps after indices rebuild so the empty-query memo recomputes on first open
  const inputRef = React.useRef(null);
  const indexRef = React.useRef([]);
  const pagesRef = React.useRef([]);

  React.useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); setOpen((o) => !o); }
      else if (e.key === 'Escape') setOpen(false);
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('vh-open-palette', onOpen);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('vh-open-palette', onOpen); };
  }, []);

  React.useEffect(() => {
    if (open) { indexRef.current = cpBuildIndex(); pagesRef.current = cpPageIndex(); setQ(''); setSel(0); setTick((t) => t + 1); setTimeout(() => inputRef.current && inputRef.current.focus(), 30); }
  }, [open]);

  const results = React.useMemo(() => {
    const s = q.trim().toLowerCase();
    // Empty query → default set (Geist): the app's top-level pages, so the
    // menu is useful before typing.
    if (!s) return pagesRef.current.filter((p) => p.route === p.top || p.route === 'settings');
    const score = (r) => {
      const t = (r.title || '').toLowerCase(), n = r.no.toLowerCase();
      if (n && n.startsWith(s)) return 5;            // typed a record No.
      if (n && n.includes(s)) return 4;
      if (t.startsWith(s)) return 3;
      if (t.includes(s)) return 2;
      return (r.sub || '').toLowerCase().includes(s) ? 1 : 0;
    };
    const pages = pagesRef.current.map((r) => ({ r, k: score(r) })).filter((x) => x.k > 0);
    const recs = indexRef.current.map((r) => ({ r, k: score(r) })).filter((x) => x.k > 0);
    // Pages first (few, high-intent), then records ranked by match quality.
    return pages.sort((a, b) => b.k - a.k).map((x) => x.r).slice(0, 5)
      .concat(recs.sort((a, b) => b.k - a.k).map((x) => x.r).slice(0, 12));
  }, [q, open, tick]);

  React.useEffect(() => { setSel(0); }, [q]);

  const pick = (r) => {
    setOpen(false);
    if (r.route === '__shortcuts') { window.dispatchEvent(new CustomEvent('vh-open-shortcuts')); return; }
    if (r.group === 'Pages') { onNavigate && onNavigate(r.route); return; }
    // PHI access via record-number lookup is an auditable event (HIPAA audit controls)
    if (r.phi && window.logAudit) window.logAudit({ action:'viewed', resourceType: r.group === 'Clients' ? 'Clients' : r.group, resource: `${r.no} — ${r.title}`,
      page:'Global search', summary:`Opened ${r.no} from global record search` });
    if (r.jump) window.__recordJump = r.jump;
    onNavigate && onNavigate(r.route);
    if (r.jump) setTimeout(() => window.dispatchEvent(new CustomEvent('vh-record-jump')), 0);
  };

  const onInputKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((i) => Math.min(i + 1, results.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter' && results[sel]) pick(results[sel]);
  };

  if (!open) return null;
  let lastGroup = null;
  return (
    <div onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
      style={{ position:'fixed', inset:0, zIndex:300, background:'rgba(15,23,42,.42)', backdropFilter:'blur(2px)',
        display:'flex', alignItems:'flex-start', justifyContent:'center', paddingTop:'14vh',
        animation:'cpFade var(--dur-fast, 140ms) var(--ease-decelerate, ease-out)' }}>
      <style>{`@keyframes cpFade{from{opacity:0}to{opacity:1}}@keyframes cpPop{from{opacity:0;transform:translateY(6px) scale(.985)}to{opacity:1;transform:none}}@media (prefers-reduced-motion: reduce){.cp-panel{animation:cpFade var(--dur-fast,140ms) ease-out !important}}`}</style>
      <div className="cp-panel" role="dialog" aria-label="Global search" style={{ width:'min(560px, 92vw)', background:'var(--popover, var(--bg-surface))',
        border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'0 24px 64px -12px rgba(0,0,0,.35)', overflow:'hidden',
        animation:'cpPop var(--dur-base, 200ms) var(--ease-decelerate, ease-out)' }}>
        <div style={{ display:'flex', alignItems:'center', gap:10, padding:'13px 16px', borderBottom:'1px solid var(--border)' }}>
          <Icon name="search" size={15} color="var(--fg-tertiary)" />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onInputKey}
            placeholder="Search pages and records — a page name, a No. (MRN-…, INV-…) or a name…"
            style={{ flex:1, border:'none', outline:'none', background:'transparent', fontSize:14, color:'var(--fg)', fontFamily:'var(--font-ui)' }} />
          <span style={{ fontSize:10.5, fontWeight:600, color:'var(--fg-tertiary)', border:'1px solid var(--border)', borderRadius:'var(--radius-sm, 6px)', padding:'2px 6px', background:'var(--muted)' }}>ESC</span>
        </div>
        <div style={{ maxHeight:380, overflowY:'auto', padding: results.length ? 6 : 0 }}>
          {q.trim() && results.length === 0 && (
            <div style={{ padding:'26px 20px', fontSize:12.5, color:'var(--fg-tertiary)' }}>No records match "{q}".</div>
          )}
          {results.map((r, i) => {
            const header = r.group !== lastGroup ? (lastGroup = r.group) : null;
            return (
              <React.Fragment key={(r.no || r.route) + i}>
                {header && <div style={{ fontSize:10, fontWeight:600, letterSpacing:'.09em', textTransform:'uppercase', color:'var(--fg-tertiary)', padding:'8px 12px 3px' }}>{header}</div>}
                <div onClick={() => pick(r)} onMouseEnter={() => setSel(i)}
                  style={{ display:'flex', alignItems:'center', gap:11, padding:'8px 12px', borderRadius:'var(--radius-md)', cursor:'pointer',
                    background: i === sel ? 'var(--accent)' : 'transparent', transition:'background var(--dur-instant, 80ms) var(--ease-standard, ease)' }}>
                  <Icon name={r.icon} size={14} color="var(--fg-tertiary)" style={{ flexShrink:0 }} />
                  {r.no && <span style={{ ...cpMono, fontSize:12, color:'var(--fg-secondary)', flexShrink:0, minWidth:118 }}>{r.no}</span>}
                  <span style={{ fontSize:13, fontWeight:500, color:'var(--fg)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{r.title}</span>
                  <span style={{ fontSize:11.5, color:'var(--fg-tertiary)', marginLeft:'auto', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', maxWidth:160 }}>{r.sub}</span>
                </div>
              </React.Fragment>
            );
          })}
          {results.length > 0 && (
            <div style={{ display:'flex', alignItems:'center', gap:6, padding:'8px 12px 5px', borderTop:'1px solid var(--border)', marginTop:4, fontSize:11, color:'var(--fg-tertiary)' }}>
              <Icon name="shield" size={11} /> Opening a {(window.term && window.termStore) ? term('client', 'singular', termStore.load()).toLowerCase() : 'client'} record from search is recorded in the audit log.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

Object.assign(window, { CommandPalette });
