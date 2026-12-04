// pages/StaffKit.jsx — Staff feature kit: store, constants, drawer shells, form modals
// Globals in: STAFF_MEMBERS, STAFF_ROLES, STAFF_TIMEOFF, APPOINTMENTS, SERVICES, LOCATIONS, TODAY_IDX (data.jsx)
//   Icon, Button, Badge, Avatar (shared.jsx)
//   Field, TextInput, Select, SectionLabel, Segmented, Chip, IconBtn, FIELD_INPUT, uid, deepClone (LocationKit.jsx)
//   DatePicker (design system bundle)
// Exports to window: stfStore, STAFF_DAYS, STAFF_STATUS, TIMEOFF_TYPES, PERM_RESOURCES, PERM_LEVELS, PERM_TINT,
//   toMin, hoursPerWeek, hoursAcrossLocations, blankWeek, apptsFor, fmtISO, TODAY_ISO, isoInRange,
// Staff member shape: `locations` (branches assigned to work at) + `availByLocation`
// (one weekly-availability array per assigned location) — see withAccessDefaults below.
//   StaffDrawer, StaffDialog, StaffConfirmDelete, StfRowActions,
//   StaffMemberModal, StaffRoleModal, TimeoffModal, ShiftModal

// ── persistent store ──────────────────────────────────────────────────────────
const STF_KEY = 'vitalhis_staff_v3';
const { DatePicker } = window.VitalHISDesignSystem_865c6e;
const stfStore = {
  // Hydrate displayNo onto store-loaded records (docs/record-numbering) — the
  // persisted store may predate the numbering block in data.jsx. Match seeds
  // by id; in-app-created records get the next sequence past both lists.
  hydrateNos(d) {
    const rn = window.RecordNo || { pad:(n,w)=>String(n).padStart(w,'0') };
    const hydrate = (rows, seedArr, prefix, w) => {
      let seq = Math.max((seedArr || []).length, (rows || []).length);
      (rows || []).forEach((r) => {
        const seed = (seedArr || []).find((x) => x.id === r.id);
        if (seed && seed.displayNo) r.displayNo = seed.displayNo;
        else if (!r.displayNo) { seq += 1; r.displayNo = prefix + rn.pad(seq, w); }
      });
    };
    hydrate(d.staff, window.STAFF_MEMBERS, 'STF-', 6);
    hydrate(d.timeoff, window.STAFF_TIMEOFF, 'TO-', 6);
    return d;
  },
  load() {
    try {
      const raw = localStorage.getItem(STF_KEY);
      if (raw) { const d = JSON.parse(raw); return stfStore.hydrateNos({ ...d, staff:(d.staff || []).map(withAccessDefaults) }); }
    } catch (e) {}
    return {
      staff:   deepClone(window.STAFF_MEMBERS || []).map(withAccessDefaults),
      roles:   deepClone(window.STAFF_ROLES || []),
      timeoff: deepClone(window.STAFF_TIMEOFF || []),
    };
  },
  save(d) { try { localStorage.setItem(STF_KEY, JSON.stringify(d)); } catch (e) {} },
  reset() { try { localStorage.removeItem(STF_KEY); } catch (e) {} return stfStore.load(); },
};

// ── constants ─────────────────────────────────────────────────────────────────
const STAFF_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const STAFF_STATUS = {
  available:  { badge:'active',  label:'Available' },
  'on-break': { badge:'pending', label:'On break' },
  off:        { badge:'draft',   label:'Off today' },
};

const TIMEOFF_TYPES = [
  { id:'vacation',   label:'Vacation',   badge:'confirmed' },
  { id:'sick',       label:'Sick leave', badge:'cancelled' },
  { id:'personal',   label:'Personal',   badge:'treatment' },
  { id:'conference', label:'Conference', badge:'assessment' },
];
const TIMEOFF_META = Object.fromEntries(TIMEOFF_TYPES.map(t => [t.id, t]));

const PERM_RESOURCES = [
  { id:'calendar', label:'Calendar & scheduling', icon:'calendar' },
  { id:'clients',  label:'Clients & records',     icon:'users' },
  { id:'invoices', label:'Invoices & payments',   icon:'file-text' },
  { id:'services', label:'Service catalog',       icon:'briefcase' },
  { id:'staff',    label:'Staff management',      icon:'user' },
  { id:'settings', label:'Practice settings',     icon:'settings' },
];
const PERM_LEVELS = [
  { id:'none',   label:'None' },
  { id:'view',   label:'View' },
  { id:'edit',   label:'Edit' },
  { id:'manage', label:'Manage' },
];
const PERM_TINT = {
  none:   { bg:'var(--muted)',                 fg:'var(--fg-tertiary)' },
  view:   { bg:'var(--status-neutral-subtle)', fg:'var(--status-neutral)' },
  edit:   { bg:'var(--status-info-subtle)',    fg:'var(--status-info)' },
  manage: { bg:'var(--status-success-subtle)', fg:'var(--status-success)' },
};

// A staff member can hold more than one access role at once (e.g. Administrator
// + Billing). Effective role-default permission for a resource = the most
// permissive level across every role they're assigned — an explicit per-user
// override (see Advanced permissions) still wins over this combined default.
const PERM_RANK = Object.fromEntries(PERM_LEVELS.map((l, i) => [l.id, i]));
const combinedRoleDefaults = (roles) => {
  const out = {};
  PERM_RESOURCES.forEach(res => {
    let best = 'none';
    (roles || []).forEach(r => {
      const lvl = (r && r.perms && r.perms[res.id]) || 'none';
      if (PERM_RANK[lvl] > PERM_RANK[best]) best = lvl;
    });
    out[res.id] = best;
  });
  return out;
};

