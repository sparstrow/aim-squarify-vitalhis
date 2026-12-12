// pages/Discounts.jsx — Business → Discounts.  Sub-routes:
//   ''/'overview' → Line discounts · 'invoice' → Invoice discounts (tiers)
//   'coupons' → Coupons · 'referrals' → Referrals
// Shares primitives + the pricing engine from BillingKit.jsx.

const DISC_KEY = 'vitalhis_discounts_v2';
const discStore = {
  load() {
    try { const raw = localStorage.getItem(DISC_KEY); if (raw) return JSON.parse(raw); } catch (e) {}
    return {
      lineDiscounts: deepClone(window.LINE_DISCOUNTS || []),
      invoiceDiscounts: deepClone(window.INVOICE_DISCOUNTS || []),
      coupons: deepClone(window.COUPONS || []),
      referrals: deepClone(window.REFERRAL_REWARDS || []),
      events: deepClone(window.REFERRAL_EVENTS || []),
      groups: deepClone(window.DISCOUNT_GROUPS || []),
    };
  },
  save(d) {
    try { localStorage.setItem(DISC_KEY, JSON.stringify(d)); } catch (e) {}
    window.LINE_DISCOUNTS = d.lineDiscounts; window.INVOICE_DISCOUNTS = d.invoiceDiscounts;
    window.COUPONS = d.coupons; window.REFERRAL_REWARDS = d.referrals; window.DISCOUNT_GROUPS = d.groups;
  },
};
(() => { const d = discStore.load(); window.LINE_DISCOUNTS = d.lineDiscounts; window.INVOICE_DISCOUNTS = d.invoiceDiscounts; window.COUPONS = d.coupons; window.REFERRAL_REWARDS = d.referrals; window.DISCOUNT_GROUPS = d.groups; })();

const dSvc = () => (window.svcStore ? window.svcStore.load().services : window.SERVICES) || [];
const dCat = () => (window.svcStore ? window.svcStore.load().categories : window.SERVICE_CATEGORIES) || [];
const dPkg = () => (window.svcStore ? window.svcStore.load().packages : window.SERVICE_PACKAGES) || [];
const dName = (list, id) => (list.find(x => x.id === id) || {}).name || '—';
const dScopeName = (it) => it.scope === 'all' ? 'All services'
  : it.scope === 'category' ? dName(dCat(), it.targetId)
  : it.scope === 'service' ? dName(dSvc(), it.targetId)
  : dName(dPkg(), it.targetId);
const discLabel = (kind, value) => kind === 'percent' ? value + '% off' : money(value) + ' off';
const clientName = (id) => (window.CLIENT_RECORDS || []).find(c => c.id === id)?.name || id;

// status filter tabs shared by the list views
const useStatusFilter = (rows) => {
  const [f, setF] = React.useState('all');
  const counts = { all: rows.length, active: 0, scheduled: 0, expired: 0, inactive: 0 };
  rows.forEach(r => counts[effStatus(r)]++);
  const tabs = [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'active', label: 'Active', count: counts.active },
    { id: 'scheduled', label: 'Scheduled', count: counts.scheduled },
    { id: 'expired', label: 'Expired', count: counts.expired + counts.inactive },
  ];
  const filtered = f === 'all' ? rows : f === 'expired' ? rows.filter(r => ['expired', 'inactive'].includes(effStatus(r))) : rows.filter(r => effStatus(r) === f);
  return { f, setF, tabs, filtered };
};

const SCOPE_OPTS_D = [
  { value: 'all', label: 'All services' },
  { value: 'category', label: 'Category' },
  { value: 'service', label: 'Service' },
  { value: 'package', label: 'Package' },
];
const KIND_OPTS = [{ id: 'percent', label: 'Percent %' }, { id: 'amount', label: 'Amount $' }];

