// DatePicker — the VitalHIS standard single-date field. Renders a bordered
// trigger control matching the other DS form inputs, and a popover with a
// real calendar grid on click — never a raw <input type="date">.
//
// The caption is two jump controls (month · year) rather than arrows only, so
// far-off dates like a date of birth take two clicks instead of hundreds of
// month steps. The year panel is a scrollable list of every allowed year
// (minDate/maxDate, else today ±120y/+10y) auto-scrolled to the cursor.
const { useState, useEffect, useRef, useLayoutEffect } = React;

const DP_DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const DP_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DP_MON_SHORT = DP_MONTHS.map((m) => m.slice(0, 3));
const dpPad2 = (n) => String(n).padStart(2, '0');
const dpToISO = (d) => `${d.getFullYear()}-${dpPad2(d.getMonth() + 1)}-${dpPad2(d.getDate())}`;
const dpFromISO = (s) => { if (!s) return null; const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dpStartOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
const dpAddMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);
const dpSameDay = (a, b) => a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const dpFmtLong = (iso) => { const d = dpFromISO(iso); return d ? `${DP_MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}` : ''; };
const dpClamp = (d, min, max) => (min && d < min ? min : max && d > max ? max : d);

const DpCalIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />
  </svg>
);
const DpChevIcon = ({ dir }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
    <polyline points={dir === 'l' ? '15 18 9 12 15 6' : '9 18 15 12 9 6'} />
  </svg>
);
const DpCaretIcon = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="6 9 12 15 18 9" />
  </svg>
);

// One tappable cell (day / month / year) — shared hover + selected treatment so
// every surface in the popover animates identically (§Motion).
function DpCell({ selected, disabled, onClick, height = 30, radius = 9999, children, style: extraStyle, ...rest }) {
  const [hover, setHover] = useState(false);
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      style={{
        height, border: 'none', borderRadius: radius, cursor: disabled ? 'not-allowed' : 'pointer', fontFamily: 'var(--font-ui)',
        fontSize: 12.5, fontWeight: selected ? 700 : 500, fontVariantNumeric: 'tabular-nums', padding: 0,
        background: selected ? 'var(--primary)' : hover && !disabled ? 'var(--bg-hover)' : 'transparent',
        color: disabled ? 'var(--fg-tertiary)' : selected ? 'var(--primary-fg)' : 'var(--fg)',
        opacity: disabled ? 0.4 : 1,
        transition: 'background var(--dur-instant) var(--ease-standard), color var(--dur-instant) var(--ease-standard)',
        ...extraStyle,
      }} {...rest}>{children}</button>
  );
}

function DpCaptionBtn({ onClick, active, children }) {
  const [hover, setHover] = useState(false);
  return (
    <button type="button" onClick={onClick} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} style={{
      display: 'inline-flex', alignItems: 'center', gap: 3, padding: '3px 6px', borderRadius: 'var(--radius-sm)',
      border: 'none', background: active ? 'var(--bg-hover)' : hover ? 'var(--bg-hover)' : 'transparent',
      color: 'var(--fg)', fontSize: 12.5, fontWeight: 600, fontFamily: 'var(--font-ui)', cursor: 'pointer',
      transition: 'background var(--dur-instant) var(--ease-standard)',
    }}>{children}<span style={{ display: 'flex', color: 'var(--fg-tertiary)', transform: active ? 'rotate(180deg)' : 'none', transition: 'transform var(--dur-fast) var(--ease-standard)' }}><DpCaretIcon /></span></button>
  );
}

function DpMonthGrid({ cursor, selected, minDate, maxDate, onPick }) {
  const first = dpStartOfMonth(cursor);
  const lead = first.getDay();
  const daysInMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(cursor.getFullYear(), cursor.getMonth(), d));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', marginBottom: 4 }}>
        {DP_DOW.map((d) => <div key={d} style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--fg-tertiary)', textAlign: 'center', padding: '4px 0' }}>{d}</div>)}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
        {cells.map((d, i) => d ? (
          <DpCell key={i} selected={dpSameDay(d, selected)} disabled={(minDate && d < minDate) || (maxDate && d > maxDate)}
            onClick={() => onPick(d)} aria-label={dpFmtLong(dpToISO(d))}
            style={dpSameDay(d, today) && !dpSameDay(d, selected) ? { boxShadow: 'inset 0 0 0 1px var(--border-strong, var(--border))' } : undefined}>
            {d.getDate()}
          </DpCell>
        ) : <div key={i} />)}
      </div>
    </div>
  );
}