// ── per-staff access & security (individual overrides on top of role defaults) ─
// Seed data is illustrative demo content — a real backend would populate this
// from an identity provider / audit pipeline.
const ACCESS_SEED = {
  'st-1': { mfaEnabled:true, passwordChanged:'18 days ago',
    sessions:[
      { id:'se-1a', device:'MacBook Pro', icon:'monitor', detail:'Chrome · macOS', location:'Toronto, ON', ip:'142.198.44.12', lastActive:'Active now' },
      { id:'se-1b', device:'iPhone 15', icon:'smartphone', detail:'VitalHIS App · iOS', location:'Toronto, ON', ip:'142.198.44.190', lastActive:'2 hours ago' },
    ],
    auditLog:[
      { id:'ev-1a', ts:'Today, 9:12 AM', icon:'log-in', action:'Signed in', detail:'Chrome on macOS · Toronto, ON' },
      { id:'ev-1b', ts:'3 days ago', icon:'shield', action:'Role updated', detail:'Assigned Administrator role' },
      { id:'ev-1c', ts:'18 days ago', icon:'key', action:'Password changed' },
      { id:'ev-1d', ts:'7 Jan 2019', icon:'user-plus', action:'Account created' },
    ] },
  'st-2': { mfaEnabled:true, passwordChanged:'42 days ago',
    sessions:[{ id:'se-2a', device:'iPad Air', icon:'tablet', detail:'Safari · iPadOS', location:'Toronto, ON', ip:'142.198.44.55', lastActive:'Active now' }],
    auditLog:[
      { id:'ev-2a', ts:'Today, 8:03 AM', icon:'log-in', action:'Signed in', detail:'Safari on iPadOS · Toronto, ON' },
      { id:'ev-2b', ts:'2 weeks ago', icon:'lock', action:'Two-factor authentication enabled' },
      { id:'ev-2c', ts:'12 Mar 2021', icon:'user-plus', action:'Account created' },
    ] },
  'st-3': { mfaEnabled:false, passwordChanged:'96 days ago',
    sessions:[{ id:'se-3a', device:'Surface Laptop', icon:'monitor', detail:'Edge · Windows', location:'Mississauga, ON', ip:'70.31.22.109', lastActive:'Yesterday, 5:41 PM' }],
    auditLog:[
      { id:'ev-3a', ts:'Yesterday, 5:41 PM', icon:'log-in', action:'Signed in', detail:'Edge on Windows · Mississauga, ON' },
      { id:'ev-3b', ts:'96 days ago', icon:'key', action:'Password changed' },
      { id:'ev-3c', ts:'2 Aug 2022', icon:'user-plus', action:'Account created' },
    ] },
  'st-4': { mfaEnabled:true, passwordChanged:'30 days ago',
    sessions:[{ id:'se-4a', device:'iPhone 14', icon:'smartphone', detail:'VitalHIS App · iOS', location:'Brampton, ON', ip:'70.31.19.203', lastActive:'Active now' }],
    auditLog:[
      { id:'ev-4a', ts:'Today, 7:55 AM', icon:'log-in', action:'Signed in', detail:'VitalHIS App on iOS · Brampton, ON' },
      { id:'ev-4b', ts:'30 days ago', icon:'key', action:'Password changed' },
      { id:'ev-4c', ts:'23 May 2023', icon:'user-plus', action:'Account created' },
    ] },
  'st-5': { mfaEnabled:false, passwordChanged:'210 days ago',
    sessions:[],
    auditLog:[
      { id:'ev-5a', ts:'5 days ago', icon:'log-in', action:'Signed in', detail:'Chrome on macOS · Toronto, ON' },
      { id:'ev-5b', ts:'210 days ago', icon:'key', action:'Password changed' },
      { id:'ev-5c', ts:'9 Oct 2020', icon:'user-plus', action:'Account created' },
    ] },
  'st-6': { mfaEnabled:false, passwordChanged:'55 days ago',
    sessions:[{ id:'se-6a', device:'Dell desktop', icon:'monitor', detail:'Chrome · Windows', location:'Toronto, ON', ip:'142.198.44.201', lastActive:'Active now' }],
    auditLog:[
      { id:'ev-6a', ts:'Today, 8:47 AM', icon:'log-in', action:'Signed in', detail:'Chrome on Windows · Toronto, ON' },
      { id:'ev-6b', ts:'4 days ago', icon:'shield-off', action:'Invoices access reduced to View', detail:'Overridden by Alex Morgan' },
      { id:'ev-6c', ts:'15 Feb 2024', icon:'user-plus', action:'Account created' },
    ],
    overrides:{ invoices:'view' } },
  'st-7': { mfaEnabled:true, passwordChanged:'14 days ago',
    sessions:[],
    auditLog:[
      { id:'ev-7a', ts:'6 days ago', icon:'log-in', action:'Signed in', detail:'Chrome on Windows · Hamilton, ON' },
      { id:'ev-7b', ts:'14 days ago', icon:'key', action:'Password changed' },
      { id:'ev-7c', ts:'30 Jun 2023', icon:'user-plus', action:'Account created' },
    ] },
};

// A blank working week — every day off, matching the timeline's "Off · click to add".
// Used as the default schedule whenever a location is newly assigned to a staff member.
const blankWeek = () => STAFF_DAYS.map(() => ({ on:false, start:'09:00', end:'17:00' }));

// Backfills a staff record with `access`, `locationAccess`, `locations` and
// `availByLocation` so older saved data (and brand-new members) always have a
// consistent shape to render:
// - `locationAccess` defaults to 'all' — every staff member can book/view every
//   location, floor and room until an admin scopes them down (Access tab).
// - `locations` is the set of branches this person is assigned to work at (first
//   entry mirrors the legacy single `location` field if that's all that's known).
// - `availByLocation` holds one independent weekly-availability array per assigned
//   location; this also migrates the old single flat `avail` array into the new
//   per-location shape, and reconciles the map whenever `locations` is edited —
//   adding a blank week for newly-assigned locations and dropping unassigned ones.
// ── Documents & Forms ─────────────────────────────────────────────────────────
// A staff record carries two lanes:
//   documents[] — every uploaded FILE (system of record), whether it arrived by a
//     direct upload OR was captured by a file/image field on a submitted form.
//   formTasks[] — forms & policies pushed TO the staff member to complete / sign.
// A form file-answer that maps to a document type spawns a `documents[]` row with
// source:'form' + formTaskId back-link, so files are stored/verified/expiry-tracked
// once but discoverable from either lane. See docs/staff/README.md.

