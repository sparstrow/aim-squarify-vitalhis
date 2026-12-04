// pages/Services.jsx — Services catalog with full CRUD (Catalog · Categories · Packages)
// Globals: SERVICES, SERVICE_CATEGORIES, SERVICE_PACKAGES, STAFF_MEMBERS, APPT_C (data.jsx)
//   PageHeader, Button, Tabs, SearchBar, FilterBtn, Badge, Icon, StatCard (shared.jsx)
//   Field, TextInput, NumberInput, Select, MultiSelect, SectionLabel, Segmented, Chip, IconBtn, uid, deepClone (LocationKit.jsx)

// ── persistent store ──────────────────────────────────────────────────────────
const SVC_KEY = 'vitalhis_services_v2';
const svcStore = {
  load() {
    try {
      const raw = localStorage.getItem(SVC_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return {
      services: deepClone(window.SERVICES || []),
      categories: deepClone(window.SERVICE_CATEGORIES || []),
      packages: deepClone(window.SERVICE_PACKAGES || []),
    };
  },
  save(d) { try { localStorage.setItem(SVC_KEY, JSON.stringify(d)); } catch (e) {} },
  reset() { try { localStorage.removeItem(SVC_KEY); } catch (e) {} return svcStore.load(); },
};

const SVC_TYPES = [
  { value:'consultation', label:'Consultation' },
  { value:'treatment',    label:'Treatment' },
  { value:'followup',     label:'Follow-up' },
  { value:'assessment',   label:'Assessment' },
  { value:'group',        label:'Group' },
];
const SVC_TYPE_LABEL = Object.fromEntries(SVC_TYPES.map(t => [t.value, t.label]));
const fmtPrice = (n) => '$' + Number(n || 0).toFixed(2);
const fmtDur = (m) => m >= 60 ? `${Math.floor(m/60)}h${m%60 ? ' ' + (m%60) + 'm' : ''}` : `${m} min`;

// ── shared form shell: right-side slide-in drawer ────────────────────────────────
// Docks to the right on desktop, goes full-screen on mobile (min(480px, 100vw)).
// Used for every create / edit form so the pattern matches the Appointment drawer.
const SvcModal = ({ title, subtitle, width = 480, onClose, footer, children }) => {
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
        animation: closing ? 'svcFade 200ms ease reverse forwards' : 'svcFade 200ms ease' }} />
      <div style={{ position:'absolute', top:0, right:0, bottom:0, width:`min(${width}px, 100vw)`, display:'flex', flexDirection:'column',
        background:'var(--bg-surface)', borderLeft:'1px solid var(--border)', boxShadow:'var(--shadow-xl)', overflow:'hidden',
        animation: closing ? 'svcSlideOut 220ms cubic-bezier(.4,0,.7,.3) forwards' : 'svcSlideIn 320ms cubic-bezier(.16,.84,.36,1)' }}>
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

// ── small centered dialog — confirmations only (correct at every screen size) ────
const SvcDialog = ({ title, onClose, footer, children }) => (
  <div style={{ position:'fixed', inset:0, zIndex:210, display:'flex', alignItems:'center', justifyContent:'center', padding:24 }} role="dialog" aria-label={title}>
    <div onClick={onClose} style={{ position:'absolute', inset:0, background:'rgba(15,23,42,.42)', backdropFilter:'blur(2px)', animation:'svcFade 150ms ease' }} />
    <div style={{ position:'relative', width:420, maxWidth:'94vw', background:'var(--bg-surface)', borderRadius:'var(--radius-2xl)', boxShadow:'var(--shadow-xl)', overflow:'hidden', animation:'svcPop 180ms cubic-bezier(0.32,0.72,0,1)' }}>
      <div style={{ padding:'18px 22px', borderBottom:'1px solid var(--border)' }}>
        <h2 style={{ fontFamily:'var(--font-display)', fontSize:16, fontWeight:600, color:'var(--fg)', margin:0 }}>{title}</h2>
      </div>
      <div style={{ padding:'20px 22px' }}>{children}</div>
      <div style={{ display:'flex', justifyContent:'flex-end', gap:10, padding:'14px 22px', borderTop:'1px solid var(--border)' }}>{footer}</div>
    </div>
  </div>
);

// ── Service create / edit form ─────────────────────────────────────────────────
const ServiceModal = ({ editing, categories, onClose, onSave }) => {
  const cfg = useTerms();
  const [f, setF] = React.useState(() => editing ? deepClone(editing) : {
    name:'', code:'', category: categories[0]?.id || '', type:'consultation',
    duration:30, price:0, taxable:true, status:'active', providers:[], description:'',
    allowLineDiscount:true, allowInvoiceDiscount:true,
  });
  const set = (k) => (e) => setF(s => ({ ...s, [k]: e.target?.value ?? e }));
  const staff = ((window.stfStore ? window.stfStore.load().staff : window.STAFF_MEMBERS) || []).filter(m => (m.roleIds || []).includes('rl-pract'));
  const valid = f.name.trim() && f.category;
  // Price on an existing service is read-only here; the pencil opens PriceScheduleForm
  // (same dialog as Pricing › Price list drawer) so changes stay dated + audited.
  const [priceDlg, setPriceDlg] = React.useState(false);
  const savePlain = () => onSave({ ...f, id: f.id || uid('sv'), price: Number(f.price), duration: Number(f.duration) });
  const schedulePrice = (chg) => {
    setPriceDlg(false);
    const base = { ...f, id: f.id, duration: Number(f.duration), price: Number(editing.price), priceHistory: editing.priceHistory };
    const next = applyPriceChange(base, chg);
    next.__priceAudit = { old: Number(editing.price), new: Number(chg.price), from: chg.from || window.BK_TODAY, applyTo: chg.applyTo, reason: chg.reason };
    setF(s => ({ ...s, price: next.price, priceHistory: next.priceHistory, allowLineDiscount: next.allowLineDiscount, allowInvoiceDiscount: next.allowInvoiceDiscount, __priceAudit: next.__priceAudit }));
  };
  const schEntries = editing ? scheduledPriceEntries({ ...f, priceHistory: f.priceHistory || editing.priceHistory }) : [];
  return (
    <SvcModal title={editing ? `Edit ${term('service', 'singular', cfg).toLowerCase()}` : `New ${term('service', 'singular', cfg).toLowerCase()}`} subtitle={editing ? f.name : `Add a bookable ${term('service', 'singular', cfg).toLowerCase()} to the catalog`}
      width={540} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!valid} onClick={savePlain}>{editing ? 'Save changes' : `Create ${term('service', 'singular', cfg).toLowerCase()}`}</Button>
      </>}>
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'14px 12px' }}>
        <Field label={`${term('service', 'singular', cfg)} name`} required span={2}><TextInput value={f.name} onChange={set('name')} placeholder="ABA Therapy" /></Field>
        <Field label={`${term('service', 'singular', cfg)} code`} span={1}><TextInput value={f.code} onChange={set('code')} placeholder="PHYS-01" /></Field>
        <Field label="Category" required span={1}>
          <Select value={f.category} onChange={set('category')} options={categories.map(c => ({ value:c.id, label:c.name }))} />
        </Field>
        <Field label="Appointment type" span={1}><Select value={f.type} onChange={set('type')} options={SVC_TYPES} /></Field>
        <Field label="Duration (min)" span={1}><NumberInput value={f.duration} onChange={set('duration')} min={5} step={5} /></Field>
        <Field label="Price" span={1} hint={schEntries.length ? `${money(schEntries[0].price)} scheduled from ${fmtISO(schEntries[0].from)}` : undefined}>
          {editing ? (
            <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:8, height:36, padding:'0 4px 0 12px', borderRadius:'var(--radius-md)', border:'1px solid var(--border)', background:'var(--muted)' }}>
              <span style={{ fontSize:13.5, fontWeight:600, color:'var(--fg)' }}>{fmtPrice(f.price)}</span>
              <button type="button" title="Change price…" onClick={() => setPriceDlg(true)}
                style={{ display:'inline-flex', alignItems:'center', justifyContent:'center', width:28, height:28, borderRadius:'var(--radius-sm)', border:'none', background:'transparent', cursor:'pointer', color:'var(--fg-tertiary)', transition:'background var(--dur-instant) var(--ease-standard), color var(--dur-instant) var(--ease-standard)' }}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--accent)'; e.currentTarget.style.color = 'var(--primary)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--fg-tertiary)'; }}>
                <Icon name="edit-2" size={13} />
              </button>
            </div>
          ) : <TextInput value={f.price} onChange={set('price')} placeholder="120" />}
        </Field>
        <Field label="Status" span={1}>
          <Segmented value={f.status} onChange={(v) => setF(s => ({ ...s, status:v }))} options={[{ id:'active', label:'Active' }, { id:'inactive', label:'Inactive' }]} />
        </Field>
        <SectionLabel icon="users">{term('provider', 'plural', cfg)}</SectionLabel>
        <div style={{ gridColumn:'span 2' }}>
          <MultiSelect values={f.providers} onChange={(v) => setF(s => ({ ...s, providers: v }))}
            anyLabel={`No ${term('provider', 'plural', cfg).toLowerCase()} assigned`}
            noun={term('provider', 'plural', cfg).toLowerCase()}
            placeholder={`Select ${term('provider', 'plural', cfg).toLowerCase()}…`}
            options={staff.map(s => ({ value: s.name, label: s.name }))} />
        </div>
        <Field label="Description" span={2}>
          <textarea value={f.description} onChange={set('description')} rows={3} placeholder="Brief description of the service…"
            style={{ ...FIELD_INPUT, resize:'vertical', lineHeight:1.5 }} />
        </Field>
        <label style={{ gridColumn:'span 2', display:'flex', alignItems:'center', gap:9, fontSize:13, color:'var(--fg)', cursor:'pointer' }}>
          <input type="checkbox" checked={f.taxable} onChange={(e) => setF(s => ({ ...s, taxable:e.target.checked }))} style={{ accentColor:'var(--primary)', width:15, height:15 }} />
          Taxable {term('service', 'singular', cfg).toLowerCase()}
        </label>
        <SectionLabel icon="tag">Discount permissions</SectionLabel>
        <label style={{ gridColumn:'span 2', display:'flex', alignItems:'center', gap:9, fontSize:13, color:'var(--fg)', cursor:'pointer' }}>
          <input type="checkbox" checked={f.allowLineDiscount !== false} onChange={(e) => setF(s => ({ ...s, allowLineDiscount:e.target.checked }))} style={{ accentColor:'var(--primary)', width:15, height:15 }} />
          Allow line discounts on this {term('service', 'singular', cfg).toLowerCase()}
        </label>
        <label style={{ gridColumn:'span 2', display:'flex', alignItems:'center', gap:9, fontSize:13, color:'var(--fg)', cursor:'pointer' }}>
          <input type="checkbox" checked={f.allowInvoiceDiscount !== false} onChange={(e) => setF(s => ({ ...s, allowInvoiceDiscount:e.target.checked }))} style={{ accentColor:'var(--primary)', width:15, height:15 }} />
          Allow invoice discounts when this {term('service', 'singular', cfg).toLowerCase()} is billed
        </label>
      </div>
      {priceDlg && <PriceScheduleForm service={{ ...editing, price: Number(f.price), priceHistory: f.priceHistory || editing.priceHistory }} onClose={() => setPriceDlg(false)} onSave={schedulePrice} />}
    </SvcModal>
  );
};