// ════════════════════════════════════════════════════════════════════════════
// A. LINE DISCOUNTS
// ════════════════════════════════════════════════════════════════════════════
const LineForm = ({ editing, onClose, onSave }) => {
  const [f, setF] = React.useState(() => editing ? deepClone(editing) : { name: '', scope: 'service', targetId: dSvc()[0]?.id || '', kind: 'percent', value: 10, status: 'active', from: '', to: '', note: '' });
  const targets = f.scope === 'category' ? dCat() : f.scope === 'service' ? dSvc() : f.scope === 'package' ? dPkg() : [];
  React.useEffect(() => { if (f.scope !== 'all' && !targets.find(t => t.id === f.targetId)) setF(s => ({ ...s, targetId: targets[0]?.id || '' })); }, [f.scope]);
  const valid = f.name.trim() && (f.scope === 'all' || f.targetId);
  return (
    <Drawer title={editing ? 'Edit line discount' : 'New line discount'} subtitle={editing ? f.name : 'Auto-applied when the service is on an invoice'} width={480} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!valid} onClick={() => onSave({ ...f, id: f.id || uid('ld'), value: Number(f.value) })}>{editing ? 'Save changes' : 'Create discount'}</Button>
      </>}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px 12px' }}>
        <Field label="Discount name" required span={2}><TextInput value={f.name} onChange={(e) => setF(s => ({ ...s, name: e.target.value }))} placeholder="ABA Therapy intro" /></Field>
        <Field label="Applies to" span={f.scope === 'all' ? 2 : 1}><Select value={f.scope} onChange={(v) => setF(s => ({ ...s, scope: v?.target?.value ?? v }))} options={SCOPE_OPTS_D} /></Field>
        {f.scope !== 'all' && <Field label="Target" span={1}><Select value={f.targetId} onChange={(v) => setF(s => ({ ...s, targetId: v?.target?.value ?? v }))} options={targets.map(t => ({ value: t.id, label: t.name }))} /></Field>}
        <Field label="Discount type" span={1}><Segmented value={f.kind} onChange={(v) => setF(s => ({ ...s, kind: v }))} options={KIND_OPTS} /></Field>
        <Field label={f.kind === 'percent' ? 'Percent' : 'Amount'} span={1}><NumberInput value={f.value} onChange={(e) => setF(s => ({ ...s, value: e.target.value }))} min={0} step={f.kind === 'percent' ? 1 : 5} /></Field>
        <Field label="Status" span={2}><Segmented value={f.status} onChange={(v) => setF(s => ({ ...s, status: v }))} options={[{ id: 'active', label: 'Active' }, { id: 'inactive', label: 'Inactive' }]} /></Field>
        <RangeFields from={f.from} to={f.to} onFrom={(v) => setF(s => ({ ...s, from: v }))} onTo={(v) => setF(s => ({ ...s, to: v }))} />
        <Field label="Note" span={2}><TextInput value={f.note} onChange={(e) => setF(s => ({ ...s, note: e.target.value }))} placeholder="Why this discount exists…" /></Field>
      </div>
    </Drawer>
  );
};

