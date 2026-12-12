// AdvancedFilter — VitalHIS condition-builder for any list/table that has
// outgrown the enumerable-facet checklists of QuickFilter / FilterDrawer.
// A single trigger opens a right-side drawer where the user assembles an
// AND/OR set of typed conditions — [field] [operator] [value] — with operators
// derived from each field's kind (enum / text / date / number).
//
// UNIFIED MODEL (see docs/appointments): AdvancedFilter speaks the same field
// vocabulary as QuickFilter. Opening it pre-populates from the current quick
// chips (via AdvancedFilterModel.fromQuick); on Apply the host decides — if the
// result is "simple" (all AND, all enum is/is-not) it round-trips back to quick
// chips (AdvancedFilterModel.toQuick + isSimple), otherwise it stays advanced.
// One filter state, one source of truth — never two parallel truths.
//
// Controlled: host owns `value` ({ match, conditions }) and gets a new model
// from onApply. Pure helpers live on AdvancedFilterModel so the host can filter
// rows, count previews, and round-trip saved views without importing the UI.

const { useState, useEffect, useRef, useMemo, useLayoutEffect } = React;

/* ── operator catalogue, per field kind ───────────────────────────────── */
// [opKey, label]. Enum shows "is / is any of" dynamically from value length.
const AF_OPS = {
  enum: [['any', 'is'], ['none', 'is not']],
  text: [['contains', 'contains'], ['ncontains', "doesn't contain"], ['is', 'is'], ['nis', 'is not']],
  date: [['on', 'is on'], ['before', 'is before'], ['after', 'is after'], ['between', 'is between']],
  number: [['eq', '='], ['neq', '≠'], ['gt', '>'], ['lt', '<'], ['between', 'between']],
};
const AF_DEFAULT_OP = { enum: 'any', text: 'contains', date: 'on', number: 'eq' };

/* ── day-timestamp helpers for date comparisons ───────────────────────── */
const afDayMs = (d) => { const x = d instanceof Date ? d : new Date(d); return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(); };
const afISOms = (iso) => { if (!iso) return null; const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };

/* ══════════════════════════════════════════════════════════════════════
   PURE MODEL — no React, exported for the host (filtering / counts / views)
   ══════════════════════════════════════════════════════════════════════ */
