// AuthScreens.jsx — VitalHIS Sign in / Create account + dark brand panel
// Exports to window: SignInScreen, CreateAccountScreen, BrandPanel, Wordmark

const LOGO_MARK = `<svg viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:100%;display:block">
  <rect width="40" height="40" rx="9" fill="#000000"></rect>
  <path d="M5 20 H11 L13 16.5 L15 20 H17.5 L19 24 L21 7 L23 28.5 L25 20 H27.5 L29.5 16 L31.5 20 H35" fill="none" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"></path>
</svg>`;

const Wordmark = ({ size = 30, sub }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
    <div style={{ width: size, height: size, flexShrink: 0 }} dangerouslySetInnerHTML={{ __html: LOGO_MARK }} />
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 9 }}>
      <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: size * 0.62, letterSpacing: '-0.02em', color: 'var(--fg)' }}>
        vital<span style={{ fontWeight: 400, color: 'var(--fg-secondary)' }}>HIS</span>
      </span>
      {sub && <span style={{ fontSize: 13, color: 'var(--fg-tertiary)', fontWeight: 400 }}>· {sub}</span>}
    </div>
  </div>
);

// ─── Form field with leading feather icon ───
const Field = ({ label, type = 'text', placeholder, icon, value, onChange, trailing }) => (
  <label style={{ display: 'block' }}>
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 7 }}>
      <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--fg)' }}>{label}</span>
      {trailing}
    </div>
    <div style={{ display: 'flex', alignItems: 'center', gap: 9, background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 6, padding: '0 12px', height: 44, transition: 'border-color 150ms, box-shadow 150ms' }}
      onFocusCapture={e => { e.currentTarget.style.borderColor = 'var(--primary)'; e.currentTarget.style.boxShadow = 'var(--shadow-focus)'; }}
      onBlurCapture={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.boxShadow = 'none'; }}>
      {icon && <Icon name={icon} size={16} color="var(--fg-tertiary)" />}
      <input type={type} placeholder={placeholder} value={value} onChange={onChange}
        style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', fontFamily: 'var(--font-ui)', fontSize: 15, color: 'var(--fg)', height: '100%' }} />
    </div>
  </label>
);

// ─── SSO buttons ───
const GOOGLE_SVG = `<svg width="17" height="17" viewBox="0 0 48 48"><path fill="#4285F4" d="M45.12 24.5c0-1.56-.14-3.06-.4-4.5H24v8.51h11.84c-.51 2.75-2.06 5.08-4.39 6.64v5.52h7.11c4.16-3.83 6.56-9.47 6.56-16.17z"/><path fill="#34A853" d="M24 46c5.94 0 10.92-1.97 14.56-5.33l-7.11-5.52c-1.97 1.32-4.49 2.1-7.45 2.1-5.73 0-10.58-3.87-12.31-9.07H4.34v5.7C7.96 41.07 15.4 46 24 46z"/><path fill="#FBBC05" d="M11.69 28.18C11.25 26.86 11 25.45 11 24s.25-2.86.69-4.18v-5.7H4.34C2.85 17.09 2 20.45 2 24s.85 6.91 2.34 9.88l7.35-5.7z"/><path fill="#EA4335" d="M24 10.75c3.23 0 6.13 1.11 8.41 3.29l6.31-6.31C34.91 4.18 29.93 2 24 2 15.4 2 7.96 6.93 4.34 14.12l7.35 5.7c1.73-5.2 6.58-9.07 12.31-9.07z"/></svg>`;
const MS_SVG = `<svg width="15" height="15" viewBox="0 0 23 23"><path fill="#f25022" d="M1 1h10v10H1z"/><path fill="#7fba00" d="M12 1h10v10H12z"/><path fill="#00a4ef" d="M1 12h10v10H1z"/><path fill="#ffb900" d="M12 12h10v10H12z"/></svg>`;

const SsoRow = () => {
  const btn = (svg, label) => (
    <button style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 9, height: 44, background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 6, fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 500, color: 'var(--fg)', cursor: 'pointer', transition: 'background 150ms, border-color 150ms' }}
      onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-subtle)'; e.currentTarget.style.borderColor = 'var(--border-strong)'; }}
      onMouseLeave={e => { e.currentTarget.style.background = 'var(--bg-surface)'; e.currentTarget.style.borderColor = 'var(--border)'; }}>
      <span style={{ display: 'inline-flex' }} dangerouslySetInnerHTML={{ __html: svg }} />
      {label}
    </button>
  );
  return <div style={{ display: 'flex', gap: 10 }}>{btn(GOOGLE_SVG, 'Google')}{btn(MS_SVG, 'Microsoft')}</div>;
};

