// Onboarding.jsx — VitalHIS 4-step setup wizard
// Exports to window: OnboardingScreen
// Steps: 1 Clinic details · 2 Clinic type · 3 Plan · 4 Invite team

const CORE_MODULES = ['Scheduling & Appointments', 'Walk-ins', 'Client Intake', 'Billing & Invoicing', 'Reports'];

const CLINIC_TYPES = [
  { id: 'pediatric', name: 'Pediatric Therapy',          desc: 'OT, PT & speech for kids',   icon: 'smile',       modules: ['Therapy Plans', 'Progress Notes', 'Parent Portal'] },
  { id: 'physio',    name: 'Physiotherapy / Rehab',      desc: 'Movement & recovery',        icon: 'activity',    modules: ['Exercise Programs', 'Outcome Measures'] },
  { id: 'dental',    name: 'Dental',                     desc: 'General & specialty dental', icon: 'plus-square', modules: ['Treatment Charting', 'Recall Reminders'] },
  { id: 'chiro',     name: 'Chiropractic',               desc: 'Spinal & joint care',        icon: 'user',        modules: ['Spinal Charting', 'Treatment Plans'] },
  { id: 'mental',    name: 'Mental Health & Counseling', desc: 'Therapy & psychology',       icon: 'heart',       modules: ['Session Notes', 'Treatment Plans', 'Outcome Tracking'] },
  { id: 'family',    name: 'General / Family Practice',  desc: 'Primary & walk-in care',     icon: 'users',       modules: ['e-Prescribing', 'Care Plans'] },
  { id: 'ortho',     name: 'Orthopedic',                 desc: 'Bone & joint specialty',     icon: 'shield',      modules: ['Imaging Review', 'Surgical Scheduling'] },
  { id: 'optometry', name: 'Optometry',                  desc: 'Eye exams & vision care',    icon: 'eye',         modules: ['Vision Charting', 'Recall Reminders'] },
  { id: 'other',     name: 'Other',                      desc: 'Tell us more later',         icon: 'grid',        modules: ['Custom Modules'] },
];

const STEPS = ['Organization', 'Clinic type', 'Plan', 'Invite team'];

// ─── Stepper ───
const Stepper = ({ step }) => (
  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0, marginBottom: 44, flexWrap: 'wrap' }}>
    {STEPS.map((label, i) => {
      const n = i + 1, done = step > n, active = step === n;
      return (
        <React.Fragment key={i}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 28, height: 28, borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 600, transition: 'all 200ms',
              background: done || active ? 'var(--primary)' : 'transparent',
              color: done || active ? 'var(--primary-fg)' : 'var(--fg-tertiary)',
              border: done || active ? '1px solid var(--primary)' : '1.5px solid var(--border-strong)' }}>
              {done ? <Icon name="check" size={15} color="#fff" strokeWidth={2.4} /> : n}
            </div>
            <span style={{ fontSize: 15, fontWeight: active ? 600 : 500, color: done || active ? 'var(--fg)' : 'var(--fg-tertiary)' }}>{label}</span>
          </div>
          {i < STEPS.length - 1 && <div style={{ width: 46, height: 1.5, margin: '0 16px', background: done ? 'var(--primary)' : 'var(--border)', transition: 'background 200ms' }} />}
        </React.Fragment>
      );
    })}
  </div>
);

// ─── Wizard chrome (header + stepper + footer) ───
const Wizard = ({ step, go, children, footer }) => (
  <div style={{ minHeight: '100vh', background: 'var(--bg-base)', display: 'flex', flexDirection: 'column' }}>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '22px 36px', borderBottom: '1px solid var(--border)', background: 'var(--bg-surface)' }}>
      <Wordmark size={26} sub="Set up your workspace" />
      <a href="#" onClick={e => { e.preventDefault(); go('signin'); }} style={{ fontSize: 13.5, color: 'var(--fg-secondary)' }}>Sign out</a>
    </div>
    <div style={{ flex: 1, overflowY: 'auto' }}>
      <div style={{ maxWidth: 880, margin: '0 auto', padding: '48px 32px 40px' }}>
        <Stepper step={step} />
        {children}
        {footer}
      </div>
    </div>
  </div>
);