function DpYearList({ year, minYear, maxYear, onPick }) {
  const scrollRef = useRef(null);
  const activeRef = useRef(null);
  useLayoutEffect(() => {
    const box = scrollRef.current, el = activeRef.current;
    if (box && el) box.scrollTop = el.offsetTop - box.clientHeight / 2 + el.offsetHeight / 2;
  }, []);
  const years = [];
  for (let y = minYear; y <= maxYear; y++) years.push(y);
  return (
    <div ref={scrollRef} style={{ maxHeight: 208, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 2, paddingRight: 2 }}>
      {years.map((y) => (
        <div key={y} ref={y === year ? activeRef : null} style={{ display: 'grid' }}>
          <DpCell selected={y === year} radius="var(--radius-md)" onClick={() => onPick(y)}>{y}</DpCell>
        </div>
      ))}
    </div>
  );
}

export function DatePicker({ value = '', onChange, placeholder = 'Select date…', minDate = '', maxDate = '', style }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState('days'); // 'days' | 'months' | 'years'
  const [cursor, setCursor] = useState(() => dpStartOfMonth(dpFromISO(value) || new Date()));
  const [dropPos, setDropPos] = useState({ top: 0, left: 0 });
  const triggerRef = useRef(null);
  const selected = dpFromISO(value);
  const min = dpFromISO(minDate);
  const max = dpFromISO(maxDate);
  const thisYear = new Date().getFullYear();
  const minYear = min ? min.getFullYear() : thisYear - 120;
  const maxYear = max ? max.getFullYear() : thisYear + 10;

  useEffect(() => {
    if (!open) return;
    setView('days');
    setCursor(dpStartOfMonth(dpClamp(dpFromISO(value) || new Date(), min, max)));
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === 'Escape') { if (view !== 'days') setView('days'); else setOpen(false); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, view]);

  // Popover is portalled to <body> with fixed positioning (never absolute inside
  // the field) so it can't be clipped by an ancestor card/panel's overflow:hidden.
  const reposition = () => {
    if (!triggerRef.current) return;
    const r = triggerRef.current.getBoundingClientRect();
    setDropPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - 256)) });
  };
  const handleOpen = () => { reposition(); setOpen((o) => !o); };
  useEffect(() => {
    if (!open) return;
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => { window.removeEventListener('scroll', reposition, true); window.removeEventListener('resize', reposition); };
  }, [open]);

  const stepMonth = (n) => setCursor((c) => dpClamp(dpAddMonths(c, n), min && dpStartOfMonth(min), max && dpStartOfMonth(max)));
  const prevDisabled = !!(min && dpStartOfMonth(cursor) <= dpStartOfMonth(min));
  const nextDisabled = !!(max && dpStartOfMonth(cursor) >= dpStartOfMonth(max));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const todayAllowed = !((min && today < min) || (max && today > max));
  const navBtn = (disabled) => ({
    border: 'none', background: 'transparent', color: 'var(--fg-secondary)', cursor: disabled ? 'not-allowed' : 'pointer',
    display: 'flex', padding: 4, borderRadius: 'var(--radius-sm)', opacity: disabled ? 0.35 : 1,
    transition: 'background var(--dur-instant) var(--ease-standard), opacity var(--dur-instant) var(--ease-standard)',
  });

  return (
    <div style={{ position: 'relative', ...style }}>
      <button type="button" ref={triggerRef} onClick={handleOpen} aria-haspopup="dialog" aria-expanded={open} style={{
        display: 'flex', alignItems: 'center', gap: 7, width: '100%', padding: '7px 11px', borderRadius: 'var(--radius-md)',
        border: '1px solid var(--input)', background: 'var(--bg-surface)', color: value ? 'var(--fg)' : 'var(--fg-tertiary)',
        fontSize: 13, fontFamily: 'var(--font-ui)', cursor: 'pointer', textAlign: 'left',
        transition: 'border-color var(--dur-instant) var(--ease-standard), background var(--dur-instant) var(--ease-standard)',
      }}>
        <span style={{ color: 'var(--fg-tertiary)', display: 'flex' }}><DpCalIcon /></span>
        {value ? dpFmtLong(value) : placeholder}
      </button>
      {open && ReactDOM.createPortal(
        <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 400 }} />
          <div role="dialog" aria-label="Choose date" style={{
            position: 'fixed', top: dropPos.top, left: dropPos.left, zIndex: 401, width: 240, background: 'var(--bg-elevated)',
            border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 14,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4, marginBottom: 8 }}>
              <button type="button" aria-label="Previous month" disabled={prevDisabled || view !== 'days'}
                onClick={() => stepMonth(-1)} style={{ ...navBtn(prevDisabled || view !== 'days') }}><DpChevIcon dir="l" /></button>
              <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <DpCaptionBtn active={view === 'months'} onClick={() => setView((v) => (v === 'months' ? 'days' : 'months'))}>{DP_MONTHS[cursor.getMonth()]}</DpCaptionBtn>
                <DpCaptionBtn active={view === 'years'} onClick={() => setView((v) => (v === 'years' ? 'days' : 'years'))}>{cursor.getFullYear()}</DpCaptionBtn>
              </div>
              <button type="button" aria-label="Next month" disabled={nextDisabled || view !== 'days'}
                onClick={() => stepMonth(1)} style={{ ...navBtn(nextDisabled || view !== 'days') }}><DpChevIcon dir="r" /></button>
            </div>
            {view === 'days' && (
              <DpMonthGrid cursor={cursor} selected={selected} minDate={min} maxDate={max} onPick={(d) => { onChange(dpToISO(d)); setOpen(false); }} />
            )}
            {view === 'months' && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 2, minHeight: 208, alignContent: 'start' }}>
                {DP_MON_SHORT.map((m, i) => (
                  <DpCell key={m} height={34} radius="var(--radius-md)" selected={i === cursor.getMonth()}
                    disabled={(min && new Date(cursor.getFullYear(), i + 1, 0) < min) || (max && new Date(cursor.getFullYear(), i, 1) > max)}
                    onClick={() => { setCursor(new Date(cursor.getFullYear(), i, 1)); setView('days'); }}>{m}</DpCell>
                ))}
              </div>
            )}
            {view === 'years' && (
              <DpYearList year={cursor.getFullYear()} minYear={minYear} maxYear={maxYear}
                onPick={(y) => { setCursor(dpClamp(new Date(y, cursor.getMonth(), 1), min && dpStartOfMonth(min), max && dpStartOfMonth(max))); setView('months'); }} />
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="button" onClick={() => { onChange(''); setOpen(false); }} style={{
                flex: 1, padding: '7px 0', border: '1px solid var(--input)', borderRadius: 'var(--radius-md)', background: 'var(--bg-surface)',
                color: 'var(--fg)', fontSize: 12.5, fontWeight: 500, cursor: 'pointer', fontFamily: 'var(--font-ui)',
                transition: 'background var(--dur-instant) var(--ease-standard)',
              }}>Clear</button>
              <button type="button" disabled={!todayAllowed} onClick={() => { onChange(dpToISO(today)); setOpen(false); }} style={{
                flex: 1, padding: '7px 0', border: 'none', borderRadius: 'var(--radius-md)', background: 'var(--primary)',
                color: 'var(--primary-fg)', fontSize: 12.5, fontWeight: 600, cursor: todayAllowed ? 'pointer' : 'not-allowed',
                fontFamily: 'var(--font-ui)', opacity: todayAllowed ? 1 : 0.4,
                transition: 'opacity var(--dur-instant) var(--ease-standard)',
              }}>Today</button>
            </div>
          </div>
        </>,
        document.body
      )}
    </div>
  );
}
