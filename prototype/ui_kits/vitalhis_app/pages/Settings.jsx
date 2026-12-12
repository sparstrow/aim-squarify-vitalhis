// pages/Settings.jsx — Organization settings.
//   • General (route `settings`)      → Organization identity/contact/address/locale + Terminology
//   • Team    (route `settings.team`) → staff-level location access org toggle
// Billing / Notifications / Integrations remain PlaceholderScreen until scoped.
// Globals in: Icon, Button, PageHeader (shared.jsx) · Segmented, TextInput, Select, Field, IconBtn (LocationKit.jsx)
//   PlaceholderScreen (Placeholder.jsx) · labelOf (Navigation.jsx)
// Exports to window: SettingsScreen, orgStore, profileStore · termStore, useTerms, term, termArticle, TERM_PRESETS

// ── persistent store ──────────────────────────────────────────────────────────
const ORG_KEY = 'vitalhis_org_settings_v1';
const ORG_DEFAULTS = { staffLocationAccess: false, locationVisibility: 'all' };
const orgStore = {
  load() {
    try {
      const raw = localStorage.getItem(ORG_KEY);
      if (raw) return { ...ORG_DEFAULTS, ...JSON.parse(raw) };
    } catch (e) {}
    return { ...ORG_DEFAULTS };
  },
  save(d) { try { localStorage.setItem(ORG_KEY, JSON.stringify(d)); } catch (e) {} },
};

// ── viewing-role store ────────────────────────────────────────────────────────────
// Prototype-only “preview as role” — the real app derives the role from the session.
const ROLE_KEY = 'vitalhis_view_role_v1';
const roleStore = {
  load() { try { const r = localStorage.getItem(ROLE_KEY); if (r && SETTINGS_ROLES.some((x) => x.id === r)) return r; } catch (e) {} return 'owner'; },
  save(r) { try { localStorage.setItem(ROLE_KEY, r); } catch (e) {} },
};

// ── practice profile store ────────────────────────────────────────────────────
const PROFILE_KEY = 'vitalhis_practice_profile_v1';
const PROFILE_DEFAULTS = {
  practiceName: 'VitalHIS Wellness', legalName: 'VitalHIS Wellness LLC', practiceType: 'Wellness',
  email: 'hello@practice.com', phone: '+1 (555) 000-0000', website: 'www.practice.com',
  street: '123 Wellness Ave', cityStateZip: 'Austin, TX 78701', country: 'United States',
  timeZone: '(GMT-06:00) Central Time', currency: 'USD — US Dollar', dateFormat: 'MM/DD/YYYY',
  timeFormat: '12-hour', firstDayOfWeek: 'Sunday', language: 'English (US)',
};
const profileStore = {
  load() {
    try {
      const raw = localStorage.getItem(PROFILE_KEY);
      if (raw) return { ...PROFILE_DEFAULTS, ...JSON.parse(raw) };
    } catch (e) {}
    return { ...PROFILE_DEFAULTS };
  },
  save(d) { try { localStorage.setItem(PROFILE_KEY, JSON.stringify(d)); } catch (e) {} },
};

// ── terminology store ───────────────────────────────────────────────────────────
// Display-layer relabeling ONLY. Three entities — client / provider / service — each with
// singular + plural + a vowel-sound flag (drives "a" vs "an" in generated copy). The internal
// keys ('client','provider','service') never change: this maps ONLY user-visible strings.
// Applies to in-app UI *and* client-facing docs (invoices, confirmations, portal). Payer/
// regulator-facing output (insurance claims, superbills) must ignore this — see docs.
const TERM_KEY = 'vitalhis_terminology_v1';
const mk = (singular, plural, vowel = false) => ({ singular, plural, vowel });
const TERM_PRESETS = {
  wellness:      { label: 'Wellness / therapy',   sub: 'Client · Practitioner · Service · Appointment',
    terms: { client: mk('Client','Clients'), provider: mk('Practitioner','Practitioners'), service: mk('Service','Services'), appointment: mk('Appointment','Appointments') } },
  medical:       { label: 'Medical clinic',       sub: 'Patient · Doctor · Service · Appointment',
    terms: { client: mk('Patient','Patients'), provider: mk('Doctor','Doctors'), service: mk('Service','Services'), appointment: mk('Appointment','Appointments') } },
  mental_health: { label: 'Mental health',        sub: 'Client · Therapist · Session · Appointment',
    terms: { client: mk('Client','Clients'), provider: mk('Therapist','Therapists'), service: mk('Session','Sessions'), appointment: mk('Appointment','Appointments') } },
  fitness:       { label: 'Fitness / coaching',   sub: 'Member · Coach · Program · Session',
    terms: { client: mk('Member','Members'), provider: mk('Coach','Coaches'), service: mk('Program','Programs'), appointment: mk('Session','Sessions') } },
};
const TERM_DEFAULTS = { preset: 'wellness', terms: JSON.parse(JSON.stringify(TERM_PRESETS.wellness.terms)) };
const termStore = {
  load() {
    try {
      const raw = localStorage.getItem(TERM_KEY);
      if (raw) { const p = JSON.parse(raw); return { preset: p.preset || 'custom', terms: { ...TERM_DEFAULTS.terms, ...(p.terms || {}) } }; }
    } catch (e) {}
    return { preset: TERM_DEFAULTS.preset, terms: JSON.parse(JSON.stringify(TERM_DEFAULTS.terms)) };
  },
  save(d) { try { localStorage.setItem(TERM_KEY, JSON.stringify(d)); } catch (e) {} },
};
// Lookup helpers — `key` is 'client'|'provider'|'service', `form` is 'singular'|'plural'.
const term = (key, form = 'singular', cfg) => {
  const t = (cfg || termStore.load()).terms[key];
  if (!t) return key;
  return (form === 'plural' ? t.plural : t.singular) || key;
};
const termArticle = (key, cfg) => ((cfg || termStore.load()).terms[key]?.vowel ? 'an' : 'a');
// React hook: live terminology config that reacts to saves from this tab.
const useTerms = () => {
  const [cfg, setCfg] = React.useState(() => termStore.load());
  React.useEffect(() => {
    const h = () => setCfg(termStore.load());
    window.addEventListener('vitalhis-terms-changed', h);
    return () => window.removeEventListener('vitalhis-terms-changed', h);
  }, []);
  return cfg;
};