const OrDivider = ({ label = 'or continue with' }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 14, margin: '4px 0' }}>
    <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
    <span style={{ fontSize: 12, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap' }}>{label}</span>
    <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
  </div>
);

const PrimaryBtn = ({ children, onClick }) => (
  <button onClick={onClick} style={{ width: '100%', height: 46, background: 'var(--primary)', color: 'var(--primary-fg)', border: 'none', borderRadius: 6, fontFamily: 'var(--font-ui)', fontSize: 15, fontWeight: 600, cursor: 'pointer', transition: 'background 150ms', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
    onMouseEnter={e => e.currentTarget.style.background = 'var(--primary-hover)'}
    onMouseLeave={e => e.currentTarget.style.background = 'var(--primary)'}>
    {children}
  </button>
);

// ─── Dark brand panel (right side) with live schedule preview ───
const APPTS = [
  { t: '9:00',  m: 'AM', name: 'Emma Lin',     type: 'Guidance Call', c: '#0287c5', bg: '#e3f4fc' },
  { t: '9:45',  m: 'AM', name: 'Jacob Reyes',  type: 'ABA Therapy',    c: '#7c3aed', bg: '#f5f3ff' },
  { t: '10:30', m: 'AM', name: 'Sofia Patel',  type: 'Assessment',   c: '#d97706', bg: '#fffbeb' },
];
const AV = [['#e3f4fc','#0287c5'],['#EDE9FE','#7C3AED'],['#FEF3C7','#B45309']];

const SchedulePreview = () => (
  <div style={{ width: 372, background: '#ffffff', borderRadius: 14, boxShadow: '0 24px 60px rgba(0,0,0,0.45), 0 6px 16px rgba(0,0,0,0.3)', overflow: 'hidden', fontFamily: 'var(--font-ui)', flexShrink: 0 }}>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '15px 18px 13px', borderBottom: '1px solid #eee' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
        <div style={{ width: 22, height: 22 }} dangerouslySetInnerHTML={{ __html: LOGO_MARK }} />
        <span style={{ fontSize: 14, fontWeight: 600, color: '#111' }}>Today's schedule</span>
      </div>
      <span style={{ fontSize: 12, color: '#8f8f8f' }}>Mon 15 Jun</span>
    </div>
    <div style={{ padding: '6px 0' }}>
      {APPTS.map((a, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 18px' }}>
          <div style={{ width: 46, textAlign: 'right', flexShrink: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: '#111', lineHeight: 1 }}>{a.t}</div>
            <div style={{ fontSize: 10, color: '#999', marginTop: 2, fontFamily: 'var(--font-mono)' }}>{a.m}</div>
          </div>
          <div style={{ width: 30, height: 30, borderRadius: '50%', background: AV[i][0], color: AV[i][1], display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 600, flexShrink: 0 }}>
            {a.name.split(' ').map(w => w[0]).join('')}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 500, color: '#111' }}>{a.name}</div>
          </div>
          <span style={{ fontSize: 11, fontWeight: 500, color: a.c, background: a.bg, padding: '3px 9px', borderRadius: 9999, whiteSpace: 'nowrap' }}>{a.type}</span>
        </div>
      ))}
    </div>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '11px 18px', borderTop: '1px solid #eee', background: '#fafafa' }}>
      <span style={{ fontSize: 12, color: '#8f8f8f' }}>+5 more today</span>
      <span style={{ fontSize: 12, fontWeight: 600, color: '#111' }}>View calendar →</span>
    </div>
  </div>
);

const Toast = () => (
  <div style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 9, background: '#161616', border: '1px solid #2a2a2a', borderRadius: 10, padding: '9px 13px', boxShadow: '0 10px 30px rgba(0,0,0,0.4)', marginBottom: 14 }}>
    <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#2ec8b6', flexShrink: 0 }} />
    <span style={{ fontSize: 12.5, color: '#ededed' }}>Appointment booked · <span style={{ fontFamily: 'var(--font-mono)', color: '#8f8f8f' }}>APT-1043</span></span>
  </div>
);

const BrandPanel = () => (
  <div style={{ position: 'relative', flex: 1, background: '#0a0a0a', overflow: 'hidden', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '56px 0 0 56px', minWidth: 0 }}>
    <div style={{ paddingRight: 56 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.14em', color: '#2ec8b6', fontFamily: 'var(--font-mono)' }}>ONE&nbsp;&nbsp;PLATFORM&nbsp;&nbsp;·&nbsp;&nbsp;EVERY&nbsp;&nbsp;VISIT</div>
      <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 'clamp(30px, 3.4vw, 42px)', lineHeight: 1.12, letterSpacing: '-0.025em', color: '#fafafa', margin: '24px 0 0', maxWidth: 460 }}>
        Every patient, appointment, and invoice — in one place.
      </h2>
      <p style={{ fontSize: 16, lineHeight: 1.6, color: '#8f8f8f', margin: '20px 0 0', maxWidth: 408 }}>
        Scheduling, intake, billing and reporting in one calm workspace — with the right specialty tools switched on for your clinic.
      </p>
      <div style={{ display: 'flex', gap: 26, marginTop: 30 }}>
        {[['Clinic-ready', 'in minutes'], ['PHIPA', 'compliant'], ['Free', 'Core tier']].map(([a, b], i) => (
          <div key={i}>
            <div style={{ fontSize: 17, fontWeight: 600, color: '#ededed', letterSpacing: '-0.01em' }}>{a}</div>
            <div style={{ fontSize: 12.5, color: '#666' }}>{b}</div>
          </div>
        ))}
      </div>
    </div>
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', paddingRight: 40, marginTop: 40, minHeight: 0 }}>
      <Toast />
      <SchedulePreview />
    </div>
  </div>
);

