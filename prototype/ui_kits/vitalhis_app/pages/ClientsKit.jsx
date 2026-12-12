// pages/ClientsKit.jsx — Clients feature kit: store, constants, helpers, modals
// Globals in: CLIENT_RECORDS, CLIENT_WAITLIST, CLIENT_INTAKE, CLIENT_SEGMENTS, APPOINTMENTS, INVOICES,
//   SERVICES, STAFF_MEMBERS, LOCATIONS (data.jsx) · Icon, Button, Badge, Avatar (shared.jsx)
//   Field, TextInput, Select, SectionLabel, Segmented, Chip, IconBtn, FIELD_INPUT, uid, deepClone (LocationKit.jsx)
//   StaffDrawer, StaffDialog, fmtISO, TODAY_ISO (StaffKit.jsx) · DatePicker (design system bundle)
//   useBillingTerms, bterm (Settings.jsx) · ratesStore, effStatus, clientGroup (Rates.jsx/BillingKitUiKit.jsx)
// Exports to window: cliStore, CLIENT_STATUS, CLIENT_TAGS, WAIT_PRIORITY, WAIT_STATUS, SEGMENT_RULES,
//   segmentClients, cliMoney, cliAge, apptsForClient, invoicesForClient,
//   WaitlistModal, SegmentModal, IntakeDrawer
// Client create/edit lives in ClientForm.jsx (full page) — the old ClientModal drawer is gone.

// ── persistent store ───────────────────────────────────────────────────────
const { DatePicker } = window.VitalHISDesignSystem_865c6e;
const CLI_KEY = 'vitalhis_clients_v3';
const cliStore = {
  // Hydrate displayNo/mrnSeq onto store-loaded records (docs/record-numbering):
  // persisted vitalhis_clients_v2 data may predate the numbering block in
  // data.jsx. Match by id to the seed arrays; records created in-app get a
  // fresh number (opaque MRN suffix / next sequence past both lists).
  hydrateNos(d) {
    const rn = window.RecordNo || { pad:(n,w)=>String(n).padStart(w,'0'), year:'2026', mrnSuffix:(id)=>String(id).toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,7) };
    const seedMax = (arr) => (arr || []).length;
    let mrnSeq = Math.max(seedMax(window.CLIENT_RECORDS), (d.clients || []).length);
    (d.clients || []).forEach((c) => {
      const seed = (window.CLIENT_RECORDS || []).find((x) => x.id === c.id);
      if (seed) { c.displayNo = seed.displayNo; c.mrnSeq = seed.mrnSeq; }
      else if (!c.displayNo) { mrnSeq += 1; c.mrnSeq = mrnSeq; c.displayNo = 'MRN-' + rn.mrnSuffix(c.id); }
    });
    const hydrateSeq = (rows, seedArr, prefix, w, yearSeg) => {
      let seq = Math.max(seedMax(seedArr), (rows || []).length);
      (rows || []).forEach((r) => {
        const seed = (seedArr || []).find((x) => x.id === r.id);
        if (seed && seed.displayNo) r.displayNo = seed.displayNo;
        else if (!r.displayNo) { seq += 1; r.displayNo = prefix + (yearSeg ? rn.year + '-' : '') + rn.pad(seq, w); }
      });
    };
    hydrateSeq(d.waitlist, window.CLIENT_WAITLIST, 'WL-', 6);
    hydrateSeq(d.intake, window.CLIENT_INTAKE, 'SUB-', 6, true);
    return d;
  },
  load() {
    try { const raw = localStorage.getItem(CLI_KEY); if (raw) return cliStore.hydrateNos(JSON.parse(raw)); } catch (e) {}
    return {
      clients:  deepClone(window.CLIENT_RECORDS || []),
      waitlist: deepClone(window.CLIENT_WAITLIST || []),
      intake:   deepClone(window.CLIENT_INTAKE || []),
      segments: deepClone(window.CLIENT_SEGMENTS || []),
    };
  },
  save(d) { try { localStorage.setItem(CLI_KEY, JSON.stringify(d)); } catch (e) {} },
  reset() { try { localStorage.removeItem(CLI_KEY); } catch (e) {} return cliStore.load(); },
};

