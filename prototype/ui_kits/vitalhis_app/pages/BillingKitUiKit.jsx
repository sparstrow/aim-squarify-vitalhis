// pages/BillingKit.jsx — shared primitives + pricing engine for Rates & Discounts.
// Loads after LocationKit (Field/Select/TextInput/uid/deepClone…) and before
// Rates.jsx / Discounts.jsx.  Exposes: Drawer, Dialog, ConfirmDelete, RowActions,
// DateField, RangeFields, EffBadge, money/pct/date fmt, effStatus, and the rate
// resolution + discount-permission helpers documented in docs/rates + docs/discounts.

// ── "now" — shared across the app (StaffKit seeds it; fall back for safety) ──────
const BK_TODAY = window.TODAY_ISO || '2026-07-06';

// ── formatters ──────────────────────────────────────────────────────────────────
const money = (n) => '$' + Number(n || 0).toFixed(2);
const pct = (n) => (n > 0 ? '+' : '') + Number(n || 0) + '%';
const fmtISO = (iso) => {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
};
// A compact "1 Jan 2026 → Ongoing" effective-window label.
const fmtRange = (from, to) => `${from ? fmtISO(from) : 'Always'} → ${to ? fmtISO(to) : 'Ongoing'}`;

// ── lifecycle status derived from status + effective dates ───────────────────────
// 'inactive' (turned off) · 'expired' (past its end) · 'scheduled' (not started) · 'active'
const effStatus = (it, today = BK_TODAY) => {
  if (it.status === 'inactive') return 'inactive';
  if (it.to && it.to < today) return 'expired';
  if (it.from && it.from > today) return 'scheduled';
  return 'active';
};
const EFF_BADGE = {
  active:    { status: 'active',  label: 'Active' },
  scheduled: { status: 'sent',    label: 'Scheduled' },
  expired:   { status: 'draft',   label: 'Expired' },
  inactive:  { status: 'draft',   label: 'Inactive' },
};
const EffBadge = ({ it }) => { const s = EFF_BADGE[effStatus(it)]; return <Badge status={s.status} label={s.label} />; };
const withinDates = (from, to, today = BK_TODAY) => (!from || from <= today) && (!to || to >= today);

// ── one-time animation styles (billing-scoped names, no collision) ───────────────
const BillingAnim = () => (
  <style>{`@keyframes bkFade{from{opacity:0}to{opacity:1}}@keyframes bkPop{from{transform:scale(.97);opacity:.5}to{transform:scale(1);opacity:1}}@keyframes bkIn{from{transform:translateX(100%)}to{transform:translateX(0)}}@keyframes bkOut{from{transform:translateX(0)}to{transform:translateX(100%)}}@media (prefers-reduced-motion:reduce){[style*="bkIn"],[style*="bkOut"],[style*="bkPop"]{animation:none!important}}`}</style>
);

// ── right slide-in drawer (create/edit forms) — mirrors Services' SvcModal ───────
const Drawer = ({ title, subtitle, width = 500, onClose, footer, children }) => {
  const [closing, setClosing] = React.useState(false);
  const close = React.useCallback(() => { if (closing) return; setClosing(true); setTimeout(onClose, 220); }, [closing, onClose]);
  React.useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 200 }} role="dialog" aria-label={title}>
      <div onClick={close} style={{ position: 'absolute', inset: 0, background: 'rgba(15,23,42,.42)', backdropFilter: 'blur(2px)', animation: closing ? 'bkFade 200ms ease reverse forwards' : 'bkFade 200ms ease' }} />
      <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: `min(${width}px, 100vw)`, display: 'flex', flexDirection: 'column', background: 'var(--bg-surface)', borderLeft: '1px solid var(--border)', boxShadow: 'var(--shadow-xl)', overflow: 'hidden', animation: closing ? 'bkOut 220ms cubic-bezier(.4,0,.7,.3) forwards' : 'bkIn 320ms cubic-bezier(.16,.84,.36,1)' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '18px 20px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, color: 'var(--fg)', margin: 0 }}>{title}</h2>
            {subtitle && <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--fg-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{subtitle}</p>}
          </div>
          <button onClick={close} title="Close" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, flexShrink: 0, borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg-surface)', color: 'var(--fg-secondary)', cursor: 'pointer' }}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <div style={{ padding: 20, overflowY: 'auto', flex: 1 }}>{children}</div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, padding: '14px 20px', borderTop: '1px solid var(--border)', flexShrink: 0 }}>{footer}</div>
      </div>
    </div>
  );
};