const AdvancedFilterModel = {
  EMPTY: { match: 'all', rules: [] },

  /** A rule is a leaf condition or a nested group ({ kind:'group', match, rules }). */
  isGroup(r) { return r && r.kind === 'group'; },

  /** A condition the user has actually filled in enough to evaluate. */
  isComplete(c, kind) {
    if (kind === 'enum') return Array.isArray(c.value) && c.value.length > 0;
    if (c.op === 'between') return c.value !== '' && c.value !== null && c.value2 !== '' && c.value2 !== null;
    return c.value !== '' && c.value !== null && c.value !== undefined;
  },

  /** Total leaf conditions across the whole tree — the toolbar badge count. */
  count(group) {
    if (!group || !group.rules) return 0;
    return group.rules.reduce((n, r) => n + (this.isGroup(r) ? this.count(r) : 1), 0);
  },

  /** True if any leaf under this group is complete (used to skip empty groups). */
  hasComplete(group, fields) {
    const kindOf = (k) => (fields.find((f) => f.key === k) || {}).kind || 'text';
    return (group.rules || []).some((r) => this.isGroup(r) ? this.hasComplete(r, fields) : this.isComplete(r, kindOf(r.field)));
  },

  /** Recursively evaluate a group against a record (AND for 'all', OR for 'any'). */
  matchesGroup(record, group, fields, valueOf) {
    const kindOf = (k) => (fields.find((f) => f.key === k) || {}).kind || 'text';
    const tests = [];
    for (const r of (group.rules || [])) {
      if (this.isGroup(r)) { if (this.hasComplete(r, fields)) tests.push(() => this.matchesGroup(record, r, fields, valueOf)); }
      else if (this.isComplete(r, kindOf(r.field))) tests.push(() => this.condMatch(kindOf(r.field), r, valueOf(record, r.field)));
    }
    if (!tests.length) return true;
    return group.match === 'any' ? tests.some((t) => t()) : tests.every((t) => t());
  },

  /** Strip incomplete leaves + empty groups so a saved/applied model is clean. */
  prune(group, fields) {
    const kindOf = (k) => (fields.find((f) => f.key === k) || {}).kind || 'text';
    const rules = (group.rules || [])
      .map((r) => this.isGroup(r) ? this.prune(r, fields) : r)
      .filter((r) => this.isGroup(r) ? r.rules.length > 0 : this.isComplete(r, kindOf(r.field)));
    return { ...group, rules };
  },

  /** Does a single record satisfy one condition? `raw` is valueOf(record, field). */
  condMatch(kind, c, raw) {
    if (kind === 'enum') {
      const set = c.value || [];
      const hit = set.includes(raw);
      return c.op === 'none' ? !hit : hit;
    }
    if (kind === 'text') {
      const s = String(raw ?? '').toLowerCase(), q = String(c.value ?? '').toLowerCase();
      if (c.op === 'contains') return s.includes(q);
      if (c.op === 'ncontains') return !s.includes(q);
      if (c.op === 'nis') return s !== q;
      return s === q;
    }
    if (kind === 'number') {
      const n = Number(raw), x = Number(c.value), y = Number(c.value2);
      if (Number.isNaN(n)) return false;
      if (c.op === 'gt') return n > x;
      if (c.op === 'lt') return n < x;
      if (c.op === 'neq') return n !== x;
      if (c.op === 'between') return n >= x && n <= y;
      return n === x;
    }
    if (kind === 'date') {
      if (raw == null) return false;
      const t = afDayMs(raw), d1 = afISOms(c.value), d2 = afISOms(c.value2);
      if (c.op === 'before') return d1 != null && t < d1;
      if (c.op === 'after') return d1 != null && t > d1;
      if (c.op === 'between') return d1 != null && d2 != null && t >= d1 && t <= d2;
      return d1 != null && t === d1;
    }
    return true;
  },

  /** Full match: recursive from the root group. */
  matches(record, model, fields, valueOf) {
    if (!model || !model.rules || !model.rules.length) return true;
    return this.matchesGroup(record, model, fields, valueOf);
  },

  /** Seed a flat (single-level) group from the current QuickFilter state. */
  fromQuick(filters = {}, filterOps = {}, fields = []) {
    const rules = [];
    fields.forEach((f) => {
      if (f.kind !== 'enum') return;
      const vals = filters[f.key] || [];
      if (!vals.length) return;
      rules.push({ id: 'c' + f.key, field: f.key, op: filterOps[f.key] === 'is not' ? 'none' : 'any', value: [...vals], value2: '' });
    });
    return { match: 'all', rules };
  },

  /** True when a model is representable as quick chips: a single flat group,
   *  match:'all', no nested groups, one enum is/is-not condition per field. */
  isSimple(model, fields) {
    if (!model || model.match !== 'all') return false;
    const kindOf = (k) => (fields.find((f) => f.key === k) || {}).kind;
    const seen = new Set();
    for (const r of (model.rules || [])) {
      if (this.isGroup(r)) return false;
      if (!this.isComplete(r, kindOf(r.field))) continue;
      if (kindOf(r.field) !== 'enum') return false;
      if (r.op !== 'any' && r.op !== 'none') return false;
      if (seen.has(r.field)) return false;
      seen.add(r.field);
    }
    return true;
  },

  /** Collapse a simple model back into { filters, filterOps } quick state. */
  toQuick(model, fields) {
    const filters = Object.fromEntries(fields.filter((f) => f.kind === 'enum').map((f) => [f.key, []]));
    const filterOps = {};
    const kindOf = (k) => (fields.find((f) => f.key === k) || {}).kind;
    (model.rules || []).forEach((r) => {
      if (this.isGroup(r) || kindOf(r.field) !== 'enum' || !r.value || !r.value.length) return;
      filters[r.field] = [...r.value];
      if (r.op === 'none') filterOps[r.field] = 'is not';
    });
    return { filters, filterOps };
  },

  /** Plain-language, human-readable description of the model — the phrase that
   *  goes after "where …" in a filter summary. `labelFor(fieldKey, value)` maps
   *  raw enum/field values to their display label (defaults to the raw value).
   *  Nested groups render parenthesised with their own and/or; returns '' when
   *  nothing is filled in. Pure — safe to call anywhere. */
  describe(group, fields, labelFor) {
    const lf = labelFor || ((k, v) => v);
    const meta = (k) => fields.find((f) => f.key === k) || {};
    const fieldLabel = (k) => meta(k).label || k;
    const kindOf = (k) => meta(k).kind || 'text';
    // number-op words differ from the terse builder glyphs (=, ≠, >, <)
    const NUM_W = { eq: 'is', neq: 'is not', gt: 'is more than', lt: 'is less than', between: 'is between' };
    const opWords = (kind, op, n) => {
      if (kind === 'enum') return op === 'none' ? (n > 1 ? 'is none of' : 'is not') : (n > 1 ? 'is any of' : 'is');
      if (kind === 'number') return NUM_W[op] || op;
      const row = (AF_OPS[kind] || []).find((o) => o[0] === op);
      return row ? row[1] : op;
    };
    const join = (arr, conj) => arr.length <= 1 ? (arr[0] || '') : arr.length === 2 ? arr.join(` ${conj} `) : arr.slice(0, -1).join(', ') + `, ${conj} ` + arr[arr.length - 1];
    const condText = (c) => {
      const k = kindOf(c.field), fl = fieldLabel(c.field);
      if (k === 'enum') {
        const vals = (c.value || []).map((v) => lf(c.field, v));
        return `${fl} ${opWords('enum', c.op, vals.length)} ${join(vals, c.op === 'none' ? 'or' : 'or')}`;
      }
      const w = opWords(k, c.op);
      if (c.op === 'between') return `${fl} ${w} ${c.value} and ${c.value2}`;
      return `${fl} ${w} ${c.value}`;
    };
    const groupText = (g) => {
      const parts = (g.rules || []).map((r) => {
        if (this.isGroup(r)) { if (!this.hasComplete(r, fields)) return null; const t = groupText(r); return t ? `(${t})` : null; }
        return this.isComplete(r, kindOf(r.field)) ? condText(r) : null;
      }).filter(Boolean);
      return parts.length ? parts.join(g.match === 'any' ? ' or ' : ' and ') : '';
    };
    return groupText(group || this.EMPTY);
  },
};