// Document-type catalog — `req` = part of the standard onboarding checklist that
// drives the completeness meter; `expires` = joins the expiry engine.
const STAFF_DOC_CATS = [
  { id:'identity',    label:'Identity & right to work' },
  { id:'credentials', label:'Professional credentials' },
  { id:'clearances',  label:'Safety & compliance' },
  { id:'employment',  label:'Employment & payroll' },
];
const STAFF_DOC_TYPES = [
  { id:'gov-id',      cat:'identity',    label:'Government photo ID',        icon:'credit-card', expires:false, req:true },
  { id:'work-permit', cat:'identity',    label:'Right to work / permit',     icon:'globe',       expires:true,  req:false },
  { id:'license',     cat:'credentials', label:'Professional license',       icon:'award',       expires:true,  req:true, clinicalOnly:true },
  { id:'bls',         cat:'credentials', label:'BLS / CPR certification',    icon:'heart',       expires:true,  req:true },
  { id:'degree',      cat:'credentials', label:'Degree / diploma',           icon:'book-open',   expires:false, req:false },
  { id:'indemnity',   cat:'credentials', label:'Indemnity insurance',       icon:'umbrella',    expires:true,  req:false, clinicalOnly:true },
  { id:'police',      cat:'clearances',  label:'Police verification',        icon:'shield',      expires:true,  req:true },
  { id:'immunization',cat:'clearances',  label:'Immunization record',        icon:'activity',    expires:false, req:false },
  { id:'contract',    cat:'employment',  label:'Signed contract',            icon:'file-text',   expires:false, req:true },
  { id:'bank',        cat:'employment',  label:'Bank / payroll details',     icon:'dollar-sign', expires:false, req:false },
  { id:'resume',      cat:'employment',  label:'Résumé / CV',                icon:'file',        expires:false, req:false },
];
const docType = (id) => STAFF_DOC_TYPES.find(t => t.id === id) || { id, label:'Attachment', icon:'paperclip', cat:'employment', expires:false };
// Whether a doc type is required for THIS member (clinical-only types skip non-clinicians).
const isClinical = (m) => (m.roleIds || []).includes('rl-pract');
const docRequiredFor = (m) => STAFF_DOC_TYPES.filter(t => t.req && (!t.clinicalOnly || isClinical(m)));

const DOC_STATUS = {
  verified: { badge:'active',    label:'Verified' },
  pending:  { badge:'pending',   label:'Pending review' },
  rejected: { badge:'cancelled', label:'Rejected' },
};
// Expiry state derived from an ISO date against the demo "today".
const docExpiryState = (iso) => {
  if (!iso) return null;
  if (iso < TODAY_ISO) return 'expired';
  const soon = new Date(TODAY_ISO + 'T00:00:00'); soon.setDate(soon.getDate() + 60);
  if (iso <= soon.toISOString().slice(0, 10)) return 'expiring';
  return 'valid';
};
// A document counts toward "complete" only when verified AND not expired.
const docSatisfied = (d) => d && d.status === 'verified' && docExpiryState(d.expiry) !== 'expired';

// Forms & policies that can be assigned to staff (the shared form builder feeds this).
const STAFF_FORM_LIBRARY = [
  { id:'onboarding',  name:'Staff onboarding form',      kind:'form',    req:true  },
  { id:'deposit',     name:'Direct deposit form',        kind:'form',    req:true  },
  { id:'conduct',     name:'Code of conduct',            kind:'policy',  req:true  },
  { id:'confid',      name:'Confidentiality / HIPAA',    kind:'policy',  req:true  },
  { id:'it-use',      name:'IT acceptable-use policy',   kind:'policy',  req:false },
  { id:'safety',      name:'Health & safety policy',     kind:'policy',  req:false },
  { id:'contract-es', name:'Employment contract',        kind:'esign',   req:true  },
  { id:'nda',         name:'Non-disclosure agreement',   kind:'esign',   req:false },
];
const formLib = (id) => STAFF_FORM_LIBRARY.find(f => f.id === id) || { id, name:'Form', kind:'form' };
const FORM_KIND = {
  form:   { label:'Form',    icon:'file-text', verb:'Complete',    doneVerb:'Completed' },
  policy: { label:'Policy',  icon:'book',      verb:'Acknowledge', doneVerb:'Acknowledged' },
  esign:  { label:'E-sign',  icon:'edit-3',    verb:'Sign',        doneVerb:'Signed' },
  consent:{ label:'Consent', icon:'check-square', verb:'Sign',     doneVerb:'Signed' },
};
const FORMTASK_STATUS = {
  completed:   { badge:'active',  label:'Completed' },
  pending:     { badge:'pending', label:'Awaiting staff' },
  not_started: { badge:'draft',   label:'Not started' },
};

// ── seed data (illustrative demo content) ─────────────────────────────────────
const D = (typeId, o) => ({ id: uid('doc'), typeId, source:'direct', file:`${typeId}.pdf`, size:'1.2 MB',
  status:'verified', uploaded:'', issue:'', expiry:'', authority:'', ref:'', ...o });
