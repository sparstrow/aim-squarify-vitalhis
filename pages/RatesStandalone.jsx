// pages/RatesStandalone.jsx — Business → Rates.  Sub-routes:
//   ''/'overview' → Price list  ·  'cards' → Rate cards  ·  'tax' → Tax rules
// Reads the pricing engine from BillingKit.jsx (resolveRate, taxRateFor, …).
// Globals used: Drawer, Dialog, ConfirmDelete, RowActions, DateField, RangeFields,
//   Panel, EmptyRow, Toggle, EffBadge, effStatus, money, pct, fmtRange, resolveRate,
//   taxRateFor, groupLineFor  (BillingKit) · Field, Select, TextInput, NumberInput,
//   Segmented, Chip, SectionLabel, uid, deepClone (LocationKit) · PageHeader, Button,
//   Tabs, SectionTabs, StatCard, Badge, Icon, useSort, applySort, SortTH (shared).

// ── store ─────────────────────────────────────────────────────────────────────
const RATES_KEY = 'vitalhis_rates_v1';
const LOCP_DEFAULT = () => deepClone(window.LOCATION_PRICING || { mode: 'uniform', tiers: [], overrides: {} });
const ratesStore = {
  load() {
    let d = null;
    try { const raw = localStorage.getItem(RATES_KEY); if (raw) d = JSON.parse(raw); } catch (e) {}
    if (!d) d = { groups: deepClone(window.RATE_GROUPS || []), tax: deepClone(window.TAX_RULES || []) };
    // Migrate pre-location-pricing caches: seed the location layer and retire the
    // old location-assigned "Downtown Premium" card (location pricing is absolute now).
    if (!d.locPricing) { d.locPricing = LOCP_DEFAULT(); d.groups = (d.groups || []).filter(g => g.id !== 'rg-dtc').map(({ locations, ...g }) => g); }
    return d;
  },
  save(d) { try { localStorage.setItem(RATES_KEY, JSON.stringify(d)); } catch (e) {} window.RATE_GROUPS = d.groups; window.TAX_RULES = d.tax; window.LOC_PRICING = d.locPricing; },
};
// Keep the window seeds in sync so the engine (resolveRate/locationPriceFor/taxRateFor) sees edits.
(() => { const d = ratesStore.load(); window.RATE_GROUPS = d.groups; window.TAX_RULES = d.tax; window.LOC_PRICING = d.locPricing; })();

const svcList = () => (window.svcStore ? window.svcStore.load().services : window.SERVICES) || [];
const catList = () => (window.svcStore ? window.svcStore.load().categories : window.SERVICE_CATEGORIES) || [];
const pkgList = () => (window.svcStore ? window.svcStore.load().packages : window.SERVICE_PACKAGES) || [];
const clientList = () => window.CLIENT_RECORDS || [];
const branchList = () => window.LOCATION_TREE || [];
const nameOf = (list, id) => (list.find(x => x.id === id) || {}).name || '—';
const scopeTargetName = (l) => l.scope === 'all' ? 'All services'
  : l.scope === 'category' ? nameOf(catList(), l.targetId)
  : l.scope === 'service' ? nameOf(svcList(), l.targetId)
  : nameOf(pkgList(), l.targetId);
const SCOPE_OPTS = [
  { value: 'all', label: 'All services' },
  { value: 'category', label: 'Category' },
  { value: 'service', label: 'Service' },
  { value: 'package', label: 'Package' },
];