/* ══════════════════════════════════════════════════════════════════════
   UI
   ══════════════════════════════════════════════════════════════════════ */
const AFP = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' };
const AF_ICONS = {
  sliders: <><line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" /><line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" /><line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" /><line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" /></>,
  x: <><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>,
  plus: <><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>,
  trash: <><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></>,
  check: <polyline points="20 6 9 17 4 12" />,
  chevron: <polyline points="6 9 12 15 18 9" />,
  search: <><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>,
};
const AfIc = ({ name, size = 14, color = 'currentColor', style }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...AFP} stroke={color} style={{ display: 'inline-flex', flexShrink: 0, ...style }}>{AF_ICONS[name]}</svg>
);

const AfMotion = () => (
  <style dangerouslySetInnerHTML={{ __html: `
    @keyframes af-backdrop-in { from { opacity: 0; } to { opacity: 1; } }
    @keyframes af-panel-in  { from { transform: translateX(28px); opacity: 0; } to { transform: none; opacity: 1; } }
    @keyframes af-panel-out { from { transform: none; opacity: 1; } to { transform: translateX(36px); opacity: 0; } }
    @keyframes af-row-in    { from { opacity: 0; transform: translateY(7px); } to { opacity: 1; transform: none; } }
    .af-backdrop { animation: af-backdrop-in .2s ease both; }
    .af-backdrop.is-closing { animation: af-backdrop-in .22s ease reverse both; }
    .af-panel { animation: af-panel-in .34s cubic-bezier(.16,.84,.36,1) both; }
    .af-panel.is-closing { animation: af-panel-out .24s cubic-bezier(.4,0,.7,.3) both; }
    .af-row { animation: af-row-in .26s var(--ease-decelerate, cubic-bezier(0,0,.2,1)) both; }
    @media (prefers-reduced-motion: reduce) { .af-panel, .af-backdrop, .af-row { animation: none !important; } }
  ` }} />
);
const AF_CLOSE_MS = 240;

const useAfOutside = (open, close) => {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('mousedown', onDown); document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey, true); };
  }, [open, close]);
  return ref;
};