// ── constants ─────────────────────────────────────────────────────────────────
// Client status values come from the Client status fixed field (Settings → Fixed field
// values → FixedFields.jsx). CLIENT_STATUS is a live map, rebuilt in place when those
// values change so every holder (directory, profile, views) stays in sync.
const CLIENT_STATUS_FALLBACK = {
  active:   { badge:'active',    label:'Active' },
  new:      { badge:'confirmed', label:'New' },
  inactive: { badge:'draft',     label:'Inactive' },
};
const buildClientStatus = () => (window.fixedValues
  ? window.fixedValues('client_status').reduce((m, v) => {
      m[v.id] = { badge: window.fixedBadge('client_status', v.id), label: v.label, active: v.active, system: v.system };
      return m;
    }, {})
  : { ...CLIENT_STATUS_FALLBACK });
const CLIENT_STATUS = buildClientStatus();
window.addEventListener(window.FIXED_FIELDS_EVENT || 'vh-fixed-fields-change', () => {
  Object.keys(CLIENT_STATUS).forEach((k) => { delete CLIENT_STATUS[k]; });
  Object.assign(CLIENT_STATUS, buildClientStatus());
});

const CLIENT_TAGS = ['ABA Therapy', 'Insurance', 'Self-pay', 'Early Intervention', 'School-age', 'Chronic care', 'Post-op'];

const WAIT_PRIORITY = {
  high:   { badge:'overdue', label:'High' },
  medium: { badge:'pending', label:'Medium' },
  low:    { badge:'draft',   label:'Low' },
};
const WAIT_STATUS = {
  waiting:   { badge:'pending', label:'Waiting' },
  scheduled: { badge:'active',  label:'Scheduled' },
};

const SEGMENT_RULES = [
  { id:'new',        label:'New clients (joined recently)',  fn:(c) => c.status === 'new' },
  { id:'active',     label:'Active clients',                 fn:(c) => c.status === 'active' },
  { id:'inactive',   label:'Inactive clients',               fn:(c) => c.status === 'inactive' },
  { id:'balance',    label:'Outstanding balance',            fn:(c) => (c.balance || 0) > 0 },
  { id:'physio',     label:'Tagged ABA Therapy',             fn:(c) => (c.tags || []).includes('ABA Therapy') },
  { id:'noupcoming', label:'No upcoming appointment',        fn:(c) => (!c.next || c.next === '—') && c.status !== 'inactive' },
];
const segmentFn = (ruleId) => (SEGMENT_RULES.find(r => r.id === ruleId) || {}).fn || (() => false);
const segmentClients = (seg, clients) => clients.filter(segmentFn(seg.rule));

// ── helpers ───────────────────────────────────────────────────────────────────
const cliMoney = (n) => '$' + Number(n || 0).toFixed(2);
const cliAge = (dobISO) => {
  if (!dobISO) return null;
  const d = new Date(dobISO + 'T00:00:00'), t = new Date((window.TODAY_ISO || '2026-07-02') + 'T00:00:00');
  if (isNaN(d)) return null;
  let a = t.getFullYear() - d.getFullYear();
  const m = t.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && t.getDate() < d.getDate())) a--;
  return a;
};
const apptsForClient = (name) => (window.APPOINTMENTS || []).filter(a => a.client === name);
const invoicesForClient = (name) => (window.INVOICES || []).filter(i => i.client === name);

const CLI_GENDERS = [
  { value:'Female', label:'Female' }, { value:'Male', label:'Male' },
  { value:'Non-binary', label:'Non-binary' }, { value:'Prefer not to say', label:'Prefer not to say' },
];