const StepHead = ({ title, sub, badge }) => (
  <div style={{ marginBottom: 30 }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 30, fontWeight: 600, letterSpacing: '-0.02em', color: 'var(--fg)', margin: 0 }}>{title}</h1>
      {badge}
    </div>
    <p style={{ fontSize: 15.5, color: 'var(--fg-secondary)', margin: '9px 0 0', maxWidth: 580, lineHeight: 1.55 }}>{sub}</p>
  </div>
);

const FootBtn = ({ children, variant = 'ghost', onClick, icon, iconR }) => {
  const base = { display: 'inline-flex', alignItems: 'center', gap: 8, height: 46, padding: '0 22px', borderRadius: 6, fontFamily: 'var(--font-ui)', fontSize: 15, fontWeight: 600, cursor: 'pointer', transition: 'background 150ms, border-color 150ms' };
  const v = variant === 'primary' ? { background: 'var(--primary)', color: 'var(--primary-fg)', border: 'none' }
    : variant === 'secondary' ? { background: 'var(--bg-surface)', color: 'var(--fg)', border: '1px solid var(--border)' }
    : { background: 'transparent', color: 'var(--fg-secondary)', border: 'none' };
  return (
    <button onClick={onClick} style={{ ...base, ...v }}
      onMouseEnter={e => { if (variant === 'primary') e.currentTarget.style.background = 'var(--primary-hover)'; else if (variant === 'secondary') e.currentTarget.style.borderColor = 'var(--border-strong)'; else e.currentTarget.style.color = 'var(--fg)'; }}
      onMouseLeave={e => { if (variant === 'primary') e.currentTarget.style.background = 'var(--primary)'; else if (variant === 'secondary') e.currentTarget.style.borderColor = 'var(--border)'; else e.currentTarget.style.color = 'var(--fg-secondary)'; }}>
      {icon && <Icon name={icon} size={16} />}{children}{iconR && <Icon name={iconR} size={16} />}
    </button>
  );
};

const Card = ({ children, style }) => (
  <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 12, boxShadow: 'var(--shadow-sm)', padding: 28, ...style }}>{children}</div>
);

const FieldLabel = ({ children }) => <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--fg)', marginBottom: 7 }}>{children}</div>;
const inputStyle = { width: '100%', height: 44, padding: '0 13px', background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 6, fontFamily: 'var(--font-ui)', fontSize: 15, color: 'var(--fg)', outline: 'none' };
const TextInput = (p) => <input {...p} style={{ ...inputStyle, ...(p.style || {}) }}
  onFocus={e => { e.target.style.borderColor = 'var(--primary)'; e.target.style.boxShadow = 'var(--shadow-focus)'; }}
  onBlur={e => { e.target.style.borderColor = 'var(--border)'; e.target.style.boxShadow = 'none'; }} />;
const SelectInput = ({ children, ...p }) => (
  <div style={{ position: 'relative' }}>
    <select {...p} style={{ ...inputStyle, appearance: 'none', cursor: 'pointer', paddingRight: 36 }}
      onFocus={e => { e.target.style.borderColor = 'var(--primary)'; e.target.style.boxShadow = 'var(--shadow-focus)'; }}
      onBlur={e => { e.target.style.borderColor = 'var(--border)'; e.target.style.boxShadow = 'none'; }}>{children}</select>
    <span style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', display: 'flex' }}>
      <Icon name="chevron-down" size={16} color="var(--fg-tertiary)" />
    </span>
  </div>
);