// ── Category create / edit form ────────────────────────────────────────────────
const CATEGORY_COLORS = ['var(--appt-consultation)','var(--appt-treatment)','var(--appt-followup)','var(--appt-assessment)','var(--appt-group)'];
const CategoryModal = ({ editing, onClose, onSave }) => {
  const [f, setF] = React.useState(() => editing ? deepClone(editing) : { name:'', color:CATEGORY_COLORS[0], desc:'' });
  const set = (k) => (e) => setF(s => ({ ...s, [k]: e.target?.value ?? e }));
  return (
    <SvcModal title={editing ? 'Edit category' : 'New category'} subtitle={editing ? f.name : 'Group services into a catalog category'}
      width={440} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!f.name.trim()} onClick={() => onSave({ ...f, id: f.id || uid('cat') })}>{editing ? 'Save changes' : 'Create category'}</Button>
      </>}>
      <div style={{ display:'grid', gridTemplateColumns:'1fr', gap:14 }}>
        <Field label="Category name" required span={1}><TextInput value={f.name} onChange={set('name')} placeholder="Therapy & Treatment" /></Field>
        <Field label="Description" span={1}><TextInput value={f.desc} onChange={set('desc')} placeholder="Hands-on therapeutic sessions" /></Field>
        <Field label="Colour" span={1}>
          <div style={{ display:'flex', gap:9 }}>
            {CATEGORY_COLORS.map(c => (
              <button key={c} onClick={() => setF(s => ({ ...s, color:c }))} title="colour"
                style={{ width:30, height:30, borderRadius:'50%', background:c, cursor:'pointer',
                  border: f.color === c ? '2px solid var(--fg)' : '2px solid transparent', outline:'1px solid var(--border)' }} />
            ))}
          </div>
        </Field>
      </div>
    </SvcModal>
  );
};