// ── centered dialog — confirmations only ─────────────────────────────────────────
const Dialog = ({ title, onClose, footer, children, width = 440 }) => (
  <div style={{ position: 'fixed', inset: 0, zIndex: 210, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }} role="dialog" aria-label={title}>
    <div onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'rgba(15,23,42,.42)', backdropFilter: 'blur(2px)', animation: 'bkFade 150ms ease' }} />
    <div style={{ position: 'relative', width, maxWidth: '94vw', background: 'var(--bg-surface)', borderRadius: 'var(--radius-2xl)', boxShadow: 'var(--shadow-xl)', overflow: 'hidden', animation: 'bkPop 180ms cubic-bezier(0.32,0.72,0,1)' }}>
      <div style={{ padding: '18px 22px', borderBottom: '1px solid var(--border)' }}>
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, color: 'var(--fg)', margin: 0 }}>{title}</h2>
      </div>
      <div style={{ padding: '20px 22px' }}>{children}</div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, padding: '14px 22px', borderTop: '1px solid var(--border)' }}>{footer}</div>
    </div>
  </div>
);

const ConfirmDelete = ({ label, name, onClose, onConfirm }) => (
  <Dialog title={`Delete ${label}?`} onClose={onClose}
    footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button variant="danger" icon="trash-2" onClick={onConfirm}>Delete</Button>
    </>}>
    <p style={{ margin: 0, fontSize: 13.5, color: 'var(--fg-secondary)', lineHeight: 1.55 }}>
      <strong style={{ color: 'var(--fg)' }}>{name}</strong> will be permanently removed. This action cannot be undone.
    </p>
  </Dialog>
);

const RowActions = ({ onEdit, onDelete }) => (
  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
    <IconBtn icon="edit-2" size={28} title="Edit" onClick={onEdit} />
    <IconBtn icon="trash-2" size={28} title="Delete" danger onClick={onDelete} />
  </div>
);

// ── DS date pickers — always used for date fields (never a raw <input type=date>) ─
const DS_NS = window.VitalHISDesignSystem_865c6e || {};
const DateField = ({ value, onChange, placeholder = 'Select date…', style }) => {
  const DP = DS_NS.DatePicker;
  if (DP) return <DP value={value || ''} onChange={onChange} placeholder={placeholder} style={style} />;
  return <TextInput value={value || ''} onChange={(e) => onChange(e.target.value)} placeholder="YYYY-MM-DD" style={style} />;
};
// Effective-window pair used on every rate/discount form. Empty end = "ongoing".
const RangeFields = ({ from, to, onFrom, onTo }) => (
  <>
    <Field label="Effective from" span={1}><DateField value={from} onChange={onFrom} placeholder="Always" /></Field>
    <Field label="Effective to" hint="Leave empty for ongoing" span={1}><DateField value={to} onChange={onTo} placeholder="Ongoing" /></Field>
  </>
);

// ── small building blocks ────────────────────────────────────────────────────────
// Section card used to frame a table or a panel.
const Panel = ({ children, style }) => (
  <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden', ...style }}>{children}</div>
);
// Empty state inside a panel.
const EmptyRow = ({ children }) => (
  <div style={{ padding: '48px 16px', textAlign: 'center', color: 'var(--fg-tertiary)', fontSize: 13 }}>{children}</div>
);
// Toggle switch (used for allow/disallow discount flags).
const Toggle = ({ checked, onChange, label, hint }) => (
  <label style={{ display: 'flex', alignItems: 'flex-start', gap: 11, cursor: 'pointer' }}>
    <span onClick={(e) => { e.preventDefault(); onChange(!checked); }} style={{ position: 'relative', width: 36, height: 20, borderRadius: 9999, flexShrink: 0, marginTop: 1, background: checked ? 'var(--primary)' : 'var(--neutral-300)', transition: 'background 160ms ease' }}>
      <span style={{ position: 'absolute', top: 2, left: checked ? 18 : 2, width: 16, height: 16, borderRadius: '50%', background: '#fff', boxShadow: 'var(--shadow-sm)', transition: 'left 160ms ease' }} />
    </span>
    <span style={{ minWidth: 0 }}>
      <span style={{ display: 'block', fontSize: 13, fontWeight: 500, color: 'var(--fg)' }}>{label}</span>
      {hint && <span style={{ display: 'block', fontSize: 12, color: 'var(--fg-tertiary)', marginTop: 1, lineHeight: 1.4 }}>{hint}</span>}
    </span>
  </label>
);

// ═══════════════════════════════════════════════════════════════════════════════
// PRICING ENGINE — the resolution logic every screen (and a real invoice) shares.
// ═══════════════════════════════════════════════════════════════════════════════

// Within a rate group, pick the most specific line for a service:
//   service line  ▸  category line  ▸  all-services line.
const groupLineFor = (group, service) => {
  const lines = group.lines || [];
  return lines.find(l => l.scope === 'service' && l.targetId === service.id)
      || lines.find(l => l.scope === 'category' && l.targetId === service.category)
      || lines.find(l => l.scope === 'all')
      || null;
};