// ── billing terminology store ────────────────────────────────────────────────────
// Same relabeling pattern as the client/provider/service terms above, but for the
// Rates/pricing area: nav section, the named % adjustment set ("rate card"), the
// resolved-price table ("price list"), a service's own price ("base price"), and a
// single adjustment row ("rate line"). Defaults below are the "Pricing" vocabulary;
// users can rename any of them from Settings → General.
const BILLING_TERM_KEY = 'vitalhis_billing_terminology_v1';
const BILLING_TERM_DEFAULTS = {
  section: mk('Pricing', 'Pricing'),
  card: mk('Pricing Plan', 'Pricing Plans'),
  list: mk('Pricing Overview', 'Pricing Overview'),
  base: mk('List Price', 'List Prices'),
  line: mk('Price Adjustment', 'Price Adjustments'),
};
const billingTermStore = {
  load() {
    try {
      const raw = localStorage.getItem(BILLING_TERM_KEY);
      if (raw) { const p = JSON.parse(raw); return { terms: { ...BILLING_TERM_DEFAULTS, ...(p.terms || {}) } }; }
    } catch (e) {}
    return { terms: JSON.parse(JSON.stringify(BILLING_TERM_DEFAULTS)) };
  },
  save(d) { try { localStorage.setItem(BILLING_TERM_KEY, JSON.stringify(d)); } catch (e) {} },
};
const bterm = (key, form = 'singular', cfg) => {
  const t = (cfg || billingTermStore.load()).terms[key];
  if (!t) return key;
  return (form === 'plural' ? t.plural : t.singular) || key;
};
const useBillingTerms = () => {
  const [cfg, setCfg] = React.useState(() => billingTermStore.load());
  React.useEffect(() => {
    const h = () => setCfg(billingTermStore.load());
    window.addEventListener('vitalhis-billing-terms-changed', h);
    return () => window.removeEventListener('vitalhis-billing-terms-changed', h);
  }, []);
  return cfg;
};