/* control shells matching DS inputs */
const afCtl = { height: 32, border: '1px solid var(--input)', borderRadius: 'var(--radius-md)', background: 'var(--bg-surface)', fontSize: 12.5, color: 'var(--fg)', fontFamily: 'var(--font-ui)', outline: 'none', minWidth: 0 };
const afMenuRow = { display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '7px 8px', border: 'none', background: 'transparent', borderRadius: 'var(--radius-sm)', cursor: 'pointer', fontSize: 12.5, color: 'var(--fg)', fontFamily: 'var(--font-ui)', textAlign: 'left', transition: 'background var(--dur-instant, .1s) var(--ease-standard, ease)' };
const afHov = (on) => (e) => (e.currentTarget.style.background = on ? 'var(--bg-hover)' : 'transparent');
const AfInput = (props) => <input {...props} style={{ ...afCtl, padding: '0 9px', ...(props.style || {}) }} />;

// A viewport-anchored popover: position:fixed so it escapes the drawer's
// overflow:auto clip (the bug where the value list got hidden), flips to stay
// on-screen, and closes on outside-click / Escape / ancestor scroll.
function AfPopover({ open, anchorRef, onClose, width, children }) {
  const menuRef = useRef(null);
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    if (!open || !anchorRef.current) { setPos(null); return; }
    const r = anchorRef.current.getBoundingClientRect();
    const w = width || r.width;
    let left = r.left;
    if (left + w > window.innerWidth - 8) left = Math.max(8, window.innerWidth - 8 - w);
    let top = r.bottom + 5;
    const maxH = 300;
    if (top + Math.min(maxH, 260) > window.innerHeight - 8) top = Math.max(8, r.top - 5 - Math.min(maxH, 260));
    setPos({ left, top, width: w });
  }, [open, anchorRef, width]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (menuRef.current && !menuRef.current.contains(e.target) && anchorRef.current && !anchorRef.current.contains(e.target)) onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    const onScroll = (e) => { if (menuRef.current && menuRef.current.contains(e.target)) return; onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onClose);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey, true); window.removeEventListener('scroll', onScroll, true); window.removeEventListener('resize', onClose); };
  }, [open, anchorRef, onClose]);
  if (!open || !pos) return null;
  // Portaled straight to document.body — NOT a DOM descendant of the animated
  // drawer panel — so this position:fixed popover is always relative to the
  // real viewport, even while an ancestor's mount-in transform is still live
  // (any non-none `transform` on an ancestor turns fixed descendants into
  // children of that ancestor's box instead of the viewport; portaling
  // sidesteps that regardless of animation timing).
  return ReactDOM.createPortal(
    <div ref={menuRef} style={{ position: 'fixed', zIndex: 400, left: pos.left, top: pos.top, width: pos.width, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-xl)', overflow: 'hidden' }}>{children}</div>,
    document.body
  );
}

// DS-styled single-select (replaces the native <select> that rendered as a
// browser-default dropdown). `options` is [[value, label], …].
function AfSelect({ value, options, onChange, width, menuWidth }) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef(null);
  const cur = options.find((o) => o[0] === value);
  return (
    <>
      <button ref={anchorRef} onClick={() => setOpen((o) => !o)} style={{ ...afCtl, width: width || 'auto', padding: '0 8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, cursor: 'pointer' }}>
        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cur ? cur[1] : ''}</span>
        <AfIc name="chevron" size={13} color="var(--fg-tertiary)" />
      </button>
      <AfPopover open={open} anchorRef={anchorRef} onClose={() => setOpen(false)} width={Math.max(menuWidth || width || 0, 168)}>
        <div style={{ maxHeight: 300, overflowY: 'auto', padding: 5 }}>
          {options.map(([k, l]) => (
            <button key={k} onClick={() => { onChange(k); setOpen(false); }} style={{ ...afMenuRow, justifyContent: 'space-between' }} onMouseEnter={afHov(true)} onMouseLeave={afHov(false)}>
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{l}</span>
              {k === value && <AfIc name="check" size={13} color="var(--primary)" />}
            </button>
          ))}
        </div>
      </AfPopover>
    </>
  );
}