const STAFF_DOC_SEED = {
  'st-2': [ // Dr. Emma Chen — long-tenured clinician, mostly in order, one expired cert
    D('gov-id',   { file:'passport.pdf', uploaded:'12 Mar 2021', ref:'GA1122334' }),
    D('license',  { file:'cpso-registration.pdf', uploaded:'12 Mar 2021', issue:'2021-01-05', expiry:'2027-01-05', authority:'CPSO', ref:'CPSO-88213',
      source:'form', formTaskId:'ft-2a', fieldLabel:'Attach medical license' }),
    D('bls',      { file:'bls-cert-2023.pdf', uploaded:'14 Nov 2023', issue:'2023-11-01', expiry:'2025-11-01', authority:'Red Cross', status:'verified' }),
    D('police',   { file:'police-check.pdf', uploaded:'2 Mar 2021', issue:'2021-02-20', expiry:'2027-02-20', authority:'RCMP' }),
    D('contract', { file:'employment-contract.pdf', uploaded:'12 Mar 2021' }),
    D('degree',   { file:'md-diploma.pdf', uploaded:'12 Mar 2021', authority:'University of Toronto' }),
  ],
  'st-6': [ // Priya Patel — front desk, onboarding partly done
    D('gov-id',   { file:'drivers-license.pdf', uploaded:'15 Feb 2024', ref:'D5567-889' }),
    D('contract', { file:'contract-signed.pdf', uploaded:'15 Feb 2024' }),
    D('police',   { file:'police-verification.pdf', uploaded:'20 Jun 2026', status:'pending', issue:'2026-06-18', expiry:'2029-06-18' }),
    D('bank',     { file:'void-cheque.jpg', size:'640 KB', uploaded:'18 Feb 2024', status:'verified',
      source:'form', formTaskId:'ft-6b', fieldLabel:'Upload void cheque' }),
  ],
  'st-3': [ // Dr. Marcus Rivera — physio, indemnity expiring soon, license rejected+re-needed
    D('gov-id',   { file:'passport.pdf', uploaded:'8 Aug 2020' }),
    D('license',  { file:'physio-license.pdf', uploaded:'8 Aug 2020', issue:'2020-06-01', expiry:'2026-08-15', authority:'College of Physiotherapists', status:'verified' }),
    D('indemnity',{ file:'indemnity-2025.pdf', uploaded:'3 Jan 2026', issue:'2026-01-01', expiry:'2026-08-01', authority:'CMPA', status:'verified' }),
    D('bls',      { file:'bls.jpg', uploaded:'2 Feb 2026', status:'rejected', rejectReason:'Image is blurry — please re-upload a clear scan of both sides.' }),
    D('contract', { file:'contract.pdf', uploaded:'8 Aug 2020' }),
  ],
  'st-13': [ // Oliver Bennett — newest hire, barely started
    D('gov-id',   { file:'id-scan.jpg', uploaded:'27 Feb 2025', status:'pending' }),
  ],
};
const FT = (formId, o) => { const l = formLib(formId); return { id: uid('ft'), formId, name:l.name, kind:l.kind, req:l.req,
  status:'pending', assigned:'', due:'', completedOn:'', ...o }; };
const STAFF_FORMTASK_SEED = {
  'st-2': [
    { ...FT('onboarding'), id:'ft-2a', status:'completed', assigned:'10 Mar 2021', completedOn:'2021-03-11', attachments:['license'] },
    FT('conduct',    { status:'completed', assigned:'10 Mar 2021', completedOn:'2021-03-11', version:'v3 · 2021' }),
    FT('confid',     { status:'completed', assigned:'10 Mar 2021', completedOn:'2021-03-11', version:'v2 · 2021' }),
    FT('contract-es',{ status:'completed', assigned:'10 Mar 2021', completedOn:'2021-03-12' }),
    FT('it-use',     { status:'pending',   assigned:'1 Jul 2026', due:'2026-07-31' }),
  ],
  'st-6': [
    FT('onboarding', { status:'completed', assigned:'12 Feb 2024', completedOn:'2024-02-14' }),
    { ...FT('deposit'), id:'ft-6b', status:'completed', assigned:'12 Feb 2024', completedOn:'2024-02-18', attachments:['bank'] },
    FT('conduct',    { status:'not_started', assigned:'12 Feb 2024', due:'2024-02-28' }),
    FT('confid',     { status:'completed', assigned:'12 Feb 2024', completedOn:'2024-02-14', version:'v2 · 2024' }),
  ],
  'st-3': [
    FT('onboarding', { status:'completed', assigned:'5 Aug 2020', completedOn:'2020-08-07' }),
    FT('conduct',    { status:'completed', assigned:'5 Aug 2020', completedOn:'2020-08-07', version:'v3 · 2020' }),
    FT('safety',     { status:'pending',   assigned:'1 Jul 2026', due:'2026-07-20' }),
  ],
  'st-13': [
    FT('onboarding', { status:'pending', assigned:'25 Feb 2025', due:'2025-03-07' }),
    FT('conduct',    { status:'not_started', assigned:'25 Feb 2025', due:'2025-03-07' }),
    FT('confid',     { status:'not_started', assigned:'25 Feb 2025', due:'2025-03-07' }),
    FT('contract-es',{ status:'pending', assigned:'25 Feb 2025', due:'2025-03-07' }),
  ],
};

const withAccessDefaults = (m) => {
  const seed = ACCESS_SEED[m.id] || {};
  const access = m.access || {
    mfaEnabled: !!seed.mfaEnabled,
    suspended: false,
    passwordChanged: seed.passwordChanged || 'Never',
    sessions: deepClone(seed.sessions || []),
    auditLog: deepClone(seed.auditLog || []),
    overrides: deepClone(seed.overrides || {}),
  };
  const locationAccess = m.locationAccess || { mode: 'all', branches: [], floors: [], rooms: [] };
  const locations = (m.locations && m.locations.length) ? m.locations : [m.location].filter(Boolean);
  const prevAvail = m.availByLocation || (m.avail ? { [m.location]: m.avail } : {});
  const availByLocation = {};
  locations.forEach(l => { availByLocation[l] = prevAvail[l] || blankWeek(); });
  // Migrates the legacy single `roleId` into the new multi-select `roleIds` —
  // a staff member can hold more than one access role at once.
  const roleIds = (m.roleIds && m.roleIds.length) ? m.roleIds : [m.roleId].filter(Boolean);
  const { avail, roleId, ...rest } = m;
  const documents = m.documents || deepClone(STAFF_DOC_SEED[m.id] || []);
  const formTasks = m.formTasks || deepClone(STAFF_FORMTASK_SEED[m.id] || []);
  return { ...rest, access, locationAccess, locations, availByLocation, roleIds, documents, formTasks };
};

