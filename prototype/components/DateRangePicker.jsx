// DateRangePicker — the VitalHIS standard control for picking a From/To date
// range (list toolbars, report filters, etc). Renders a trigger button showing
// the applied range with quick prev/next paging (shifts the whole range back
// or forward by its own span), and on click a popover with common presets
// (Today, This week, This month, This year, …) alongside a real two-month
// calendar grid — never a raw <input type="date">. Click a day to start the
// range, click a second day to complete it (order doesn't matter); Clear/Apply
// footer confirms a custom range, presets apply instantly.
const { useState, useEffect, useRef, useLayoutEffect } = React;

const DRP_DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const DRP_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad2 = (n) => String(n).padStart(2, '0');
const toISO = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const fromISO = (s) => { if (!s) return null; const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const startOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const sameDay = (a, b) => a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const daysBetween = (a, b) => Math.round((b - a) / 86400000);
const fmtShort = (d, withYear) => d ? `${DRP_MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}${withYear ? `, ${d.getFullYear()}` : ''}` : '';
const fmtLabel = (fromV, toV) => {
  const f = fromISO(fromV), t = fromISO(toV);
  if (!f && !t) return null;
  if (f && t) { const sameYear = f.getFullYear() === t.getFullYear(); return `${fmtShort(f, !sameYear)} \u2192 ${fmtShort(t, true)}`; }
  return f ? `${fmtShort(f, true)} \u2192 \u2026` : `\u2026 \u2192 ${fmtShort(t, true)}`;
};

// Quick-range presets — computed off real "today" each time the popover opens.
function buildPresets() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const dow = today.getDay();
  const startWeek = addDays(today, -dow), endWeek = addDays(startWeek, 6);
  const startLastWeek = addDays(startWeek, -7), endLastWeek = addDays(endWeek, -7);
  const y = today.getFullYear(), m = today.getMonth();
  const startMonth = new Date(y, m, 1), endMonth = new Date(y, m + 1, 0);
  const startLastMonth = new Date(y, m - 1, 1), endLastMonth = new Date(y, m, 0);
  const startYear = new Date(y, 0, 1), endYear = new Date(y, 11, 31);
  const startLastYear = new Date(y - 1, 0, 1), endLastYear = new Date(y - 1, 11, 31);
  return [
    { key: 'today', label: 'Today', from: today, to: today },
    { key: 'yesterday', label: 'Yesterday', from: addDays(today, -1), to: addDays(today, -1) },
    { key: 'thisWeek', label: 'This week', from: startWeek, to: endWeek },
    { key: 'lastWeek', label: 'Last week', from: startLastWeek, to: endLastWeek },
    { key: 'past2Weeks', label: 'Past two weeks', from: addDays(today, -13), to: today },
    { key: 'thisMonth', label: 'This month', from: startMonth, to: endMonth },
    { key: 'lastMonth', label: 'Last month', from: startLastMonth, to: endLastMonth },
    { key: 'thisYear', label: 'This year', from: startYear, to: endYear },
    { key: 'lastYear', label: 'Last year', from: startLastYear, to: endLastYear },
  ];
}

const CalIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />
  </svg>
);
const ChevIcon = ({ dir }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
    <polyline points={dir === 'l' ? '15 18 9 12 15 6' : '9 18 15 12 9 6'} />
  </svg>
);

const CaretIcon = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="6 9 12 15 18 9" />
  </svg>
);

// Caption jump control — same pattern as DatePicker so a far-off month/year is
// two clicks instead of dozens of arrow steps.
function CaptionBtn({ onClick, active, children }) {
  const [hover, setHover] = useState(false);
  return (
    <button type="button" onClick={onClick} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} style={{
      display: 'inline-flex', alignItems: 'center', gap: 3, padding: '2px 6px', borderRadius: 'var(--radius-sm)', border: 'none',
      background: active || hover ? 'var(--bg-hover)' : 'transparent', color: 'var(--fg)', fontSize: 12.5, fontWeight: 600,
      fontFamily: 'var(--font-ui)', cursor: 'pointer', transition: 'background var(--dur-instant) var(--ease-standard)',
    }}>{children}<span style={{ display: 'flex', color: 'var(--fg-tertiary)', transform: active ? 'rotate(180deg)' : 'none', transition: 'transform var(--dur-fast) var(--ease-standard)' }}><CaretIcon /></span></button>
  );
}