/* enum value editor — multi-select checklist popover */
function AfEnumValue({ def, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const anchorRef = useRef(null);
  const sel = value || [];
  const searchable = def.options.length > 6;
  const shown = def.options.filter((o) => !q || (o.label || o.value).toLowerCase().includes(q.toLowerCase()));
  const label = sel.length === 0 ? 'Select…' : sel.length === 1 ? ((def.options.find((o) => o.value === sel[0]) || {}).label || sel[0]) : `${sel.length} selected`;
  const toggle = (v) => onChange(sel.includes(v) ? sel.filter((x) => x !== v) : [...sel, v]);
  return (
    <div style={{ position: 'relative', flex: 1, display: 'flex', minWidth: 0 }}>
      <button ref={anchorRef} onClick={() => setOpen((o) => !o)} style={{ ...afCtl, flex: 1, padding: '0 9px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', textAlign: 'left', color: sel.length ? 'var(--fg)' : 'var(--fg-tertiary)' }}>
        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
        <AfIc name="chevron" size={13} color="var(--fg-tertiary)" style={{ marginLeft: 6 }} />
      </button>
      <AfPopover open={open} anchorRef={anchorRef} onClose={() => setOpen(false)} width={232}>
        {searchable && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '9px 11px', borderBottom: '1px solid var(--border)' }}>
            <AfIc name="search" size={13} color="var(--fg-tertiary)" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={def.label} style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: 12.5, flex: 1, color: 'var(--fg)', fontFamily: 'var(--font-ui)' }} />
          </div>
        )}
        <div style={{ maxHeight: 240, overflowY: 'auto', padding: 5 }}>
          {shown.map((o) => {
            const on = sel.includes(o.value);
            return (
              <button key={o.value} onClick={() => toggle(o.value)} style={afMenuRow} onMouseEnter={afHov(true)} onMouseLeave={afHov(false)}>
                <span style={{ width: 15, height: 15, borderRadius: 4, flexShrink: 0, background: on ? 'var(--primary)' : 'transparent', border: on ? 'none' : '1.5px solid var(--border-strong)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{on && <AfIc name="check" size={11} color="var(--primary-fg)" />}</span>
                <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{o.label || o.value}</span>
                {o.count != null && <span style={{ fontSize: 11, color: 'var(--fg-tertiary)' }}>{o.count}</span>}
              </button>
            );
          })}
          {shown.length === 0 && <div style={{ padding: '10px 8px', fontSize: 12, color: 'var(--fg-tertiary)' }}>No results found.</div>}
        </div>
      </AfPopover>
    </div>
  );
}

let afUid = 0;
const afNewCondition = (fields) => { const f = fields.find((x) => x.kind === 'enum') || fields[0]; return { id: 'c' + (++afUid), field: f.key, op: AF_DEFAULT_OP[f.kind], value: f.kind === 'enum' ? [] : '', value2: '' }; };
const afNewGroup = (fields) => ({ id: 'g' + (++afUid), kind: 'group', match: 'any', rules: [afNewCondition(fields)] });

function AfMatchToggle({ value, onChange, size = 'md' }) {
  const pad = size === 'sm' ? '3px 10px' : '5px 13px';
  return (
    <div style={{ display: 'inline-flex', border: '1px solid var(--input)', borderRadius: 'var(--radius-md)', overflow: 'hidden' }}>
      {[['all', 'All'], ['any', 'Any']].map(([k, l]) => (
        <button key={k} onClick={() => onChange(k)} style={{ padding: pad, border: 'none', cursor: 'pointer', fontSize: 12.5, fontWeight: 600, fontFamily: 'var(--font-ui)', background: value === k ? 'var(--primary)' : 'var(--bg-surface)', color: value === k ? 'var(--primary-fg)' : 'var(--fg-secondary)', transition: 'background var(--dur-fast, .16s) var(--ease-standard, ease)' }}>{l}</button>
      ))}
    </div>
  );
}