// ── helpers ───────────────────────────────────────────────────────────────────
const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
const hoursPerWeek = (avail = []) =>
  Math.round(avail.reduce((a, d) => a + (d.on ? (toMin(d.end) - toMin(d.start)) / 60 : 0), 0) * 10) / 10;
// Total scheduled hours across every location a staff member is assigned to.
const hoursAcrossLocations = (m) =>
  Math.round(Object.values(m.availByLocation || {}).reduce((a, avail) => a + hoursPerWeek(avail), 0) * 10) / 10;

// Appointments store staff as short names ('Dr. Chen'); match on the last name.
const staffMatches = (member, apptStaff) => {
  if (!apptStaff) return false;
  if (member.name === apptStaff) return true;
  const last = member.name.trim().split(' ').pop();
  return apptStaff.trim().split(' ').pop() === last;
};
const apptsFor = (member) => (window.APPOINTMENTS || []).filter(a => staffMatches(member, a.staff));

const TODAY_ISO = '2026-07-02';
const STF_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const fmtISO = (iso) => {
  if (!iso) return '—';
  const [y, mo, d] = iso.split('-').map(Number);
  return `${d} ${STF_MONTHS[mo - 1]} ${y}`;
};
const isoInRange = (iso, from, to) => from <= iso && iso <= to;
const isoDays = (from, to) => {
  if (!from || !to || to < from) return 0;
  return Math.round((new Date(to + 'T00:00:00') - new Date(from + 'T00:00:00')) / 86400000) + 1;
};

const STAFF_TIME_OPTS = [];
for (let h = 6; h <= 21; h++) for (const m of ['00', '30']) STAFF_TIME_OPTS.push({ value:`${String(h).padStart(2, '0')}:${m}`, label:`${String(h).padStart(2, '0')}:${m}` });