const LineDiscountsView = ({ rows, onAdd, onEdit, onDelete }) => {
  const { f, setF, tabs, filtered } = useStatusFilter(rows);
  const cols = '1.4fr 1fr 120px 150px 96px 76px';
  return (
    <div>
      <div style={{ marginBottom: 16 }}><Tabs items={tabs} active={f} onChange={setF} /></div>
      <Panel>
        <div style={{ display: 'grid', gridTemplateColumns: cols, gap: '0 12px', padding: '0 16px', height: 38, alignItems: 'center', borderBottom: '1px solid var(--border)', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)' }}>
          <div>Discount</div><div>Applies to</div><div style={{ textAlign: 'right' }}>Amount</div><div>Effective</div><div>Status</div><div />
        </div>
        {filtered.length === 0 && <EmptyRow>No line discounts here.</EmptyRow>}
        {filtered.map((d, i) => (
          <div key={d.id} style={{ display: 'grid', gridTemplateColumns: cols, gap: '0 12px', padding: '0 16px', minHeight: 56, alignItems: 'center', borderBottom: i < filtered.length - 1 ? '1px solid var(--border)' : 'none' }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--fg)' }}>{d.name}</div>
              <div style={{ fontSize: 12, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{d.note}</div>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)' }}>{dScopeName(d)}</div>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--primary)', textAlign: 'right' }}>{discLabel(d.kind, d.value)}</div>
            <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)' }}>{fmtRange(d.from, d.to)}</div>
            <div><EffBadge it={d} /></div>
            <RowActions onEdit={() => onEdit(d)} onDelete={() => onDelete(d)} />
          </div>
        ))}
      </Panel>
    </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// B. INVOICE DISCOUNTS (tiered thresholds)
// ════════════════════════════════════════════════════════════════════════════
const InvoiceForm = ({ editing, groups, onClose, onSave }) => {
  const [f, setF] = React.useState(() => editing ? deepClone(editing) : { name: '', group: 'all', status: 'active', from: '', to: '', note: '', tiers: [{ id: uid('t'), min: 500, max: null, pct: 5 }] });
  const setTier = (id, k, v) => setF(s => ({ ...s, tiers: s.tiers.map(t => t.id === id ? { ...t, [k]: v === '' ? null : Number(v) } : t) }));
  const addTier = () => setF(s => ({ ...s, tiers: [...s.tiers, { id: uid('t'), min: 0, max: null, pct: 5 }] }));
  const rmTier = (id) => setF(s => ({ ...s, tiers: s.tiers.filter(t => t.id !== id) }));
  const groupOpts = [{ value: 'all', label: 'All clients' }, ...groups.map(g => ({ value: g.id, label: g.name }))];
  return (
    <Drawer title={editing ? 'Edit invoice discount' : 'New invoice discount'} subtitle={editing ? f.name : 'Auto % off the subtotal by amount band'} width={520} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!f.name.trim() || !f.tiers.length} onClick={() => onSave({ ...f, id: f.id || uid('iv') })}>{editing ? 'Save changes' : 'Create discount'}</Button>
      </>}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px 12px' }}>
        <Field label="Discount name" required span={2}><TextInput value={f.name} onChange={(e) => setF(s => ({ ...s, name: e.target.value }))} placeholder="Standard volume" /></Field>
        <Field label="Applies to" span={1}><Select value={f.group} onChange={(v) => setF(s => ({ ...s, group: v?.target?.value ?? v }))} options={groupOpts} /></Field>
        <Field label="Status" span={1}><Segmented value={f.status} onChange={(v) => setF(s => ({ ...s, status: v }))} options={[{ id: 'active', label: 'Active' }, { id: 'inactive', label: 'Inactive' }]} /></Field>
        <RangeFields from={f.from} to={f.to} onFrom={(v) => setF(s => ({ ...s, from: v }))} onTo={(v) => setF(s => ({ ...s, to: v }))} />
        <SectionLabel icon="bar-chart-2">Amount bands</SectionLabel>
        <div style={{ gridColumn: 'span 2', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 90px 32px', gap: 8, fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--fg-tertiary)' }}>
            <div>From ($)</div><div>To ($)</div><div>Discount</div><div />
          </div>
          {f.tiers.map(t => (
            <div key={t.id} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 90px 32px', gap: 8, alignItems: 'center' }}>
              <NumberInput value={t.min} onChange={(e) => setTier(t.id, 'min', e.target.value)} min={0} step={100} />
              <NumberInput value={t.max == null ? '' : t.max} onChange={(e) => setTier(t.id, 'max', e.target.value)} placeholder="∞" min={0} step={100} />
              <div style={{ position: 'relative' }}><NumberInput value={t.pct} onChange={(e) => setTier(t.id, 'pct', e.target.value)} min={0} step={1} /></div>
              <IconBtn icon="x" size={30} title="Remove band" onClick={() => rmTier(t.id)} />
            </div>
          ))}
          <button onClick={addTier} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, alignSelf: 'flex-start', background: 'none', border: '1px dashed var(--border)', borderRadius: 'var(--radius-md)', padding: '6px 12px', fontSize: 12.5, color: 'var(--fg-secondary)', fontFamily: 'var(--font-ui)', cursor: 'pointer' }}><Icon name="plus" size={13} /> Add band</button>
          <div style={{ fontSize: 12, color: 'var(--fg-tertiary)', lineHeight: 1.5 }}>Leave “To” empty for “and above”. The highest matching band wins; discount is % off the invoice subtotal.</div>
        </div>
        <Field label="Note" span={2}><TextInput value={f.note} onChange={(e) => setF(s => ({ ...s, note: e.target.value }))} placeholder="Context for this policy…" /></Field>
      </div>
    </Drawer>
  );
};