// The connector rail shown to the left of every rule after the first — a single
// vertical line labelled with this group's operator (AND / OR), so the boolean
// structure reads at a glance even when groups nest.
const AF_CONNECTOR_W = 46;
function AfConnector({ match, first }) {
  return (
    <div style={{ width: AF_CONNECTOR_W, flexShrink: 0, alignSelf: 'stretch', position: 'relative', display: 'flex', justifyContent: 'center' }}>
      <div style={{ position: 'absolute', top: first ? '50%' : 0, bottom: 0, width: 1.5, background: 'var(--border)' }} />
      {!first && (
        <span style={{ position: 'absolute', top: '50%', transform: 'translateY(-50%)', background: 'var(--bg-surface)', padding: '2px 0', fontSize: 10, fontWeight: 700, letterSpacing: '.06em', color: match === 'all' ? 'var(--primary)' : 'var(--fg-tertiary)' }}>{match === 'all' ? 'AND' : 'OR'}</span>
      )}
    </div>
  );
}

// A boolean group: a Match All/Any header over an indented list of rules, each
// rule either a leaf condition or another AfGroup. Nested groups render as a
// tinted card so structure is visible; root (depth 0) is chromeless. Depth is
// capped so the UI can't nest into unreadable territory.
const AF_MAX_DEPTH = 2;
function AfGroup({ group, fields, onChange, onRemove, depth = 0 }) {
  const isRoot = depth === 0;
  const setMatch = (m) => onChange({ ...group, match: m });
  const setRule = (i, r) => onChange({ ...group, rules: group.rules.map((x, idx) => (idx === i ? r : x)) });
  const removeRule = (i) => onChange({ ...group, rules: group.rules.filter((_, idx) => idx !== i) });
  const addCondition = () => onChange({ ...group, rules: [...group.rules, afNewCondition(fields)] });
  const addGroup = () => onChange({ ...group, rules: [...group.rules, afNewGroup(fields)] });

  const shell = isRoot ? {} : { background: depth % 2 ? 'var(--bg-surface)' : 'var(--bg-base)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: '12px 12px 12px 6px' };

  return (
    <div style={{ ...shell, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', paddingLeft: isRoot ? 0 : 8 }}>
        <span style={{ fontSize: 12.5, color: 'var(--fg-secondary)' }}>{isRoot ? 'Match' : 'Any of'}</span>
        {isRoot ? <AfMatchToggle value={group.match} onChange={setMatch} /> : <AfMatchToggle value={group.match} onChange={setMatch} size="sm" />}
        <span style={{ fontSize: 12.5, color: 'var(--fg-secondary)' }}>of the following{isRoot ? '' : ' (nested group)'}</span>
        <div style={{ flex: 1 }} />
        {!isRoot && (
          <button onClick={onRemove} title="Remove group" style={{ display: 'flex', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--fg-tertiary)', padding: 5, borderRadius: 'var(--radius-sm)' }}
            onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--destructive)')} onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--fg-tertiary)')}>
            <AfIc name="trash" size={14} />
          </button>
        )}
      </div>

      {group.rules.length === 0 && <div style={{ fontSize: 12.5, color: 'var(--fg-tertiary)', paddingLeft: AF_CONNECTOR_W }}>Empty group — add a condition.</div>}

      {group.rules.map((r, i) => (
        <div key={r.id} style={{ display: 'flex', alignItems: 'stretch', gap: 0 }}>
          <AfConnector match={group.match} first={i === 0} />
          <div style={{ flex: 1, minWidth: 0 }}>
            {AdvancedFilterModel.isGroup(r)
              ? <AfGroup group={r} fields={fields} depth={depth + 1} onChange={(ng) => setRule(i, ng)} onRemove={() => removeRule(i)} />
              : <AfConditionRow cond={r} fields={fields} onChange={(nc) => setRule(i, nc)} onRemove={() => removeRule(i)} />}
          </div>
        </div>
      ))}

      <div style={{ display: 'flex', gap: 8, paddingLeft: AF_CONNECTOR_W, flexWrap: 'wrap' }}>
        <button onClick={addCondition} style={afAddBtn} onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-hover)')} onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}>
          <AfIc name="plus" size={13} /> Add condition
        </button>
        {depth < AF_MAX_DEPTH && (
          <button onClick={addGroup} style={afAddBtn} onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-hover)')} onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}>
            <AfIc name="plus" size={13} /> Add group
          </button>
        )}
      </div>
    </div>
  );
}
const afAddBtn = { display: 'flex', alignItems: 'center', gap: 6, padding: '7px 11px', border: '1px dashed var(--input)', borderRadius: 'var(--radius-md)', background: 'transparent', color: 'var(--fg-secondary)', fontSize: 12.5, fontWeight: 500, cursor: 'pointer', fontFamily: 'var(--font-ui)', transition: 'background var(--dur-instant, .1s) var(--ease-standard, ease)' };