// ════════════════════════════════════════════════════════════════════════════
// PRICE LIST — every service's base price, resolved through a chosen context.
// ════════════════════════════════════════════════════════════════════════════
const PriceListView = ({ groups }) => {
  const bt = useBillingTerms();
  const [mode, setMode] = React.useState('base'); // base | client | location
  const [clientId, setClientId] = React.useState(clientList()[0]?.id || '');
  const [branchId, setBranchId] = React.useState(branchList()[0]?.id || '');
  const [clientBranchId, setClientBranchId] = React.useState('');
  const [q, setQ] = React.useState('');
  const [histSvc, setHistSvc] = React.useState(null);   // service id → PriceHistoryDrawer
  const [, setPBump] = React.useState(0);                // re-read svcStore after drawer edits
  const services = svcList().filter(s => s.status === 'active');
  const ctx = mode === 'client' ? { clientId, branchId: clientBranchId || undefined } : mode === 'location' ? { branchId } : {};
  const filtered = services.filter(s => s.name.toLowerCase().includes(q.toLowerCase()) || (s.code || '').toLowerCase().includes(q.toLowerCase()));
  const cols = '1.4fr 108px 82px 78px 96px 60px 74px 100px 36px';

  return (
    <div>
      {/* View-as control — the same engine a real invoice line uses */}
      <Panel style={{ padding: '14px 16px', marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg-secondary)' }}>Show pricing for</span>
          <Segmented value={mode} onChange={setMode} options={[{ id: 'base', label: bterm('base', 'singular', bt) }, { id: 'client', label: 'A client' }, { id: 'location', label: 'A location' }]} />
          {mode === 'client' && <>
            <div style={{ width: 205 }}><Select value={clientId} onChange={setClientId} options={clientList().map(c => ({ value: c.id, label: c.name }))} /></div>
            <div style={{ width: 215 }}><Select value={clientBranchId} onChange={setClientBranchId} options={[{ value: '', label: 'Any location (base)' }, ...branchList().map(b => ({ value: b.id, label: 'At ' + b.name }))]} /></div>
          </>}
          {mode === 'location' && <div style={{ width: 230 }}><Select value={branchId} onChange={setBranchId} options={branchList().map(b => ({ value: b.id, label: b.name }))} /></div>}
          {mode !== 'base' && (() => {
            const cfg = locPricingCfg();
            const effBranch = mode === 'client' ? clientBranchId : branchId;
            const g = mode === 'client' ? clientGroup(clientId) : null;
            const tier = effBranch ? tierOfBranch(effBranch, cfg) : null;
            return <span style={{ fontSize: 12.5, color: 'var(--fg-tertiary)', display: 'inline-flex', alignItems: 'center', gap: 12 }}>
              {mode === 'client' && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Icon name={g ? 'credit-card' : 'minus-circle'} size={13} color={g ? 'var(--primary)' : 'var(--fg-tertiary)'} />
                {g ? <>{bterm('card', 'singular', bt)}: <strong style={{ color: 'var(--fg)', fontWeight: 600 }}>{g.name}</strong></> : `No ${bterm('card', 'singular', bt).toLowerCase()} — billed at the location price`}
              </span>}
              {effBranch && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Icon name="map-pin" size={13} color="var(--primary)" />
                {cfg.mode !== 'per-location' ? 'Uniform pricing — base everywhere' : tier ? <>Tier: <strong style={{ color: 'var(--fg)', fontWeight: 600 }}>{tier.name}</strong></> : 'No tier — base unless overridden'}
              </span>}
            </span>;
          })()}
          <div style={{ flex: 1 }} />
          <div style={{ width: 220 }}><SearchBar placeholder="Search services…" value={q} onChange={(e) => setQ(e.target.value)} style={{ border: '1px solid var(--input)' }} /></div>
        </div>
      </Panel>

      <Panel>
        <div style={{ display: 'grid', gridTemplateColumns: cols, gap: '0 12px', padding: '0 16px', height: 38, alignItems: 'center', borderBottom: '1px solid var(--border)', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)' }}>
          <div>Service</div><div>Category</div><div style={{ textAlign: 'right' }}>Base</div>
          <div style={{ textAlign: 'right' }}>Adjust</div><div style={{ textAlign: 'right' }}>Effective</div>
          <div style={{ textAlign: 'right' }}>Tax</div><div style={{ textAlign: 'center' }}>Discounts</div><div>Since</div><div />
        </div>
        {filtered.length === 0 && <EmptyRow>No services match your search.</EmptyRow>}
        {filtered.map((s, i) => {
          const r = resolveRate(s, ctx);
          const tax = taxRateFor(s);
          const line = lineDiscountAllowed(s, r.group), inv = invoiceDiscountAllowed(s, r.group);
          const cur = currentPriceEntry(s), sched = scheduledPriceEntries(s);
          return (
            <div key={s.id} style={{ display: 'grid', gridTemplateColumns: cols, gap: '0 12px', padding: '0 16px', minHeight: 54, alignItems: 'center', borderBottom: i < filtered.length - 1 ? '1px solid var(--border)' : 'none' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: `var(--appt-${s.type})`, flexShrink: 0 }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)', fontFamily: 'var(--font-mono, monospace)' }}>{s.code}</div>
                </div>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{nameOf(catList(), s.category)}</div>
              <div style={{ fontSize: 13, color: 'var(--fg-secondary)', textAlign: 'right' }}>
                {money(r.base)}
                {r.loc && r.loc.source !== 'base' && <span title={`${money(r.svcBase)} base → ${r.loc.source === 'tier' ? `${r.loc.tier.name} tier price` : 'location price'}`} style={{ display: 'inline-flex', marginLeft: 4, verticalAlign: '-1px' }}><Icon name="map-pin" size={11} color="var(--primary)" /></span>}
              </div>
              <div style={{ fontSize: 12.5, textAlign: 'right', fontWeight: 600, color: r.adjust < 0 ? 'var(--status-success)' : r.adjust > 0 ? 'var(--status-warning)' : 'var(--fg-tertiary)' }}>{r.adjust ? pct(r.adjust) : '—'}</div>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--fg)', textAlign: 'right' }} title={r.source}>{money(r.price)}</div>
              <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)', textAlign: 'right' }}>{tax ? tax + '%' : '—'}</div>
              <div style={{ display: 'flex', gap: 5, justifyContent: 'center' }}>
                <span title={line ? 'Line discounts allowed' : 'Line discounts blocked'} style={{ display: 'inline-flex' }}><Icon name="tag" size={13} color={line ? 'var(--status-success)' : 'var(--neutral-300)'} /></span>
                <span title={inv ? 'Invoice discounts allowed' : 'Invoice discounts blocked'} style={{ display: 'inline-flex' }}><Icon name="percent" size={13} color={inv ? 'var(--status-success)' : 'var(--neutral-300)'} /></span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--fg-secondary)', display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cur && cur.from ? fmtISO(cur.from) : '—'}</span>
                {sched.length > 0 && <span title={`Scheduled: ${money(sched[0].price)} from ${fmtISO(sched[0].from)}`} style={{ display: 'inline-flex', flexShrink: 0 }}><Icon name="clock" size={12} color="var(--primary)" /></span>}
              </div>
              <div><IconBtn icon="dollar-sign" size={28} title="Price history & changes" onClick={() => setHistSvc(s.id)} /></div>
            </div>
          );
        })}
      </Panel>
      <div style={{ marginTop: 12, fontSize: 12, color: 'var(--fg-tertiary)', display: 'flex', alignItems: 'center', gap: 6 }}>
        <Icon name="info" size={12} /> Effective price = location price × (1 + {bterm('card', 'singular', bt).toLowerCase()} adjustment). Location price = branch override ▸ tier price ▸ {bterm('base', 'singular', bt).toLowerCase()}; a client's {bterm('card', 'singular', bt).toLowerCase()} % applies on top.
      </div>
      {histSvc && <PriceHistoryDrawer serviceId={histSvc} onClose={() => setHistSvc(null)} onSaved={() => setPBump(b => b + 1)} />}
    </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// LOCATION PRICING — Layer 1: the pricing setting (uniform vs per-location) plus
// absolute per-tier / per-branch prices that replace base. Client rate cards
// apply % on top of whatever resolves here — see resolveRate (BillingKit).
const TierForm = ({ editing, tiers, onClose, onSave }) => {
  const [f, setF] = React.useState(() => editing ? deepClone(editing) : { name: '', desc: '', branches: [] });
  const otherTier = (bid) => tiers.find(t => t.id !== (f.id || '') && (t.branches || []).includes(bid));
  return (
    <Drawer title={editing ? 'Edit tier' : 'New location tier'} subtitle="A group of branches that shares one price level" width={460} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!f.name.trim()} onClick={() => onSave({ ...f, id: f.id || uid('lt') })}>{editing ? 'Save changes' : 'Create tier'}</Button>
      </>}>
      <div style={{ display: 'grid', gap: 14 }}>
        <Field label="Tier name" required><TextInput value={f.name} onChange={(e) => setF(s => ({ ...s, name: e.target.value }))} placeholder="Metro" /></Field>
        <Field label="Description"><TextInput value={f.desc} onChange={(e) => setF(s => ({ ...s, desc: e.target.value }))} placeholder="Which branches belong here…" /></Field>
        <Field label="Branches" hint="A branch belongs to one tier — picking it here moves it out of its current tier.">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
            {branchList().map(b => {
              const other = otherTier(b.id);
              const active = (f.branches || []).includes(b.id);
              return <Chip key={b.id} active={active} onClick={() => setF(s => ({ ...s, branches: active ? s.branches.filter(x => x !== b.id) : [...(s.branches || []), b.id] }))}>{b.name}{!active && other ? ` · ${other.name}` : ''}</Chip>;
            })}
          </div>
        </Field>
      </div>
    </Drawer>
  );
};