// ── Package create / edit form ─────────────────────────────────────────────────
const PackageModal = ({ editing, services, onClose, onSave }) => {
  const [f, setF] = React.useState(() => editing ? deepClone(editing) : { name:'', services:[], sessions:1, price:0, status:'active', description:'' });
  const set = (k) => (e) => setF(s => ({ ...s, [k]: e.target?.value ?? e }));
  const toggleSvc = (id) => setF(s => ({ ...s, services: s.services.includes(id) ? s.services.filter(x => x !== id) : [...s.services, id] }));
  const valid = f.name.trim() && f.services.length;
  return (
    <SvcModal title={editing ? 'Edit package' : 'New package'} subtitle={editing ? f.name : 'Bundle services at a combined rate'}
      width={500} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!valid} onClick={() => onSave({ ...f, id: f.id || uid('pk'), price:Number(f.price), sessions:Number(f.sessions) })}>{editing ? 'Save changes' : 'Create package'}</Button>
      </>}>
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'14px 12px' }}>
        <Field label="Package name" required span={2}><TextInput value={f.name} onChange={set('name')} placeholder="New Patient Starter" /></Field>
        <Field label="Sessions" span={1}><NumberInput value={f.sessions} onChange={set('sessions')} min={1} /></Field>
        <Field label="Bundle price" span={1}><TextInput value={f.price} onChange={set('price')} placeholder="200" /></Field>
        <Field label="Status" span={2}>
          <Segmented value={f.status} onChange={(v) => setF(s => ({ ...s, status:v }))} options={[{ id:'active', label:'Active' }, { id:'inactive', label:'Inactive' }]} />
        </Field>
        <SectionLabel icon="layers">Included services</SectionLabel>
        <div style={{ gridColumn:'span 2', display:'flex', flexWrap:'wrap', gap:7 }}>
          {services.map(s => <Chip key={s.id} active={f.services.includes(s.id)} onClick={() => toggleSvc(s.id)}>{s.name}</Chip>)}
        </div>
        <Field label="Description" span={2}>
          <textarea value={f.description} onChange={set('description')} rows={2} placeholder="What this package covers…"
            style={{ ...FIELD_INPUT, resize:'vertical', lineHeight:1.5 }} />
        </Field>
      </div>
    </SvcModal>
  );
};