// ── waitlist multi-value helpers ──────────────────────────────────────────────
// A waitlist entry can name several services and several preferred providers;
// an EMPTY array means "any". Legacy single-value records (serviceId/staffId)
// are normalised on read so old localStorage data keeps rendering.
const waitServiceIds = (w) => Array.isArray(w.serviceIds) ? w.serviceIds : (w.serviceId ? [w.serviceId] : []);
const waitStaffIds   = (w) => Array.isArray(w.staffIds)   ? w.staffIds   : (w.staffId   ? [w.staffId]   : []);

// ── Add-to-waitlist drawer ────────────────────────────────────────────────────
const WaitlistModal = ({ clients, initialClientId, onClose, onSave }) => {
  const cfg = useTerms();
  const services = (window.SERVICES || []).filter(s => s.status === 'active');
  const pracs = (window.STAFF_MEMBERS || []).filter(m => (m.roleIds || []).includes('rl-pract'));
  const [f, setF] = React.useState({
    clientId: initialClientId || (clients[0] || {}).id || '',
    serviceIds: [], staffIds: [], priority:'medium',
    window:'', note:'',
  });
  const set = (k) => (e) => setF(s => ({ ...s, [k]: e.target?.value ?? e }));
  const svcTerm = term('service', 'singular', cfg).toLowerCase();
  const provTerm = term('provider', 'singular', cfg).toLowerCase();
  const valid = !!f.clientId;
  return (
    <StaffDrawer title="Add to waitlist" subtitle="They'll be first in line when a slot opens" width={440} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!valid}
          onClick={() => onSave({ ...f, id: uid('wl'), added: window.TODAY_ISO || '2026-07-02', status:'waiting' })}>Add to waitlist</Button>
      </>}>
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'14px 12px' }}>
        <Field label={term('client', 'singular', cfg)} required span={2}>
          <Select value={f.clientId} onChange={set('clientId')} options={clients.map(c => ({ value:c.id, label:c.name }))} />
        </Field>
        <Field label={term('service', 'plural', cfg)} span={2} hint={`Pick every ${svcTerm} they're waiting for — or leave it on Any ${svcTerm}.`}>
          <MultiSelect values={f.serviceIds} onChange={(v) => setF(s => ({ ...s, serviceIds:v }))}
            anyLabel={`Any ${svcTerm}`} noun={term('service', 'plural', cfg).toLowerCase()}
            options={services.map(s => ({ value:s.id, label:s.name }))} />
        </Field>
        <Field label={`Preferred ${term('provider', 'plural', cfg).toLowerCase()}`} span={2} hint={`Any of the ${provTerm}s picked here can take the slot.`}>
          <MultiSelect values={f.staffIds} onChange={(v) => setF(s => ({ ...s, staffIds:v }))}
            anyLabel={`Any ${provTerm}`} noun={term('provider', 'plural', cfg).toLowerCase()}
            options={pracs.map(m => ({ value:m.id, label:m.name }))} />
        </Field>
        <Field label="Priority" span={2}>
          <Segmented value={f.priority} onChange={(v) => setF(s => ({ ...s, priority:v }))}
            options={[{ id:'low', label:'Low' }, { id:'medium', label:'Medium' }, { id:'high', label:'High' }]} />
        </Field>
        <Field label="Preferred times" span={2}><TextInput value={f.window} onChange={set('window')} placeholder="Weekday mornings" /></Field>
        <Field label="Note" span={2}>
          <textarea value={f.note} onChange={set('note')} rows={2} placeholder="Anything the scheduler should know…"
            style={{ ...FIELD_INPUT, resize:'vertical', lineHeight:1.5 }} />
        </Field>
      </div>
    </StaffDrawer>
  );
};

// ── Segment create / edit dialog ──────────────────────────────────────────────
const SEGMENT_ICONS = [
  { value:'users', label:'Users' }, { value:'user-plus', label:'User plus' }, { value:'activity', label:'Activity' },
  { value:'dollar-sign', label:'Dollar' }, { value:'calendar', label:'Calendar' }, { value:'tag', label:'Tag' }, { value:'moon', label:'Moon' },
];

