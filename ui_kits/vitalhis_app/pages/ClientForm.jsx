// ClientForm.jsx — full-page client create / edit record editor.
// Replaces the old right-side ClientModal drawer for creating and editing a client:
// a client chart is a growing record (identity, contact, address, care, pricing,
// insurance, emergency contact, tags), which outgrows a 560px drawer column.
//
// Loaded after ClientsKit.jsx — reuses its CLI_GENDERS / CLIENT_TAGS and the shared
// Field / TextInput / Select / Segmented / Chip / SectionLabel primitives (LocationKit.jsx).
// Exports to window: ClientFormPage, CLIFORM_DRAFT_KEY.

const CLIFORM_DRAFT_KEY = 'vitalhis_client_draft_v1';
// A date of birth can never be in the future — caps the picker's year list at today.
const CF_TODAY_ISO = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();

const cfBlank = () => ({
  name:'', email:'', phone:'', dob:'', gender:'',
  street:'', city:'', region:'', postal:'', country:'Canada',
  status:'new', tags:[], joined:'2 Jul 2026', referral:'',
  practitioner:'', location:((window.LOCATIONS || [])[0] || {}).name || '',
  insurance:{ provider:'', policy:'', expires:'' },
  emergency:{ name:'', relation:'', phone:'' },
  alerts:[], balance:0, last:'—', next:'—', history:[], notes:[], rateGroupId:'',
});

// Nearest scrolling ancestor — the section rail scrolls this, never scrollIntoView.
const cfScrollParent = (node) => {
  let el = node && node.parentElement;
  while (el) {
    const oy = getComputedStyle(el).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight) return el;
    el = el.parentElement;
  }
  return null;
};