const LocationPricingView = ({ lp, onChange }) => {
  const bt = useBillingTerms();
  const perLoc = lp.mode === 'per-location';
  const tiers = lp.tiers || [];
  const branches = branchList();
  const [scope, setScope] = React.useState(() => tiers[0] ? 'lt:' + tiers[0].id : branches[0] ? 'br:' + branches[0].id : '');
  const [q, setQ] = React.useState('');
  const [tierModal, setTierModal] = React.useState(null);
  const [delTier, setDelTier] = React.useState(null);
  const services = svcList().filter(s => s.status === 'active').filter(s => s.name.toLowerCase().includes(q.toLowerCase()) || (s.code || '').toLowerCase().includes(q.toLowerCase()));
  const patch = (p, summary) => { onChange({ ...lp, ...p }); if (summary && window.logAudit) window.logAudit({ action: 'changed', resourceType: 'Rates', resource: 'Location pricing', page: 'Rates › Location pricing', summary }); };

  const saveTier = (t) => {
    const isNew = !tiers.some(x => x.id === t.id);
    const cleaned = tiers.map(x => x.id === t.id ? t : { ...x, branches: (x.branches || []).filter(b => !(t.branches || []).includes(b)) });
    patch({ tiers: isNew ? [...cleaned, t] : cleaned }, `${isNew ? 'Created' : 'Updated'} location tier "${t.name}"`);
    setTierModal(null);
    if (!scope) setScope('lt:' + t.id);
  };
  const removeTier = () => {
    const overrides = {};
    Object.entries(lp.overrides || {}).forEach(([sid, ov]) => { const tv = { ...(ov.tiers || {}) }; delete tv[delTier.id]; overrides[sid] = { ...ov, tiers: tv }; });
    patch({ tiers: tiers.filter(t => t.id !== delTier.id), overrides }, `Deleted location tier "${delTier.name}" (its price overrides were removed)`);
    if (scope === 'lt:' + delTier.id) setScope('');
    setDelTier(null);
  };

  const [kind, sid] = scope ? scope.split(':') : ['', ''];
  const scopeTier = kind === 'lt' ? tiers.find(t => t.id === sid) : null;
  const scopeBranch = kind === 'br' ? branches.find(b => b.id === sid) : null;
  const scopeName = scopeTier ? scopeTier.name : scopeBranch ? scopeBranch.name : '';
  const ovFor = (svc) => (lp.overrides || {})[svc.id] || { tiers: {}, branches: {} };
  const valAt = (svc) => kind === 'lt' ? (ovFor(svc).tiers || {})[sid] : kind === 'br' ? (ovFor(svc).branches || {})[sid] : undefined;
  const inheritedOf = (svc) => {
    if (kind === 'br') { const t = tierOfBranch(sid, lp); const tv = t ? (ovFor(svc).tiers || {})[t.id] : null; if (t && tv != null && tv !== '') return { price: Number(tv), label: `${t.name} tier` }; }
    return { price: Number(svc.price) || 0, label: bterm('base', 'singular', bt) };
  };
  const setVal = (svc, v, log) => {
    const ov = deepClone(ovFor(svc));
    const bucket = kind === 'lt' ? 'tiers' : 'branches';
    ov[bucket] = ov[bucket] || {};
    if (v == null) delete ov[bucket][sid]; else ov[bucket][sid] = v;
    patch({ overrides: { ...(lp.overrides || {}), [svc.id]: ov } }, log ? (v == null ? `Reset "${svc.name}" to inherited price at ${scopeName}` : `Overrode "${svc.name}" price at ${scopeName}`) : null);
  };
  const unassigned = branches.filter(b => !tiers.some(t => (t.branches || []).includes(b.id)));

  return (
    <div>
      <Panel style={{ padding: '16px 18px', marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 280 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--fg)', marginBottom: 3 }}>Location-based pricing</div>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--fg-tertiary)', lineHeight: 1.5 }}>“Same at all locations” bills every service at its {bterm('base', 'singular', bt).toLowerCase()} everywhere. “Varies by location” lets tiers and individual branches replace it with their own absolute price — client {bterm('card', 'plural', bt).toLowerCase()} apply % on top of whichever price resolves.</p>
          </div>
          <Segmented value={lp.mode} onChange={(v) => patch({ mode: v }, `Location pricing set to “${v === 'per-location' ? 'varies by location' : 'same at all locations'}”`)} options={[{ id: 'uniform', label: 'Same at all locations' }, { id: 'per-location', label: 'Varies by location' }]} />
        </div>
      </Panel>

      <div style={{ opacity: perLoc ? 1 : 0.45, pointerEvents: perLoc ? 'auto' : 'none', transition: 'opacity var(--dur-base) var(--ease-standard)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 10 }}>
          <div>
            <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--fg)' }}>Location tiers</span>
            <span style={{ fontSize: 12, color: 'var(--fg-tertiary)', marginLeft: 10 }}>Set a price once for a group of branches; an individual branch override still beats its tier.</span>
          </div>
          <Button variant="secondary" size="sm" icon="plus" onClick={() => setTierModal({})}>Add tier</Button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12, marginBottom: 8 }}>
          {tiers.map(t => (
            <Panel key={t.id} style={{ padding: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600, color: 'var(--fg)' }}><Icon name="layers" size={14} color="var(--primary)" />{t.name}</span>
                <RowActions onEdit={() => setTierModal({ editing: t })} onDelete={() => setDelTier(t)} />
              </div>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--fg-tertiary)', minHeight: 16 }}>{t.desc}</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {(t.branches || []).map(bid => <span key={bid} style={{ fontSize: 11.5, padding: '2px 8px', borderRadius: 9999, background: 'var(--accent)', color: 'var(--fg-secondary)' }}>{nameOf(branches, bid)}</span>)}
                {(t.branches || []).length === 0 && <span style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>No branches yet</span>}
              </div>
            </Panel>
          ))}
          {tiers.length === 0 && <Panel style={{ padding: 14, fontSize: 12.5, color: 'var(--fg-tertiary)' }}>No tiers yet — prices can still be overridden per branch below.</Panel>}
        </div>
        {unassigned.length > 0 && <div style={{ fontSize: 12, color: 'var(--fg-tertiary)', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12 }}><Icon name="info" size={12} />Not in any tier (billed at {bterm('base', 'singular', bt).toLowerCase()} unless overridden individually): {unassigned.map(b => b.name).join(', ')}</div>}

        <Panel style={{ padding: '14px 16px', margin: '12px 0' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg-secondary)' }}>Set prices for</span>
            <div style={{ width: 290 }}><Select value={scope} onChange={setScope} options={[...tiers.map(t => ({ value: 'lt:' + t.id, label: 'Tier — ' + t.name })), ...branches.map(b => ({ value: 'br:' + b.id, label: 'Location — ' + b.name }))]} /></div>
            {scopeBranch && (() => { const t = tierOfBranch(sid, lp); return <span style={{ fontSize: 12, color: 'var(--fg-tertiary)' }}>{t ? `Inherits the ${t.name} tier, then ${bterm('base', 'singular', bt).toLowerCase()}` : `No tier — inherits ${bterm('base', 'singular', bt).toLowerCase()}`}</span>; })()}
            <div style={{ flex: 1 }} />
            <div style={{ width: 220 }}><SearchBar placeholder="Search services…" value={q} onChange={(e) => setQ(e.target.value)} style={{ border: '1px solid var(--input)' }} /></div>
          </div>
        </Panel>
        <Panel>
          <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 100px 1fr 1.2fr', gap: '0 12px', padding: '0 16px', height: 38, alignItems: 'center', borderBottom: '1px solid var(--border)', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)' }}>
            <div>Service</div><div style={{ textAlign: 'right' }}>{bterm('base', 'singular', bt)}</div><div style={{ textAlign: 'right' }}>Inherits</div><div style={{ textAlign: 'right' }}>Price here</div>
          </div>
          {(!scope || services.length === 0) && <EmptyRow>{scope ? 'No services match your search.' : 'Pick a tier or location to set prices.'}</EmptyRow>}
          {scope && services.map((s, i) => {
            const raw = valAt(s);
            const overridden = raw != null && raw !== '';
            const inh = inheritedOf(s);
            return (
              <div key={s.id} style={{ display: 'grid', gridTemplateColumns: '1.5fr 100px 1fr 1.2fr', gap: '0 12px', padding: '0 16px', minHeight: 54, alignItems: 'center', borderBottom: i < services.length - 1 ? '1px solid var(--border)' : 'none', background: overridden ? 'var(--primary-subtle)' : 'transparent', transition: 'background var(--dur-fast) var(--ease-standard)' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)', fontFamily: 'var(--font-mono, monospace)' }}>{s.code}</div>
                </div>
                <div style={{ fontSize: 13, color: 'var(--fg-secondary)', textAlign: 'right' }}>{money(Number(s.price) || 0)}</div>
                <div style={{ textAlign: 'right' }}>
                  <span style={{ fontSize: 13, color: 'var(--fg-secondary)' }}>{money(inh.price)}</span>
                  <span style={{ fontSize: 11, color: 'var(--fg-tertiary)', display: 'block' }}>{inh.label}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
                  {overridden ? <>
                    <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '.05em', color: 'var(--primary)' }}>OVERRIDE</span>
                    <div style={{ width: 92 }}><NumberInput value={raw} min={0} step={5} onChange={(e) => setVal(s, e.target.value, false)} /></div>
                    <IconBtn icon="rotate-ccw" size={28} title={`Reset to ${inh.label.toLowerCase()}`} onClick={() => setVal(s, null, true)} />
                  </> : <>
                    <span style={{ fontSize: 13, color: 'var(--fg-tertiary)' }}>{money(inh.price)}</span>
                    <Button variant="secondary" size="sm" onClick={() => setVal(s, inh.price, true)}>Override</Button>
                  </>}
                </div>
              </div>
            );
          })}
        </Panel>
      </div>
      {!perLoc && <div style={{ marginTop: 12, fontSize: 12, color: 'var(--fg-tertiary)', display: 'flex', alignItems: 'center', gap: 6 }}><Icon name="info" size={12} /> Tiers and overrides are kept but ignored while pricing is uniform — switch to “Varies by location” to re-apply them.</div>}
      {tierModal && <TierForm editing={tierModal.editing} tiers={tiers} onClose={() => setTierModal(null)} onSave={saveTier} />}
      {delTier && <ConfirmDelete label="tier" name={delTier.name} onClose={() => setDelTier(null)} onConfirm={removeTier} />}
    </div>
  );
};

