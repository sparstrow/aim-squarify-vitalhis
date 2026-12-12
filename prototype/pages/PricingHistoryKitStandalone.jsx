// pages/PricingHistoryKitStandalone.jsx — service price history + dated / scheduled price changes.
// Loads after BillingKitUiKit.jsx (Drawer, Dialog, DateField, Toggle, money, fmtISO,
// fmtRange, BK_TODAY, BillingAnim) and before Rates.jsx.
// Used by: Services.jsx (PriceChangeDialog when a price is edited) and
// Rates.jsx (PriceHistoryDrawer on the Price list). Docs: docs/services + docs/rates.

const PH_TODAY = window.TODAY_ISO || '2026-07-06';
const phDayBefore = (iso) => { const [y, m, d] = iso.split('-').map(Number); const dt = new Date(y, m - 1, d - 1); return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`; };

// Every service has a price timeline; services created before this feature get a
// synthetic "initial price" entry derived from their flat fields.
const priceHistoryOf = (s) => {
  const h = (s.priceHistory && s.priceHistory.length) ? deepClone(s.priceHistory)
    : [{ id: 'ph-seed-' + s.id, price: s.price, from: '', to: '', allowLineDiscount: s.allowLineDiscount !== false, allowInvoiceDiscount: s.allowInvoiceDiscount !== false, applyTo: 'future', reason: 'Initial catalog price', changedBy: '', changedAt: '' }];
  return h.sort((a, b) => ((a.from || '0000') < (b.from || '0000') ? -1 : 1));
};
const phStatus = (e, today = PH_TODAY) => (e.to && e.to < today) ? 'past' : (e.from && e.from > today) ? 'scheduled' : 'current';
const currentPriceEntry = (s) => priceHistoryOf(s).filter(e => phStatus(e) === 'current').pop() || null;
const scheduledPriceEntries = (s) => priceHistoryOf(s).filter(e => phStatus(e) === 'scheduled');

// Apply a price change to a service and return the updated service.
// change: { price, from (''=today), to (''=ongoing), applyTo: future|unbilled,
//           reason, allowLineDiscount, allowInvoiceDiscount }
// Closes the superseded entry the day before, drops scheduled entries the new
// one overrides, and only touches the flat price/flags when effective today.
const applyPriceChange = (svc, change) => {
  const from = change.from || PH_TODAY;
  let hist = priceHistoryOf(svc)
    .filter(e => !(e.from && e.from >= from && phStatus(e) !== 'past'))
    .map(e => (!e.to || e.to >= from) ? { ...e, to: phDayBefore(from) } : e);
  const entry = {
    id: uid('ph'), price: Number(change.price), from, to: change.to || '',
    allowLineDiscount: change.allowLineDiscount !== false, allowInvoiceDiscount: change.allowInvoiceDiscount !== false,
    applyTo: change.applyTo || 'future', reason: change.reason || '', changedBy: 'You', changedAt: PH_TODAY,
    userTo: change.to || '',
  };
  hist.push(entry);
  const next = { ...svc, priceHistory: phRechain(hist) };
  if (from <= PH_TODAY) { next.price = entry.price; next.allowLineDiscount = entry.allowLineDiscount; next.allowInvoiceDiscount = entry.allowInvoiceDiscount; }
  return next;
};

// Recompute the `to` chain: each entry ends the day before the next one starts;
// the last entry keeps a user-set end date, otherwise runs ongoing. Self-heals
// timelines left with a dangling `to` after a scheduled change is cancelled.
const phRechain = (hist) => {
  const sorted = hist.slice().sort((a, b) => ((a.from || '0000') < (b.from || '0000') ? -1 : 1));
  return sorted.map((e, i) => {
    const next = sorted[i + 1];
    if (next) return { ...e, to: phDayBefore(next.from) };
    return { ...e, to: e.userTo || '' };
  });
};

const APPLY_TO_OPTS = [
  { id: 'future', label: 'New bookings only', hint: 'Sessions already booked keep the price they were booked at.' },
  { id: 'unbilled', label: 'Also reprice booked, uninvoiced sessions', hint: 'Scheduled sessions on/after the start date move to the new price. Sessions already invoiced are never changed — adjust those with a credit note.' },
];
const ApplyToPicker = ({ value, onChange }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
    {APPLY_TO_OPTS.map(o => (
      <label key={o.id} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', borderRadius: 'var(--radius-md)', cursor: 'pointer', border: `1px solid ${value === o.id ? 'var(--primary)' : 'var(--border)'}`, background: value === o.id ? 'color-mix(in srgb, var(--primary) 6%, transparent)' : 'var(--bg-surface)', transition: 'border-color var(--dur-fast) var(--ease-standard), background var(--dur-fast) var(--ease-standard)' }}>
        <input type="radio" name="ph-applyto" checked={value === o.id} onChange={() => onChange(o.id)} style={{ accentColor: 'var(--primary)', marginTop: 2, width: 14, height: 14, flexShrink: 0 }} />
        <span style={{ minWidth: 0 }}>
          <span style={{ display: 'block', fontSize: 13, fontWeight: 500, color: 'var(--fg)' }}>{o.label}</span>
          <span style={{ display: 'block', fontSize: 12, color: 'var(--fg-tertiary)', lineHeight: 1.45, marginTop: 2 }}>{o.hint}</span>
        </span>
      </label>
    ))}
  </div>
);

// Plain-language recap of the change the user is about to schedule/apply.
const PhSummary = ({ price, from, to, applyTo, allowLine = true, allowInvoice = true, requireFrom = false }) => {
  if (!(Number(price) > 0) || (requireFrom && !from)) return null;
  const scope = applyTo === 'unbilled' ? 'New bookings — plus already-booked, uninvoiced sessions —' : 'New bookings';
  const blocked = [!allowLine && 'line', !allowInvoice && 'invoice'].filter(Boolean);
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '11px 13px', borderRadius: 'var(--radius-md)', background: 'color-mix(in srgb, var(--primary) 7%, transparent)', border: '1px solid color-mix(in srgb, var(--primary) 30%, var(--border))' }}>
      <Icon name="info" size={14} color="var(--primary)" />
      <span style={{ fontSize: 12.5, lineHeight: 1.55, color: 'var(--fg-secondary)', minWidth: 0 }}>
        {scope} from <b style={{ color: 'var(--fg)', fontWeight: 600 }}>{from ? fmtISO(from) : 'today'}</b> will be priced at <b style={{ color: 'var(--fg)', fontWeight: 600 }}>{money(price)}</b>{to ? <> until <b style={{ color: 'var(--fg)', fontWeight: 600 }}>{fmtISO(to)}</b></> : ', ongoing until changed again'}.
        {applyTo !== 'unbilled' && <> Sessions already booked keep their current price.</>}
        {blocked.length > 0 && <> While in effect, {blocked.join(' and ')} discounts are blocked.</>}
      </span>
    </div>
  );
};

// ── Dialog shown when a service's price is edited (Services › Edit service) ─────
const PriceChangeDialog = ({ serviceName, oldPrice, newPrice, onCancel, onConfirm }) => {
  const [when, setWhen] = React.useState('now'); // now | date
  const [from, setFrom] = React.useState('');
  const [applyTo, setApplyTo] = React.useState('future');
  const [reason, setReason] = React.useState('');
  const valid = when === 'now' || !!from;
  return (
    <Dialog title="Apply price change" width={500} onClose={onCancel}
      footer={<>
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!valid} onClick={() => onConfirm({ from: when === 'now' ? '' : from, applyTo, reason })}>Apply price change</Button>
      </>}>
      <BillingAnim />
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '12px 14px', borderRadius: 'var(--radius-md)', background: 'var(--muted)', marginBottom: 16 }}>
        <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{serviceName}</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <span style={{ fontSize: 13.5, color: 'var(--fg-tertiary)', textDecoration: 'line-through' }}>{money(oldPrice)}</span>
          <Icon name="arrow-right" size={13} color="var(--fg-tertiary)" />
          <span style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--fg)' }}>{money(newPrice)}</span>
        </span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <Field label="New price starts">
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <Segmented value={when} onChange={setWhen} options={[{ id: 'now', label: 'Immediately' }, { id: 'date', label: 'On a date' }]} />
            {when === 'date' && <div style={{ width: 180 }}><DateField value={from} onChange={setFrom} placeholder="Start date…" /></div>}
          </div>
        </Field>
        <Field label="Booked sessions"><ApplyToPicker value={applyTo} onChange={setApplyTo} /></Field>
        <Field label="Reason (optional)" hint="Recorded with the change in the audit log and price history.">
          <TextInput value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Annual rate review…" />
        </Field>
        <PhSummary price={newPrice} from={when === 'date' ? from : ''} to="" applyTo={applyTo} requireFrom={when === 'date'} />
      </div>
    </Dialog>
  );
};

// ── Schedule / edit a price change from the Price list drawer ───────────────────
const PriceScheduleForm = ({ service, editing, onClose, onSave }) => {
  const [f, setF] = React.useState(() => editing
    ? { price: editing.price, from: editing.from, to: editing.to || '', applyTo: editing.applyTo || 'future', reason: editing.reason || '', allowLineDiscount: editing.allowLineDiscount !== false, allowInvoiceDiscount: editing.allowInvoiceDiscount !== false }
    : { price: service.price, from: '', to: '', applyTo: 'future', reason: '', allowLineDiscount: service.allowLineDiscount !== false, allowInvoiceDiscount: service.allowInvoiceDiscount !== false });
  const set = (k) => (v) => setF(s => ({ ...s, [k]: v?.target ? v.target.value : v }));
  const valid = f.from && Number(f.price) > 0;
  return (
    <Dialog title={editing ? 'Edit scheduled change' : 'Schedule price change'} width={500} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="check" disabled={!valid} onClick={() => onSave({ ...f, price: Number(f.price) })}>{editing ? 'Save change' : 'Schedule change'}</Button>
      </>}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px 12px' }}>
        <Field label="New price" required span={2}><TextInput value={f.price} onChange={set('price')} placeholder="120" /></Field>
        <Field label="Start date" required span={1}><DateField value={f.from} onChange={set('from')} placeholder="Start date…" /></Field>
        <Field label="End date" hint="Leave empty for ongoing" span={1}><DateField value={f.to} onChange={set('to')} placeholder="Ongoing" /></Field>
        <div style={{ gridColumn: 'span 2' }}><Field label="Booked sessions"><ApplyToPicker value={f.applyTo} onChange={set('applyTo')} /></Field></div>
        <SectionLabel icon="shield">Discount permissions while this price is in effect</SectionLabel>
        <div style={{ gridColumn: 'span 2', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Toggle checked={f.allowLineDiscount} onChange={set('allowLineDiscount')} label="Allow line discounts" />
          <Toggle checked={f.allowInvoiceDiscount} onChange={set('allowInvoiceDiscount')} label="Allow invoice discounts" />
        </div>
        <Field label="Reason (optional)" hint="Recorded with the change in the audit log." span={2}>
          <TextInput value={f.reason} onChange={set('reason')} placeholder="Annual rate review…" />
        </Field>
        <div style={{ gridColumn: 'span 2' }}><PhSummary price={f.price} from={f.from} to={f.to} applyTo={f.applyTo} allowLine={f.allowLineDiscount} allowInvoice={f.allowInvoiceDiscount} requireFrom /></div>
      </div>
    </Dialog>
  );
};

const PH_BADGE = { current: { status: 'active', label: 'Current' }, scheduled: { status: 'sent', label: 'Scheduled' }, past: { status: 'draft', label: 'Past' } };
const PhFlag = ({ ok, icon, what }) => (
  <span title={ok ? `${what} discounts allowed` : `${what} discounts blocked`} style={{ display: 'inline-flex' }}><Icon name={icon} size={13} color={ok ? 'var(--status-success)' : 'var(--neutral-300)'} /></span>
);

// ── Price history & management drawer (opened from Rates › Price list) ──────────
const PriceHistoryDrawer = ({ serviceId, onClose, onSaved }) => {
  const [, setBump] = React.useState(0);
  const [form, setForm] = React.useState(null); // { editing? }
  const [del, setDel] = React.useState(null);   // history entry
  const store = window.svcStore.load();
  const svc = store.services.find(s => s.id === serviceId);
  if (!svc) return null;
  const hist = priceHistoryOf(svc).slice().reverse(); // newest first
  const persistSvc = (next, summary) => {
    const d = window.svcStore.load();
    d.services = d.services.map(s => s.id === next.id ? next : s);
    window.svcStore.save(d);
    setBump(b => b + 1); onSaved && onSaved();
    if (window.logAudit) window.logAudit({ action: 'changed', resourceType: 'Rates', resource: svc.name, page: 'Pricing › Price list', summary });
  };
  const saveForm = (f) => {
    if (form.editing) {
      const next = { ...svc, priceHistory: phRechain(priceHistoryOf(svc).map(e => e.id === form.editing.id ? { ...e, ...f, userTo: f.to || '', changedBy: 'You', changedAt: PH_TODAY } : e)) };
      persistSvc(next, `Edited scheduled price change for "${svc.name}": ${money(f.price)} from ${fmtISO(f.from)}`);
    } else {
      const next = applyPriceChange(svc, f);
      persistSvc(next, `Price change for "${svc.name}": ${money(svc.price)} → ${money(f.price)} from ${fmtISO(f.from)}${f.reason ? ` — ${f.reason}` : ''}`);
    }
    setForm(null);
  };
  const removeEntry = () => {
    const next = { ...svc, priceHistory: phRechain(priceHistoryOf(svc).filter(e => e.id !== del.id)) };
    if (currentPriceEntry(next)) next.price = currentPriceEntry(next).price;
    persistSvc(next, `Cancelled scheduled price change for "${svc.name}" (${money(del.price)} from ${fmtISO(del.from)})`);
    setDel(null);
  };
  const cols = '90px 1fr 1fr 64px 92px 72px';
  return (
    <Drawer title="Price history" subtitle={`${svc.name} · current ${money(svc.price)}`} width={620} onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Close</Button>
        <Button variant="primary" icon="plus" onClick={() => setForm({})}>Schedule price change</Button>
      </>}>
      <BillingAnim />
      <div style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', overflow: 'hidden' }}>
        <div style={{ display: 'grid', gridTemplateColumns: cols, gap: '0 10px', padding: '0 14px', height: 34, alignItems: 'center', borderBottom: '1px solid var(--border)', fontSize: 10.5, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)' }}>
          <div style={{ textAlign: 'right' }}>Price</div><div>Start</div><div>End</div><div style={{ textAlign: 'center' }}>Disc.</div><div>Status</div><div />
        </div>
        {hist.map((e, i) => {
          const st = phStatus(e); const b = PH_BADGE[st];
          return (
            <div key={e.id} style={{ display: 'grid', gridTemplateColumns: cols, gap: '0 10px', padding: '10px 14px', alignItems: 'center', borderBottom: i < hist.length - 1 ? '1px solid var(--border)' : 'none', opacity: st === 'past' ? .62 : 1 }}>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--fg)', textAlign: 'right' }}>{money(e.price)}</div>
              <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)' }}>{e.from ? fmtISO(e.from) : 'Always'}</div>
              <div style={{ fontSize: 12.5, color: 'var(--fg-secondary)' }}>{e.to ? fmtISO(e.to) : 'Ongoing'}</div>
              <div style={{ display: 'flex', gap: 5, justifyContent: 'center' }}>
                <PhFlag ok={e.allowLineDiscount !== false} icon="tag" what="Line" />
                <PhFlag ok={e.allowInvoiceDiscount !== false} icon="percent" what="Invoice" />
              </div>
              <div><Badge status={b.status} label={b.label} /></div>
              <div style={{ display: 'flex', gap: 5, justifyContent: 'flex-end' }}>
                {st === 'scheduled' && <IconBtn icon="edit-2" size={26} title="Edit scheduled change" onClick={() => setForm({ editing: e })} />}
                {st === 'scheduled' && <IconBtn icon="trash-2" size={26} title="Cancel scheduled change" danger onClick={() => setDel(e)} />}
              </div>
              {(e.reason || e.applyTo === 'unbilled') && (
                <div style={{ gridColumn: '1 / -1', marginTop: 4, fontSize: 11.5, color: 'var(--fg-tertiary)', lineHeight: 1.4 }}>
                  {e.applyTo === 'unbilled' && <span>Repriced booked, uninvoiced sessions. </span>}{e.reason}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div style={{ marginTop: 12, fontSize: 12, color: 'var(--fg-tertiary)', display: 'flex', gap: 6, lineHeight: 1.5 }}>
        <span style={{ flexShrink: 0, marginTop: 1 }}><Icon name="info" size={12} /></span>
        <span>Every change is written to the audit log. Invoiced sessions never reprice retroactively — issue a credit note to adjust billed amounts.</span>
      </div>
      {form && <PriceScheduleForm service={svc} editing={form.editing} onClose={() => setForm(null)} onSave={saveForm} />}
      {del && (
        <Dialog title="Cancel scheduled change?" onClose={() => setDel(null)}
          footer={<>
            <Button variant="secondary" onClick={() => setDel(null)}>Keep it</Button>
            <Button variant="danger" icon="trash-2" onClick={removeEntry}>Cancel change</Button>
          </>}>
          <p style={{ margin: 0, fontSize: 13.5, color: 'var(--fg-secondary)', lineHeight: 1.55 }}>
            <strong style={{ color: 'var(--fg)' }}>{money(del.price)} from {fmtISO(del.from)}</strong> will not take effect. The current price stays in place.
          </p>
        </Dialog>
      )}
    </Drawer>
  );
};

Object.assign(window, { priceHistoryOf, phStatus, currentPriceEntry, scheduledPriceEntries, applyPriceChange, PriceChangeDialog, PriceScheduleForm, PriceHistoryDrawer });