const TierBar = ({ tiers }) => (
  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
    {tiers.map(t => (
      <span key={t.id} style={{ fontSize: 12, fontWeight: 500, padding: '3px 9px', borderRadius: 'var(--radius-md)', background: 'var(--primary-subtle)', color: 'var(--primary)' }}>
        {money(t.min)}{t.max == null ? '+' : `–${money(t.max)}`} · {t.pct}%
      </span>
    ))}
  </div>
);

const InvoiceDiscountsView = ({ rows, groups, onAdd, onEdit, onDelete }) => {
  const { f, setF, tabs, filtered } = useStatusFilter(rows);
  const groupName = (id) => id === 'all' ? 'All clients' : dName(groups, id);
  return (
    <div>
      <div style={{ marginBottom: 16 }}><Tabs items={tabs} active={f} onChange={setF} /></div>
      {filtered.length === 0 && <Panel><EmptyRow>No invoice discounts here.</EmptyRow></Panel>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 16 }}>
        {filtered.map(d => (
          <Panel key={d.id} style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{d.name}</div>
                <div style={{ fontSize: 12, color: 'var(--fg-tertiary)', display: 'inline-flex', alignItems: 'center', gap: 5, marginTop: 2 }}><Icon name="users" size={12} /> {groupName(d.group)}</div>
              </div>
              <EffBadge it={d} />
            </div>
            <TierBar tiers={d.tiers || []} />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 12, borderTop: '1px solid var(--border)' }}>
              <span style={{ fontSize: 12, color: 'var(--fg-tertiary)' }}>{fmtRange(d.from, d.to)}</span>
              <RowActions onEdit={() => onEdit(d)} onDelete={() => onDelete(d)} />
            </div>
          </Panel>
        ))}
      </div>
    </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// C. COUPONS
// ════════════════════════════════════════════════════════════════════════════
const CouponForm = ({ editing, onClose, onSave }) => {
  const [f, setF] = React.useState(() => editing ? deepClone(editing) : { code: '', name: '', kind: 'percent', value: 15, scope: 'all', targetId: '', from: '', to: '', usageLimit: 0, used: 0, status: 'active', note: '' });
  const targets = f.scope === 'category' ? dCat() : f.scope === 'service' ? dSvc() : f.scope === 'package' ? dPkg() : [];
  React.useEffect(() => { if (f.scope !== 'all' && !targets.find(t => t.id === f.targetId)) setF(s => ({ ...s, targetId: targets[0]?.id || '' })); }, [f.scope]);
  const valid = f.code.trim() && f.name.trim() && (f.scope === 'all' || f.targetId);
  return (
    <Drawer title={editing ? 'Edit coupon' : 'New coupon'} subtitle={editing ? f.code : 'A code clients enter at checkout — one per invoice'} width={490} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!valid} onClick={() => onSave({ ...f, id: f.id || uid('cp'), code: f.code.toUpperCase().trim(), value: Number(f.value), usageLimit: Number(f.usageLimit) })}>{editing ? 'Save changes' : 'Create coupon'}</Button>
      </>}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px 12px' }}>
        <Field label="Code" required span={1}><TextInput value={f.code} onChange={(e) => setF(s => ({ ...s, code: e.target.value.toUpperCase() }))} placeholder="WELCOME25" style={{ fontFamily: 'var(--font-mono, monospace)', letterSpacing: '.03em' }} /></Field>
        <Field label="Campaign name" required span={1}><TextInput value={f.name} onChange={(e) => setF(s => ({ ...s, name: e.target.value }))} placeholder="New client welcome" /></Field>
        <Field label="Discount type" span={1}><Segmented value={f.kind} onChange={(v) => setF(s => ({ ...s, kind: v }))} options={KIND_OPTS} /></Field>
        <Field label={f.kind === 'percent' ? 'Percent' : 'Amount'} span={1}><NumberInput value={f.value} onChange={(e) => setF(s => ({ ...s, value: e.target.value }))} min={0} step={f.kind === 'percent' ? 1 : 5} /></Field>
        <Field label="Applies to" span={f.scope === 'all' ? 2 : 1}><Select value={f.scope} onChange={(v) => setF(s => ({ ...s, scope: v?.target?.value ?? v }))} options={SCOPE_OPTS_D} /></Field>
        {f.scope !== 'all' && <Field label="Target" span={1}><Select value={f.targetId} onChange={(v) => setF(s => ({ ...s, targetId: v?.target?.value ?? v }))} options={targets.map(t => ({ value: t.id, label: t.name }))} /></Field>}
        <Field label="Usage limit" hint="0 = unlimited" span={1}><NumberInput value={f.usageLimit} onChange={(e) => setF(s => ({ ...s, usageLimit: e.target.value }))} min={0} /></Field>
        <Field label="Status" span={1}><Segmented value={f.status} onChange={(v) => setF(s => ({ ...s, status: v }))} options={[{ id: 'active', label: 'Active' }, { id: 'inactive', label: 'Inactive' }]} /></Field>
        <RangeFields from={f.from} to={f.to} onFrom={(v) => setF(s => ({ ...s, from: v }))} onTo={(v) => setF(s => ({ ...s, to: v }))} />
        <Field label="Note" span={2}><TextInput value={f.note} onChange={(e) => setF(s => ({ ...s, note: e.target.value }))} placeholder="Where this code is shared…" /></Field>
      </div>
    </Drawer>
  );
};