// RATE CARDS (rate groups) — client-only % adjustments on the resolved location price
// ════════════════════════════════════════════════════════════════════════════
const adjSummary = (g) => {
  const ls = g.lines || [];
  if (!ls.length) return 'No adjustments';
  if (ls.length === 1 && ls[0].scope === 'all') return `${pct(ls[0].adjust)} on all services`;
  return `${ls.length} adjustment${ls.length > 1 ? 's' : ''}`;
};

const RateCardMeta = ({ editing, onClose, onSave }) => {
  const bt = useBillingTerms();
  const cardTerm = bterm('card', 'singular', bt);
  const [f, setF] = React.useState(() => editing ? deepClone(editing) : { name: '', desc: '', status: 'active', from: '', to: '', allowLineDiscount: true, allowInvoiceDiscount: true, lines: [], clients: [] });
  const set = (k) => (e) => setF(s => ({ ...s, [k]: e.target?.value ?? e }));
  return (
    <Drawer title={editing ? `Edit ${cardTerm.toLowerCase()}` : `New ${cardTerm.toLowerCase()}`} subtitle={editing ? f.name : `A named set of % adjustments off ${bterm('base', 'singular', bt).toLowerCase()}`} width={520} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!f.name.trim()} onClick={() => onSave({ ...f, id: f.id || uid('rg') })}>{editing ? 'Save changes' : `Create ${cardTerm.toLowerCase()}`}</Button>
      </>}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px 12px' }}>
        <Field label={`${cardTerm} name`} required span={2}><TextInput value={f.name} onChange={set('name')} placeholder="Corporate Wellness" /></Field>
        <Field label="Description" span={2}><TextInput value={f.desc} onChange={set('desc')} placeholder={`Who this ${cardTerm.toLowerCase()} is for…`} /></Field>
        <Field label="Status" span={2}><Segmented value={f.status} onChange={(v) => setF(s => ({ ...s, status: v }))} options={[{ id: 'active', label: 'Active' }, { id: 'inactive', label: 'Inactive' }]} /></Field>
        <RangeFields from={f.from} to={f.to} onFrom={(v) => setF(s => ({ ...s, from: v }))} onTo={(v) => setF(s => ({ ...s, to: v }))} />
        <SectionLabel icon="shield">Discount permissions</SectionLabel>
        <div style={{ gridColumn: 'span 2', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Toggle checked={f.allowLineDiscount !== false} onChange={(v) => setF(s => ({ ...s, allowLineDiscount: v }))} label="Allow line discounts" hint="Blocks per-service discounts for everything on this card (most-restrictive-wins with the service flag)." />
          <Toggle checked={f.allowInvoiceDiscount !== false} onChange={(v) => setF(s => ({ ...s, allowInvoiceDiscount: v }))} label="Allow invoice discounts" hint="Blocks subtotal / tier discounts on invoices priced with this card." />
        </div>
      </div>
    </Drawer>
  );
};