// ── delete confirmation ─────────────────────────────────────────────────────────
const ConfirmDelete = ({ label, name, onClose, onConfirm }) => (
  <SvcDialog title={`Delete ${label}?`} onClose={onClose}
    footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button variant="danger" icon="trash-2" onClick={onConfirm}>Delete</Button>
    </>}>
    <p style={{ margin:0, fontSize:13.5, color:'var(--fg-secondary)', lineHeight:1.55 }}>
      <strong style={{ color:'var(--fg)' }}>{name}</strong> will be permanently removed. This action cannot be undone.
    </p>
  </SvcDialog>
);

// ── row action buttons ──────────────────────────────────────────────────────────
const RowActions = ({ onEdit, onDelete }) => (
  <div style={{ display:'flex', gap:6 }}>
    <IconBtn icon="edit-2" size={28} title="Edit" onClick={onEdit} />
    <IconBtn icon="trash-2" size={28} title="Delete" danger onClick={onDelete} />
  </div>
);

// ── Catalog view (the Services root) ────────────────────────────────────────────
const CatalogView = ({ data, catName, onAdd, onEdit, onDelete }) => {
  const cfg = useTerms();
  const [tab, setTab] = React.useState('all');
  const [q, setQ] = React.useState('');
  const services = data.services;
  const tabs = [
    { id:'all', label:'All', count: services.length },
    ...data.categories.map(c => ({ id:c.id, label:c.name, count: services.filter(s => s.category === c.id).length })),
  ];
  const filtered = services.filter(s =>
    (tab === 'all' || s.category === tab) &&
    (s.name.toLowerCase().includes(q.toLowerCase()) || (s.code || '').toLowerCase().includes(q.toLowerCase()) || (s.displayNo || '').toLowerCase().includes(q.toLowerCase()))
  );
  const active = services.filter(s => s.status === 'active').length;
  const avg = services.length ? Math.round(services.reduce((a, s) => a + s.price, 0) / services.length) : 0;
  const cols = '1fr 130px 150px 100px 90px 150px 96px 76px';
  const [sort, onSort] = useSort();
  const sorted = sort ? applySort(filtered, sort, {
    name: (s) => s.name || '',
    no: (s) => s.displayNo || '',
    category: (s) => catName(s.category) || '',
    duration: (s) => s.duration || 0,
    price: (s) => s.price || 0,
    providers: (s) => (s.providers || []).length,
    status: (s) => s.status || '',
  }) : filtered;

  return (
    <div>
      <div style={{ display:'flex', gap:14, marginBottom:22 }}>
        <StatCard icon="briefcase"    value={services.length} label={`Total ${term('service', 'plural', cfg).toLowerCase()}`} />
        <StatCard icon="check-circle" value={active}          label="Active" />
        <StatCard icon="folder"       value={data.categories.length} label="Categories" />
        <StatCard icon="dollar-sign"  value={fmtPrice(avg)}   label="Average price" />
      </div>

      <div style={{ display:'flex', gap:10, marginBottom:16, alignItems:'center', flexWrap:'wrap' }}>
        <Tabs items={tabs} active={tab} onChange={setTab} />
        <div style={{ flex:1 }} />
        <div style={{ display:'flex', alignItems:'center', gap:7, background:'var(--bg-surface)', border:'1px solid var(--input)', borderRadius:'var(--radius-md)', padding:'7px 11px', width:240 }}>
          <Icon name="search" size={14} color="var(--fg-tertiary)" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${term('service', 'plural', cfg).toLowerCase()}…`} style={{ border:'none', outline:'none', fontFamily:'var(--font-ui)', fontSize:13, color:'var(--fg)', background:'transparent', flex:1 }} />
        </div>
      </div>

      <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
        <div style={{ display:'grid', gridTemplateColumns:cols, gap:'0 12px', padding:'0 16px', height:38, alignItems:'center', borderBottom:'1px solid var(--border)' }}>
          <SortTH label={term('service', 'singular', cfg)} sortKey="name" sort={sort} onSort={onSort} />
          <SortTH label={`${term('service', 'singular', cfg)} No.`} sortKey="no" sort={sort} onSort={onSort} />
          <SortTH label="Category" sortKey="category" sort={sort} onSort={onSort} />
          <SortTH label="Duration" sortKey="duration" sort={sort} onSort={onSort} />
          <SortTH label="Price" sortKey="price" sort={sort} onSort={onSort} end />
          <SortTH label={term('provider', 'plural', cfg)} sortKey="providers" sort={sort} onSort={onSort} />
          <SortTH label="Status" sortKey="status" sort={sort} onSort={onSort} />
          <div />
        </div>
        {filtered.length === 0 && (
          <div style={{ padding:'48px 16px', textAlign:'center', color:'var(--fg-tertiary)', fontSize:13 }}>No {term('service', 'plural', cfg).toLowerCase()} match your search.</div>
        )}
        {sorted.map((s, i) => (
          <div key={s.id} style={{ display:'grid', gridTemplateColumns:cols, gap:'0 12px', padding:'0 16px', minHeight:56, alignItems:'center', borderBottom: i < filtered.length - 1 ? '1px solid var(--border)' : 'none' }}>
            <div style={{ display:'flex', alignItems:'center', gap:10, minWidth:0 }}>
              <span style={{ width:8, height:8, borderRadius:'50%', background:`var(--appt-${s.type})`, flexShrink:0 }} />
              <div style={{ minWidth:0 }}>
                <div style={{ fontSize:13.5, fontWeight:500, color:'var(--fg)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{s.name}</div>
                <div style={{ fontSize:11.5, color:'var(--fg-tertiary)', fontFamily:'var(--font-mono, monospace)' }}>{s.code}</div>
              </div>
            </div>
            <div style={{ fontSize:12, color:'var(--fg-secondary)', fontFamily:'var(--font-mono, monospace)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{s.displayNo || '—'}</div>
            <div style={{ fontSize:12.5, color:'var(--fg-secondary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{catName(s.category)}</div>
            <div style={{ fontSize:12.5, color:'var(--fg-secondary)' }}>{fmtDur(s.duration)}</div>
            <div style={{ fontSize:13, fontWeight:600, color:'var(--fg)', textAlign:'right' }}>{fmtPrice(s.price)}</div>
            <div style={{ fontSize:12.5, color:'var(--fg-secondary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
              {s.providers.length ? `${s.providers.length} ${term('provider', s.providers.length > 1 ? 'plural' : 'singular', cfg).toLowerCase()}` : '—'}
            </div>
            <div><Badge status={s.status === 'active' ? 'active' : 'draft'} label={s.status === 'active' ? 'Active' : 'Inactive'} /></div>
            <RowActions onEdit={() => onEdit(s)} onDelete={() => onDelete(s)} />
          </div>
        ))}
      </div>
      <div style={{ marginTop:14, fontSize:12, color:'var(--fg-tertiary)' }}>{filtered.length} of {services.length} {term('service', 'plural', cfg).toLowerCase()}</div>
    </div>
  );
};

// ── Categories view ─────────────────────────────────────────────────────────────
const CategoriesView = ({ data, onAdd, onEdit, onDelete }) => {
  const cfg = useTerms();
  const count = (id) => data.services.filter(s => s.category === id).length;
  return (
    <div>
      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(280px, 1fr))', gap:16 }}>
        {data.categories.map(c => (
          <div key={c.id} style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', padding:'18px 18px 16px', display:'flex', flexDirection:'column', gap:12 }}>
            <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', gap:10 }}>
              <div style={{ display:'flex', alignItems:'center', gap:11, minWidth:0 }}>
                <span style={{ width:38, height:38, borderRadius:'var(--radius-md)', background:`color-mix(in srgb, ${c.color} 16%, transparent)`, flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center' }}>
                  <Icon name="folder" size={17} color={c.color} />
                </span>
                <div style={{ minWidth:0 }}>
                  <div style={{ fontSize:14.5, fontWeight:600, color:'var(--fg)', lineHeight:1.3 }}>{c.name}</div>
                  <div style={{ fontSize:12, color:'var(--fg-tertiary)', marginTop:2 }}>{count(c.id)} {term('service', count(c.id) !== 1 ? 'plural' : 'singular', cfg).toLowerCase()}</div>
                </div>
              </div>
              <RowActions onEdit={() => onEdit(c)} onDelete={() => onDelete(c)} />
            </div>
            <p style={{ margin:0, fontSize:12.5, color:'var(--fg-secondary)', lineHeight:1.5 }}>{c.desc}</p>
          </div>
        ))}
      </div>
    </div>
  );
};

// ── Packages view ───────────────────────────────────────────────────────────────
const PackagesView = ({ data, svcName, onAdd, onEdit, onDelete }) => {
  const cfg = useTerms();
  return (
  <div>
    <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(320px, 1fr))', gap:16 }}>
      {data.packages.map(p => (
        <div key={p.id} style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', padding:'18px', display:'flex', flexDirection:'column', gap:14 }}>
          <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', gap:10 }}>
            <div style={{ minWidth:0 }}>
              <div style={{ display:'flex', alignItems:'center', gap:9, marginBottom:4 }}>
                <Icon name="package" size={17} color="var(--primary)" />
                <span style={{ fontSize:14.5, fontWeight:600, color:'var(--fg)', lineHeight:1.3 }}>{p.name}</span>
                <span style={{ fontSize:11, color:'var(--fg-tertiary)', fontFamily:'var(--font-mono, monospace)' }}>{p.displayNo}</span>
              </div>
              <Badge status={p.status === 'active' ? 'active' : 'draft'} label={p.status === 'active' ? 'Active' : 'Inactive'} />
            </div>
            <RowActions onEdit={() => onEdit(p)} onDelete={() => onDelete(p)} />
          </div>
          <p style={{ margin:0, fontSize:12.5, color:'var(--fg-secondary)', lineHeight:1.5 }}>{p.description}</p>
          <div style={{ display:'flex', flexWrap:'wrap', gap:6 }}>
            {p.services.map(id => (
              <span key={id} style={{ fontSize:11.5, fontWeight:500, padding:'3px 9px', borderRadius:9999, background:'var(--muted)', color:'var(--fg-secondary)' }}>{svcName(id)}</span>
            ))}
          </div>
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', paddingTop:12, borderTop:'1px solid var(--border)' }}>
            <span style={{ fontSize:12.5, color:'var(--fg-tertiary)' }}>{p.sessions} session{p.sessions !== 1 ? 's' : ''}</span>
            <span style={{ fontSize:18, fontWeight:700, color:'var(--fg)', letterSpacing:'-0.01em' }}>{fmtPrice(p.price)}</span>
          </div>
        </div>
      ))}
    </div>
  </div>
  );
};

// ── screen ──────────────────────────────────────────────────────────────────────
const ServicesScreen = ({ route = 'overview', onNavigate }) => {
  const cfg = useTerms();
  const [data, setData] = React.useState(() => svcStore.load());
  const [modal, setModal] = React.useState(null); // { kind, editing }
  const [del, setDel] = React.useState(null);      // { kind, item }

  const persist = (next) => { setData(next); svcStore.save(next); };
  const catName = (id) => (data.categories.find(c => c.id === id) || {}).name || '—';
  const svcName = (id) => (data.services.find(s => s.id === id) || {}).name || '—';

  // upsert into a collection by id
  const upsert = (key, item) => {
    let priceAudit = null;
    if (key === 'services' && item.__priceAudit) { priceAudit = item.__priceAudit; delete item.__priceAudit; }
    const list = data[key];
    const idx = list.findIndex(x => x.id === item.id);
    const isNew = idx < 0;
    const next = idx >= 0 ? list.map(x => x.id === item.id ? item : x) : [...list, item];
    persist({ ...data, [key]: next });
    setModal(null);
    if (window.logAudit) {
      const label = { services:'service', categories:'category', packages:'package' }[key];
      const page = key === 'services' ? 'Services › Catalog' : key === 'categories' ? 'Services › Categories' : 'Services › Packages';
      window.logAudit({ action: isNew ? 'created' : 'changed', resourceType: 'Services', resource: item.name, page,
        summary: `${isNew ? 'Created' : 'Updated'} ${label} "${item.name}"` });
      if (priceAudit) window.logAudit({ action: 'changed', resourceType: 'Services', resource: item.name, page: 'Services › Catalog',
        summary: `Price change for "${item.name}": ${money(priceAudit.old)} → ${money(priceAudit.new)} from ${fmtISO(priceAudit.from)} (${priceAudit.applyTo === 'unbilled' ? 'reprices uninvoiced sessions' : 'new bookings only'})${priceAudit.reason ? ' — ' + priceAudit.reason : ''}` });
    }
  };
  const remove = () => {
    if (!del) return;
    const key = del.kind === 'service' ? 'services' : del.kind === 'category' ? 'categories' : 'packages';
    let next = { ...data, [key]: data[key].filter(x => x.id !== del.item.id) };
    // detaching a deleted category from its services keeps the catalog consistent
    if (del.kind === 'category') next.services = next.services.map(s => s.category === del.item.id ? { ...s, category:'' } : s);
    if (del.kind === 'service') next.packages = next.packages.map(p => ({ ...p, services: p.services.filter(id => id !== del.item.id) }));
    persist(next);
    if (window.logAudit) {
      const label = { service:'service', category:'category', package:'package' }[del.kind];
      window.logAudit({ action: 'deleted', resourceType: 'Services', resource: del.item.name, page: 'Services',
        summary: `Deleted ${label} "${del.item.name}"` });
    }
    setDel(null);
  };

  // Route ⇄ tab sync (Appointments pattern): the sidebar submenu jumps to a tab;
  // tab clicks push the matching route so breadcrumb + sidebar stay in sync.
  const ROUTE_TAB = { overview:'catalog', catalog:'catalog', categories:'categories', packages:'packages' };
  const [localTab, setLocalTab] = React.useState('catalog');
  const tab = onNavigate ? (ROUTE_TAB[route] || 'catalog') : localTab;
  const goTab = (t) => onNavigate ? onNavigate(t === 'catalog' ? 'services' : 'services.' + t) : setLocalTab(t);
  const tabs = [
    { id:'catalog',    label:'Catalog',    count: data.services.length },
    { id:'categories', label:'Categories', count: data.categories.length },
    { id:'packages',   label:'Packages',   count: data.packages.length },
  ];
  const HEAD = {
    catalog:    { sub:'Manage your bookable service catalog', actions:<><Button variant="secondary" icon="download" size="sm">Export</Button><Button variant="primary" icon="plus" size="sm" onClick={() => setModal({ kind:'service' })}>Add {term('service', 'singular', cfg)}</Button></> },
    categories: { sub:`Organize ${term('service', 'plural', cfg).toLowerCase()} into catalog groups`, actions:<Button variant="primary" icon="plus" size="sm" onClick={() => setModal({ kind:'category' })}>Add category</Button> },
    packages:   { sub:`Bundle ${term('service', 'plural', cfg).toLowerCase()} into discounted plans`, actions:<Button variant="primary" icon="plus" size="sm" onClick={() => setModal({ kind:'package' })}>Add package</Button> },
  };
  const view = tab === 'categories' ? (
    <CategoriesView data={data} onEdit={(c) => setModal({ kind:'category', editing:c })} onDelete={(c) => setDel({ kind:'category', item:c })} />
  ) : tab === 'packages' ? (
    <PackagesView data={data} svcName={svcName} onEdit={(p) => setModal({ kind:'package', editing:p })} onDelete={(p) => setDel({ kind:'package', item:p })} />
  ) : (
    <CatalogView data={data} catName={catName} onEdit={(s) => setModal({ kind:'service', editing:s })} onDelete={(s) => setDel({ kind:'service', item:s })} />
  );

  return (
    <div style={{ height:'100%', overflowY:'auto' }}>
      <style>{`@keyframes svcFade{from{opacity:0}to{opacity:1}}@keyframes svcPop{from{transform:scale(.97);opacity:.5}to{transform:scale(1);opacity:1}}@keyframes svcSlideIn{from{transform:translateX(100%)}to{transform:translateX(0)}}@keyframes svcSlideOut{from{transform:translateX(0)}to{transform:translateX(100%)}}@media (prefers-reduced-motion: reduce){[style*="svcSlide"],[style*="svcPop"]{animation:none !important}}`}</style>
      <div style={{ padding:'28px 28px 40px' }}>
        <PageHeader title={term('service', 'plural', cfg)} subtitle={HEAD[tab].sub}>{HEAD[tab].actions}</PageHeader>
        <div style={{ marginBottom:20 }}><SectionTabs items={tabs} active={tab} onChange={goTab} /></div>
        {view}
      </div>
      {modal?.kind === 'service'  && <ServiceModal  editing={modal.editing} categories={data.categories} onClose={() => setModal(null)} onSave={(s) => upsert('services', s)} />}
      {modal?.kind === 'category' && <CategoryModal editing={modal.editing} onClose={() => setModal(null)} onSave={(c) => upsert('categories', c)} />}
      {modal?.kind === 'package'  && <PackageModal  editing={modal.editing} services={data.services} onClose={() => setModal(null)} onSave={(p) => upsert('packages', p)} />}
      {del && <ConfirmDelete label={del.kind} name={del.item.name} onClose={() => setDel(null)} onConfirm={remove} />}
    </div>
  );
};

Object.assign(window, { ServicesScreen, svcStore });