// ─── Step 1 · Clinic details ───
const Step1 = ({ go }) => (
  <Wizard step={1} go={go} footer={
    <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 28 }}>
      <FootBtn variant="primary" iconR="arrow-right" onClick={() => go('onboard2')}>Continue</FootBtn>
    </div>
  }>
    <StepHead title="Tell us about your clinic" sub="This sets up your organization. You can change any of it later in Settings." />
    <Card>
      {/* Logo upload */}
      <div style={{ display: 'flex', gap: 18, alignItems: 'center', paddingBottom: 22, marginBottom: 22, borderBottom: '1px solid var(--border)' }}>
        <button style={{ width: 76, height: 76, borderRadius: 10, border: '1.5px dashed var(--border-strong)', background: 'var(--bg-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0, transition: 'border-color 150ms' }}
          onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--primary)'}
          onMouseLeave={e => e.currentTarget.style.borderColor = 'var(--border-strong)'}>
          <Icon name="upload" size={20} color="var(--fg-tertiary)" />
        </button>
        <div>
          <div style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--fg)', marginBottom: 3 }}>Clinic logo</div>
          <div style={{ fontSize: 13, color: 'var(--fg-secondary)', lineHeight: 1.5 }}>Click to upload a square PNG or SVG.<br />Shows on documents, invoices, and the app sidebar.</div>
        </div>
      </div>
      {/* Clinic name */}
      <div style={{ marginBottom: 20 }}>
        <FieldLabel>Clinic name</FieldLabel>
        <TextInput placeholder="e.g. AIM Pediatric Therapy" defaultValue="AIM Pediatric Therapy" />
      </div>
      {/* Country / Province / Currency */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 14, marginBottom: 24 }}>
        <div>
          <FieldLabel>Country</FieldLabel>
          <SelectInput defaultValue="CA"><option value="CA">Canada</option><option value="US">United States</option><option value="UK">United Kingdom</option></SelectInput>
        </div>
        <div>
          <FieldLabel>Province</FieldLabel>
          <SelectInput defaultValue="ON"><option value="ON">Ontario</option><option value="BC">British Columbia</option><option value="QC">Quebec</option><option value="AB">Alberta</option></SelectInput>
        </div>
        <div>
          <FieldLabel>Currency</FieldLabel>
          <SelectInput defaultValue="CAD"><option value="CAD">CAD — Canadian Dollar</option><option value="USD">USD — US Dollar</option></SelectInput>
        </div>
      </div>
      {/* Business address */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <Icon name="map-pin" size={15} color="var(--fg-secondary)" />
        <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--fg)' }}>Business address</span>
      </div>
      <div style={{ marginBottom: 12 }}><TextInput placeholder="Street address" defaultValue="22 Main Street N, Unit 4" /></div>
      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr', gap: 12 }}>
        <TextInput placeholder="City" defaultValue="Brampton" />
        <TextInput placeholder="Province" defaultValue="ON" />
        <TextInput placeholder="Postal code" defaultValue="L6X 1N3" />
      </div>
      {/* Multi-location note */}
      <div style={{ display: 'flex', gap: 9, marginTop: 22, padding: '14px 16px', background: 'var(--bg-base)', borderRadius: 8 }}>
        <Icon name="map-pin" size={15} color="var(--fg-tertiary)" style={{ marginTop: 1, flexShrink: 0 }} />
        <p style={{ fontSize: 13, color: 'var(--fg-secondary)', lineHeight: 1.55, margin: 0 }}>
          Multiple locations? Add each clinic location — with its own address and rooms — under <b style={{ color: 'var(--fg)' }}>Locations</b> once your workspace is ready.
        </p>
      </div>
    </Card>
    {/* PHIPA trust badge */}
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 18 }}>
      <Icon name="lock" size={14} color="var(--ds-green-700)" />
      <span style={{ fontSize: 13, color: 'var(--fg-secondary)' }}>PHIPA-compliant — data hosted in Canada</span>
    </div>
  </Wizard>
);