const CouponsView = ({ rows, onAdd, onEdit, onDelete }) => {
  const { f, setF, tabs, filtered } = useStatusFilter(rows);
  const cols = '150px 1.2fr 110px 1fr 130px 96px 76px';
  const totalRedeemed = rows.reduce((a, c) => a + (c.used || 0), 0);
  return (
    <div>
      <div style={{ display: 'flex', gap: 14, marginBottom: 22 }}>
        <StatCard icon="gift" value={rows.filter(c => effStatus(c) === 'active').length} label="Active coupons" />
        <StatCard icon="check-circle" value={totalRedeemed} label="Total redemptions" />
        <StatCard icon="archive" value={rows.filter(c => ['expired', 'inactive'].includes(effStatus(c))).length} label="Expired / off" />
      </div>
      <div style={{ marginBottom: 16 }}><Tabs items={tabs} active={f} onChange={setF} /></div>
      <Panel>
        <div style={{ display: 'grid', gridTemplateColumns: cols, gap: '0 12px', padding: '0 16px', height: 38, alignItems: 'center', borderBottom: '1px solid var(--border)', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)' }}>
          <div>Code</div><div>Campaign</div><div style={{ textAlign: 'right' }}>Discount</div><div>Applies to</div><div>Redemptions</div><div>Status</div><div />
        </div>
        {filtered.length === 0 && <EmptyRow>No coupons here.</EmptyRow>}
        {filtered.map((c, i) => (
          <div key={c.id} style={{ display: 'grid', gridTemplateColumns: cols, gap: '0 12px', padding: '0 16px', minHeight: 56, alignItems: 'center', borderBottom: i < filtered.length - 1 ? '1px solid var(--border)' : 'none' }}>
            <div><span style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 12.5, fontWeight: 600, color: 'var(--fg)', background: 'var(--muted)', padding: '3px 8px', borderRadius: 'var(--radius-sm)', letterSpacing: '.03em' }}>{c.code}</span></div>
            <div style={{ minWidth: 0 }}><div style={{ fontSize: 13, fontWeight: 500, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name}</div><div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>{fmtRange(c.from, c.to)}</div></div>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--primary)', textAlign: 'right' }}>{discLabel(c.kind, c.value)}</div>
            <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)' }}>{dScopeName(c)}</div>
            <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)' }}>{c.used}{c.usageLimit ? ` / ${c.usageLimit}` : ' · ∞'}</div>
            <div><EffBadge it={c} /></div>
            <RowActions onEdit={() => onEdit(c)} onDelete={() => onDelete(c)} />
          </div>
        ))}
      </Panel>
    </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// D. REFERRALS
// ════════════════════════════════════════════════════════════════════════════
const rewardLabel = (r) => r && r.value ? (r.kind === 'percent' ? `${r.value}% off` : `${money(r.value)} credit`) : '—';

