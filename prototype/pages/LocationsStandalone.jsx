// pages/Locations.jsx — Clinic location / branch directory + "Add Location" slide-over form
// Globals used: LOCATIONS, STAFF (data.jsx) · PageHeader, Button, Badge, StatCard, Icon, SearchBar, FilterBtn (shared.jsx)

const LOC_TYPE_OPTIONS = ['Main Branch', 'Branch', 'Satellite'];
const COUNTRY_OPTIONS = ['Canada', 'United States', 'United Kingdom', 'Australia'];
const TZ_OPTIONS = ['America/Toronto', 'America/New_York', 'America/Vancouver', 'Europe/London', 'Australia/Sydney'];
const SERVICE_OPTIONS = ['Guidance Call', 'ABA Therapy', 'Occupational Therapy', 'Speech Therapy', 'Assessment', 'Supervision', 'Therapy Assistance'];

// ---- form primitives -------------------------------------------------------
const FIELD_INPUT = {
  width: '100%', border: '1px solid var(--input)', borderRadius: 'var(--radius-md)',
  padding: '8px 11px', fontSize: 13, fontFamily: 'var(--font-ui)', color: 'var(--fg)',
  background: 'var(--bg-surface)', outline: 'none', boxShadow: 'var(--shadow-xs)'
};

const Field = ({ label, required, hint, children, span = 2 }) =>
<div style={{ display: 'flex', flexDirection: 'column', gap: 6, gridColumn: `span ${span}`, minWidth: 0 }}>
    <label style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg)' }}>
      {label}{required && <span style={{ color: 'var(--status-error)', marginLeft: 3 }}>*</span>}
    </label>
    {children}
    {hint && <span style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>{hint}</span>}
  </div>;


const TextInput = (props) => <input type="text" style={FIELD_INPUT} {...props} />;

const Select = ({ value, onChange, options, placeholder }) =>
<div style={{ position: 'relative' }}>
    <select value={value} onChange={onChange} style={{ ...FIELD_INPUT, appearance: 'none', paddingRight: 30, cursor: 'pointer' }}>
      {placeholder && <option value="">{placeholder}</option>}
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
    <span style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', display: 'flex' }}>
      <Icon name="chevron-down" size={14} color="var(--fg-tertiary)" />
    </span>
  </div>;


const SectionLabel = ({ icon, children }) =>
<div style={{ display: 'flex', alignItems: 'center', gap: 7, gridColumn: 'span 2', margin: '6px 0 -2px' }}>
    <Icon name={icon} size={13} color="var(--fg-tertiary)" />
    <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)' }}>{children}</span>
  </div>;


const Segmented = ({ value, onChange, options }) =>
<div style={{ display: 'flex', gap: 2, background: 'var(--muted)', padding: 3, borderRadius: 'var(--radius-md)', width: 'fit-content' }}>
    {options.map((o) =>
  <button key={o.id} onClick={() => onChange(o.id)} style={{ padding: '6px 14px', borderRadius: 'var(--radius-sm)', border: 'none', cursor: 'pointer',
    fontFamily: 'var(--font-ui)', fontSize: 13, fontWeight: 500, transition: 'background 150ms',
    background: value === o.id ? 'var(--bg-surface)' : 'transparent',
    color: value === o.id ? 'var(--fg)' : 'var(--fg-tertiary)',
    boxShadow: value === o.id ? 'var(--shadow-xs)' : 'none' }}>{o.label}</button>
  )}
  </div>;