// Rate line add/edit (a single % adjustment row)
const RateLineForm = ({ editing, onClose, onSave }) => {
  const bt = useBillingTerms();
  const [f, setF] = React.useState(() => editing ? deepClone(editing) : { scope: 'all', targetId: '', adjust: -10 });
  const targets = f.scope === 'category' ? catList() : f.scope === 'service' ? svcList() : f.scope === 'package' ? pkgList() : [];
  React.useEffect(() => { if (f.scope !== 'all' && !targets.find(t => t.id === f.targetId)) setF(s => ({ ...s, targetId: targets[0]?.id || '' })); }, [f.scope]);
  const valid = f.scope === 'all' || f.targetId;
  return (
    <Drawer title={editing ? `Edit ${bterm('line', 'singular', bt).toLowerCase()}` : `Add ${bterm('line', 'singular', bt).toLowerCase()}`} subtitle={`A % change off the service ${bterm('base', 'singular', bt).toLowerCase()}`} width={440} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!valid} onClick={() => onSave({ ...f, id: f.id || uid('rl'), adjust: Number(f.adjust) })}>{editing ? 'Save' : `Add ${bterm('line', 'singular', bt).toLowerCase()}`}</Button>
      </>}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px 12px' }}>
        <Field label="Applies to" span={f.scope === 'all' ? 2 : 1}><Select value={f.scope} onChange={(v) => setF(s => ({ ...s, scope: v?.target?.value ?? v }))} options={SCOPE_OPTS} /></Field>
        {f.scope !== 'all' && <Field label="Target" span={1}><Select value={f.targetId} onChange={(v) => setF(s => ({ ...s, targetId: v?.target?.value ?? v }))} options={targets.map(t => ({ value: t.id, label: t.name }))} /></Field>}
        <Field label="Adjustment %" hint="Negative = cheaper, positive = premium" span={2}>
          <NumberInput value={f.adjust} onChange={set => setF(s => ({ ...s, adjust: set.target.value }))} step={1} />
        </Field>
      </div>
    </Drawer>
  );
};

// Multi-select chip picker — only for small, bounded option sets (e.g. locations/branches).
// Do not use for clients: a wall of toggle chips doesn't scale past a couple dozen options.
const ChipPicker = ({ options, selected, onToggle }) => (
  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
    {options.map(o => <Chip key={o.id} active={selected.includes(o.id)} onClick={() => onToggle(o.id)}>{o.name}</Chip>)}
  </div>
);