const ReferralForm = ({ editing, onClose, onSave }) => {
  const [f, setF] = React.useState(() => editing ? deepClone(editing) : { name: '', status: 'active', from: '', to: '', referrer: { kind: 'amount', value: 25 }, referee: { kind: 'percent', value: 15 }, note: '' });
  const setR = (who, k, v) => setF(s => ({ ...s, [who]: { ...s[who], [k]: k === 'value' ? Number(v) : v } }));
  return (
    <Drawer title={editing ? 'Edit referral reward' : 'New referral reward'} subtitle={editing ? f.name : 'Reward the referrer, the new client, or both'} width={500} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!f.name.trim()} onClick={() => onSave({ ...f, id: f.id || uid('rf') })}>{editing ? 'Save changes' : 'Create reward'}</Button>
      </>}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px 12px' }}>
        <Field label="Reward name" required span={2}><TextInput value={f.name} onChange={(e) => setF(s => ({ ...s, name: e.target.value }))} placeholder="Refer a friend" /></Field>
        <Field label="Status" span={2}><Segmented value={f.status} onChange={(v) => setF(s => ({ ...s, status: v }))} options={[{ id: 'active', label: 'Active' }, { id: 'inactive', label: 'Inactive' }]} /></Field>
        <SectionLabel icon="user-check">Referrer earns</SectionLabel>
        <Field label="Type" span={1}><Segmented value={f.referrer.kind} onChange={(v) => setR('referrer', 'kind', v)} options={KIND_OPTS} /></Field>
        <Field label={f.referrer.kind === 'percent' ? 'Percent' : 'Credit $'} span={1}><NumberInput value={f.referrer.value} onChange={(e) => setR('referrer', 'value', e.target.value)} min={0} /></Field>
        <SectionLabel icon="user-plus">New client gets</SectionLabel>
        <Field label="Type" span={1}><Segmented value={f.referee.kind} onChange={(v) => setR('referee', 'kind', v)} options={KIND_OPTS} /></Field>
        <Field label={f.referee.kind === 'percent' ? 'Percent' : 'Amount $'} span={1}><NumberInput value={f.referee.value} onChange={(e) => setR('referee', 'value', e.target.value)} min={0} /></Field>
        <RangeFields from={f.from} to={f.to} onFrom={(v) => setF(s => ({ ...s, from: v }))} onTo={(v) => setF(s => ({ ...s, to: v }))} />
        <Field label="Note" span={2}><TextInput value={f.note} onChange={(e) => setF(s => ({ ...s, note: e.target.value }))} placeholder="How the reward is issued…" /></Field>
      </div>
    </Drawer>
  );
};