// ─── Step 2 · Clinic type + dynamic modules ───
const Step2 = ({ go, ctx, setCtx }) => {
  const sel = CLINIC_TYPES.find(t => t.id === ctx.clinicType);
  return (
    <Wizard step={2} go={go} footer={
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 28 }}>
        <FootBtn variant="secondary" icon="arrow-left" onClick={() => go('onboard1')}>Back</FootBtn>
        <FootBtn variant="primary" iconR="arrow-right" onClick={() => sel && go('onboard3')} style={{ opacity: sel ? 1 : 0.4 }}>Continue</FootBtn>
      </div>
    }>
      <StepHead title="What kind of clinic do you run?" sub="VitalHIS switches on the specialty modules your clinic needs and recommends a plan. You can change this anytime." />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
        {CLINIC_TYPES.map(t => {
          const on = ctx.clinicType === t.id;
          return (
            <button key={t.id} onClick={() => setCtx(c => ({ ...c, clinicType: t.id }))}
              style={{ display: 'flex', alignItems: 'flex-start', gap: 13, padding: '16px 16px', textAlign: 'left', cursor: 'pointer', borderRadius: 10, transition: 'all 150ms',
                background: on ? 'var(--bg-surface)' : 'var(--bg-surface)',
                border: on ? '1.5px solid var(--primary)' : '1px solid var(--border)',
                boxShadow: on ? 'var(--shadow-md)' : 'var(--shadow-xs)' }}
              onMouseEnter={e => { if (!on) e.currentTarget.style.borderColor = 'var(--border-strong)'; }}
              onMouseLeave={e => { if (!on) e.currentTarget.style.borderColor = 'var(--border)'; }}>
              <div style={{ width: 36, height: 36, borderRadius: 8, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: on ? 'var(--primary)' : 'var(--bg-base)', transition: 'background 150ms' }}>
                <Icon name={t.icon} size={17} color={on ? '#fff' : 'var(--fg)'} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--fg)' }}>{t.name}</span>
                  {on && <Icon name="check-circle" size={16} color="var(--primary)" />}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)', marginTop: 3 }}>{t.desc}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Dynamic modules panel */}
      <Card style={{ marginTop: 22, padding: '24px 26px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 20 }}>
          <Icon name="layers" size={16} color="var(--fg)" />
          <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--fg)' }}>Modules for {sel ? sel.name : 'your clinic'}</span>
        </div>
        <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: 'var(--fg-tertiary)', fontFamily: 'var(--font-mono)', marginBottom: 12 }}>INCLUDED IN EVERY WORKSPACE</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 24 }}>
          {CORE_MODULES.map(m => (
            <span key={m} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--fg)', background: 'var(--bg-base)', border: '1px solid var(--border)', padding: '6px 12px', borderRadius: 9999 }}>
              <Icon name="check" size={13} color="var(--ds-green-700)" strokeWidth={2.2} />{m}
            </span>
          ))}
        </div>
        <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: '#067a6f', fontFamily: 'var(--font-mono)', marginBottom: 12 }}>
          SWITCHED ON FOR {sel ? sel.name.toUpperCase() : '…'}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, minHeight: 34 }}>
          {sel ? sel.modules.map(m => (
            <span key={m} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13, fontWeight: 500, color: '#067a6f', background: 'var(--ds-teal-100)', border: '1px solid #b8ebe2', padding: '6px 13px', borderRadius: 9999 }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#2ec8b6' }} />{m}
            </span>
          )) : <span style={{ fontSize: 13, color: 'var(--fg-tertiary)' }}>Select a clinic type above to preview its specialty modules.</span>}
        </div>
      </Card>
    </Wizard>
  );
};