// ---- Add Location slide-over ----------------------------------------------
const AddLocationDrawer = ({ open, onClose }) => {
  const [form, setForm] = React.useState({ type: 'Branch', status: 'active', country: 'Canada', timezone: 'America/Toronto' });
  const [services, setServices] = React.useState([]);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target?.value ?? e }));
  const toggleService = (s) => setServices((list) => list.includes(s) ? list.filter((x) => x !== s) : [...list, s]);

  if (!open) return null;
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 50, display: 'flex', justifyContent: 'flex-end' }}>
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'oklch(0 0 0 / 0.45)', animation: 'locFade 150ms ease' }} />
      <div style={{ position: 'relative', width: 520, maxWidth: '94vw', height: '100%', background: 'var(--bg-surface)',
        borderLeft: '1px solid var(--border)', boxShadow: 'var(--shadow-lg)', display: 'flex', flexDirection: 'column', animation: 'locSlide 200ms cubic-bezier(0.32,0.72,0,1)' }}>
        {/* header */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', padding: '20px 24px', borderBottom: '1px solid var(--border)' }}>
          <div>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 600, color: 'var(--fg)', margin: 0, letterSpacing: '-0.01em' }}>Add Location</h2>
            <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--fg-secondary)' }}>Create a new clinic branch or satellite office</p>
          </div>
          <button onClick={onClose} style={{ width: 30, height: 30, borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg-surface)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--fg-secondary)', flexShrink: 0 }}>
            <Icon name="x" size={15} />
          </button>
        </div>
        {/* body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '22px 24px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px 14px' }}>
            <SectionLabel icon="info">General</SectionLabel>
            <Field label="Branch name" required><TextInput value={form.name || ''} onChange={set('name')} placeholder="e.g. Mississauga Clinic" /></Field>
            <Field label="Branch code" required hint="Short unique identifier" span={1}><TextInput value={form.code || ''} onChange={set('code')} placeholder="MSS" /></Field>
            <Field label="Branch type" span={1}><Select value={form.type} onChange={set('type')} options={LOC_TYPE_OPTIONS} /></Field>
            <Field label="Status" span={2}>
              <Segmented value={form.status} onChange={(v) => setForm((f) => ({ ...f, status: v }))}
              options={[{ id: 'active', label: 'Active' }, { id: 'inactive', label: 'Inactive' }]} />
            </Field>

            <SectionLabel icon="phone">Contact</SectionLabel>
            <Field label="Phone" required span={1}><TextInput value={form.phone || ''} onChange={set('phone')} placeholder="+1 416 555 0100" /></Field>
            <Field label="Email" span={1}><TextInput value={form.email || ''} onChange={set('email')} placeholder="branch@vitalhis.com" /></Field>
            <Field label="Branch manager"><Select value={form.manager || ''} onChange={set('manager')} options={STAFF.map((s) => s.name)} placeholder="Select a staff member" /></Field>

            <SectionLabel icon="map-pin">Address</SectionLabel>
            <Field label="Street address" required><TextInput value={form.street || ''} onChange={set('street')} placeholder="120 King Street W, Suite 400" /></Field>
            <Field label="City" required span={1}><TextInput value={form.city || ''} onChange={set('city')} placeholder="Toronto" /></Field>
            <Field label="State / Province" span={1}><TextInput value={form.region || ''} onChange={set('region')} placeholder="ON" /></Field>
            <Field label="Postal code" span={1}><TextInput value={form.postal || ''} onChange={set('postal')} placeholder="M5H 1A9" /></Field>
            <Field label="Country" span={1}><Select value={form.country} onChange={set('country')} options={COUNTRY_OPTIONS} /></Field>

            <SectionLabel icon="clock">Operations</SectionLabel>
            <Field label="Timezone" span={1}><Select value={form.timezone} onChange={set('timezone')} options={TZ_OPTIONS} /></Field>
            <Field label="Consultation rooms" span={1}><TextInput type="number" min="0" value={form.rooms || ''} onChange={set('rooms')} placeholder="4" /></Field>
            <Field label="Operating hours" hint="Days and opening times for this branch"><TextInput value={form.hours || ''} onChange={set('hours')} placeholder="Mon–Fri · 8:00–18:00" /></Field>
            <Field label="Services offered">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
                {SERVICE_OPTIONS.map((s) => {
                  const on = services.includes(s);
                  return (
                    <button key={s} onClick={() => toggleService(s)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 11px', borderRadius: 9999, cursor: 'pointer',
                      fontFamily: 'var(--font-ui)', fontSize: 12.5, fontWeight: 500, transition: 'background 150ms',
                      border: `1px solid ${on ? 'var(--primary)' : 'var(--input)'}`,
                      background: on ? 'var(--primary-subtle)' : 'var(--bg-surface)',
                      color: on ? 'var(--primary)' : 'var(--fg-secondary)' }}>
                      {on && <Icon name="check" size={12} />}{s}
                    </button>);

                })}
              </div>
            </Field>
          </div>
        </div>
        {/* footer */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, padding: '16px 24px', borderTop: '1px solid var(--border)', background: 'var(--bg-surface)' }}>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon="check" onClick={onClose}>Create Location</Button>
        </div>
      </div>
    </div>);

};