const ReferralsView = ({ rows, events, onEdit, onDelete }) => (
  <div>
    <div style={{ padding: '11px 14px', background: 'var(--status-warning-subtle)', border: '1px solid color-mix(in srgb, var(--status-warning) 30%, transparent)', borderRadius: 'var(--radius-lg)', marginBottom: 20, display: 'flex', gap: 10, alignItems: 'flex-start' }}>
      <Icon name="alert-triangle" size={15} color="var(--status-warning)" style={{ marginTop: 1, flexShrink: 0 }} />
      <span style={{ fontSize: 12.5, color: 'var(--fg-secondary)', lineHeight: 1.5 }}>Referral and prompt-pay rewards can carry legal limits in healthcare (anti-kickback / usual-and-customary rules). Confirm your practice's policy before offering rewards for services billed to insurers or government programs.</span>
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 16, marginBottom: 28 }}>
      {rows.map(r => (
        <Panel key={r.id} style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <span style={{ width: 36, height: 36, borderRadius: 'var(--radius-md)', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="share-2" size={16} color="var(--primary)" /></span>
              <div style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--fg)' }}>{r.name}</div>
            </div>
            <EffBadge it={r} />
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <div style={{ flex: 1, background: 'var(--muted)', borderRadius: 'var(--radius-md)', padding: '10px 12px' }}>
              <div style={{ fontSize: 11, color: 'var(--fg-tertiary)', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 3 }}>Referrer</div>
              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--fg)' }}>{rewardLabel(r.referrer)}</div>
            </div>
            <div style={{ flex: 1, background: 'var(--muted)', borderRadius: 'var(--radius-md)', padding: '10px 12px' }}>
              <div style={{ fontSize: 11, color: 'var(--fg-tertiary)', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 3 }}>New client</div>
              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--fg)' }}>{rewardLabel(r.referee)}</div>
            </div>
          </div>
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--fg-secondary)', lineHeight: 1.5 }}>{r.note}</p>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 12, borderTop: '1px solid var(--border)' }}>
            <span style={{ fontSize: 12, color: 'var(--fg-tertiary)' }}>{fmtRange(r.from, r.to)}</span>
            <RowActions onEdit={() => onEdit(r)} onDelete={() => onDelete(r)} />
          </div>
        </Panel>
      ))}
    </div>
    <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--fg)', marginBottom: 12 }}>Referral activity</div>
    <Panel>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 130px 110px', gap: '0 12px', padding: '0 16px', height: 38, alignItems: 'center', borderBottom: '1px solid var(--border)', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)' }}>
        <div>Referrer</div><div>New client</div><div>Reward</div><div>Date</div><div>Status</div>
      </div>
      {events.length === 0 && <EmptyRow>No referral activity yet.</EmptyRow>}
      {events.map((e, i) => {
        const rw = rows.find(r => r.id === e.rewardId);
        return (
          <div key={e.id} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 130px 110px', gap: '0 12px', padding: '0 16px', minHeight: 52, alignItems: 'center', borderBottom: i < events.length - 1 ? '1px solid var(--border)' : 'none' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Avatar name={clientName(e.referrer)} size={26} /><span style={{ fontSize: 13, color: 'var(--fg)' }}>{clientName(e.referrer)}</span></div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Avatar name={clientName(e.referee)} size={26} /><span style={{ fontSize: 13, color: 'var(--fg)' }}>{clientName(e.referee)}</span></div>
            <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)' }}>{rw ? rw.name : '—'}</div>
            <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)' }}>{fmtISO(e.date)}</div>
            <div><Badge status={e.status === 'issued' ? 'active' : 'pending'} label={e.status === 'issued' ? 'Issued' : 'Pending'} /></div>
          </div>
        );
      })}
    </Panel>
  </div>
);