// ─── Step 3 · Plan ───
const Step3 = ({ go, ctx, setCtx }) => {
  const sel = CLINIC_TYPES.find(t => t.id === ctx.clinicType) || CLINIC_TYPES[0];
  const PLANS = [
    { id: 'core', name: 'Core', price: 'Free', unit: 'forever', blurb: 'The universal base every clinic gets — scheduling, billing and reporting.',
      feats: ['Scheduling & Appointments', 'Walk-ins & Client Intake', 'Billing & Invoicing', 'Full reporting suite', 'Single location'], cta: 'Start with Core' },
    { id: 'growth', name: 'Growth', price: '$59', unit: '/ provider · mo', blurb: `Adds the ${sel.name} module set, plus multi-location support.`, popular: true,
      feats: ['Everything in Core', `${sel.name} modules`, 'Multi-location support', 'Unlimited staff & rooms', 'Priority email support'], cta: 'Choose Growth' },
    { id: 'enterprise', name: 'Enterprise', price: 'Custom', unit: '', blurb: 'Blend specialties across a dedicated environment for larger groups.',
      feats: ['Everything in Growth', 'Multiple specialties', 'Dedicated environment', 'SSO / SAML & audit logs', 'Dedicated solution engineer'], cta: 'Contact sales' },
  ];
  return (
    <Wizard step={3} go={go} footer={
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 30 }}>
        <FootBtn variant="secondary" icon="arrow-left" onClick={() => go('onboard2')}>Back</FootBtn>
        <FootBtn variant="primary" iconR="arrow-right" onClick={() => go('onboard4')}>Continue with {PLANS.find(p => p.id === ctx.plan)?.name || 'Growth'}</FootBtn>
      </div>
    }>
      <StepHead title="Choose your plan"
        badge={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13, fontWeight: 600, color: 'var(--fg)', background: 'var(--bg-surface)', border: '1px solid var(--border)', padding: '5px 12px', borderRadius: 9999, whiteSpace: 'nowrap' }}><Icon name={sel.icon} size={14} />{sel.name}</span>}
        sub="Core is the free base every clinic runs on. Growth unlocks your specialty tools; Enterprise blends modules across specialties for larger groups." />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16, alignItems: 'start' }}>
        {PLANS.map(p => {
          const on = ctx.plan === p.id;
          return (
            <div key={p.id} style={{ position: 'relative', background: 'var(--bg-surface)', borderRadius: 14, padding: '26px 24px',
              border: on ? '1.5px solid var(--primary)' : p.popular ? '1.5px solid var(--border-strong)' : '1px solid var(--border)',
              boxShadow: on || p.popular ? 'var(--shadow-md)' : 'var(--shadow-xs)', transition: 'all 150ms' }}>
              {p.popular && <div style={{ position: 'absolute', top: -11, left: 24, background: 'var(--primary)', color: 'var(--primary-fg)', fontSize: 10.5, fontWeight: 600, letterSpacing: '0.06em', padding: '4px 11px', borderRadius: 9999, fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap' }}>MOST POPULAR</div>}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--fg)' }}>{p.name}</span>
                {on && <Icon name="check-circle" size={18} color="var(--primary)" />}
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 7, margin: '14px 0 4px' }}>
                <span style={{ fontFamily: 'var(--font-display)', fontSize: 34, fontWeight: 700, letterSpacing: '-0.03em', color: 'var(--fg)' }}>{p.price}</span>
                <span style={{ fontSize: 13, color: 'var(--fg-tertiary)' }}>{p.unit}</span>
              </div>
              <p style={{ fontSize: 13, color: 'var(--fg-secondary)', lineHeight: 1.5, margin: '8px 0 20px', minHeight: 56 }}>{p.blurb}</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 11, marginBottom: 22 }}>
                {p.feats.map(f => (
                  <div key={f} style={{ display: 'flex', alignItems: 'flex-start', gap: 9 }}>
                    <Icon name="check" size={15} color="var(--ds-green-700)" strokeWidth={2.2} style={{ marginTop: 1, flexShrink: 0 }} />
                    <span style={{ fontSize: 13.5, color: 'var(--fg)' }}>{f}</span>
                  </div>
                ))}
              </div>
              <button onClick={() => setCtx(c => ({ ...c, plan: p.id }))}
                style={{ width: '100%', height: 42, borderRadius: 6, fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 600, cursor: 'pointer', transition: 'all 150ms',
                  background: on ? 'var(--primary)' : p.popular ? 'var(--primary)' : 'transparent',
                  color: on || p.popular ? 'var(--primary-fg)' : 'var(--fg)',
                  border: on || p.popular ? 'none' : '1px solid var(--border)' }}>
                {on ? 'Selected' : p.cta}
              </button>
            </div>
          );
        })}
      </div>
    </Wizard>
  );
};