// ── right-side slide-in drawer (same pattern as the Services drawer) ──────────
const StaffDrawer = ({ title, subtitle, width = 480, onClose, footer, children }) => {
  const [closing, setClosing] = React.useState(false);
  const close = React.useCallback(() => { if (closing) return; setClosing(true); setTimeout(onClose, 220); }, [closing, onClose]);
  React.useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);
  return (
    <div style={{ position:'fixed', inset:0, zIndex:200 }} role="dialog" aria-label={title}>
      <div onClick={close} style={{ position:'absolute', inset:0, background:'rgba(15,23,42,.42)', backdropFilter:'blur(2px)',
        animation: closing ? 'stfFade 200ms ease reverse forwards' : 'stfFade 200ms ease' }}></div>
      <div style={{ position:'absolute', top:0, right:0, bottom:0, width:`min(${width}px, 100vw)`, display:'flex', flexDirection:'column',
        background:'var(--bg-surface)', borderLeft:'1px solid var(--border)', boxShadow:'var(--shadow-xl)', overflow:'hidden',
        animation: closing ? 'stfSlideOut 220ms cubic-bezier(.4,0,.7,.3) forwards' : 'stfSlideIn 320ms cubic-bezier(.16,.84,.36,1)' }}>
        <div style={{ display:'flex', alignItems:'flex-start', gap:12, padding:'18px 20px', borderBottom:'1px solid var(--border)', flexShrink:0 }}>
          <div style={{ flex:1, minWidth:0 }}>
            <h2 style={{ fontFamily:'var(--font-display)', fontSize:16, fontWeight:600, color:'var(--fg)', margin:0 }}>{title}</h2>
            {subtitle && <p style={{ margin:'3px 0 0', fontSize:12.5, color:'var(--fg-secondary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{subtitle}</p>}
          </div>
          <button onClick={close} title="Close" style={{ display:'flex', alignItems:'center', justifyContent:'center', width:32, height:32, flexShrink:0,
            borderRadius:'var(--radius-md)', border:'1px solid var(--border)', background:'var(--bg-surface)', color:'var(--fg-secondary)', cursor:'pointer' }}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <div style={{ padding:'20px', overflowY:'auto', flex:1 }}>{children}</div>
        <div style={{ display:'flex', justifyContent:'flex-end', gap:10, padding:'14px 20px', borderTop:'1px solid var(--border)', flexShrink:0 }}>{footer}</div>
      </div>
    </div>
  );
};

// ── small centered dialog — confirmations & single-cell edits ─────────────────
const StaffDialog = ({ title, subtitle, width = 420, onClose, footer, children }) => (
  <div style={{ position:'fixed', inset:0, zIndex:210, display:'flex', alignItems:'center', justifyContent:'center', padding:24 }} role="dialog" aria-label={title}>
    <div onClick={onClose} style={{ position:'absolute', inset:0, background:'rgba(15,23,42,.42)', backdropFilter:'blur(2px)', animation:'stfFade 150ms ease' }}></div>
    <div style={{ position:'relative', width, maxWidth:'94vw', background:'var(--bg-surface)', borderRadius:'var(--radius-2xl)', boxShadow:'var(--shadow-xl)', overflow:'hidden', animation:'stfPop 180ms cubic-bezier(0.32,0.72,0,1)' }}>
      <div style={{ padding:'18px 22px', borderBottom:'1px solid var(--border)' }}>
        <h2 style={{ fontFamily:'var(--font-display)', fontSize:16, fontWeight:600, color:'var(--fg)', margin:0 }}>{title}</h2>
        {subtitle && <p style={{ margin:'3px 0 0', fontSize:12.5, color:'var(--fg-secondary)' }}>{subtitle}</p>}
      </div>
      <div style={{ padding:'20px 22px' }}>{children}</div>
      <div style={{ display:'flex', justifyContent:'flex-end', gap:10, padding:'14px 22px', borderTop:'1px solid var(--border)' }}>{footer}</div>
    </div>
  </div>
);

const StaffConfirmDelete = ({ label, name, onClose, onConfirm }) => (
  <StaffDialog title={`Delete ${label}?`} onClose={onClose}
    footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button variant="danger" icon="trash-2" onClick={onConfirm}>Delete</Button>
    </>}>
    <p style={{ margin:0, fontSize:13.5, color:'var(--fg-secondary)', lineHeight:1.55 }}>
      <strong style={{ color:'var(--fg)' }}>{name}</strong> will be permanently removed. This action cannot be undone.
    </p>
  </StaffDialog>
);

const StfRowActions = ({ onEdit, onDelete }) => (
  <div style={{ display:'flex', gap:6, justifyContent:'flex-end' }}>
    {onEdit && <IconBtn icon="edit-2" size={28} title="Edit" onClick={onEdit} />}
    {onDelete && <IconBtn icon="trash-2" size={28} title="Delete" danger onClick={onDelete} />}
  </div>
);

// ── Staff member create / edit form ───────────────────────────────────────────
const EMPLOYMENT_OPTS = [
  { value:'Full-time', label:'Full-time' },
  { value:'Part-time', label:'Part-time' },
  { value:'Contract',  label:'Contract' },
];

const StaffMemberModal = ({ editing, roles, onClose, onSave }) => {
  const [f, setF] = React.useState(() => editing ? deepClone(editing) : {
    name:'', title:'', roleIds:[(roles.find(r => r.id === 'rl-pract') || roles[0] || {}).id].filter(Boolean),
    email:'', phone:'', status:'available', employment:'Full-time',
    location:((window.LOCATIONS || [])[0] || {}).name || '',
    locations:[((window.LOCATIONS || [])[0] || {}).name].filter(Boolean),
    hired:'', services:[],
  });
  const set = (k) => (e) => setF(s => ({ ...s, [k]: e.target?.value ?? e }));
  const toggleSvc = (id) => setF(s => ({ ...s, services: s.services.includes(id) ? s.services.filter(x => x !== id) : [...s.services, id] }));
  // Primary location always stays a member of `locations`; changing it adds the new
  // primary rather than silently dropping the old one from the assigned set.
  const setPrimary = (name) => setF(s => {
    const set = new Set(s.locations && s.locations.length ? s.locations : [s.location].filter(Boolean));
    set.add(name);
    return { ...s, location: name, locations: Array.from(set) };
  });
  const toggleLoc = (name) => setF(s => {
    if (name === s.location) return s; // primary can't be removed here — change it above instead
    const cur = s.locations && s.locations.length ? s.locations : [s.location].filter(Boolean);
    return { ...s, locations: cur.includes(name) ? cur.filter(x => x !== name) : [...cur, name] };
  });
  const services = window.SERVICES || [];
  const locations = window.LOCATIONS || [];
  const assignedLocs = f.locations && f.locations.length ? f.locations : [f.location].filter(Boolean);
  const valid = f.name.trim() && f.title.trim() && (f.roleIds || []).length > 0;
  return (
    <StaffDrawer title={editing ? 'Edit staff member' : 'New staff member'}
      subtitle={editing ? f.name : 'Add a team member to the practice'} width={540} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!valid}
          onClick={() => onSave({ ...f, id: f.id || uid('st') })}>{editing ? 'Save changes' : 'Add staff member'}</Button>
      </>}>
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'14px 12px' }}>
        <Field label="Full name" required span={1}><TextInput value={f.name} onChange={set('name')} placeholder="Dr. Emma Chen" /></Field>
        <Field label="Job title" required span={1}><TextInput value={f.title} onChange={set('title')} placeholder="General Practitioner" /></Field>
        <Field label="Email" span={1}><TextInput value={f.email} onChange={set('email')} placeholder="name@vitalhis.com" /></Field>
        <Field label="Phone" span={1}><TextInput value={f.phone} onChange={set('phone')} placeholder="+1 416 555 0100" /></Field>
        <SectionLabel icon="shield">Role &amp; employment</SectionLabel>
        <Field label="Access role" required hint="Select one or more — permissions combine, most permissive wins per module." span={2}>
          <RoleCombo roles={roles} value={f.roleIds || []} onChange={(ids) => setF(s => ({ ...s, roleIds: ids }))} />
          {roles.length === 0 && <span style={{ fontSize:12.5, color:'var(--fg-tertiary)' }}>No roles defined yet.</span>}
        </Field>
        <Field label="Employment" span={1}><Select value={f.employment} onChange={set('employment')} options={EMPLOYMENT_OPTS} /></Field>
        <Field label="Primary location" span={1}>
          <Select value={f.location} onChange={(e) => setPrimary(e.target?.value ?? e)} options={locations.map(l => ({ value:l.name, label:l.name }))} />
        </Field>
        <Field label="Start date" span={1}><TextInput value={f.hired} onChange={set('hired')} placeholder="12 Mar 2021" /></Field>
        <Field label="Status today" span={2}>
          <Segmented value={f.status} onChange={(v) => setF(s => ({ ...s, status:v }))}
            options={[{ id:'available', label:'Available' }, { id:'on-break', label:'On break' }, { id:'off', label:'Off' }]} />
        </Field>
        <SectionLabel icon="map-pin">Also works at</SectionLabel>
        <div style={{ gridColumn:'span 2', display:'flex', flexWrap:'wrap', gap:7 }}>
          {locations.filter(l => l.name !== f.location).map(l => (
            <Chip key={l.id} active={assignedLocs.includes(l.name)} onClick={() => toggleLoc(l.name)}>{l.name}</Chip>
          ))}
          {locations.length <= 1 && <span style={{ fontSize:12.5, color:'var(--fg-tertiary)' }}>No other locations to assign yet.</span>}
        </div>
        <div style={{ gridColumn:'span 2', marginTop:-8, fontSize:11.5, color:'var(--fg-tertiary)' }}>
          Each assigned location gets its own weekly schedule on the profile's Schedule tab.
        </div>
        <SectionLabel icon="briefcase">Services provided</SectionLabel>
        <div style={{ gridColumn:'span 2', display:'flex', flexWrap:'wrap', gap:7 }}>
          {services.map(s => <Chip key={s.id} active={f.services.includes(s.id)} onClick={() => toggleSvc(s.id)}>{s.name}</Chip>)}
          {services.length === 0 && <span style={{ fontSize:12.5, color:'var(--fg-tertiary)' }}>No services in the catalog yet.</span>}
        </div>
      </div>
    </StaffDrawer>
  );
};