function JumpCell({ selected, onClick, children }) {
  const [hover, setHover] = useState(false);
  return (
    <button type="button" onClick={onClick} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} style={{
      height: 30, border: 'none', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 12.5,
      fontWeight: selected ? 700 : 500, fontVariantNumeric: 'tabular-nums', padding: 0,
      background: selected ? 'var(--primary)' : hover ? 'var(--bg-hover)' : 'transparent',
      color: selected ? 'var(--primary-fg)' : 'var(--fg)',
      transition: 'background var(--dur-instant) var(--ease-standard), color var(--dur-instant) var(--ease-standard)',
    }}>{children}</button>
  );
}

function YearList({ year, onPick }) {
  const scrollRef = useRef(null), activeRef = useRef(null);
  useLayoutEffect(() => {
    const box = scrollRef.current, el = activeRef.current;
    if (box && el) box.scrollTop = el.offsetTop - box.clientHeight / 2 + el.offsetHeight / 2;
  }, []);
  const thisYear = new Date().getFullYear();
  const years = [];
  for (let y = thisYear - 120; y <= thisYear + 10; y++) years.push(y);
  return (
    <div ref={scrollRef} style={{ maxHeight: 232, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 2, paddingRight: 2 }}>
      {years.map((y) => (
        <div key={y} ref={y === year ? activeRef : null} style={{ display: 'grid' }}>
          <JumpCell selected={y === year} onClick={() => onPick(y)}>{y}</JumpCell>
        </div>
      ))}
    </div>
  );
}

function MonthGrid({ cursor, from, to, hoverDate, onPick, onHover, onCaption }) {
  const first = startOfMonth(cursor);
  const lead = first.getDay();
  const daysInMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(cursor.getFullYear(), cursor.getMonth(), d));
  const rangeEnd = to || hoverDate;
  const inRange = (d) => from && rangeEnd && d && d > (from < rangeEnd ? from : rangeEnd) && d < (from < rangeEnd ? rangeEnd : from);
  const isEdge = (d) => d && (sameDay(d, from) || sameDay(d, to));
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'center', gap: 2, marginBottom: 8 }}>
        {onCaption ? <>
          <CaptionBtn onClick={() => onCaption('months')}>{DRP_MONTHS[cursor.getMonth()]}</CaptionBtn>
          <CaptionBtn onClick={() => onCaption('years')}>{cursor.getFullYear()}</CaptionBtn>
        </> : <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg)', padding: '2px 6px' }}>{DRP_MONTHS[cursor.getMonth()]} {cursor.getFullYear()}</span>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', marginBottom: 4 }}>
        {DRP_DOW.map((d) => <div key={d} style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--fg-tertiary)', textAlign: 'center', padding: '4px 0' }}>{d}</div>)}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
        {cells.map((d, i) => d ? (
          <button key={i} onClick={() => onPick(d)} onMouseEnter={() => onHover(d)}
            style={{
              height: 28, border: 'none', borderRadius: isEdge(d) ? 9999 : 'var(--radius-sm)', cursor: 'pointer', fontFamily: 'var(--font-ui)',
              fontSize: 12, fontWeight: isEdge(d) ? 700 : 500, fontVariantNumeric: 'tabular-nums',
              background: isEdge(d) ? 'var(--primary)' : inRange(d) ? 'var(--primary-subtle)' : 'transparent',
              color: isEdge(d) ? 'var(--primary-fg)' : 'var(--fg)',
            }}>{d.getDate()}</button>
        ) : <div key={i} />)}
      </div>
    </div>
  );
}

function PresetBtn({ active, onClick, children }) {
  const [hover, setHover] = useState(false);
  return (
    <button onClick={onClick} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} style={{
      display: 'block', width: '100%', textAlign: 'left', padding: '7px 10px', border: 'none', borderRadius: 'var(--radius-md)',
      background: active ? 'var(--primary)' : hover ? 'var(--bg-hover)' : 'transparent',
      color: active ? 'var(--primary-fg)' : 'var(--fg-secondary)', fontSize: 12.5, fontWeight: active ? 600 : 500,
      cursor: 'pointer', fontFamily: 'var(--font-ui)', marginBottom: 1, whiteSpace: 'nowrap',
    }}>{children}</button>
  );
}