// ─── Step 4 · Invite team ───
const ROLES = ['Admin', 'Accounting', 'Therapist / Clinician', 'Front Desk'];
const Step4 = ({ go, ctx, setCtx }) => {
  const [email, setEmail] = React.useState('');
  const [role, setRole] = React.useState(ROLES[2]);
  const add = () => { if (!email.trim()) return; setCtx(c => ({ ...c, invites: [...c.invites, { email: email.trim(), role }] })); setEmail(''); };
  return (
    <Wizard step={4} go={go} footer={
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 30 }}>
        <FootBtn variant="secondary" icon="arrow-left" onClick={() => go('onboard3')}>Back</FootBtn>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <FootBtn onClick={() => go('done')}>Skip for now</FootBtn>
          <FootBtn variant="primary" iconR="arrow-right" onClick={() => go('done')}>Finish setup</FootBtn>
        </div>
      </div>
    }>
      <StepHead title="Invite your team" sub="Bring in colleagues to share the workspace. You can always add more later — this step is optional." />
      <Card style={{ padding: 26 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end' }}>
          <div style={{ flex: 1 }}>
            <FieldLabel>Email address</FieldLabel>
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, ...inputStyle, padding: '0 13px' }}>
              <Icon name="mail" size={16} color="var(--fg-tertiary)" />
              <input value={email} onChange={e => setEmail(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} placeholder="colleague@clinic.com"
                style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', fontFamily: 'var(--font-ui)', fontSize: 15, color: 'var(--fg)' }} />
            </div>
          </div>
          <div style={{ width: 190 }}>
            <FieldLabel>Role</FieldLabel>
            <SelectInput value={role} onChange={e => setRole(e.target.value)}>{ROLES.map(r => <option key={r}>{r}</option>)}</SelectInput>
          </div>
          <button onClick={add} style={{ height: 44, padding: '0 18px', display: 'inline-flex', alignItems: 'center', gap: 7, background: 'var(--primary)', color: 'var(--primary-fg)', border: 'none', borderRadius: 6, fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
            <Icon name="plus" size={15} color="#fff" />Add
          </button>
        </div>
        {/* Invite list */}
        <div style={{ marginTop: 20 }}>
          {ctx.invites.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '26px 0', fontSize: 13.5, color: 'var(--fg-tertiary)', borderTop: '1px solid var(--border)' }}>
              No invites yet — add teammates above, or skip for now.
            </div>
          ) : (
            <div style={{ borderTop: '1px solid var(--border)' }}>
              {ctx.invites.map((inv, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '13px 2px', borderBottom: '1px solid var(--border)' }}>
                  <Avatar name={inv.email.split('@')[0].replace(/[._]/g, ' ')} size={32} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--fg)' }}>{inv.email}</div>
                  </div>
                  <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg-secondary)', background: 'var(--bg-base)', border: '1px solid var(--border)', padding: '4px 11px', borderRadius: 9999 }}>{inv.role}</span>
                  <button onClick={() => setCtx(c => ({ ...c, invites: c.invites.filter((_, j) => j !== i) }))}
                    style={{ display: 'flex', background: 'transparent', border: 'none', cursor: 'pointer', padding: 6, color: 'var(--fg-tertiary)' }}>
                    <Icon name="x" size={15} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>
    </Wizard>
  );
};

// ─── Done state ───
const DoneScreen = ({ go }) => (
  <div style={{ minHeight: '100vh', background: 'var(--bg-base)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 32 }}>
    <div style={{ textAlign: 'center', maxWidth: 420 }}>
      <div style={{ width: 60, height: 60, borderRadius: '50%', background: 'var(--primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 24px' }}>
        <Icon name="check" size={28} color="#fff" strokeWidth={2.4} />
      </div>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 600, letterSpacing: '-0.02em', color: 'var(--fg)', margin: 0 }}>Your workspace is ready</h1>
      <p style={{ fontSize: 15.5, color: 'var(--fg-secondary)', margin: '11px 0 28px', lineHeight: 1.55 }}>Everything's set up. Jump into VitalHIS to schedule your first appointment.</p>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
        <a href="index.html" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 46, padding: '0 22px', background: 'var(--primary)', color: 'var(--primary-fg)', borderRadius: 6, fontSize: 15, fontWeight: 600 }}>
          Open VitalHIS<span style={{ display: 'flex' }}><Icon name="arrow-right" size={16} color="#fff" /></span>
        </a>
        <FootBtn variant="secondary" onClick={() => go('signin')}>Back to start</FootBtn>
      </div>
    </div>
  </div>
);

const OnboardingScreen = ({ step, go, ctx, setCtx }) => {
  if (step === 'done') return <DoneScreen go={go} />;
  const map = { onboard1: Step1, onboard2: Step2, onboard3: Step3, onboard4: Step4 };
  const C = map[step] || Step1;
  return <C go={go} ctx={ctx} setCtx={setCtx} />;
};

Object.assign(window, { OnboardingScreen, CLINIC_TYPES, CORE_MODULES });