// ─── Sign in ───
const SignInScreen = ({ go }) => (
  <AuthShell go={go}>
    <div style={{ marginBottom: 26 }}>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 30, fontWeight: 600, letterSpacing: '-0.02em', color: 'var(--fg)', margin: 0 }}>Sign in</h1>
      <p style={{ fontSize: 15, color: 'var(--fg-secondary)', margin: '7px 0 0' }}>Welcome back to VitalHIS.</p>
    </div>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <Field label="Email" type="email" placeholder="you@clinic.com" icon="mail" />
      <Field label="Password" type="password" placeholder="••••••••" icon="lock"
        trailing={<a href="#" onClick={e => e.preventDefault()} style={{ fontSize: 13, color: 'var(--fg-secondary)' }}>Forgot?</a>} />
      <PrimaryBtn onClick={() => go('onboard1')}>Sign in</PrimaryBtn>
      <OrDivider />
      <SsoRow />
      <button onClick={() => go('saml')} style={{ width: '100%', height: 44, background: 'transparent', border: '1px solid var(--border)', borderRadius: 6, fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 500, color: 'var(--fg-secondary)', cursor: 'pointer', transition: 'background 150ms' }}
        onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-subtle)'}
        onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
        Single sign-on (SAML) →
      </button>
    </div>
    <p style={{ textAlign: 'center', fontSize: 14, color: 'var(--fg-secondary)', marginTop: 28 }}>
      New to VitalHIS? <a href="#" onClick={e => { e.preventDefault(); go('signup'); }} style={{ color: 'var(--fg)', fontWeight: 600 }}>Create an account</a>
    </p>
  </AuthShell>
);

// ─── Create account ───
const CreateAccountScreen = ({ go }) => (
  <AuthShell go={go}>
    <div style={{ marginBottom: 26 }}>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 30, fontWeight: 600, letterSpacing: '-0.02em', color: 'var(--fg)', margin: 0 }}>Create your account</h1>
      <p style={{ fontSize: 15, color: 'var(--fg-secondary)', margin: '7px 0 0' }}>Set up your clinic workspace in minutes.</p>
    </div>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <SsoRow />
      <OrDivider label="or" />
      <Field label="Full name" placeholder="Avery Cole" icon="user" />
      <Field label="Work email" type="email" placeholder="you@clinic.com" icon="mail" />
      <Field label="Password" type="password" placeholder="At least 8 characters" icon="lock" />
      <PrimaryBtn onClick={() => go('onboard1')}>Create account</PrimaryBtn>
    </div>
    <p style={{ textAlign: 'center', fontSize: 12.5, color: 'var(--fg-tertiary)', marginTop: 16, lineHeight: 1.5 }}>
      By creating an account you agree to the<br /><a href="#" onClick={e => e.preventDefault()} style={{ color: 'var(--fg-secondary)', textDecoration: 'underline' }}>Terms</a> & <a href="#" onClick={e => e.preventDefault()} style={{ color: 'var(--fg-secondary)', textDecoration: 'underline' }}>Privacy Policy</a>.
    </p>
    <p style={{ textAlign: 'center', fontSize: 14, color: 'var(--fg-secondary)', marginTop: 18 }}>
      Already have an account? <a href="#" onClick={e => { e.preventDefault(); go('signin'); }} style={{ color: 'var(--fg)', fontWeight: 600 }}>Sign in</a>
    </p>
  </AuthShell>
);

// ─── Split-screen shell ───
const AuthShell = ({ children, go }) => (
  <div style={{ display: 'flex', height: '100vh', background: 'var(--bg-surface)' }}>
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflowY: 'auto', minWidth: 0 }}>
      <div style={{ padding: '36px 40px 0' }}>
        <Wordmark />
      </div>
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '32px 40px 56px' }}>
        <div style={{ width: '100%', maxWidth: 400 }}>{children}</div>
      </div>
    </div>
    <div className="brand-panel" style={{ display: 'flex', width: '50%', maxWidth: 760 }}>
      <BrandPanel />
    </div>
  </div>
);

Object.assign(window, { SignInScreen, CreateAccountScreen, BrandPanel, Wordmark, Field, SsoRow, OrDivider, PrimaryBtn, LOGO_MARK });