// ── Role icon: curated palette + name → icon auto-suggest ─────────────────────
const ROLE_ICONS = ['shield', 'activity', 'phone', 'credit-card', 'users', 'calendar',
  'clipboard', 'settings', 'home', 'dollar-sign', 'file-text', 'lock', 'briefcase', 'heart'];

const ROLE_ICON_KEYWORDS = [
  { icon: 'shield', words: ['admin', 'owner'] },
  { icon: 'activity', words: ['practitioner', 'clinician', 'doctor', 'nurse', 'therapist', 'physician', 'clinical'] },
  { icon: 'phone', words: ['front desk', 'front-desk', 'reception'] },
  { icon: 'credit-card', words: ['billing', 'payment'] },
  { icon: 'dollar-sign', words: ['finance', 'accounting'] },
  { icon: 'users', words: ['staff', 'hr', 'human resources', 'team', 'manager'] },
  { icon: 'calendar', words: ['schedul', 'booking', 'appointment'] },
  { icon: 'clipboard', words: ['record', 'intake'] },
  { icon: 'settings', words: ['it', 'tech', 'system', 'support'] },
  { icon: 'home', words: ['facilit', 'location', 'building'] },
  { icon: 'lock', words: ['security', 'compliance'] },
];

const suggestRoleIcon = (name) => {
  const n = (name || '').toLowerCase();
  const hit = ROLE_ICON_KEYWORDS.find(({ words }) => words.some(w => n.includes(w)));
  return hit ? hit.icon : 'shield';
};

// ── Role create / edit form (permission matrix) ───────────────────────────────
const StaffRoleModal = ({ editing, onClose, onSave }) => {
  const [f, setF] = React.useState(() => editing ? deepClone(editing) : {
    name:'', icon:'shield', desc:'',
    perms: Object.fromEntries(PERM_RESOURCES.map(r => [r.id, 'view'])),
  });
  // Once a role already has a deliberate icon (editing, or the user picked one), stop auto-suggesting on name changes.
  const [iconManual, setIconManual] = React.useState(!!editing);
  const set = (k) => (e) => setF(s => ({ ...s, [k]: e.target?.value ?? e }));
  const setName = (e) => {
    const name = e.target.value;
    setF(s => ({ ...s, name, icon: iconManual ? s.icon : suggestRoleIcon(name) }));
  };
  const pickIcon = (icon) => { setIconManual(true); setF(s => ({ ...s, icon })); };
  const setPerm = (rid, lvl) => setF(s => ({ ...s, perms: { ...s.perms, [rid]: lvl } }));
  return (
    <StaffDrawer title={editing ? 'Edit role' : 'New role'}
      subtitle={editing ? f.name : 'Define what this role can see and do'} width={560} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!f.name.trim()}
          onClick={() => onSave({ ...f, id: f.id || uid('rl') })}>{editing ? 'Save changes' : 'Create role'}</Button>
      </>}>
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'14px 12px' }}>
        <Field label="Role name" required span={2}><TextInput value={f.name} onChange={setName} placeholder="Front Desk" /></Field>
        <Field label="Icon" span={2}>
          <div style={{ display:'flex', alignItems:'center', gap:12 }}>
            <span style={{ width:38, height:38, borderRadius:'var(--radius-md)', background:'var(--primary-subtle)', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center' }}>
              <Icon name={f.icon || 'shield'} size={17} color="var(--primary)" />
            </span>
            <div style={{ display:'flex', flexDirection:'column', gap:6, minWidth:0 }}>
              <div style={{ display:'flex', flexWrap:'wrap', gap:6 }}>
                {ROLE_ICONS.map((ic) => {
                  const active = (f.icon || 'shield') === ic;
                  return (
                    <button key={ic} type="button" onClick={() => pickIcon(ic)} title={ic}
                      style={{ width:30, height:30, borderRadius:'var(--radius-md)', display:'flex', alignItems:'center', justifyContent:'center',
                        border: `1px solid ${active ? 'var(--primary)' : 'var(--input)'}`,
                        background: active ? 'var(--primary-subtle)' : 'var(--bg-surface)', cursor:'pointer' }}>
                      <Icon name={ic} size={14} color={active ? 'var(--primary)' : 'var(--fg-secondary)'} />
                    </button>
                  );
                })}
              </div>
              <span style={{ fontSize:11, color:'var(--fg-tertiary)' }}>
                {iconManual ? 'Custom icon — click another to change it.' : 'Suggested from the role name — click one to override.'}
              </span>
            </div>
          </div>
        </Field>
        <Field label="Description" span={2}><TextInput value={f.desc} onChange={set('desc')} placeholder="What this role is for…" /></Field>
        <SectionLabel icon="lock">Permissions</SectionLabel>
        <div style={{ gridColumn:'span 2', display:'flex', flexDirection:'column', gap:4 }}>
          {PERM_RESOURCES.map((r, i) => (
            <div key={r.id} style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:12,
              padding:'9px 2px', borderBottom: i < PERM_RESOURCES.length - 1 ? '1px solid var(--border)' : 'none' }}>
              <div style={{ display:'flex', alignItems:'center', gap:9, minWidth:0 }}>
                <Icon name={r.icon} size={14} color="var(--fg-tertiary)" />
                <span style={{ fontSize:13, color:'var(--fg)' }}>{r.label}</span>
              </div>
              <Segmented value={f.perms[r.id] || 'none'} onChange={(v) => setPerm(r.id, v)}
                options={PERM_LEVELS.map(l => ({ id:l.id, label:l.label }))} />
            </div>
          ))}
        </div>
      </div>
    </StaffDrawer>
  );
};