function AfConditionRow({ cond, fields, onChange, onRemove }) {
  const DS = (typeof window !== 'undefined' && window.VitalHISDesignSystem_865c6e) || {};
  const DatePicker = DS.DatePicker;
  const def = fields.find((f) => f.key === cond.field) || fields[0];
  const ops = AF_OPS[def.kind] || AF_OPS.text;
  const setField = (key) => { const nk = (fields.find((f) => f.key === key) || {}).kind || 'text'; onChange({ ...cond, field: key, op: AF_DEFAULT_OP[nk], value: nk === 'enum' ? [] : '', value2: '' }); };
  const setOp = (op) => onChange({ ...cond, op, value: def.kind === 'enum' ? (cond.value || []) : '', value2: '' });

  const dateField = (which) => {
    const iso = which === 2 ? cond.value2 : cond.value;
    const set = (v) => onChange(which === 2 ? { ...cond, value2: v } : { ...cond, value: v });
    if (DatePicker) return <DatePicker value={iso} onChange={set} placeholder="Pick date" style={{ flex: 1 }} />;
    return <AfInput type="date" value={iso} onChange={(e) => set(e.target.value)} style={{ flex: 1 }} />;
  };
  const valueEl = () => {
    if (def.kind === 'enum') return <AfEnumValue def={def} value={cond.value} onChange={(v) => onChange({ ...cond, value: v })} />;
    if (def.kind === 'date') return cond.op === 'between'
      ? <div style={{ display: 'flex', gap: 6, alignItems: 'center', flex: 1, minWidth: 0 }}>{dateField(1)}<span style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>and</span>{dateField(2)}</div>
      : <div style={{ flex: 1, display: 'flex', minWidth: 0 }}>{dateField(1)}</div>;
    if (def.kind === 'number') return cond.op === 'between'
      ? <div style={{ display: 'flex', gap: 6, alignItems: 'center', flex: 1 }}><AfInput type="number" value={cond.value} onChange={(e) => onChange({ ...cond, value: e.target.value })} placeholder="min" style={{ flex: 1 }} /><span style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>and</span><AfInput type="number" value={cond.value2} onChange={(e) => onChange({ ...cond, value2: e.target.value })} placeholder="max" style={{ flex: 1 }} /></div>
      : <AfInput type="number" value={cond.value} onChange={(e) => onChange({ ...cond, value: e.target.value })} placeholder={def.unit || 'value'} style={{ flex: 1 }} />;
    return <AfInput value={cond.value} onChange={(e) => onChange({ ...cond, value: e.target.value })} placeholder="value…" style={{ flex: 1 }} />;
  };

  return (
    <div className="af-row" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
      <AfSelect value={cond.field} onChange={setField} width={128} options={fields.map((f) => [f.key, f.label])} />
      <AfSelect value={cond.op} onChange={setOp} width={def.kind === 'enum' ? 92 : 116}
        options={ops.map(([k, l]) => [k, def.kind === 'enum' && k === 'any' && (cond.value || []).length > 1 ? 'is any of' : l])} />
      <div style={{ flex: 1, display: 'flex', minWidth: 0 }}>{valueEl()}</div>
      <button onClick={onRemove} title="Remove condition" style={{ display: 'flex', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--fg-tertiary)', padding: 5, flexShrink: 0, borderRadius: 'var(--radius-sm)' }}
        onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--destructive)')} onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--fg-tertiary)')}>
        <AfIc name="trash" size={14} />
      </button>
    </div>
  );
}