// ════════════════════════════════════════════════════════════════════════════
// SCREEN
// ════════════════════════════════════════════════════════════════════════════
const DiscountsScreen = ({ route = 'overview', onNavigate }) => {
  const [data, setData] = React.useState(() => discStore.load());
  const [modal, setModal] = React.useState(null); // { kind, editing }
  const [del, setDel] = React.useState(null);     // { key, item, label }
  const persist = (next) => { setData(next); discStore.save(next); };
  const upsert = (key, item) => {
    const list = data[key]; const idx = list.findIndex(x => x.id === item.id); const isNew = idx < 0;
    persist({ ...data, [key]: idx >= 0 ? list.map(x => x.id === item.id ? item : x) : [...list, item] }); setModal(null);
    if (window.logAudit) {
      const label = { lineDiscounts:'line discount', invoiceDiscounts:'invoice discount', coupons:'coupon', referrals:'referral reward' }[key] || 'discount';
      window.logAudit({ action: isNew ? 'created' : 'changed', resourceType: 'Discounts', resource: item.name || item.code || '—', page: `Discounts › ${label}s`, summary: `${isNew ? 'Created' : 'Updated'} ${label} "${item.name || item.code || ''}"` });
    }
  };
  const remove = () => {
    const label = { lineDiscounts:'line discount', invoiceDiscounts:'invoice discount', coupons:'coupon', referrals:'referral reward' }[del.key] || 'discount';
    if (window.logAudit) window.logAudit({ action: 'deleted', resourceType: 'Discounts', resource: del.item.name || del.item.code || '—', page: 'Discounts', summary: `Deleted ${label} "${del.item.name || del.item.code || ''}"` });
    persist({ ...data, [del.key]: data[del.key].filter(x => x.id !== del.item.id) }); setDel(null);
  };

  // Route ⇄ tab sync (Appointments pattern): sidebar submenu → tab; tab → route.
  const ROUTE_TAB = { overview: 'line', line: 'line', invoice: 'invoice', coupons: 'coupons', referrals: 'referrals' };
  const [localTab, setLocalTab] = React.useState('line');
  const tab = onNavigate ? (ROUTE_TAB[route] || 'line') : localTab;
  const goTab = (t) => onNavigate ? onNavigate(t === 'line' ? 'discounts' : 'discounts.' + t) : setLocalTab(t);
  const tabs = [
    { id: 'line',      label: 'Line discounts',    count: data.lineDiscounts.length },
    { id: 'invoice',   label: 'Invoice discounts', count: data.invoiceDiscounts.length },
    { id: 'coupons',   label: 'Coupons',           count: data.coupons.length },
    { id: 'referrals', label: 'Referrals',         count: data.referrals.length },
  ];
  const HEAD = {
    line:      { sub: 'Per-service discounts applied automatically to matching invoice lines', kind: 'line', add: 'Add line discount' },
    invoice:   { sub: 'Automatic % off the invoice subtotal once it crosses an amount band', kind: 'invoice', add: 'Add invoice discount' },
    coupons:   { sub: 'Promo codes clients enter at checkout — one coupon per invoice', kind: 'coupon', add: 'Add coupon' },
    referrals: { sub: 'Reward clients for referrals — credit the referrer, discount the new client, or both', kind: 'referral', add: 'Add referral reward' },
  };

  let view, form;
  if (tab === 'invoice') {
    view = <InvoiceDiscountsView rows={data.invoiceDiscounts} groups={data.groups} onEdit={(d) => setModal({ kind: 'invoice', editing: d })} onDelete={(d) => setDel({ key: 'invoiceDiscounts', item: d, label: 'invoice discount' })} />;
    form = modal?.kind === 'invoice' && <InvoiceForm editing={modal.editing} groups={data.groups} onClose={() => setModal(null)} onSave={(x) => upsert('invoiceDiscounts', x)} />;
  } else if (tab === 'coupons') {
    view = <CouponsView rows={data.coupons} onEdit={(d) => setModal({ kind: 'coupon', editing: d })} onDelete={(d) => setDel({ key: 'coupons', item: d, label: 'coupon' })} />;
    form = modal?.kind === 'coupon' && <CouponForm editing={modal.editing} onClose={() => setModal(null)} onSave={(x) => upsert('coupons', x)} />;
  } else if (tab === 'referrals') {
    view = <ReferralsView rows={data.referrals} events={data.events} onEdit={(d) => setModal({ kind: 'referral', editing: d })} onDelete={(d) => setDel({ key: 'referrals', item: d, label: 'referral reward' })} />;
    form = modal?.kind === 'referral' && <ReferralForm editing={modal.editing} onClose={() => setModal(null)} onSave={(x) => upsert('referrals', x)} />;
  } else {
    view = <LineDiscountsView rows={data.lineDiscounts} onEdit={(d) => setModal({ kind: 'line', editing: d })} onDelete={(d) => setDel({ key: 'lineDiscounts', item: d, label: 'line discount' })} />;
    form = modal?.kind === 'line' && <LineForm editing={modal.editing} onClose={() => setModal(null)} onSave={(x) => upsert('lineDiscounts', x)} />;
  }

  return (
    <div style={{ height: '100%', overflowY: 'auto' }}>
      <BillingAnim />
      <div style={{ padding: '28px 28px 40px' }}>
        <PageHeader title="Discounts" subtitle={HEAD[tab].sub} settingsCat="discounts" onNavigate={onNavigate}>
          <Button variant="primary" icon="plus" size="sm" onClick={() => setModal({ kind: HEAD[tab].kind })}>{HEAD[tab].add}</Button>
        </PageHeader>
        <div style={{ marginBottom: 20 }}><SectionTabs items={tabs} active={tab} onChange={goTab} /></div>
        {view}
      </div>
      {form}
      {del && <ConfirmDelete label={del.label} name={del.item.name || del.item.code} onClose={() => setDel(null)} onConfirm={remove} />}
    </div>
  );
};

Object.assign(window, { DiscountsScreen, discStore });