// ---- location card ---------------------------------------------------------
const LocationCard = ({ loc }) =>
<div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
    <div style={{ padding: '18px 20px 16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 14 }}>
        <div style={{ display: 'flex', gap: 12, minWidth: 0 }}>
          <div style={{ width: 42, height: 42, borderRadius: 'var(--radius-lg)', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Icon name="map-pin" size={18} color="var(--primary)" />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{loc.name}</span>
              <span style={{ fontSize: 10.5, fontWeight: 600, fontFamily: 'var(--font-mono)', color: 'var(--fg-secondary)', background: 'var(--muted)', padding: '2px 6px', borderRadius: 4, flexShrink: 0 }}>{loc.code}</span>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)', marginTop: 3 }}>{loc.type}</div>
          </div>
        </div>
        <Badge status={loc.status === 'active' ? 'active' : 'draft'} label={loc.status === 'active' ? 'Active' : 'Inactive'} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        {[
      { icon: 'map-pin', text: `${loc.street}, ${loc.city}, ${loc.region} ${loc.postal}` },
      { icon: 'phone', text: loc.phone },
      { icon: 'clock', text: loc.hours },
      { icon: 'user', text: loc.manager }].
      map((row, i) =>
      <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 12.5, color: 'var(--fg-secondary)' }}>
            <Icon name={row.icon} size={13} color="var(--fg-tertiary)" style={{ flexShrink: 0 }} />
            <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.text}</span>
          </div>
      )}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 14 }}>
        {loc.services.map((s) =>
      <span key={s} style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--fg-secondary)', background: 'var(--muted)', padding: '3px 9px', borderRadius: 9999 }}>{s}</span>
      )}
      </div>
    </div>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 20px', borderTop: '1px solid var(--border)', background: 'var(--bg-subtle)', marginTop: 'auto' }}>
      <div style={{ display: 'flex', gap: 18 }}>
        {[{ n: loc.rooms, l: 'rooms' }, { n: loc.staff, l: 'staff' }].map((m, i) =>
      <div key={i} style={{ fontSize: 12, color: 'var(--fg-secondary)' }}>
            <span style={{ fontWeight: 700, color: 'var(--fg)', fontSize: 15, letterSpacing: '-0.01em' }}>{m.n}</span>
            <span style={{ marginLeft: 4 }}>{m.l}</span>
          </div>
      )}
      </div>
      <button style={{ fontSize: 12, color: 'var(--primary)', background: 'transparent', border: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 500 }}>Manage →</button>
    </div>
  </div>;


// ---- screen ----------------------------------------------------------------
const LocationsScreen = () => {
  const [drawer, setDrawer] = React.useState(false);
  const totalRooms = LOCATIONS.reduce((a, l) => a + l.rooms, 0);
  const totalStaff = LOCATIONS.reduce((a, l) => a + l.staff, 0);
  const activeCount = LOCATIONS.filter((l) => l.status === 'active').length;

  return (
    <div style={{ padding: '28px 28px 40px' }}>
      <style>{`
        @keyframes locFade { from { opacity:0 } to { opacity:1 } }
        @keyframes locSlide { from { transform:translateX(24px); opacity:0.6 } to { transform:translateX(0); opacity:1 } }
      `}</style>
      <PageHeader title="Locations" subtitle="Manage your clinic branches and satellite offices">
        <Button variant="secondary" icon="download" size="sm">Export</Button>
        <Button variant="primary" icon="plus" size="sm" onClick={() => setDrawer(true)}>Add Location</Button>
      </PageHeader>

      <div style={{ display: 'flex', gap: 14, marginBottom: 22 }}>
        <StatCard icon="map-pin" value={LOCATIONS.length} label="Total locations" />
        <StatCard icon="check-circle" value={activeCount} label="Active branches" />
        <StatCard icon="grid" value={totalRooms} label="Consultation rooms" />
        <StatCard icon="users" value={totalStaff} label="Staff across branches" />
      </div>

      <div style={{ display: 'flex', gap: 10, marginBottom: 18, alignItems: 'center' }}>
        <SearchBar placeholder="Search locations…" style={{ width: 240, flex: 'none' }} />
        <FilterBtn>All types</FilterBtn>
        <FilterBtn icon="check-circle">Status</FilterBtn>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 16 }}>
        {LOCATIONS.map((loc) => <LocationCard key={loc.id} loc={loc} />)}
      </div>

      <AddLocationDrawer open={drawer} onClose={() => setDrawer(false)} />
    </div>);

};

Object.assign(window, { LocationsScreen });