const SegmentModal = ({ editing, clients, onClose, onSave }) => {
  const cfg = useTerms();
  const [f, setF] = React.useState(() => editing ? deepClone(editing) : { name:'', desc:'', icon:'users', rule:'active' });
  const set = (k) => (e) => setF(s => ({ ...s, [k]: e.target?.value ?? e }));
  const count = segmentClients(f, clients).length;
  return (
    <StaffDialog title={editing ? 'Edit segment' : 'New segment'} subtitle={`A saved, rule-based group of ${term('client', 'plural', cfg).toLowerCase()}`} width={440} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!f.name.trim()}
          onClick={() => onSave({ ...f, id: f.id || uid('sg') })}>{editing ? 'Save changes' : 'Create segment'}</Button>
      </>}>
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'14px 12px' }}>
        <Field label="Name" required span={2}><TextInput value={f.name} onChange={set('name')} placeholder="Recall candidates" /></Field>
        <Field label="Description" span={2}><TextInput value={f.desc} onChange={set('desc')} placeholder="What this group is for…" /></Field>
        <Field label="Rule" span={1}>
          <Select value={f.rule} onChange={set('rule')} options={SEGMENT_RULES.map(r => ({ value:r.id, label:r.label }))} />
        </Field>
        <Field label="Icon" span={1}>
          <Select value={f.icon} onChange={set('icon')} options={SEGMENT_ICONS} />
        </Field>
        <div style={{ gridColumn:'span 2', display:'flex', alignItems:'center', gap:8, padding:'10px 12px',
          background:'var(--muted)', borderRadius:'var(--radius-md)', fontSize:12.5, color:'var(--fg-secondary)' }}>
          <Icon name="users" size={14} color="var(--fg-tertiary)" />
          <span><strong style={{ color:'var(--fg)' }}>{count}</strong> client{count !== 1 ? 's' : ''} match this rule right now</span>
        </div>
      </div>
    </StaffDialog>
  );
};

// ── Intake submission review drawer ───────────────────────────────────────────
const IntakeDrawer = ({ sub, client, onClose, onSetStatus }) => (
  <StaffDrawer title={sub.form} subtitle={`Submitted ${sub.submitted}`} width={480} onClose={onClose}
    footer={<>
      <Button variant="secondary" onClick={onClose}>Close</Button>
      {sub.status === 'pending'
        ? <Button variant="primary" icon="check" onClick={() => onSetStatus(sub, 'reviewed')}>Mark as reviewed</Button>
        : <Button variant="secondary" icon="rotate-ccw" onClick={() => onSetStatus(sub, 'pending')}>Reopen review</Button>}
    </>}>
    <div style={{ display:'flex', alignItems:'center', gap:11, padding:'12px 14px', marginBottom:18,
      background:'var(--muted)', borderRadius:'var(--radius-lg)' }}>
      <Avatar name={client ? client.name : '?'} size={36} />
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:13.5, fontWeight:600, color:'var(--fg)' }}>{client ? client.name : 'Unknown client'}</div>
        <div style={{ fontSize:12, color:'var(--fg-secondary)' }}>{client ? client.email : ''}</div>
      </div>
      <Badge status={sub.status === 'pending' ? 'pending' : 'completed'} label={sub.status === 'pending' ? 'Pending review' : 'Reviewed'} />
    </div>
    <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
      {sub.answers.map((a, i) => (
        <div key={i}>
          <div style={{ fontSize:11, fontWeight:600, textTransform:'uppercase', letterSpacing:'.06em',
            color:'var(--fg-tertiary)', marginBottom:4 }}>{a.q}</div>
          <div style={{ fontSize:13.5, color:'var(--fg)', lineHeight:1.55 }}>{a.a}</div>
        </div>
      ))}
    </div>
  </StaffDrawer>
);

Object.assign(window, {
  cliStore, CLIENT_STATUS, CLIENT_TAGS, WAIT_PRIORITY, WAIT_STATUS, SEGMENT_RULES,
  segmentClients, cliMoney, cliAge, apptsForClient, invoicesForClient,
  WaitlistModal, SegmentModal, IntakeDrawer,
  waitServiceIds, waitStaffIds,
});