export function DateRangePicker({ value = { from: '', to: '' }, onApply, placeholder = 'Date range', style }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(fromISO(value.from));
  const [to, setTo] = useState(fromISO(value.to));
  const [hoverDate, setHoverDate] = useState(null);
  const [jump, setJump] = useState(null); // null | 'months' | 'years'
  const [cursor, setCursor] = useState(() => startOfMonth(fromISO(value.from) || new Date()));
  const [dropPos, setDropPos] = useState({ top: 0, left: 0 });
  const ref = useRef(null);
  const triggerRef = useRef(null);

  useEffect(() => {
    if (open) { setFrom(fromISO(value.from)); setTo(fromISO(value.to)); setCursor(startOfMonth(fromISO(value.from) || new Date())); setJump(null); }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === 'Escape') { if (jump) setJump(null); else setOpen(false); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, jump]);

  // Popover is portalled to <body> with fixed positioning (never absolute inside
  // the field) so it can't be clipped by an ancestor card/panel's overflow:hidden.
  const reposition = () => {
    if (!triggerRef.current) return;
    const r = triggerRef.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, window.innerWidth - 656));
    setDropPos({ top: r.bottom + 6, left });
  };
  const handleOpen = () => { reposition(); setOpen((o) => !o); };
  useEffect(() => {
    if (!open) return;
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => { window.removeEventListener('scroll', reposition, true); window.removeEventListener('resize', reposition); };
  }, [open]);

  const pick = (d) => {
    if (!from || (from && to)) { setFrom(d); setTo(null); }
    else if (d < from) { setTo(from); setFrom(d); }
    else { setTo(d); }
  };

  const applyPreset = (p) => { onApply({ from: toISO(p.from), to: toISO(p.to) }); setOpen(false); };

  const pageRange = (dir) => {
    if (!value.from || !value.to) return;
    const f = fromISO(value.from), t = fromISO(value.to);
    // If the range spans exact whole calendar month(s) (from = 1st, to = last day
    // of its month) — covers "This month", "Last month", "This year", etc. —
    // page by that many months so boundaries stay clean (Mar 1–31 → Apr 1–30),
    // instead of shifting by a fixed day count which drifts off month edges.
    const lastDayOfMonth = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
    if (f.getDate() === 1 && t.getDate() === lastDayOfMonth) {
      const monthSpan = (t.getFullYear() - f.getFullYear()) * 12 + (t.getMonth() - f.getMonth()) + 1;
      const nf = new Date(f.getFullYear(), f.getMonth() + dir * monthSpan, 1);
      const nt = new Date(nf.getFullYear(), nf.getMonth() + monthSpan, 0);
      onApply({ from: toISO(nf), to: toISO(nt) });
      return;
    }
    const span = daysBetween(f, t) + 1;
    onApply({ from: toISO(addDays(f, dir * span)), to: toISO(addDays(t, dir * span)) });
  };

  const hasValue = value.from || value.to;
  const label = fmtLabel(value.from, value.to) || placeholder;
  const presets = open ? buildPresets() : [];
  const activeKey = presets.find((p) => from && to && sameDay(from, p.from) && sameDay(to, p.to))?.key;
  const canPage = !!(value.from && value.to);
  const navBtnStyle = { border: 'none', background: 'transparent', color: 'var(--fg-secondary)', cursor: 'pointer', display: 'flex', padding: 4, borderRadius: 'var(--radius-sm)' };

  return (
    <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 6, ...style }} ref={ref}>
      <button ref={triggerRef} onClick={handleOpen} style={{
        display: 'inline-flex', alignItems: 'center', gap: 7, padding: '7px 12px', borderRadius: 'var(--radius-md)',
        border: '1px solid var(--input)', background: 'var(--bg-surface)', color: 'var(--fg)', fontSize: 12.5, fontWeight: 500,
        fontFamily: 'var(--font-ui)', cursor: 'pointer', whiteSpace: 'nowrap',
      }}>
        <CalIcon /> {label}
      </button>
      <div style={{ display: 'inline-flex', border: '1px solid var(--input)', borderRadius: 'var(--radius-md)', overflow: 'hidden', opacity: canPage ? 1 : 0.4, pointerEvents: canPage ? 'auto' : 'none' }}>
        <button aria-label="Previous period" onClick={() => pageRange(-1)} style={{ ...navBtnStyle, borderRadius: 0, padding: '7px 8px', borderRight: '1px solid var(--input)' }}><ChevIcon dir="l" /></button>
        <button aria-label="Next period" onClick={() => pageRange(1)} style={{ ...navBtnStyle, borderRadius: 0, padding: '7px 8px' }}><ChevIcon dir="r" /></button>
      </div>
      {open && ReactDOM.createPortal(
        <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 400 }} />
          <div role="dialog" aria-label="Choose date range" style={{
            position: 'fixed', top: dropPos.top, left: dropPos.left, zIndex: 401, width: 'min(640px, calc(100vw - 16px))',
            background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)',
            boxShadow: 'var(--shadow-xl)', display: 'flex', flexDirection: 'column',
          }}>
            <div style={{ display: 'flex' }}>
              <div style={{ width: 140, flexShrink: 0, padding: 12, borderRight: '1px solid var(--border)' }}>
                {presets.map((p) => (
                  <PresetBtn key={p.key} active={p.key === activeKey} onClick={() => applyPreset(p)}>{p.label}</PresetBtn>
                ))}
              </div>
              <div style={{ flex: 1, padding: 14, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 4 }}>
                  <button aria-label="Previous month" disabled={!!jump} onClick={() => setCursor((c) => addMonths(c, -1))} style={{ ...navBtnStyle, marginTop: 1, opacity: jump ? 0.35 : 1 }}><ChevIcon dir="l" /></button>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {jump === 'years' && <YearList year={cursor.getFullYear()} onPick={(y) => { setCursor(new Date(y, cursor.getMonth(), 1)); setJump('months'); }} />}
                    {jump === 'months' && (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 4, minHeight: 232, alignContent: 'start' }}>
                        <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'center', marginBottom: 4 }}>
                          <CaptionBtn active onClick={() => setJump('years')}>{cursor.getFullYear()}</CaptionBtn>
                        </div>
                        {DRP_MONTHS.map((m, i) => (
                          <JumpCell key={m} selected={i === cursor.getMonth()} onClick={() => { setCursor(new Date(cursor.getFullYear(), i, 1)); setJump(null); }}>{m.slice(0, 3)}</JumpCell>
                        ))}
                      </div>
                    )}
                    {!jump && (
                      <div style={{ display: 'flex', gap: 18 }}>
                        <div style={{ flex: 1, minWidth: 0 }}><MonthGrid cursor={cursor} from={from} to={to} hoverDate={hoverDate} onPick={pick} onHover={setHoverDate} onCaption={setJump} /></div>
                        <div style={{ flex: 1, minWidth: 0 }}><MonthGrid cursor={addMonths(cursor, 1)} from={from} to={to} hoverDate={hoverDate} onPick={pick} onHover={setHoverDate} /></div>
                      </div>
                    )}
                  </div>
                  <button aria-label="Next month" disabled={!!jump} onClick={() => setCursor((c) => addMonths(c, 1))} style={{ ...navBtnStyle, marginTop: 1, opacity: jump ? 0.35 : 1 }}><ChevIcon dir="r" /></button>
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, padding: '12px 14px', borderTop: '1px solid var(--border)' }}>
              <button onClick={() => { setFrom(null); setTo(null); onApply({ from: '', to: '' }); setOpen(false); }} style={{
                flex: 1, padding: '7px 0', border: '1px solid var(--input)', borderRadius: 'var(--radius-md)', background: 'var(--bg-surface)',
                color: 'var(--fg)', fontSize: 12.5, fontWeight: 500, cursor: 'pointer', fontFamily: 'var(--font-ui)',
              }}>Clear</button>
              <button onClick={() => { onApply({ from: from ? toISO(from) : '', to: to ? toISO(to) : '' }); setOpen(false); }} style={{
                flex: 1, padding: '7px 0', border: 'none', borderRadius: 'var(--radius-md)', background: 'var(--primary)',
                color: 'var(--primary-fg)', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'var(--font-ui)',
              }}>Apply</button>
            </div>
          </div>
        </>,
        document.body
      )}
    </div>
  );
}