// Searchable multi-select client combobox — scales to any client list size (1000+).
// Selected clients render as removable pills inline; the dropdown never renders the
// full list, only a capped, search-filtered slice (same pattern as RoleCombo/ClientCombo).
const CLIENT_RESULT_CAP = 50;
const ClientMultiCombo = ({ clients, selected, onToggle, placeholder = 'Search clients…' }) => {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState('');
  const triggerRef = React.useRef(null);
  const [dropPos, setDropPos] = React.useState({ top: 0, left: 0, width: 260 });
  const selectedSet = new Set(selected || []);
  const selectedClients = clients.filter(c => selectedSet.has(c.id));
  const allMatches = q.trim()
    ? clients.filter(c => c.name.toLowerCase().includes(q.toLowerCase()) || (c.email || '').toLowerCase().includes(q.toLowerCase()))
    : clients;
  const matches = allMatches.slice(0, CLIENT_RESULT_CAP);
  const overflow = allMatches.length - matches.length;

  const measure = () => {
    if (triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      setDropPos({ top: r.bottom + 5, left: r.left, width: Math.max(r.width, 280) });
    }
  };
  const openDrop = () => { measure(); setOpen(true); };

  React.useEffect(() => {
    if (!open) return;
    const onDoc = (e) => { if (triggerRef.current && !triggerRef.current.contains(e.target) && !e.target.closest('[data-clientcombo-drop]')) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => { window.removeEventListener('scroll', measure, true); window.removeEventListener('resize', measure); };
  }, [open]);

  React.useEffect(() => { if (!open) setQ(''); }, [open]);

  return (
    <div>
      <div ref={triggerRef} onClick={openDrop} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, padding: '6px 9px', minHeight: 38,
        border: `1px solid ${open ? 'var(--ring)' : 'var(--input)'}`, borderRadius: 'var(--radius-md)', background: 'var(--bg-surface)',
        boxShadow: open ? '0 0 0 3px var(--ring-subtle, rgba(2,135,197,.15))' : 'var(--shadow-xs)', cursor: 'text' }}>
        <Icon name="search" size={14} color="var(--fg-tertiary)" style={{ flexShrink: 0, marginLeft: 2 }} />
        <input autoFocus={open} value={q}
          onChange={(e) => { setQ(e.target.value); if (!open) openDrop(); }}
          onFocus={openDrop}
          placeholder={placeholder}
          style={{ flex: '1 1 140px', minWidth: 100, border: 'none', outline: 'none', background: 'transparent', fontFamily: 'var(--font-ui)', fontSize: 13, color: 'var(--fg)', padding: '3px 2px' }} />
      </div>
      {selectedClients.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 9 }}>
          {selectedClients.map(c => (
            <span key={c.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 4px 3px 5px', borderRadius: 9999,
              background: 'var(--primary-subtle)', color: 'var(--primary)', fontSize: 12.5, fontWeight: 500 }}>
              <Avatar name={c.name} size={18} />
              {c.name}
              <button onClick={() => onToggle(c.id)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center',
                width: 16, height: 16, borderRadius: '50%', border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 0 }}>
                <Icon name="x" size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      {open && ReactDOM.createPortal(
        <div data-clientcombo-drop style={{ position: 'fixed', top: dropPos.top, left: dropPos.left, width: dropPos.width, zIndex: 9999,
          maxHeight: 300, overflowY: 'auto', background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-xl)', padding: 5 }}>
          {matches.map(c => {
            const active = selectedSet.has(c.id);
            return (
              <button key={c.id} onMouseDown={(e) => { e.preventDefault(); onToggle(c.id); }}
                style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '7px 9px', border: 'none', borderRadius: 'var(--radius-md)',
                  background: active ? 'var(--accent)' : 'transparent', cursor: 'pointer', textAlign: 'left' }}
                onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'}
                onMouseLeave={(e) => e.currentTarget.style.background = active ? 'var(--accent)' : 'transparent'}>
                <Avatar name={c.name} size={26} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 13, fontWeight: 500, color: 'var(--fg)' }}>{c.name}</span>
                  <span style={{ display: 'block', fontSize: 11.5, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.email}</span>
                </span>
                {active && <Icon name="check" size={15} color="var(--primary)" />}
              </button>
            );
          })}
          {matches.length === 0 && <div style={{ padding: '12px 10px', fontSize: 12.5, color: 'var(--fg-tertiary)', textAlign: 'center' }}>No clients found</div>}
          {overflow > 0 && (
            <div style={{ padding: '8px 9px 4px', marginTop: matches.length ? 2 : 0, borderTop: matches.length ? '1px solid var(--border)' : 'none', fontSize: 11.5, color: 'var(--fg-tertiary)', textAlign: 'center' }}>
              {overflow.toLocaleString()} more — keep typing to narrow down
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  );
};

const RateCardDetail = ({ card, onBack, onSave, onDelete }) => {
  const bt = useBillingTerms();
  const cardTerm = bterm('card', 'singular', bt), cardTermPl = bterm('card', 'plural', bt), lineTermPl = bterm('line', 'plural', bt), lineTerm = bterm('line', 'singular', bt);
  const [tab, setTab] = React.useState('lines');
  const [editMeta, setEditMeta] = React.useState(false); // rename / re-describe the plan
  const [lineModal, setLineModal] = React.useState(null); // {editing?}
  const [delLine, setDelLine] = React.useState(null);
  const patch = (p) => onSave({ ...card, ...p });
  const upsertLine = (l) => { const ls = card.lines || []; const idx = ls.findIndex(x => x.id === l.id); patch({ lines: idx >= 0 ? ls.map(x => x.id === l.id ? l : x) : [...ls, l] }); setLineModal(null); };
  const removeLine = () => { patch({ lines: (card.lines || []).filter(x => x.id !== delLine.id) }); setDelLine(null); };
  const toggle = (key, id) => { const arr = card[key] || []; patch({ [key]: arr.includes(id) ? arr.filter(x => x !== id) : [...arr, id] }); };
  const tabs = [
    { id: 'lines', label: lineTermPl, count: (card.lines || []).length },
    { id: 'assign', label: 'Assignments', count: (card.clients || []).length },
    { id: 'settings', label: 'Settings' },
  ];
  const sample = svcList()[0];
  return (
    <div style={{ padding: '24px 28px 40px' }}>
      <button onClick={onBack} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', color: 'var(--fg-secondary)', fontSize: 13, fontFamily: 'var(--font-ui)', cursor: 'pointer', padding: 0, marginBottom: 16 }}>
        <Icon name="arrow-left" size={14} /> All {cardTermPl.toLowerCase()}
      </button>
      {/* identity header */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16, marginBottom: 22 }}>
        <span style={{ width: 46, height: 46, borderRadius: 'var(--radius-lg)', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="credit-card" size={22} color="var(--primary)" /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
            <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 600, color: 'var(--fg)', margin: 0, letterSpacing: '-0.01em' }}>{card.name}</h1>
            <EffBadge it={card} />
          </div>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--fg-secondary)' }}>{card.desc}</p>
          <div style={{ display: 'flex', gap: 18, marginTop: 10, fontSize: 12.5, color: 'var(--fg-tertiary)', flexWrap: 'wrap' }}>
            <span><Icon name="calendar" size={12} style={{ marginRight: 5, verticalAlign: '-1px' }} />{fmtRange(card.from, card.to)}</span>
            <span><Icon name="users" size={12} style={{ marginRight: 5, verticalAlign: '-1px' }} />{(card.clients || []).length} clients</span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="secondary" size="sm" icon="edit-2" onClick={() => setEditMeta(true)}>Edit</Button>
          <Button variant="danger" size="sm" icon="trash-2" onClick={onDelete}>Delete</Button>
        </div>
      </div>

      <div style={{ marginBottom: 20 }}><SectionTabs items={tabs} active={tab} onChange={setTab} /></div>

      {tab === 'lines' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <span style={{ fontSize: 13, color: 'var(--fg-secondary)' }}>Each line adjusts the resolved location price for a scope. Most specific wins: service ▸ category ▸ all.</span>
            <Button variant="primary" size="sm" icon="plus" onClick={() => setLineModal({})}>Add {lineTerm.toLowerCase()}</Button>
          </div>
          <Panel>
            <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr 110px 1fr 76px', gap: '0 12px', padding: '0 16px', height: 38, alignItems: 'center', borderBottom: '1px solid var(--border)', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)' }}>
              <div>Applies to</div><div>Target</div><div style={{ textAlign: 'right' }}>Adjustment</div><div style={{ textAlign: 'right' }}>Example</div><div />
            </div>
            {(card.lines || []).length === 0 && <EmptyRow>No adjustments yet — this card charges base price. Add one to define a rate.</EmptyRow>}
            {(card.lines || []).map((l, i) => {
              const ex = sample ? sample.price * (1 + l.adjust / 100) : 0;
              return (
                <div key={l.id} style={{ display: 'grid', gridTemplateColumns: '120px 1fr 110px 1fr 76px', gap: '0 12px', padding: '0 16px', minHeight: 52, alignItems: 'center', borderBottom: i < card.lines.length - 1 ? '1px solid var(--border)' : 'none' }}>
                  <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)', textTransform: 'capitalize' }}>{l.scope === 'all' ? 'All services' : l.scope}</div>
                  <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--fg)' }}>{scopeTargetName(l)}</div>
                  <div style={{ fontSize: 13, fontWeight: 700, textAlign: 'right', color: l.adjust < 0 ? 'var(--status-success)' : 'var(--status-warning)' }}>{pct(l.adjust)}</div>
                  <div style={{ fontSize: 12, color: 'var(--fg-tertiary)', textAlign: 'right' }}>{sample && `${sample.name}: ${money(sample.price)} → ${money(ex)}`}</div>
                  <RowActions onEdit={() => setLineModal({ editing: l })} onDelete={() => setDelLine(l)} />
                </div>
              );
            })}
          </Panel>
        </div>
      )}

      {tab === 'assign' && (
        <div style={{ display: 'grid', gap: 20, maxWidth: 720 }}>
          <Panel style={{ padding: 18 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginBottom: 4 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--fg)' }}>Assigned clients</div>
              <span style={{ fontSize: 12, color: 'var(--fg-tertiary)' }}>{(card.clients || []).length.toLocaleString()} selected</span>
            </div>
            <p style={{ margin: '0 0 14px', fontSize: 12.5, color: 'var(--fg-tertiary)' }}>A client can belong to one {cardTerm.toLowerCase()}. Its % adjustments apply on top of the resolved location price wherever the client is seen. Location pricing itself lives under Rates › Location pricing — not on {cardTermPl.toLowerCase()}.</p>
            <ClientMultiCombo clients={clientList()} selected={card.clients || []} onToggle={(id) => toggle('clients', id)} />
          </Panel>
        </div>
      )}

      {tab === 'settings' && (
        <Panel style={{ padding: 20, maxWidth: 560 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px 14px' }}>
            <Field label="Status" span={2}><Segmented value={card.status} onChange={(v) => patch({ status: v })} options={[{ id: 'active', label: 'Active' }, { id: 'inactive', label: 'Inactive' }]} /></Field>
            <RangeFields from={card.from} to={card.to} onFrom={(v) => patch({ from: v })} onTo={(v) => patch({ to: v })} />
            <SectionLabel icon="shield">Discount permissions</SectionLabel>
            <div style={{ gridColumn: 'span 2', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Toggle checked={card.allowLineDiscount !== false} onChange={(v) => patch({ allowLineDiscount: v })} label="Allow line discounts" hint="Most-restrictive-wins: a service that blocks line discounts stays blocked even if this is on." />
              <Toggle checked={card.allowInvoiceDiscount !== false} onChange={(v) => patch({ allowInvoiceDiscount: v })} label="Allow invoice discounts" />
            </div>
          </div>
        </Panel>
      )}

      {editMeta && <RateCardMeta editing={card} onClose={() => setEditMeta(false)} onSave={(g) => { onSave(g); setEditMeta(false); }} />}
      {lineModal && <RateLineForm editing={lineModal.editing} onClose={() => setLineModal(null)} onSave={upsertLine} />}
      {delLine && <ConfirmDelete label={lineTerm.toLowerCase()} name={scopeTargetName(delLine)} onClose={() => setDelLine(null)} onConfirm={removeLine} />}
    </div>
  );
};

const RateCard = ({ g, onOpen, onEdit, onDelete }) => {
  const [hov, hoverProps] = useHover();
  return (
    <div {...hoverProps} onClick={() => onOpen(g)} style={{ textAlign: 'left', cursor: 'pointer', background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: hov ? 'var(--shadow-md)' : 'var(--shadow-sm)', transform: hov ? 'translateY(-2px)' : 'translateY(0)', transition: 'box-shadow 160ms ease, transform 160ms ease', padding: 18, display: 'flex', flexDirection: 'column', gap: 12, fontFamily: 'var(--font-ui)' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
          <span style={{ width: 38, height: 38, borderRadius: 'var(--radius-md)', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="credit-card" size={17} color="var(--primary)" /></span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{g.name}</div>
            <div style={{ fontSize: 12, color: 'var(--fg-tertiary)' }}>{adjSummary(g)}</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {hov && (
            <span style={{ display: 'flex', gap: 4 }} onClick={(e) => e.stopPropagation()}>
              <IconBtn icon="edit-2" size={26} title="Edit" onClick={() => onEdit(g)} />
              <IconBtn icon="trash-2" size={26} title="Delete" danger onClick={() => onDelete(g)} />
            </span>
          )}
          <EffBadge it={g} />
        </div>
      </div>
      <p style={{ margin: 0, fontSize: 12.5, color: 'var(--fg-secondary)', lineHeight: 1.5, minHeight: 36 }}>{g.desc}</p>
      <div style={{ display: 'flex', gap: 14, paddingTop: 12, borderTop: '1px solid var(--border)', fontSize: 12, color: 'var(--fg-tertiary)' }}>
        <span><Icon name="users" size={12} style={{ marginRight: 4, verticalAlign: '-1px' }} />{(g.clients || []).length} clients</span>
        <div style={{ flex: 1 }} />
        <span>{fmtRange(g.from, g.to)}</span>
      </div>
    </div>
  );
};

const RateCardsView = ({ groups, onOpen, onEdit, onDelete }) => {
  const bt = useBillingTerms();
  return (
  <div>
    {groups.length === 0 && <Panel><EmptyRow>No {bterm('card', 'plural', bt).toLowerCase()} yet. Everyone is billed at {bterm('base', 'singular', bt).toLowerCase()}.</EmptyRow></Panel>}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16 }}>
      {groups.map(g => <RateCard key={g.id} g={g} onOpen={onOpen} onEdit={onEdit} onDelete={onDelete} />)}
    </div>
  </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// TAX RULES
// ════════════════════════════════════════════════════════════════════════════
const TaxForm = ({ editing, onClose, onSave }) => {
  const [f, setF] = React.useState(() => editing ? deepClone(editing) : { name: '', rate: 13, applies: 'all', targetId: '', status: 'active', from: '', to: '', note: '' });
  const targets = f.applies === 'category' ? catList() : f.applies === 'service' ? svcList() : [];
  React.useEffect(() => { if (f.applies !== 'all' && !targets.find(t => t.id === f.targetId)) setF(s => ({ ...s, targetId: targets[0]?.id || '' })); }, [f.applies]);
  return (
    <Drawer title={editing ? 'Edit tax rule' : 'New tax rule'} subtitle={editing ? f.name : 'A dated tax rate for taxable services'} width={480} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!f.name.trim()} onClick={() => onSave({ ...f, id: f.id || uid('tx'), rate: Number(f.rate) })}>{editing ? 'Save changes' : 'Create tax rule'}</Button>
      </>}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px 12px' }}>
        <Field label="Rule name" required span={2}><TextInput value={f.name} onChange={(e) => setF(s => ({ ...s, name: e.target.value }))} placeholder="HST (Ontario)" /></Field>
        <Field label="Rate %" span={1}><NumberInput value={f.rate} onChange={(e) => setF(s => ({ ...s, rate: e.target.value }))} step={0.5} min={0} /></Field>
        <Field label="Status" span={1}><Segmented value={f.status} onChange={(v) => setF(s => ({ ...s, status: v }))} options={[{ id: 'active', label: 'Active' }, { id: 'inactive', label: 'Inactive' }]} /></Field>
        <Field label="Applies to" span={f.applies === 'all' ? 2 : 1}><Select value={f.applies} onChange={(v) => setF(s => ({ ...s, applies: v?.target?.value ?? v }))} options={[{ value: 'all', label: 'All taxable services' }, { value: 'category', label: 'Category' }, { value: 'service', label: 'Service' }]} /></Field>
        {f.applies !== 'all' && <Field label="Target" span={1}><Select value={f.targetId} onChange={(v) => setF(s => ({ ...s, targetId: v?.target?.value ?? v }))} options={targets.map(t => ({ value: t.id, label: t.name }))} /></Field>}
        <RangeFields from={f.from} to={f.to} onFrom={(v) => setF(s => ({ ...s, from: v }))} onTo={(v) => setF(s => ({ ...s, to: v }))} />
        <Field label="Note" span={2}><TextInput value={f.note} onChange={(e) => setF(s => ({ ...s, note: e.target.value }))} placeholder="When this rate applies…" /></Field>
      </div>
    </Drawer>
  );
};

const TaxView = ({ tax, onEdit, onDelete }) => {
  const cols = '1.4fr 90px 1fr 150px 96px 76px';
  return (
    <div>
      <Panel>
        <div style={{ display: 'grid', gridTemplateColumns: cols, gap: '0 12px', padding: '0 16px', height: 38, alignItems: 'center', borderBottom: '1px solid var(--border)', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)' }}>
          <div>Rule</div><div style={{ textAlign: 'right' }}>Rate</div><div>Applies to</div><div>Effective</div><div>Status</div><div />
        </div>
        {tax.length === 0 && <EmptyRow>No tax rules yet.</EmptyRow>}
        {tax.map((t, i) => (
          <div key={t.id} style={{ display: 'grid', gridTemplateColumns: cols, gap: '0 12px', padding: '0 16px', minHeight: 56, alignItems: 'center', borderBottom: i < tax.length - 1 ? '1px solid var(--border)' : 'none' }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--fg)' }}>{t.name}</div>
              <div style={{ fontSize: 12, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.note}</div>
            </div>
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--fg)', textAlign: 'right' }}>{t.rate}%</div>
            <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)' }}>{t.applies === 'all' ? 'All taxable services' : `${t.applies}: ${t.applies === 'category' ? nameOf(catList(), t.targetId) : nameOf(svcList(), t.targetId)}`}</div>
            <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)' }}>{fmtRange(t.from, t.to)}</div>
            <div><EffBadge it={t} /></div>
            <RowActions onEdit={() => onEdit(t)} onDelete={() => onDelete(t)} />
          </div>
        ))}
      </Panel>
    </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// SCREEN
// ════════════════════════════════════════════════════════════════════════════
const RatesScreen = ({ route = 'overview', onNavigate }) => {
  const bt = useBillingTerms();
  const sectionTerm = bterm('section', 'singular', bt), cardTerm = bterm('card', 'singular', bt), cardTermPl = bterm('card', 'plural', bt), listTerm = bterm('list', 'singular', bt);
  const [data, setData] = React.useState(() => ratesStore.load());
  const [open, setOpen] = React.useState(null);   // opened rate card id (detail)
  const [modal, setModal] = React.useState(null); // { kind, editing }
  const [del, setDel] = React.useState(null);     // { kind, item }
  const persist = (next) => { setData(next); ratesStore.save(next); };

  const upsertGroup = (g) => {
    const idx = data.groups.findIndex(x => x.id === g.id); const isNew = idx < 0;
    persist({ ...data, groups: idx >= 0 ? data.groups.map(x => x.id === g.id ? g : x) : [...data.groups, g] }); setModal(null);
    if (window.logAudit) window.logAudit({ action: isNew ? 'created' : 'changed', resourceType: 'Rates', resource: g.name, page: `Rates › ${cardTermPl}`, summary: `${isNew ? 'Created' : 'Updated'} ${cardTerm} "${g.name}"` });
  };
  const upsertTax = (t) => {
    const idx = data.tax.findIndex(x => x.id === t.id); const isNew = idx < 0;
    persist({ ...data, tax: idx >= 0 ? data.tax.map(x => x.id === t.id ? t : x) : [...data.tax, t] }); setModal(null);
    if (window.logAudit) window.logAudit({ action: isNew ? 'created' : 'changed', resourceType: 'Rates', resource: t.name, page: 'Rates › Tax rules', summary: `${isNew ? 'Created' : 'Updated'} tax rule "${t.name}"` });
  };
  const remove = () => {
    if (del.kind === 'group') { persist({ ...data, groups: data.groups.filter(x => x.id !== del.item.id) }); setOpen(null); }
    else persist({ ...data, tax: data.tax.filter(x => x.id !== del.item.id) });
    if (window.logAudit) window.logAudit({ action: 'deleted', resourceType: 'Rates', resource: del.item.name, page: del.kind === 'group' ? `Rates › ${cardTermPl}` : 'Rates › Tax rules', summary: `Deleted ${del.kind === 'group' ? cardTerm : 'tax rule'} "${del.item.name}"` });
    setDel(null);
  };

  // Route ⇄ tab sync (Appointments pattern): sidebar submenu → tab; tab → route.
  const ROUTE_TAB = { overview: 'list', list: 'list', locations: 'locations', cards: 'cards', tax: 'tax' };
  const [localTab, setLocalTab] = React.useState('list');
  const tab = onNavigate ? (ROUTE_TAB[route] || 'list') : localTab;
  const goTab = (t) => { setOpen(null); onNavigate ? onNavigate(t === 'list' ? 'rates' : 'rates.' + t) : setLocalTab(t); };
  const tabs = [
    { id: 'list',  label: listTerm },
    { id: 'locations', label: 'Location pricing' },
    { id: 'cards', label: cardTermPl, count: data.groups.length },
    { id: 'tax',   label: 'Tax rules',  count: data.tax.length },
  ];
  const HEAD = {
    list:  { sub: `Base prices — with history & scheduled changes — resolved through location pricing and the active ${cardTermPl.toLowerCase()}`, actions: <Button variant="secondary" icon="download" size="sm">Export</Button> },
    locations: { sub: 'The pricing setting, location tiers, and absolute per-location prices that replace base', actions: null },
    cards: { sub: `Named % adjustments applied on top of the resolved location price, assigned to clients`, actions: <Button variant="primary" icon="plus" size="sm" onClick={() => setModal({ kind: 'group' })}>Add {cardTerm.toLowerCase()}</Button> },
    tax:   { sub: 'Dated tax rates — the real model behind a service’s “taxable” flag', actions: <Button variant="primary" icon="plus" size="sm" onClick={() => setModal({ kind: 'tax' })}>Add tax rule</Button> },
  };
  const card = tab === 'cards' && open ? data.groups.find(g => g.id === open) : null;
  const view = tab === 'cards'
    ? <RateCardsView groups={data.groups} onOpen={(g) => setOpen(g.id)} onEdit={(g) => setModal({ kind: 'group', editing: g })} onDelete={(g) => setDel({ kind: 'group', item: g })} />
    : tab === 'tax'
    ? <TaxView tax={data.tax} onEdit={(t) => setModal({ kind: 'tax', editing: t })} onDelete={(t) => setDel({ kind: 'tax', item: t })} />
    : tab === 'locations'
    ? <LocationPricingView lp={data.locPricing || { mode: 'uniform', tiers: [], overrides: {} }} onChange={(lp) => persist({ ...data, locPricing: lp })} />
    : <PriceListView groups={data.groups} />;

  return (
    <div style={{ height: '100%', overflowY: 'auto' }}>
      <BillingAnim />
      {card ? (
        <RateCardDetail card={card} onBack={() => setOpen(null)} onSave={upsertGroup} onDelete={() => setDel({ kind: 'group', item: card })} />
      ) : (
        <div style={{ padding: '28px 28px 40px' }}>
          <PageHeader title={sectionTerm} subtitle={HEAD[tab].sub}>{HEAD[tab].actions}</PageHeader>
          <div style={{ marginBottom: 20 }}><SectionTabs items={tabs} active={tab} onChange={goTab} /></div>
          {view}
        </div>
      )}
      {modal?.kind === 'group' && <RateCardMeta editing={modal.editing} onClose={() => setModal(null)} onSave={upsertGroup} />}
      {modal?.kind === 'tax' && <TaxForm editing={modal.editing} onClose={() => setModal(null)} onSave={upsertTax} />}
      {del && <ConfirmDelete label={del.kind === 'group' ? cardTerm.toLowerCase() : 'tax rule'} name={del.item.name} onClose={() => setDel(null)} onConfirm={remove} />}
    </div>
  );
};

Object.assign(window, { RatesScreen, ratesStore });