/* the drawer body (mounted only while open/closing) */
function AfDrawer({ value, fields, onApply, onClose, previewCount, resultNoun, title, note }) {
  const seed = value && value.rules && value.rules.length ? value : { match: 'all', rules: [afNewCondition(fields)] };
  const [root, setRoot] = useState(seed);

  const [closing, setClosing] = useState(false);
  const requestClose = () => { setClosing(true); setTimeout(onClose, AF_CLOSE_MS); };

  const count = previewCount ? previewCount(root) : null;
  const apply = () => { onApply(AdvancedFilterModel.prune(root, fields)); requestClose(); };

  return (
    <>
      <AfMotion />
      <div className={`af-backdrop${closing ? ' is-closing' : ''}`} onClick={requestClose} style={{ position: 'fixed', inset: 0, zIndex: 300, background: 'rgba(15,23,42,.35)' }} />
      <div className={`af-panel${closing ? ' is-closing' : ''}`} role="dialog" aria-label={title} style={{ position: 'fixed', top: 0, right: 0, bottom: 0, width: 480, zIndex: 301, background: 'var(--bg-surface)', boxShadow: '-8px 0 24px rgba(0,0,0,.14)', display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600, color: 'var(--fg)' }}><AfIc name="sliders" size={15} color="var(--primary)" />{title}</span>
          <button onClick={requestClose} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--fg-tertiary)', display: 'flex', padding: 4 }}><AfIc name="x" size={16} /></button>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 18px' }}>
          <AfGroup group={root} fields={fields} depth={0} onChange={setRoot} />
          {note && <div style={{ marginTop: 18, padding: '10px 12px', background: 'var(--bg-base)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', fontSize: 11.5, color: 'var(--fg-tertiary)', lineHeight: 1.55 }}>{note}</div>}
        </div>
        <div style={{ display: 'flex', gap: 8, padding: '12px 18px', borderTop: '1px solid var(--border)', alignItems: 'center', flexShrink: 0 }}>
          <button onClick={() => setRoot({ match: 'all', rules: [] })} style={{ padding: '8px 12px', border: '1px solid var(--input)', borderRadius: 'var(--radius-md)', background: 'var(--bg-surface)', color: 'var(--fg)', fontSize: 12.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Reset</button>
          <div style={{ flex: 1 }} />
          <button onClick={apply} style={{ padding: '8px 16px', border: 'none', borderRadius: 'var(--radius-md)', background: 'var(--primary)', color: 'var(--primary-fg)', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>
            {count != null ? `Show ${count.toLocaleString()} ${resultNoun}` : 'Apply filter'}
          </button>
        </div>
      </div>
    </>
  );
}

/**
 * AdvancedFilter — trigger button + condition-builder drawer.
 * The host owns `value` and applies whatever `onApply` returns.
 */
function AdvancedFilter({ fields, value, onOpen, onApply, previewCount, resultNoun = 'results', title = 'Advanced filter', note, label = 'Advanced' }) {
  const [open, setOpen] = useState(false);
  const active = AdvancedFilterModel.count(value);
  const openDrawer = () => { if (onOpen) onOpen(); setOpen(true); };
  return (
    <>
      <button onClick={openDrawer} style={{ display: 'flex', alignItems: 'center', gap: 6, height: 30, padding: '0 11px', border: active ? '1px solid var(--primary)' : '1px solid var(--border)', borderRadius: 7, background: active ? 'var(--primary-subtle)' : 'var(--bg-surface)', color: active ? 'var(--primary)' : 'var(--fg-secondary)', fontFamily: 'var(--font-ui)', fontSize: 12.5, fontWeight: 500, cursor: 'pointer', boxShadow: 'var(--shadow-xs)', transition: 'background var(--dur-instant, .1s) var(--ease-standard, ease), border-color var(--dur-instant, .1s) var(--ease-standard, ease)' }}
        onMouseEnter={(e) => { if (!active) e.currentTarget.style.background = 'var(--bg-hover)'; }} onMouseLeave={(e) => { if (!active) e.currentTarget.style.background = 'var(--bg-surface)'; }}>
        <AfIc name="sliders" size={13} color={active ? 'var(--primary)' : 'var(--fg-tertiary)'} />{label}
        {active > 0 && <span style={{ fontSize: 11, fontWeight: 700, background: 'var(--primary)', color: 'var(--primary-fg)', borderRadius: 999, padding: '0 6px', lineHeight: '16px' }}>{active}</span>}
      </button>
      {open && <AfDrawer value={value} fields={fields} previewCount={previewCount} resultNoun={resultNoun} title={title} note={note}
        onApply={onApply} onClose={() => setOpen(false)} />}
    </>
  );
}

export { AdvancedFilter, AdvancedFilterModel };