// ── LOCATION PRICING (Layer 1) — absolute per-branch/tier prices replacing base ───
// cfg: { mode:'uniform'|'per-location', tiers:[{id,name,desc,branches[]}],
//        overrides:{ [serviceId]: { tiers:{[tierId]:price}, branches:{[branchId]:price} } } }
const locPricingCfg = () => window.LOC_PRICING || window.LOCATION_PRICING || { mode: 'uniform', tiers: [], overrides: {} };
const tierOfBranch = (branchId, cfg = locPricingCfg()) => (cfg.tiers || []).find(t => (t.branches || []).includes(branchId)) || null;
// Pre-rate-card unit price: branch override ▸ tier price ▸ service base.
const locationPriceFor = (service, branchId, cfg = locPricingCfg()) => {
  const base = Number(service.price) || 0;
  if (cfg.mode !== 'per-location' || !branchId) return { price: base, source: 'base', tier: null };
  const ov = (cfg.overrides || {})[service.id] || {};
  if (ov.branches && ov.branches[branchId] != null && ov.branches[branchId] !== '') return { price: Number(ov.branches[branchId]), source: 'location', tier: null };
  const t = tierOfBranch(branchId, cfg);
  if (t && ov.tiers && ov.tiers[t.id] != null && ov.tiers[t.id] !== '') return { price: Number(ov.tiers[t.id]), source: 'tier', tier: t };
  return { price: base, source: 'base', tier: null };
};

// Resolve the effective unit rate for a service in a context.
// ctx: { clientId?, branchId?, date? }.  Returns { base, svcBase, loc, price, adjust, group, line, source }.
// Layers COMPOSE: base ▸ tier price ▸ branch price (locationPriceFor), then the
// client's rate card % applies ON TOP of the resolved location price. Rate cards
// are client-only now — location pricing is absolute, never a card.
const resolveRate = (service, ctx = {}, groups = window.RATE_GROUPS || []) => {
  const today = ctx.date || BK_TODAY;
  const svcBase = Number(service.price) || 0;
  const loc = locationPriceFor(service, ctx.branchId);
  const base = loc.price;
  const activeGroups = groups.filter(g => effStatus(g, today) === 'active');
  const g = ctx.clientId ? activeGroups.find(x => (x.clients || []).includes(ctx.clientId)) : null;
  const line = g ? groupLineFor(g, service) : null;
  if (line) return { base, svcBase, loc, price: base * (1 + line.adjust / 100), adjust: line.adjust, group: g, line, source: g.name };
  return { base, svcBase, loc, price: base, adjust: 0, group: null, line: null, source: loc.source === 'base' ? 'Base price' : loc.source === 'tier' ? `Tier price — ${loc.tier.name}` : 'Location price' };
};

// The single rate group a client resolves to (for display).
const clientGroup = (clientId, groups = window.RATE_GROUPS || []) =>
  groups.find(g => effStatus(g) === 'active' && (g.clients || []).includes(clientId)) || null;

// ── discount permission — MOST-RESTRICTIVE-WINS across service + rate group ───────
const lineDiscountAllowed = (service, group) =>
  (service.allowLineDiscount !== false) && (!group || group.allowLineDiscount !== false);
const invoiceDiscountAllowed = (service, group) =>
  (service.allowInvoiceDiscount !== false) && (!group || group.allowInvoiceDiscount !== false);

// Effective tax rate for a service from the active tax rules (service ▸ category ▸ all).
const taxRateFor = (service, rules = window.TAX_RULES || []) => {
  if (!service.taxable) return 0;
  const active = rules.filter(r => effStatus(r) === 'active');
  const r = active.find(r => r.applies === 'service' && r.targetId === service.id)
        || active.find(r => r.applies === 'category' && r.targetId === service.category)
        || active.find(r => r.applies === 'all');
  return r ? r.rate : 0;
};

// Best invoice-discount % for a subtotal given a client's discount group.
const invoiceDiscountPct = (subtotal, discountGroupId, policies = window.INVOICE_DISCOUNTS || []) => {
  const applicable = policies.filter(p => effStatus(p) === 'active' && (p.group === 'all' || p.group === discountGroupId));
  let best = 0, from = null;
  applicable.forEach(p => (p.tiers || []).forEach(t => {
    if (subtotal >= t.min && (t.max == null || subtotal < t.max) && t.pct > best) { best = t.pct; from = p; }
  }));
  return { pct: best, policy: from };
};

Object.assign(window, {
  BK_TODAY, money, pct, fmtISO, fmtRange, effStatus, EFF_BADGE, EffBadge, withinDates,
  BillingAnim, Drawer, Dialog, ConfirmDelete, RowActions, DateField, RangeFields, Panel, EmptyRow, Toggle,
  groupLineFor, resolveRate, clientGroup, locPricingCfg, tierOfBranch, locationPriceFor, lineDiscountAllowed, invoiceDiscountAllowed, taxRateFor, invoiceDiscountPct,
});