const cfNorm = (s) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const cfEmailOk = (v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
const cfPhoneOk = (v) => !v || /^[+\d][\d\s().-]{5,}$/.test(v.trim());

// Field-level validity. Only `name` blocks saving; the rest are format guards so a
// half-known record (a walk-in with just a name and phone) can still be created.
const cfErrors = (f) => {
  const e = {};
  if (!f.name.trim()) e.name = 'A name is required to create the record.';
  if (!cfEmailOk(f.email)) e.email = 'Enter a valid email address.';
  if (!cfPhoneOk(f.phone)) e.phone = 'Enter a valid phone number.';
  if (f.dob && f.dob > (window.TODAY_ISO || '2026-07-02')) e.dob = 'Date of birth can’t be in the future.';
  if (f.insurance.policy && !f.insurance.provider) e.insProvider = 'Add the provider this policy belongs to.';
  return e;
};

const CfErr = ({ children }) => children ? (
  <span style={{ display:'flex', alignItems:'center', gap:5, fontSize:11.5, color:'var(--status-error)' }}>
    <Icon name="alert-circle" size={12} /> {children}
  </span>
) : null;

// ── Left rail: section nav + save-readiness ───────────────────────────────────
const CfRailItem = ({ item, active, onPick }) => {
  const [hov, hp] = useHover();
  return (
    <button {...hp} onClick={() => onPick(item.id)}
      style={{ display:'flex', alignItems:'center', gap:9, width:'100%', padding:'7px 10px', textAlign:'left',
        border:'none', borderRadius:'var(--radius-md)', cursor:'pointer', fontFamily:'var(--font-ui)', fontSize:12.5,
        fontWeight: active ? 600 : 500, color: active ? 'var(--primary)' : hov ? 'var(--fg)' : 'var(--fg-secondary)',
        background: active ? 'var(--primary-subtle)' : hov ? 'var(--muted)' : 'transparent',
        transition:'background var(--dur-instant) var(--ease-standard), color var(--dur-instant) var(--ease-standard)' }}>
      <Icon name={item.icon} size={13} color={active ? 'var(--primary)' : 'var(--fg-tertiary)'} />
      <span style={{ flex:1, minWidth:0, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{item.label}</span>
      {item.done && <Icon name="check" size={12} color="var(--status-success)" />}
    </button>
  );
};

// ── Right rail: live record preview, so the person entering data sees the chart
// they are about to create (catches typos in the name/DOB before saving) ──────
const CfPreview = ({ f, dupe, onOpenDupe, cfg }) => {
  const meta = window.fixedMeta ? window.fixedMeta('client_status', f.status) : { label:f.status };
  const age = window.cliAge ? window.cliAge(f.dob) : null;
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
      <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', padding:'16px 16px 14px' }}>
        <div style={{ display:'flex', alignItems:'center', gap:11, marginBottom:12 }}>
          <Avatar name={f.name || '?'} size={38} />
          <div style={{ minWidth:0, flex:1 }}>
            <div style={{ fontFamily:'var(--font-display)', fontSize:14.5, fontWeight:600, color: f.name ? 'var(--fg)' : 'var(--fg-tertiary)', letterSpacing:'-0.01em', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
              {f.name || `Unnamed ${term('client', 'singular', cfg).toLowerCase()}`}
            </div>
            <div style={{ marginTop:4 }}><Badge status={meta.badge || 'draft'} label={meta.label || 'New'} /></div>
          </div>
        </div>
        <div style={{ display:'flex', flexDirection:'column', gap:7 }}>
          {[
            ['calendar', age != null ? `${age} yrs${f.dob ? ` · ${f.dob}` : ''}` : 'No date of birth'],
            ['mail', f.email || 'No email'],
            ['phone', f.phone || 'No phone'],
            ['map-pin', [f.city, f.region].filter(Boolean).join(', ') || 'No address'],
            ['user', f.practitioner || 'No preferred practitioner'],
          ].map(([icon, text]) => (
            <div key={icon} style={{ display:'flex', alignItems:'center', gap:8, fontSize:12, color:'var(--fg-secondary)', minWidth:0 }}>
              <Icon name={icon} size={12.5} color="var(--fg-tertiary)" />
              <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{text}</span>
            </div>
          ))}
        </div>
      </div>
      {dupe && (
        <div style={{ background:'var(--status-warning-subtle)', border:'1px solid var(--status-warning)', borderRadius:'var(--radius-lg)', padding:'12px 13px' }}>
          <div style={{ display:'flex', alignItems:'center', gap:7, fontSize:12.5, fontWeight:600, color:'var(--status-warning)', marginBottom:5 }}>
            <Icon name="alert-triangle" size={13} /> Possible duplicate
          </div>
          <div style={{ fontSize:12, color:'var(--fg-secondary)', lineHeight:1.5, marginBottom:9 }}>
            <strong style={{ color:'var(--fg)' }}>{dupe.name}</strong> already has a record{dupe.dob ? ` with the same date of birth` : ''}. Open it instead of creating a second chart.
          </div>
          <Button variant="secondary" size="sm" icon="external-link" onClick={() => onOpenDupe(dupe)}>Open existing record</Button>
        </div>
      )}
    </div>
  );
};

const CF_CARD = { background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', padding:'18px 20px 20px' };
const CF_GRID = { display:'grid', gridTemplateColumns:'1fr 1fr', gap:'14px 12px' };

// Section card. Defined at module scope — a component re-created per render would
// remount its inputs and drop focus on every keystroke.
const CfSection = ({ id, icon, title, desc, children }) => (
  <section id={`cf-${id}`} style={CF_CARD}>
    <div style={{ display:'flex', alignItems:'center', gap:9, marginBottom:16, minWidth:0 }}>
      <span style={{ width:28, height:28, borderRadius:'var(--radius-md)', background:'var(--muted)', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
        <Icon name={icon} size={14} color="var(--fg-secondary)" />
      </span>
      <div style={{ minWidth:0 }}>
        <div style={{ fontFamily:'var(--font-display)', fontSize:14.5, fontWeight:600, color:'var(--fg)', letterSpacing:'-0.01em' }}>{title}</div>
        {desc && <div style={{ fontSize:12, color:'var(--fg-tertiary)', marginTop:2 }}>{desc}</div>}
      </div>
    </div>
    {children}
  </section>
);

// ── Full-page create / edit ───────────────────────────────────────────────────
const ClientFormPage = ({ editing, clients = [], onCancel, onSave, onOpenClient }) => {
  const cfg = useTerms();
  const bt = useBillingTerms();
  const isMobile = useIsMobile();
  useFixedFields();
  const cliTerm = term('client', 'singular', cfg);
  const sectionTerm = bterm('section', 'singular', bt), cardTerm = bterm('card', 'singular', bt), baseTerm = bterm('base', 'plural', bt);
  // RBAC (advisory client-side; the backend must enforce): assigning a pricing plan
  // changes what the clinic bills, so it sits above the front-desk role that creates charts.
  const role = window.roleStore ? window.roleStore.load() : 'owner';
  const canEditPricing = window.roleAtLeast ? window.roleAtLeast(role, 'manager') : true;

  const initial = React.useMemo(() => editing ? {
    ...deepClone(editing),
    rateGroupId: (window.clientGroup ? window.clientGroup(editing.id) : null)?.id || '',
  } : cfBlank(), [editing]);

  const [f, setF] = React.useState(initial);
  const [touched, setTouched] = React.useState({});
  const [submitted, setSubmitted] = React.useState(false);
  const [active, setActive] = React.useState('identity');
  const [confirmLeave, setConfirmLeave] = React.useState(false);
  const [flash, setFlash] = React.useState(null);
  const [draftFound, setDraftFound] = React.useState(null);
  const [savedAt, setSavedAt] = React.useState(null);
  const rootRef = React.useRef(null);
  const focusName = () => { const el = document.getElementById('cf-name'); if (el) el.focus(); };

  const errors = cfErrors(f);
  const showErr = (k) => (submitted || touched[k]) && errors[k];
  const dirty = JSON.stringify(f) !== JSON.stringify(initial);

  const set = (k) => (e) => setF(s => ({ ...s, [k]: e.target?.value ?? e }));
  const setSub = (g, k) => (e) => setF(s => ({ ...s, [g]: { ...s[g], [k]: e.target?.value ?? e } }));
  const blur = (k) => () => setTouched(t => ({ ...t, [k]: true }));
  const toggleTag = (t) => setF(s => ({ ...s, tags: s.tags.includes(t) ? s.tags.filter(x => x !== t) : [...s.tags, t] }));

  const cliStatusOptions = (window.fixedActive ? window.fixedActive('client_status') : []).map(v => ({ id:v.id, label:v.label }));
  const pracs = (window.STAFF_MEMBERS || []).filter(m => (m.roleIds || []).includes('rl-pract'));
  const locations = window.LOCATIONS || [];
  const planOptions = ((window.ratesStore ? window.ratesStore.load().groups : window.RATE_GROUPS) || [])
    .filter(g => (window.effStatus ? window.effStatus(g) : g.status) === 'active')
    .map(g => ({ value:g.id, label:g.name }));

  // Duplicate guard — same normalised name, and same DOB when both records have one.
  const dupe = React.useMemo(() => {
    const n = cfNorm(f.name);
    if (n.length < 3) return null;
    return clients.find(c => c.id !== f.id && cfNorm(c.name) === n && (!f.dob || !c.dob || c.dob === f.dob)) || null;
  }, [f.name, f.dob, f.id, clients]);

  // Draft recovery (create only). PHI note: the prototype mirrors the existing
  // localStorage client store; production must hold drafts server-side, encrypted,
  // scoped to the author, and purge them on sign-out.
  React.useEffect(() => {
    if (editing) return;
    try {
      const raw = localStorage.getItem(CLIFORM_DRAFT_KEY);
      if (raw) { const d = JSON.parse(raw); if (d && d.name) setDraftFound(d); }
    } catch (e) {}
  }, [editing]);
  React.useEffect(() => {
    if (editing || !dirty) return;
    const t = setTimeout(() => {
      try { localStorage.setItem(CLIFORM_DRAFT_KEY, JSON.stringify(f)); setSavedAt(Date.now()); } catch (e) {}
    }, 700);
    return () => clearTimeout(t);
  }, [f, dirty, editing]);
  const clearDraft = () => { try { localStorage.removeItem(CLIFORM_DRAFT_KEY); } catch (e) {} };

  React.useEffect(() => { if (!editing) focusName(); }, [editing]);

  const SECTIONS = [
    { id:'identity',  label:'Identity',   icon:'user',        done: !!f.name.trim() },
    { id:'contact',   label:'Contact',    icon:'mail',        done: !!(f.email || f.phone) },
    { id:'address',   label:'Address',    icon:'map-pin',     done: !!(f.street || f.city) },
    { id:'care',      label:'Care',       icon:'heart',       done: !!(f.practitioner || f.location) },
    ...(canEditPricing ? [{ id:'pricing', label:sectionTerm, icon:'dollar-sign', done: !!f.rateGroupId }] : []),
    { id:'insurance', label:'Insurance',  icon:'shield',      done: !!f.insurance.provider },
    { id:'emergency', label:'Emergency',  icon:'phone-call',  done: !!f.emergency.name },
    { id:'tags',      label:'Tags & alerts', icon:'tag',      done: (f.tags || []).length > 0 || (f.alerts || []).length > 0 },
  ];

  // Scroll-spy — highlights the section the reader is in.
  React.useEffect(() => {
    const els = SECTIONS.map(s => document.getElementById(`cf-${s.id}`)).filter(Boolean);
    if (!els.length || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver((entries) => {
      const vis = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (vis[0]) setActive(vis[0].target.id.replace('cf-', ''));
    }, { rootMargin:'-100px 0px -62% 0px', threshold:0 });
    els.forEach(el => io.observe(el));
    return () => io.disconnect();
  }, [SECTIONS.length]);

  const goTo = (id) => {
    const el = document.getElementById(`cf-${id}`);
    const sc = cfScrollParent(rootRef.current);
    if (!el || !sc) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    sc.scrollTo({ top: el.offsetTop - 92, behavior: reduce ? 'auto' : 'smooth' });
    setActive(id);
  };

  const syncRateGroup = (clientId, groupId, clientName) => {
    if (!window.ratesStore || !canEditPricing) return;
    const data = window.ratesStore.load();
    const prev = data.groups.find(g => (g.clients || []).includes(clientId));
    if ((prev || {}).id === groupId) return;
    const groups = data.groups.map(g => ({ ...g, clients:(g.clients || []).filter(id => id !== clientId) }));
    const next = groupId ? groups.find(g => g.id === groupId) : null;
    if (next) next.clients = [...(next.clients || []), clientId];
    window.ratesStore.save({ ...data, groups });
    if (window.logAudit) window.logAudit({ action:'changed', resourceType:'Rates', resource:clientName,
      page:`Rates › ${bterm('card', 'plural', bt)}`,
      summary: next ? `Assigned ${clientName} to ${next.name}` : `Removed ${clientName} from ${(prev || {}).name || 'their pricing plan'}`,
      diff:[{ field:cardTerm, before:(prev || {}).name || 'Standard rate', after:(next || {}).name || 'Standard rate' }] });
  };

  const commit = (mode) => {
    setSubmitted(true);
    const errs = cfErrors(f);
    if (Object.keys(errs).length) {
      const firstSection = errs.name || errs.dob ? 'identity' : errs.email || errs.phone ? 'contact' : 'insurance';
      goTo(firstSection);
      return;
    }
    const client = { ...f, id: f.id || uid('cl') };
    delete client.rateGroupId;
    syncRateGroup(client.id, f.rateGroupId, client.name);
    clearDraft();
    if (mode === 'again') {
      onSave(client, { stay:true });
      setF(cfBlank()); setTouched({}); setSubmitted(false); setSavedAt(null);
      setFlash(`${client.name} added — the form is ready for the next ${cliTerm.toLowerCase()}.`);
      setTimeout(() => setFlash(null), 4000);
      goTo('identity');
      focusName();
    } else {
      onSave(client, { stay:false });
    }
  };

  const requestCancel = () => { if (dirty) setConfirmLeave(true); else { clearDraft(); onCancel(); } };

  // ⌘S / Ctrl+S saves from anywhere in the form; Esc leaves (guarded when dirty).
  React.useEffect(() => {
    const onKey = (e) => {
      // Never steal the key while a dialog/drawer/overlay owns the screen, or mid-composition.
      if (confirmLeave || document.querySelector('[role="dialog"]')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); commit('save'); }
      else if (e.key === 'Escape') { e.preventDefault(); requestCancel(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div ref={rootRef} style={{ paddingBottom:48 }}>
      {/* Sticky action bar — save is always reachable from any section */}
      <div style={{ position:'sticky', top:0, zIndex:30, display:'flex', alignItems:'center', gap:12,
        padding:isMobile ? '12px 16px' : '14px 28px', background:'var(--bg-surface)', borderBottom:'1px solid var(--border)',
        backdropFilter:'saturate(180%) blur(6px)' }}>
        <button onClick={requestCancel} title="Back to clients" aria-label="Back to clients"
          style={{ width:30, height:30, flexShrink:0, borderRadius:'var(--radius-md)', border:'1px solid var(--border)', background:'var(--bg-surface)', color:'var(--fg-secondary)', display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer', transition:'background var(--dur-instant) var(--ease-standard)' }}>
          <Icon name="arrow-left" size={15} />
        </button>
        <div style={{ minWidth:0, flex:1 }}>
          <div style={{ fontSize:11.5, color:'var(--fg-tertiary)', marginBottom:1 }}>{term('client', 'plural', cfg)} / {editing ? 'Edit record' : `New ${cliTerm.toLowerCase()}`}</div>
          <div style={{ display:'flex', alignItems:'center', gap:9, minWidth:0 }}>
            <div style={{ fontFamily:'var(--font-display)', fontSize:isMobile ? 16 : 18, fontWeight:600, color:'var(--fg)', letterSpacing:'-0.015em', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
              {editing ? (f.name || 'Edit record') : `New ${cliTerm.toLowerCase()}`}
            </div>
            {dirty && <span title="Unsaved changes" style={{ width:7, height:7, borderRadius:'50%', background:'var(--status-warning)', flexShrink:0 }}></span>}
            {!editing && savedAt && !isMobile && <span style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>Draft saved</span>}
          </div>
        </div>
        <div style={{ display:'flex', alignItems:'center', gap:8, flexShrink:0 }}>
          <Button variant="secondary" size="sm" onClick={requestCancel}>Cancel</Button>
          {!editing && !isMobile && <Button variant="secondary" size="sm" icon="plus" onClick={() => commit('again')}>Save & add another</Button>}
          <Button variant="primary" size="sm" icon="check" onClick={() => commit('save')}>{editing ? 'Save changes' : `Add ${cliTerm.toLowerCase()}`}</Button>
        </div>
      </div>

      {flash && (
        <div style={{ margin:isMobile ? '14px 16px 0' : '16px 28px 0', display:'flex', alignItems:'center', gap:9, padding:'10px 13px',
          background:'var(--status-success-subtle)', border:'1px solid var(--status-success)', borderRadius:'var(--radius-lg)',
          fontSize:12.5, color:'var(--fg)', animation:'cfFade var(--dur-base) var(--ease-decelerate)' }}>
          <Icon name="check-circle" size={14} color="var(--status-success)" />{flash}
        </div>
      )}
      {draftFound && (
        <div style={{ margin:isMobile ? '14px 16px 0' : '16px 28px 0', display:'flex', alignItems:'center', gap:12, padding:'11px 14px',
          background:'var(--muted)', border:'1px solid var(--border)', borderRadius:'var(--radius-lg)' }}>
          <Icon name="rotate-ccw" size={14} color="var(--fg-secondary)" />
          <div style={{ flex:1, minWidth:0, fontSize:12.5, color:'var(--fg-secondary)' }}>
            You have an unfinished draft for <strong style={{ color:'var(--fg)' }}>{draftFound.name}</strong>.
          </div>
          <Button variant="secondary" size="sm" onClick={() => { setF({ ...cfBlank(), ...draftFound }); setDraftFound(null); }}>Restore</Button>
          <Button variant="ghost" size="sm" onClick={() => { clearDraft(); setDraftFound(null); }}>Discard</Button>
        </div>
      )}

      <style>{`@keyframes cfFade{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}`}</style>

      <div style={{ display:'grid', gap:24, alignItems:'start',
        gridTemplateColumns: isMobile ? '1fr' : 'minmax(170px, 200px) minmax(0, 720px) minmax(240px, 280px)',
        justifyContent:'center', padding:isMobile ? '16px' : '24px 28px 0' }}>
        {!isMobile && (
          <nav aria-label="Form sections" style={{ position:'sticky', top:88, display:'flex', flexDirection:'column', gap:2 }}>
            {SECTIONS.map(s => <CfRailItem key={s.id} item={s} active={active === s.id} onPick={goTo} />)}
            <div style={{ marginTop:12, paddingTop:12, borderTop:'1px solid var(--border)', fontSize:11.5, color:'var(--fg-tertiary)', lineHeight:1.6, padding:'12px 10px 0' }}>
              Only a name is required. Everything else can be filled in later from the {cliTerm.toLowerCase()}’s chart.
            </div>
          </nav>
        )}

        <div style={{ display:'flex', flexDirection:'column', gap:16, minWidth:0 }}>
          <CfSection id="identity" icon="user" title="Identity" desc={`Who this ${cliTerm.toLowerCase()} is`}>
            <div style={CF_GRID}>
              <Field label="Full name" required span={1}>
                <TextInput id="cf-name" value={f.name} onChange={set('name')} onBlur={blur('name')} placeholder="Sarah Mitchell"
                  style={showErr('name') ? { borderColor:'var(--status-error)' } : undefined} />
                <CfErr>{showErr('name')}</CfErr>
              </Field>
              <Field label="Date of birth" span={1}>
                <DatePicker value={f.dob} onChange={set('dob')} maxDate={CF_TODAY_ISO} />
                <CfErr>{showErr('dob')}</CfErr>
              </Field>
              <Field label="Gender" span={1}><Select value={f.gender} onChange={set('gender')} options={CLI_GENDERS} /></Field>
              <Field label="Status" span={1}>
                {cliStatusOptions.length > 3
                  ? <Select value={f.status} onChange={set('status')} options={cliStatusOptions.map(o => ({ value:o.id, label:o.label }))} />
                  : <Segmented value={f.status} onChange={(v) => setF(s => ({ ...s, status:v }))} options={cliStatusOptions} />}
              </Field>
            </div>
          </CfSection>

          <CfSection id="contact" icon="mail" title="Contact" desc="Used for reminders, intake links, and invoices">
            <div style={CF_GRID}>
              <Field label="Email" span={1}>
                <TextInput value={f.email} onChange={set('email')} onBlur={blur('email')} placeholder="name@email.com"
                  style={showErr('email') ? { borderColor:'var(--status-error)' } : undefined} />
                <CfErr>{showErr('email')}</CfErr>
              </Field>
              <Field label="Phone" span={1}>
                <TextInput value={f.phone} onChange={set('phone')} onBlur={blur('phone')} placeholder="+1 555 0100"
                  style={showErr('phone') ? { borderColor:'var(--status-error)' } : undefined} />
                <CfErr>{showErr('phone')}</CfErr>
              </Field>
            </div>
          </CfSection>

          <CfSection id="address" icon="map-pin" title="Address">
            <div style={CF_GRID}>
              <Field label="Street" span={2}><TextInput value={f.street} onChange={set('street')} placeholder="44 Maple Grove" /></Field>
              <Field label="City" span={1}><TextInput value={f.city} onChange={set('city')} placeholder="Toronto" /></Field>
              <Field label="Province / State" span={1}><TextInput value={f.region} onChange={set('region')} placeholder="ON" /></Field>
              <Field label="Postal code" span={1}><TextInput value={f.postal} onChange={set('postal')} placeholder="M4E 2V9" /></Field>
              <Field label="Country" span={1}><TextInput value={f.country} onChange={set('country')} /></Field>
            </div>
          </CfSection>

          <CfSection id="care" icon="heart" title="Care" desc="Defaults applied when booking">
            <div style={CF_GRID}>
              <Field label="Preferred practitioner" span={1}>
                <Select value={f.practitioner} onChange={set('practitioner')} placeholder="No preference"
                  options={[{ value:'', label:'No preference' }, ...pracs.map(m => ({ value:m.name, label:m.name }))]} />
              </Field>
              <Field label="Home location" span={1}>
                <Select value={f.location} onChange={set('location')} options={locations.map(l => ({ value:l.name, label:l.name }))} />
              </Field>
              <Field label="Referral source" span={2}><TextInput value={f.referral} onChange={set('referral')} placeholder="Physician referral" /></Field>
            </div>
          </CfSection>

          {canEditPricing && (
            <CfSection id="pricing" icon="dollar-sign" title={sectionTerm}>
              <div style={CF_GRID}>
                <Field label={cardTerm} hint={`Overrides ${baseTerm} across services for this ${cliTerm.toLowerCase()}. Manage plans in Business → ${sectionTerm}.`} span={2}>
                  <Select value={f.rateGroupId} onChange={set('rateGroupId')}
                    options={[{ value:'', label:`Standard rate (no ${cardTerm.toLowerCase()})` }, ...planOptions]} />
                </Field>
              </div>
            </CfSection>
          )}

          <CfSection id="insurance" icon="shield" title="Insurance">
            <div style={CF_GRID}>
              <Field label="Provider" span={1}>
                <TextInput value={f.insurance.provider} onChange={setSub('insurance','provider')} placeholder="Sun Life"
                  style={showErr('insProvider') ? { borderColor:'var(--status-error)' } : undefined} />
                <CfErr>{showErr('insProvider')}</CfErr>
              </Field>
              <Field label="Policy number" span={1}><TextInput value={f.insurance.policy} onChange={setSub('insurance','policy')} onBlur={blur('insProvider')} placeholder="SL-448210" /></Field>
              <Field label="Expires" span={1}><DatePicker value={f.insurance.expires} onChange={setSub('insurance','expires')} /></Field>
            </div>
          </CfSection>

          <CfSection id="emergency" icon="phone-call" title="Emergency contact">
            <div style={CF_GRID}>
              <Field label="Name" span={1}><TextInput value={f.emergency.name} onChange={setSub('emergency','name')} placeholder="Daniel Mitchell" /></Field>
              <Field label="Relationship" span={1}><TextInput value={f.emergency.relation} onChange={setSub('emergency','relation')} placeholder="Spouse" /></Field>
              <Field label="Phone" span={1}><TextInput value={f.emergency.phone} onChange={setSub('emergency','phone')} placeholder="+1 555 0199" /></Field>
            </div>
          </CfSection>

          <CfSection id="tags" icon="tag" title="Tags & alerts" desc="Alerts show as a banner at the top of the chart">
            <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
              <Field label="Medical alerts" hint="Comma-separated — shown as a banner on the profile" span={2}>
                <TextInput value={(f.alerts || []).join(', ')} placeholder="Allergy — penicillin"
                  onChange={(e) => setF(s => ({ ...s, alerts: e.target.value.split(',').map(x => x.trim()).filter(Boolean) }))} />
              </Field>
              <div>
                <div style={{ fontSize:12.5, fontWeight:500, color:'var(--fg)', marginBottom:8 }}>Tags</div>
                <div style={{ display:'flex', flexWrap:'wrap', gap:7 }}>
                  {CLIENT_TAGS.map(t => <Chip key={t} active={f.tags.includes(t)} onClick={() => toggleTag(t)}>{t}</Chip>)}
                </div>
              </div>
            </div>
          </CfSection>

          {isMobile && (
            <div style={{ display:'flex', gap:8 }}>
              <Button variant="secondary" onClick={requestCancel} style={{ flex:1 }}>Cancel</Button>
              <Button variant="primary" icon="check" onClick={() => commit('save')} style={{ flex:2 }}>{editing ? 'Save changes' : `Add ${cliTerm.toLowerCase()}`}</Button>
            </div>
          )}
        </div>

        {!isMobile && (
          <aside style={{ position:'sticky', top:88 }}>
            <CfPreview f={f} dupe={dupe} cfg={cfg} onOpenDupe={(c) => { clearDraft(); onOpenClient(c); }} />
          </aside>
        )}
      </div>

      {confirmLeave && (
        <StaffDialog title="Discard changes?" subtitle={`This ${cliTerm.toLowerCase()} record hasn’t been saved.`} onClose={() => setConfirmLeave(false)}
          footer={<>
            <Button variant="secondary" onClick={() => setConfirmLeave(false)}>Keep editing</Button>
            <Button variant="danger" icon="trash-2" onClick={() => { clearDraft(); setConfirmLeave(false); onCancel(); }}>Discard</Button>
          </>}>
          <div style={{ fontSize:13, color:'var(--fg-secondary)', lineHeight:1.6 }}>
            {editing ? 'Your edits will be lost.' : 'The details you entered will be lost. Your draft is kept until you discard it.'}
          </div>
        </StaffDialog>
      )}
    </div>
  );
};

Object.assign(window, { ClientFormPage, CLIFORM_DRAFT_KEY });