// ── Time-off request form ─────────────────────────────────────────────────────
const TimeoffModal = ({ staff, initialStaffId, onClose, onSave }) => {
  const [f, setF] = React.useState({
    staffId: initialStaffId || (staff[0] || {}).id || '', type:'vacation',
    from: TODAY_ISO, to: TODAY_ISO, note:'',
  });
  const set = (k) => (e) => setF(s => ({ ...s, [k]: e.target?.value ?? e }));
  const days = isoDays(f.from, f.to);
  const valid = f.staffId && days > 0;
  return (
    <StaffDrawer title="Request time off" subtitle="Submit a request for approval" width={440} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="send" disabled={!valid}
          onClick={() => onSave({ ...f, id: uid('to'), days, status:'pending' })}>Submit request</Button>
      </>}>
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'14px 12px' }}>
        <Field label="Team member" required span={2}>
          <Select value={f.staffId} onChange={set('staffId')} options={staff.map(s => ({ value:s.id, label:s.name }))} />
        </Field>
        <Field label="Type" span={2}>
          <Select value={f.type} onChange={set('type')} options={TIMEOFF_TYPES.map(t => ({ value:t.id, label:t.label }))} />
        </Field>
        <Field label="First day" required span={1}><DatePicker value={f.from} onChange={(v) => setF(s => ({ ...s, from: v }))} /></Field>
        <Field label="Last day" required span={1}><DatePicker value={f.to} onChange={(v) => setF(s => ({ ...s, to: v }))} /></Field>
        <div style={{ gridColumn:'span 2', display:'flex', alignItems:'center', gap:8, padding:'10px 12px',
          background:'var(--muted)', borderRadius:'var(--radius-md)', fontSize:12.5, color:'var(--fg-secondary)' }}>
          <Icon name="calendar" size={14} color="var(--fg-tertiary)" />
          {days > 0 ? <span><strong style={{ color:'var(--fg)' }}>{days}</strong> day{days !== 1 ? 's' : ''} requested</span> : <span>Last day must be on or after the first day</span>}
        </div>
        <Field label="Note" span={2}>
          <textarea value={f.note} onChange={set('note')} rows={2} placeholder="Optional context for the approver…"
            style={{ ...FIELD_INPUT, resize:'vertical', lineHeight:1.5 }} />
        </Field>
      </div>
    </StaffDrawer>
  );
};

// ── Single-shift editor (Schedules grid cell) ─────────────────────────────────
// `location` picks which of the member's per-location schedules is being edited.
const ShiftModal = ({ member, location, day, onClose, onSave }) => {
  const week = (member.availByLocation && member.availByLocation[location]) || blankWeek();
  const [f, setF] = React.useState(() => ({ ...week[day] }));
  const valid = !f.on || toMin(f.end) > toMin(f.start);
  const multi = member.locations && member.locations.length > 1;
  return (
    <StaffDialog title={`${STAFF_DAYS[day]} · ${member.name}${multi ? ' · ' + location : ''}`} subtitle="Set working hours for this day" onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!valid} onClick={() => onSave(f)}>Save</Button>
      </>}>
      <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
        <Segmented value={f.on ? 'on' : 'off'} onChange={(v) => setF(s => ({ ...s, on: v === 'on' }))}
          options={[{ id:'on', label:'Working' }, { id:'off', label:'Day off' }]} />
        {f.on && (
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:12 }}>
            <Field label="Starts" span={1}><Select value={f.start} onChange={(v) => setF(s => ({ ...s, start: v?.target?.value ?? v }))} options={STAFF_TIME_OPTS} /></Field>
            <Field label="Ends" span={1}><Select value={f.end} onChange={(v) => setF(s => ({ ...s, end: v?.target?.value ?? v }))} options={STAFF_TIME_OPTS} /></Field>
          </div>
        )}
        {!valid && <span style={{ fontSize:12.5, color:'var(--status-error)' }}>End time must be after the start time.</span>}
      </div>
    </StaffDialog>
  );
};

Object.assign(window, {
  stfStore, STAFF_DAYS, STAFF_STATUS, TIMEOFF_TYPES, TIMEOFF_META, PERM_RESOURCES, PERM_LEVELS, PERM_TINT, combinedRoleDefaults,
  toMin, hoursPerWeek, hoursAcrossLocations, blankWeek, apptsFor, fmtISO, isoInRange, isoDays, TODAY_ISO, withAccessDefaults,
  STAFF_DOC_CATS, STAFF_DOC_TYPES, docType, docRequiredFor, isClinical, DOC_STATUS, docExpiryState, docSatisfied,
  STAFF_FORM_LIBRARY, formLib, FORM_KIND, FORMTASK_STATUS,
  StaffDrawer, StaffDialog, StaffConfirmDelete, StfRowActions,
  StaffMemberModal, StaffRoleModal, TimeoffModal, ShiftModal,
});