// ── Team settings ──────────────────────────────────────────────────────────────
const TeamSettingsView = () => {
  const [settings, setSettings] = React.useState(() => orgStore.load());
  const setEnabled = (on) => {
    const next = { ...settings, staffLocationAccess: on };
    setSettings(next);
    orgStore.save(next);
    if (window.logAudit) window.logAudit({ action: 'changed', resourceType: 'Settings', resource: 'Team settings',
      page: 'Settings › Team', summary: `${on ? 'Enabled' : 'Disabled'} staff-level location access`,
      diff: [{ field: 'Staff-level location access', before: on ? 'Disabled' : 'Enabled', after: on ? 'Enabled' : 'Disabled' }] });
  };
  const setVisibility = (v) => {
    const next = { ...settings, locationVisibility: v };
    setSettings(next);
    orgStore.save(next);
    if (window.logAudit) window.logAudit({ action: 'changed', resourceType: 'Settings', resource: 'Team settings',
      page: 'Settings › Team', summary: `Location visibility set to ${v === 'assigned' ? 'assigned locations only' : 'all locations'}`,
      diff: [{ field: 'Location visibility', before: settings.locationVisibility, after: v }] });
  };
  return (
    <div style={{ padding:'28px 28px 40px', maxWidth:720 }}>
      <PageHeader title="Team settings" subtitle="Defaults for staff access across the organization" />

      <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
        <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', gap:16, padding:'18px 20px' }}>
          <div style={{ display:'flex', alignItems:'flex-start', gap:12, minWidth:0 }}>
            <span style={{ width:34, height:34, borderRadius:'var(--radius-md)', background:'var(--muted)', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center' }}>
              <Icon name="map-pin" size={16} color="var(--fg-secondary)" />
            </span>
            <div style={{ minWidth:0 }}>
              <div style={{ fontSize:13.5, fontWeight:600, color:'var(--fg)', marginBottom:3 }}>Staff-level location access</div>
              <p style={{ margin:0, fontSize:12.5, color:'var(--fg-secondary)', lineHeight:1.55, maxWidth:440 }}>
                {settings.staffLocationAccess
                  ? <>Every staff member still defaults to <strong style={{ color:'var(--fg)' }}>all locations</strong>. With this on, each profile's <strong style={{ color:'var(--fg)' }}>Access</strong> tab now shows a control to scope specific staff down to a custom set of locations, floors and rooms.</>
                  : <>All staff have access to every location, floor and room across the organization, and there's no per-staff location control to manage. Turn this on to assign custom location access to individual staff.</>}
              </p>
            </div>
          </div>
          <Segmented value={settings.staffLocationAccess ? 'on' : 'off'} onChange={(v) => setEnabled(v === 'on')}
            options={[{ id:'off', label:'Disabled' }, { id:'on', label:'Enabled' }]} />
        </div>
        <div style={{ display:'flex', alignItems:'center', gap:8, padding:'11px 20px', borderTop:'1px solid var(--border)', background:'var(--muted)' }}>
          <Icon name="info" size={12} color="var(--fg-tertiary)" />
          <span style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>
            Toggling this never changes any staff member's actual access — it only shows or hides the controls to customize it.
          </span>
        </div>
      </div>

      {/* Location visibility — the "separate workspaces per branch?" decision,
          resolved as a visibility scope on ONE centralized dataset (see
          docs/record-numbering §4): one chart per patient across branches (care
          continuity, no duplicate-record HIPAA problem), one central audit
          trail, config once with per-location overrides. Branch "isolation" is
          RBAC scoping, not a separate data store. Prototype is view-only;
          production enforces the scope server-side on every query. */}
      <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden', marginTop:14 }}>
        <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', gap:16, padding:'18px 20px' }}>
          <div style={{ display:'flex', alignItems:'flex-start', gap:12, minWidth:0 }}>
            <span style={{ width:34, height:34, borderRadius:'var(--radius-md)', background:'var(--muted)', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center' }}>
              <Icon name="eye" size={16} color="var(--fg-secondary)" />
            </span>
            <div style={{ minWidth:0 }}>
              <div style={{ fontSize:13.5, fontWeight:600, color:'var(--fg)', marginBottom:3 }}>Location visibility</div>
              <p style={{ margin:0, fontSize:12.5, color:'var(--fg-secondary)', lineHeight:1.55, maxWidth:440 }}>
                {settings.locationVisibility === 'assigned'
                  ? <>Staff see only records and schedules from <strong style={{ color:'var(--fg)' }}>their assigned location(s)</strong>. Data stays centralized — one record per person org-wide — so nothing is duplicated or split; this only scopes what each user's lists and calendars show.</>
                  : <>Everyone sees records and schedules from <strong style={{ color:'var(--fg)' }}>all locations</strong>. Switch to assigned-only to give each branch a focused view without splitting data into separate workspaces.</>}
              </p>
            </div>
          </div>
          <Segmented value={settings.locationVisibility || 'all'} onChange={setVisibility}
            options={[{ id:'all', label:'All locations' }, { id:'assigned', label:'Assigned only' }]} />
        </div>
        <div style={{ display:'flex', alignItems:'center', gap:8, padding:'11px 20px', borderTop:'1px solid var(--border)', background:'var(--muted)' }}>
          <Icon name="shield" size={12} color="var(--fg-tertiary)" />
          <span style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>
            Records stay in one central, audited dataset either way — this scopes visibility (enforced with role-based access on the server), it never partitions patient data per branch.
          </span>
        </div>
      </div>

      <div style={{ marginTop:14, fontSize:12, color:'var(--fg-tertiary)' }}>
        Looking for per-role permissions (Calendar, Clients, Invoices, etc.)? Manage those from <strong style={{ color:'var(--fg-secondary)' }}>Staff → Roles &amp; access</strong>.
      </div>
    </div>
  );
};

// ── Terminology settings (General) ──────────────────────────────────────────────
const TERM_ROWS = [
  { key: 'client',      icon: 'user',       label: 'Client / patient term', hint: 'The people you provide care or services to.' },
  { key: 'provider',    icon: 'briefcase',  label: 'Provider term',         hint: 'The staff who deliver care or services.' },
  { key: 'service',     icon: 'clipboard',  label: 'Service term',          hint: 'What you book and bill — visits, sessions, programs.' },
  { key: 'appointment', icon: 'calendar',   label: 'Appointment term',      hint: 'The scheduled booking on the calendar — distinct from the service being booked.' },
];
const BILLING_TERM_ROWS = [
  { key: 'section', icon: 'dollar-sign', label: 'Pricing section term',    hint: 'The nav item for the whole rates/pricing area.' },
  { key: 'card',    icon: 'credit-card', label: 'Pricing plan term',       hint: 'A named set of price adjustments assigned to clients or locations.' },
  { key: 'list',    icon: 'list',        label: 'Pricing overview term',   hint: 'The resolved-price table across services, clients and locations.' },
  { key: 'base',    icon: 'tag',         label: 'Base price term',        hint: "A service's own standard price before any adjustment." },
  { key: 'line',    icon: 'percent',     label: 'Adjustment line term',    hint: 'A single % adjustment row inside a pricing plan.' },
];

const PresetCard = ({ id, preset, active, onPick }) => {
  const [hov, hoverProps] = useHover();
  return (
    <button {...hoverProps} onClick={() => onPick(id)}
      style={{ textAlign:'left', cursor:'pointer', padding:'12px 14px', borderRadius:'var(--radius-lg)', background:'var(--bg-surface)',
        border:`1.5px solid ${active ? 'var(--primary)' : 'var(--border)'}`, boxShadow: active ? 'var(--shadow-focus)' : (hov ? 'var(--shadow-sm)' : 'none'),
        display:'flex', flexDirection:'column', gap:3, transition:'border-color .12s, box-shadow .12s' }}>
      <div style={{ display:'flex', alignItems:'center', gap:8 }}>
        <span style={{ width:14, height:14, borderRadius:'50%', flexShrink:0, border:`1.5px solid ${active ? 'var(--primary)' : 'var(--border)'}`, background: active ? 'var(--primary)' : 'transparent', display:'flex', alignItems:'center', justifyContent:'center' }}>
          {active && <span style={{ width:5, height:5, borderRadius:'50%', background:'#fff' }} />}
        </span>
        <span style={{ fontSize:13, fontWeight:600, color:'var(--fg)' }}>{preset.label}</span>
      </div>
      <span style={{ fontSize:11.5, color:'var(--fg-tertiary)', paddingLeft:22 }}>{preset.sub}</span>
    </button>
  );
};

const TermRow = ({ row, value, onChange }) => (
  <div style={{ display:'flex', alignItems:'flex-start', gap:14, padding:'16px 20px', borderTop:'1px solid var(--border)' }}>
    <span style={{ width:34, height:34, borderRadius:'var(--radius-md)', background:'var(--muted)', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center', marginTop:2 }}>
      <Icon name={row.icon} size={16} color="var(--fg-secondary)" />
    </span>
    <div style={{ flex:1, minWidth:0 }}>
      <div style={{ fontSize:13, fontWeight:600, color:'var(--fg)', marginBottom:2 }}>{row.label}</div>
      <p style={{ margin:'0 0 10px', fontSize:12, color:'var(--fg-tertiary)', lineHeight:1.5 }}>{row.hint}</p>
      <div style={{ display:'flex', gap:10, flexWrap:'wrap', alignItems:'flex-end' }}>
        <label style={{ display:'flex', flexDirection:'column', gap:5 }}>
          <span style={{ fontSize:11, fontWeight:500, color:'var(--fg-secondary)' }}>Singular</span>
          <TextInput value={value.singular} placeholder="Client" style={{ width:150 }}
            onChange={(e) => onChange({ ...value, singular: e.target.value })} />
        </label>
        <label style={{ display:'flex', flexDirection:'column', gap:5 }}>
          <span style={{ fontSize:11, fontWeight:500, color:'var(--fg-secondary)' }}>Plural</span>
          <TextInput value={value.plural} placeholder="Clients" style={{ width:150 }}
            onChange={(e) => onChange({ ...value, plural: e.target.value })} />
        </label>
        <label style={{ display:'flex', alignItems:'center', gap:8, cursor:'pointer', height:38, paddingLeft:2 }}>
          <span onClick={() => onChange({ ...value, vowel: !value.vowel })} style={{ width:16, height:16, borderRadius:'var(--radius-xs)', flexShrink:0,
            border:`1px solid ${value.vowel ? 'var(--primary)' : 'var(--input)'}`, background: value.vowel ? 'var(--primary)' : 'var(--bg-surface)',
            display:'flex', alignItems:'center', justifyContent:'center', transition:'border-color .12s, background .12s' }}>
            {value.vowel && <Icon name="check" size={11} color="#fff" strokeWidth={3} />}
          </span>
          <span style={{ fontSize:11.5, color:'var(--fg-secondary)' }}>Starts with a vowel sound <span style={{ color:'var(--fg-tertiary)' }}>(“an {value.singular || 'Owner'}”)</span></span>
        </label>
      </div>
    </div>
  </div>
);

const TermPreview = ({ terms }) => {
  const cfg = { terms };
  const chip = (txt) => <span style={{ padding:'3px 9px', borderRadius:'var(--radius-md)', background:'var(--muted)', fontSize:11.5, fontWeight:500, color:'var(--fg-secondary)' }}>{txt}</span>;
  return (
    <div style={{ padding:'14px 20px', borderTop:'1px solid var(--border)', background:'var(--muted)' }}>
      <div style={{ fontSize:10.5, fontWeight:600, letterSpacing:'.04em', textTransform:'uppercase', color:'var(--fg-tertiary)', marginBottom:9 }}>Live preview</div>
      <div style={{ display:'flex', flexWrap:'wrap', gap:7, marginBottom:9 }}>
        {chip(term('client','plural',cfg))}{chip(term('provider','plural',cfg))}{chip(term('service','plural',cfg))}{chip(term('appointment','plural',cfg))}
      </div>
      <div style={{ fontSize:12.5, color:'var(--fg-secondary)', lineHeight:1.7 }}>
        “Add {termArticle('client',cfg)} <strong style={{ color:'var(--fg)' }}>{term('client','singular',cfg).toLowerCase()}</strong>” ·
        “Assign {termArticle('provider',cfg)} <strong style={{ color:'var(--fg)' }}>{term('provider','singular',cfg).toLowerCase()}</strong>” ·
        “Book {termArticle('appointment',cfg)} <strong style={{ color:'var(--fg)' }}>{term('appointment','singular',cfg).toLowerCase()}</strong>”
      </div>
    </div>
  );
};

// ── Organization profile (General) ───────────────────────────────────────────
const SettingsCard = ({ title, desc, children }) => (
  <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden', marginBottom:16 }}>
    <div style={{ padding:'18px 20px 4px' }}>
      <div style={{ fontSize:14, fontWeight:600, color:'var(--fg)', marginBottom: desc ? 3 : 14 }}>{title}</div>
      {desc && <p style={{ margin:'0 0 16px', fontSize:12.5, color:'var(--fg-secondary)', lineHeight:1.55, maxWidth:520 }}>{desc}</p>}
    </div>
    <div style={{ padding:'0 20px 20px' }}>{children}</div>
  </div>
);

const segOpts = (arr) => arr.map((v) => ({ id: v, label: v }));

const ProfileGrid = ({ children }) => (
  <div style={{ display:'grid', gridTemplateColumns:'repeat(2, 1fr)', gap:14 }}>{children}</div>
);

const PracticeIdentitySection = ({ profile, onChange }) => (
  <SettingsCard title="Organization identity" desc="Shown across the app and on client-facing documents like invoices and confirmations.">
    <ProfileGrid>
      <Field label="Organization name" span={2}>
        <TextInput value={profile.practiceName} onChange={(e) => onChange({ practiceName: e.target.value })} />
      </Field>
      <Field label="Legal / registered name" hint="Used on invoices and official documents." span={2}>
        <TextInput value={profile.legalName} onChange={(e) => onChange({ legalName: e.target.value })} />
      </Field>
      <Field label="Logo" hint="Appears in the sidebar, portal and invoice header.">
        <Button variant="secondary" size="sm">Upload logo</Button>
      </Field>
      <Field label="Organization type" hint="Tailors defaults and terminology presets.">
        <Segmented value={profile.practiceType} onChange={(v) => onChange({ practiceType: v })}
          options={segOpts(['Wellness', 'Medical', 'Mental health', 'Fitness'])} />
      </Field>
    </ProfileGrid>
  </SettingsCard>
);

const ContactAddressSection = ({ profile, onChange }) => (
  <SettingsCard title="Contact & address" desc="The primary business contact and address. Per-site addresses live in Locations.">
    <ProfileGrid>
      <Field label="Public email"><TextInput value={profile.email} onChange={(e) => onChange({ email: e.target.value })} /></Field>
      <Field label="Phone"><TextInput value={profile.phone} onChange={(e) => onChange({ phone: e.target.value })} /></Field>
      <Field label="Website" span={2}><TextInput value={profile.website} onChange={(e) => onChange({ website: e.target.value })} /></Field>
      <Field label="Street address" span={2}><TextInput value={profile.street} onChange={(e) => onChange({ street: e.target.value })} /></Field>
      <Field label="City / State / ZIP"><TextInput value={profile.cityStateZip} onChange={(e) => onChange({ cityStateZip: e.target.value })} /></Field>
      <Field label="Country">
        <Select value={profile.country} onChange={(e) => onChange({ country: e.target.value })}
          options={['United States', 'Canada', 'United Kingdom', 'Australia']} />
      </Field>
    </ProfileGrid>
  </SettingsCard>
);

const LocaleSection = ({ profile, onChange }) => (
  <SettingsCard title="Locale & formats" desc="Organization-wide defaults. Each person can override language and time zone in My account → Preferences.">
    <ProfileGrid>
      <Field label="Time zone">
        <Select value={profile.timeZone} onChange={(e) => onChange({ timeZone: e.target.value })}
          options={['(GMT-06:00) Central Time', '(GMT-05:00) Eastern Time', '(GMT-08:00) Pacific Time']} />
      </Field>
      <Field label="Currency">
        <Select value={profile.currency} onChange={(e) => onChange({ currency: e.target.value })}
          options={['USD — US Dollar', 'CAD — Canadian Dollar', 'GBP — Pound', 'EUR — Euro']} />
      </Field>
      <Field label="Date format">
        <Segmented value={profile.dateFormat} onChange={(v) => onChange({ dateFormat: v })}
          options={segOpts(['MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD'])} />
      </Field>
      <Field label="Time format">
        <Segmented value={profile.timeFormat} onChange={(v) => onChange({ timeFormat: v })}
          options={segOpts(['12-hour', '24-hour'])} />
      </Field>
      <Field label="First day of week">
        <Segmented value={profile.firstDayOfWeek} onChange={(v) => onChange({ firstDayOfWeek: v })}
          options={segOpts(['Sunday', 'Monday'])} />
      </Field>
      <Field label="Default language">
        <Select value={profile.language} onChange={(e) => onChange({ language: e.target.value })}
          options={['English (US)', 'English (UK)', 'Spanish', 'French']} />
      </Field>
    </ProfileGrid>
  </SettingsCard>
);

const GeneralSettingsView = () => {
  const [profile, setProfile] = React.useState(() => profileStore.load());
  const editProfile = (patch) => { const next = { ...profile, ...patch }; setProfile(next); profileStore.save(next); };

  return (
    <div style={{ padding:'28px 28px 40px', maxWidth:760 }}>
      <PageHeader title="General" subtitle="Your organization's identity, contact details and regional formats" />

      <PracticeIdentitySection profile={profile} onChange={editProfile} />
      <ContactAddressSection profile={profile} onChange={editProfile} />
      <LocaleSection profile={profile} onChange={editProfile} />

      <div style={{ marginTop:14, display:'flex', alignItems:'flex-start', gap:9, padding:'12px 16px', border:'1px solid var(--border)', borderRadius:'var(--radius-lg)', background:'var(--bg-surface)' }}>
        <Icon name="type" size={14} color="var(--fg-tertiary)" style={{ marginTop:1, flexShrink:0 }} />
        <div style={{ fontSize:12, color:'var(--fg-secondary)', lineHeight:1.6 }}>
          Looking to rename clients, providers or services? Those live under <strong style={{ color:'var(--fg)' }}>Settings → Terminology</strong>.
        </div>
      </div>
    </div>
  );
};

// ── Terminology (own area) — entity + billing labels, and the compliance note. ──
const TerminologyView = () => {
  const [cfg, setCfg] = React.useState(() => termStore.load());
  const persist = (next) => { setCfg(next); termStore.save(next); window.dispatchEvent(new Event('vitalhis-terms-changed')); };
  const pickPreset = (id) => {
    if (window.logAudit && id !== cfg.preset) window.logAudit({ action: 'changed', resourceType: 'Settings', resource: 'Terminology',
      page: 'Settings › Terminology', summary: `Switched terminology preset to ${TERM_PRESETS[id].label}`,
      diff: [{ field: 'Preset', before: cfg.preset, after: id }] });
    persist({ preset: id, terms: JSON.parse(JSON.stringify(TERM_PRESETS[id].terms)) });
  };
  const editTerm = (key, val) => persist({ preset: 'custom', terms: { ...cfg.terms, [key]: val } });

  const [bcfg, setBcfg] = React.useState(() => billingTermStore.load());
  const editBillingTerm = (key, val) => {
    const next = { terms: { ...bcfg.terms, [key]: val } };
    setBcfg(next); billingTermStore.save(next); window.dispatchEvent(new Event('vitalhis-billing-terms-changed'));
  };

  return (
    <div style={{ padding:'28px 28px 40px', maxWidth:760 }}>
      <PageHeader title="Labels & terms" subtitle="Rename what VitalHIS calls the people, work and pricing in your practice" />

      <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
        <div style={{ padding:'18px 20px 4px' }}>
          <div style={{ fontSize:14, fontWeight:600, color:'var(--fg)', marginBottom:3 }}>Client, provider & service</div>
          <p style={{ margin:'0 0 16px', fontSize:12.5, color:'var(--fg-secondary)', lineHeight:1.55, maxWidth:520 }}>
            Rename what VitalHIS calls your <strong style={{ color:'var(--fg)' }}>clients</strong>, <strong style={{ color:'var(--fg)' }}>providers</strong> and <strong style={{ color:'var(--fg)' }}>services</strong> so the app matches how your business talks. Start from a preset, then fine-tune.
          </p>
          <div style={{ display:'grid', gridTemplateColumns:'repeat(2, 1fr)', gap:9, marginBottom:6 }}>
            {Object.entries(TERM_PRESETS).map(([id, p]) => (
              <PresetCard key={id} id={id} preset={p} active={cfg.preset === id} onPick={pickPreset} />
            ))}
          </div>
          {cfg.preset === 'custom' && (
            <div style={{ display:'inline-flex', alignItems:'center', gap:6, padding:'4px 10px', borderRadius:'var(--radius-md)', background:'var(--muted)', fontSize:11.5, color:'var(--fg-secondary)', margin:'2px 0 12px' }}>
              <Icon name="edit-2" size={11} color="var(--fg-tertiary)" /> Custom terminology
            </div>
          )}
        </div>
        {TERM_ROWS.map((row) => (
          <TermRow key={row.key} row={row} value={cfg.terms[row.key]} onChange={(v) => editTerm(row.key, v)} />
        ))}
        <TermPreview terms={cfg.terms} />
      </div>

      <div style={{ marginTop:16, background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
        <div style={{ padding:'18px 20px 4px' }}>
          <div style={{ fontSize:14, fontWeight:600, color:'var(--fg)', marginBottom:3 }}>Billing &amp; pricing terminology</div>
          <p style={{ margin:'0 0 4px', fontSize:12.5, color:'var(--fg-secondary)', lineHeight:1.55, maxWidth:520 }}>
            Rename the Rates area to match how your business talks about pricing — e.g. <strong style={{ color:'var(--fg)' }}>Pricing</strong>, <strong style={{ color:'var(--fg)' }}>Pricing Plan</strong>, <strong style={{ color:'var(--fg)' }}>Fee Schedule</strong>, whatever fits.
          </p>
        </div>
        {BILLING_TERM_ROWS.map((row) => (
          <TermRow key={row.key} row={row} value={bcfg.terms[row.key]} onChange={(v) => editBillingTerm(row.key, v)} />
        ))}
      </div>

      <div style={{ marginTop:14, display:'flex', alignItems:'flex-start', gap:9, padding:'12px 16px', border:'1px solid var(--border)', borderRadius:'var(--radius-lg)', background:'var(--bg-surface)' }}>
        <Icon name="shield" size={14} color="var(--fg-tertiary)" style={{ marginTop:1, flexShrink:0 }} />
        <div style={{ fontSize:12, color:'var(--fg-secondary)', lineHeight:1.6 }}>
          These labels apply across the app <strong style={{ color:'var(--fg)' }}>and</strong> to client-facing documents — invoices, appointment confirmations and the client portal.
          Insurance claims, superbills and other payer or regulator documents always use the standard clinical term (“Patient”) regardless of this setting, for compliance.
        </div>
      </div>
    </div>
  );
};

// ── placeholder settings (data-driven scaffolds from SettingsCatalog.jsx) ───────
// Every non-functional setting renders as a read-only stub so stakeholders can see
// exactly what each feature group will get before the backend is wired up.

const useContainerWidth = () => {
  const ref = React.useRef(null);
  const [w, setW] = React.useState(0);
  React.useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => { for (const e of entries) setW(e.contentRect.width); });
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
};

// A single non-interactive control preview. Kind drives the shape.
const StubControl = ({ row }) => {
  const box = { fontFamily:'var(--font-ui)', fontSize:12.5, color:'var(--fg-secondary)',
    background:'var(--bg-surface)', border:'1px solid var(--input)', borderRadius:'var(--radius-md)' };
  switch (row.kind) {
    case 'toggle':
      return (
        <span style={{ width:38, height:22, borderRadius:9999, flexShrink:0, position:'relative', display:'inline-block',
          background: row.value ? 'var(--primary)' : 'var(--neutral-300)', transition:'background .12s' }}>
          <span style={{ position:'absolute', top:2, left: row.value ? 18 : 2, width:18, height:18, borderRadius:'50%',
            background:'#fff', boxShadow:'0 1px 2px rgba(0,0,0,.2)', transition:'left .12s' }} />
        </span>
      );
    case 'select':
      return (
        <span style={{ ...box, display:'inline-flex', alignItems:'center', gap:8, padding:'7px 10px', minWidth:180, justifyContent:'space-between' }}>
          <span style={{ color:'var(--fg)' }}>{row.value}</span>
          <Icon name="chevron-down" size={13} color="var(--fg-tertiary)" />
        </span>
      );
    case 'segmented':
      return (
        <span style={{ display:'inline-flex', gap:2, padding:2, background:'var(--muted)', borderRadius:'var(--radius-md)' }}>
          {row.options.map((o) => (
            <span key={o} style={{ padding:'5px 11px', fontSize:12, borderRadius:'var(--radius-sm)', whiteSpace:'nowrap',
              fontWeight: o === row.value ? 600 : 400,
              color: o === row.value ? 'var(--fg)' : 'var(--fg-tertiary)',
              background: o === row.value ? 'var(--bg-surface)' : 'transparent',
              boxShadow: o === row.value ? 'var(--shadow-sm)' : 'none' }}>{o}</span>
          ))}
        </span>
      );
    case 'text':
      return <span style={{ ...box, display:'inline-flex', alignItems:'center', padding:'7px 10px', minWidth:220,
        color: row.value ? 'var(--fg)' : 'var(--fg-tertiary)' }}>{row.value || row.placeholder}</span>;
    case 'number':
      return (
        <span style={{ display:'inline-flex', alignItems:'center', gap:7 }}>
          <span style={{ ...box, display:'inline-flex', alignItems:'center', padding:'7px 10px', minWidth:84, color:'var(--fg)' }}>{row.value}</span>
          {row.unit && <span style={{ fontSize:12, color:'var(--fg-tertiary)' }}>{row.unit}</span>}
        </span>
      );
    case 'time':
      return (
        <span style={{ ...box, display:'inline-flex', alignItems:'center', gap:8, padding:'7px 10px', minWidth:110, color:'var(--fg)' }}>
          <Icon name="clock" size={13} color="var(--fg-tertiary)" />{row.value}
        </span>
      );
    case 'color':
      return (
        <span style={{ ...box, display:'inline-flex', alignItems:'center', gap:8, padding:'5px 10px 5px 6px' }}>
          <span style={{ width:20, height:20, borderRadius:'var(--radius-sm)', background:row.value, border:'1px solid var(--border)' }} />
          <span style={{ color:'var(--fg)', fontVariantNumeric:'tabular-nums' }}>{row.value}</span>
        </span>
      );
    case 'button':
      return (
        <span style={{ display:'inline-flex', alignItems:'center', gap:6, padding:'7px 13px', fontSize:12.5, fontWeight:500,
          borderRadius:'var(--radius-md)', whiteSpace:'nowrap',
          color: row.tone === 'danger' ? 'var(--destructive)' : 'var(--fg)',
          background:'var(--bg-surface)',
          border:`1px solid ${row.tone === 'danger' ? 'var(--destructive)' : 'var(--border)'}` }}>
          {row.cta}
        </span>
      );
    case 'static':
      return <span style={{ fontSize:12.5, color:'var(--fg)', fontWeight:500, textAlign:'right' }}>{row.value}</span>;
    default:
      return null;
  }
};

// Rows whose control spans the full width (below label) rather than sitting inline.
const FULL_WIDTH_KINDS = { textarea: 1, tags: 1 };

const StubFullControl = ({ row }) => {
  if (row.kind === 'textarea') {
    return (
      <div style={{ marginTop:8, padding:'9px 11px', fontSize:12.5, color: row.value ? 'var(--fg-secondary)' : 'var(--fg-tertiary)',
        background:'var(--bg-surface)', border:'1px solid var(--input)', borderRadius:'var(--radius-md)',
        minHeight:52, lineHeight:1.6, whiteSpace:'pre-wrap' }}>{row.value || row.placeholder}</div>
    );
  }
  if (row.kind === 'tags') {
    return (
      <div style={{ marginTop:8, display:'flex', flexWrap:'wrap', gap:7 }}>
        {row.items.map((t) => (
          <span key={t} style={{ padding:'4px 10px', borderRadius:'var(--radius-md)', background:'var(--muted)',
            border:'1px solid var(--border)', fontSize:11.5, fontWeight:500, color:'var(--fg-secondary)' }}>{t}</span>
        ))}
      </div>
    );
  }
  return null;
};

const SettingRow = ({ row, danger }) => {
  const full = FULL_WIDTH_KINDS[row.kind];
  return (
    <div style={{ padding:'15px 20px', borderTop:'1px solid var(--border)' }}>
      <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', gap:20 }}>
        <div style={{ minWidth:0, flex:1 }}>
          <div style={{ fontSize:13, fontWeight:600, color: danger ? 'var(--destructive)' : 'var(--fg)', marginBottom: row.desc ? 3 : 0 }}>{row.label}</div>
          {row.desc && <p style={{ margin:0, fontSize:12, color:'var(--fg-tertiary)', lineHeight:1.55, maxWidth:460 }}>{row.desc}</p>}
        </div>
        {!full && <div style={{ flexShrink:0, opacity:0.92 }}><StubControl row={row} /></div>}
      </div>
      {full && <div style={{ opacity:0.92 }}><StubFullControl row={row} /></div>}
    </div>
  );
};

const SettingsPlaceholder = ({ cat, role }) => (
  <div style={{ padding:'28px 28px 48px', maxWidth:780 }}>
    <PageHeader title={cat.label} subtitle={cat.blurb} />

    {/* Not-yet-functional banner */}
    <div style={{ display:'flex', alignItems:'flex-start', gap:10, padding:'11px 14px', marginBottom:18,
      borderRadius:'var(--radius-lg)', background:'var(--primary-subtle)', border:'1px solid var(--border)' }}>
      <Icon name="tool" size={14} color="var(--primary)" style={{ marginTop:1, flexShrink:0 }} />
      <div style={{ fontSize:12.5, color:'var(--fg-secondary)', lineHeight:1.55 }}>
        <strong style={{ color:'var(--fg)' }}>Placeholder — not yet functional.</strong> These controls preview the settings
        this feature will need. Behavior and persistence are tracked in <strong style={{ color:'var(--fg)' }}>docs/settings/</strong> for the backend build.
      </div>
    </div>

    <div style={{ display:'flex', flexDirection:'column', gap:16, pointerEvents:'none', userSelect:'none' }}>
      {cat.sections.map((sec, i) => {
        if (sec.minRole && !roleAtLeast(role, sec.minRole)) {
          const need = SETTINGS_ROLES.find((r) => r.id === sec.minRole);
          return (
            <div key={i} style={{ display:'flex', alignItems:'center', gap:10, padding:'13px 20px', background:'var(--muted)',
              border:'1px solid var(--border)', borderRadius:'var(--radius-xl)' }}>
              <Icon name="lock" size={14} color="var(--fg-tertiary)" />
              <span style={{ fontSize:12.5, color:'var(--fg-secondary)' }}>
                <strong style={{ color:'var(--fg)' }}>{sec.title}</strong> — requires {need ? need.label : sec.minRole}.
              </span>
            </div>
          );
        }
        return (
        <div key={i} style={{ background:'var(--bg-surface)', border:`1px solid ${sec.danger ? 'var(--destructive)' : 'var(--border)'}`,
          borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
          <div style={{ padding:'15px 20px 13px' }}>
            <div style={{ fontSize:13.5, fontWeight:600, color: sec.danger ? 'var(--destructive)' : 'var(--fg)' }}>{sec.title}</div>
            {sec.desc && <p style={{ margin:'4px 0 0', fontSize:12, color:'var(--fg-tertiary)', lineHeight:1.5, maxWidth:520 }}>{sec.desc}</p>}
          </div>
          {sec.rows.map((row, r) => <SettingRow key={r} row={row} danger={sec.danger} />)}
        </div>
        );
      })}
    </div>
  </div>
);

// ── locked category panel ─────────────────────────────────────────────────
const LockedPanel = ({ cat, role }) => {
  const need = SETTINGS_ROLES.find((r) => r.id === cat.minRole);
  const viewing = SETTINGS_ROLES.find((r) => r.id === role);
  return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100%', minHeight:320, padding:28 }}>
      <div style={{ textAlign:'center', maxWidth:380 }}>
        <div style={{ width:52, height:52, borderRadius:'50%', background:'var(--muted)', display:'flex', alignItems:'center', justifyContent:'center', margin:'0 auto 16px' }}>
          <Icon name="lock" size={22} color="var(--fg-tertiary)" />
        </div>
        <div style={{ fontSize:15, fontWeight:600, color:'var(--fg)', marginBottom:6 }}>{cat.label} requires {need ? need.label : cat.minRole} access</div>
        <p style={{ margin:'0 0 18px', fontSize:12.5, color:'var(--fg-secondary)', lineHeight:1.6 }}>
          You're viewing as <strong style={{ color:'var(--fg)' }}>{viewing ? viewing.label : role}</strong>. These settings affect the whole organization, so they're limited to {need ? need.label : cat.minRole} and above.
        </p>
        <span style={{ display:'inline-flex', alignItems:'center', gap:7, padding:'8px 15px', fontSize:12.5, fontWeight:500,
          borderRadius:'var(--radius-md)', border:'1px solid var(--border)', background:'var(--bg-surface)', color:'var(--fg)', cursor:'pointer' }}>
          <Icon name="send" size={13} color="var(--fg-tertiary)" /> Request access
        </span>
      </div>
    </div>
  );
};

// ── category rail ───────────────────────────────────────────────────────────────
const RailItem = ({ cat, active, locked, onPick }) => {
  const [hov, hoverProps] = useHover();
  return (
    <button {...hoverProps} onClick={() => onPick(cat.id)} style={{
      display:'flex', alignItems:'center', gap:10, width:'100%', textAlign:'left',
      padding:'7px 10px', margin:'1px 0', fontSize:13, fontFamily:'var(--font-ui)',
      fontWeight: active ? 500 : 400, cursor:'pointer', border:'none', borderRadius:'var(--radius-md)',
      color: active ? 'var(--sidebar-primary)' : (hov ? 'var(--fg)' : 'var(--fg-secondary)'),
      background: active ? 'var(--primary-subtle)' : (hov ? 'var(--accent)' : 'transparent'),
      transition:'color 120ms ease, background 120ms ease' }}>
      <Icon name={cat.icon} size={14} strokeWidth={active ? 2 : 1.75}
        color={active ? 'var(--sidebar-primary)' : 'var(--fg-tertiary)'} />
      <span style={{ flex:1, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{cat.label}</span>
      {locked
        ? <Icon name="lock" size={11} color="var(--fg-tertiary)" style={{ flexShrink:0 }} />
        : cat.status === 'built' && <span style={{ width:6, height:6, borderRadius:'50%', background:'var(--primary)', flexShrink:0 }} title="Built" />}
    </button>
  );
};

const AREA_LABEL = SETTINGS_AREAS.reduce((m, a) => { m[a.id] = a.label; return m; }, {});

const SettingsRail = ({ area, currentId, onPick, onArea, query, onQuery, role, onRole }) => {
  const q = query.trim().toLowerCase();
  const searching = q.length > 0;
  const matches = (c) => {
    if (!searching) return true;
    if (c.label.toLowerCase().includes(q) || (c.blurb || '').toLowerCase().includes(q)) return true;
    return (c.sections || []).some((s) => (s.title || '').toLowerCase().includes(q) ||
      s.rows.some((r) => (r.label || '').toLowerCase().includes(q)));
  };
  const groups = SETTINGS_GROUPS.filter((g) => (searching ? true : g.area === area));
  let any = false;
  return (
  <div style={{ width:236, flexShrink:0, borderRight:'1px solid var(--border)', background:'var(--bg-surface)',
    overflowY:'auto', padding:'16px 12px 24px', display:'flex', flexDirection:'column' }}>
    <div style={{ padding:'0 8px 10px' }}>
      <div style={{ fontSize:10, fontWeight:600, letterSpacing:'.09em', textTransform:'uppercase', color:'var(--fg-tertiary)', marginBottom:2 }}>Settings</div>
      <div style={{ fontFamily:'var(--font-display)', fontWeight:600, fontSize:16, color:'var(--fg)', letterSpacing:'-0.01em' }}>{AREA_LABEL[area] || 'Settings'}</div>
    </div>
    {/* The four areas live in the sidebar's Settings flyout — no switch here (desktop). */}
    <SearchBar placeholder="Search settings…" value={query} onChange={(e) => onQuery(e.target.value)} style={{ margin:'0 4px 6px', padding:'6px 10px' }} />
    <div style={{ flex:1 }}>
      {groups.map((g) => {
        const cats = SETTINGS_CATALOG.filter((c) => c.group === g.id && matches(c));
        if (!cats.length) return null;
        any = true;
        return (
          <div key={g.id} style={{ marginBottom:8 }}>
            {!(groups.length === 1 && !searching) && (
            <div style={{ fontSize:10, fontWeight:600, letterSpacing:'.09em', textTransform:'uppercase',
              color:'var(--fg-tertiary)', padding:'10px 10px 4px' }}>{searching && g.area !== area ? `${AREA_LABEL[g.area]} · ${g.label}` : g.label}</div>
            )}
            {cats.map((c) => <RailItem key={c.id} cat={c} active={c.id === currentId} locked={!roleAtLeast(role, c.minRole || 'staff')} onPick={onPick} />)}
          </div>
        );
      })}
      {searching && !any && (
        <div style={{ padding:'18px 10px', fontSize:12, color:'var(--fg-tertiary)', textAlign:'center' }}>No settings match “{query}”</div>
      )}
    </div>
    <div style={{ margin:'14px 4px 0', padding:'10px 11px 11px', border:'1px dashed var(--border)', borderRadius:'var(--radius-lg)' }}>
      <div style={{ fontSize:10, fontWeight:600, letterSpacing:'.08em', textTransform:'uppercase', color:'var(--fg-tertiary)', marginBottom:6 }}>Preview as role</div>
      <select value={role} onChange={(e) => onRole(e.target.value)} style={{ width:'100%', padding:'6px 8px', fontSize:12.5, fontFamily:'var(--font-ui)',
        color:'var(--fg)', background:'var(--bg-surface)', border:'1px solid var(--input)', borderRadius:'var(--radius-md)', cursor:'pointer' }}>
        {SETTINGS_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
      </select>
      <div style={{ fontSize:10.5, color:'var(--fg-tertiary)', marginTop:5, lineHeight:1.5 }}>Prototype control — simulates what each role sees.</div>
    </div>
  </div>
  );
};

// Compact horizontal category picker for narrow / mobile widths.
const SettingsRailMobile = ({ area, currentId, onPick, onArea }) => (
  <div style={{ borderBottom:'1px solid var(--border)', background:'var(--bg-surface)', flexShrink:0 }}>
    <div style={{ display:'flex', gap:6, overflowX:'auto', padding:'10px 12px 8px' }}>
      {SETTINGS_AREAS.map((a) => {
        const active = a.id === area;
        return (
          <button key={a.id} onClick={() => onArea(a.id)} style={{
            display:'inline-flex', alignItems:'center', gap:6, padding:'6px 11px', flexShrink:0,
            fontSize:12.5, fontFamily:'var(--font-ui)', fontWeight: active ? 600 : 500, cursor:'pointer',
            borderRadius:9999, whiteSpace:'nowrap', border:`1px solid ${active ? 'var(--primary)' : 'var(--border)'}`,
            color: active ? 'var(--sidebar-primary)' : 'var(--fg-secondary)', background: active ? 'var(--primary-subtle)' : 'var(--bg-surface)' }}>
            <Icon name={a.icon} size={13} color={active ? 'var(--sidebar-primary)' : 'var(--fg-tertiary)'} />{a.label}
          </button>
        );
      })}
    </div>
    <div style={{ display:'flex', gap:7, overflowX:'auto', padding:'0 12px 10px', borderTop:'1px solid var(--border)', paddingTop:8 }}>
      {SETTINGS_CATALOG.filter((c) => settingsAreaOfCat(c) === area).map((c) => {
        const active = c.id === currentId;
        return (
          <button key={c.id} onClick={() => onPick(c.id)} style={{
            display:'inline-flex', alignItems:'center', gap:6, padding:'6px 11px', flexShrink:0,
            fontSize:12.5, fontFamily:'var(--font-ui)', fontWeight: active ? 600 : 400, cursor:'pointer',
            borderRadius:9999, whiteSpace:'nowrap',
            border:`1px solid ${active ? 'var(--primary)' : 'var(--border)'}`,
            color: active ? 'var(--sidebar-primary)' : 'var(--fg-secondary)',
            background: active ? 'var(--primary-subtle)' : 'var(--bg-surface)' }}>
            <Icon name={c.icon} size={13} color={active ? 'var(--sidebar-primary)' : 'var(--fg-tertiary)'} />
            {c.label}
          </button>
        );
      })}
    </div>
  </div>
);

// ── screen ────────────────────────────────────────────────────────────────────
// Two-pane: category rail (grouped) + the selected category's panel. The active
// category is derived from the app route so sidebar deep-links (settings.billing …)
// land correctly; rail clicks push the route back up via onNavigate to keep the
// breadcrumb, sidebar highlight and persistence in sync.
const SettingsScreen = ({ route = 'settings', onNavigate }) => {
  const [ref, width] = useContainerWidth();
  const [query, setQuery] = React.useState('');
  const [role, setRole] = React.useState(() => roleStore.load());
  const pickRole = (r) => { setRole(r); roleStore.save(r); };
  const currentId = settingsCatFromRoute(route);
  const cat = SETTINGS_CATALOG.find((c) => c.id === currentId) || SETTINGS_CATALOG[0];
  const scope = cat.scope || 'org';
  const area = settingsAreaOfCat(cat);
  const pick = (id) => {
    setQuery('');
    const next = settingsRouteFromCat(id);
    if (onNavigate) onNavigate(next);
  };
  const switchArea = (a) => { if (a !== area) pick(firstCatInArea(a)); };

  const locked = !roleAtLeast(role, cat.minRole || 'staff');
  const panel = locked
    ? <LockedPanel cat={cat} role={role} />
    : cat.status === 'built'
      ? (cat.id === 'team' ? <TeamSettingsView /> : cat.id === 'audit-log' ? <AuditLogScreen role={role} /> : cat.id === 'configuration' ? <ConfigurationScreen role={role} /> : cat.id === 'terminology' ? <TerminologyView /> : cat.id === 'client-availability' ? <window.ClientAvailabilitySettings /> : <GeneralSettingsView />)
      : <SettingsPlaceholder cat={cat} role={role} />;

  const narrow = width > 0 && width < 720;

  return (
    <div ref={ref} style={{ display:'flex', flexDirection: narrow ? 'column' : 'row', height:'100%', minHeight:0 }}>
      {narrow
        ? <SettingsRailMobile area={area} currentId={cat.id} onPick={pick} onArea={switchArea} />
        : <SettingsRail area={area} currentId={cat.id} onPick={pick} onArea={switchArea}
            query={query} onQuery={setQuery} role={role} onRole={pickRole} />}
      <div style={{ flex:1, minWidth:0, overflowY:'auto' }}>{panel}</div>
    </div>
  );
};

Object.assign(window, { SettingsScreen, TerminologyView, orgStore, roleStore, profileStore, termStore, useTerms, term, termArticle, TERM_PRESETS, billingTermStore, useBillingTerms, bterm });
