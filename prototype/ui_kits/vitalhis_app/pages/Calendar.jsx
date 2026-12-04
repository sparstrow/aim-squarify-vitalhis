// pages/Calendar.jsx — Schedule: an enterprise calendar (schedule-x inspired)
// Day / Week / Month-grid / Month-agenda views, a sidebar with mini-month + calendars,
// all-day row, current-time indicator, overlap-packed events, click-to-open detail popover.
// Schedule-X interactions: drag-to-reschedule (snapping ghost copy), resize handles,
// double-click-empty-to-create, ripple + grow-in + slide-in motion, live now-line.
// Globals: CAL_NOW, CAL_EVENTS, CAL_TYPES, colorFor, eventsForDay, packDay, addDays, startOfWeek,
//   sameDay, isSameMonth, startOfMonth, calToMin, fmtTime, fmtHM, DOW, DOW_FULL, MONTHS, MON_ABBR,
//   MiniMonth, CalendarsPanel, EventPopover (CalendarKit) · PageHeader, Button, Icon, Avatar (shared)
//   · Segmented, IconBtn (LocationKit)

const { useState, useRef, useEffect, useMemo, useCallback } = React;
const { FilterDrawer } = window.VitalHISDesignSystem_865c6e; // shared DS filter panel — components/FilterDrawer.jsx

// time-grid geometry
const START_H = 7, END_H = 21;                 // 7:00 – 21:00
const HOUR_H = 52;
const GRID_H = (END_H - START_H) * HOUR_H;
const SNAP = 15;                               // drag/resize snap, minutes (matches schedule-x default interval)
const yFor = (min) => ((min - START_H * 60) / 60) * HOUR_H;
const minForY = (y) => START_H * 60 + (y / HOUR_H) * 60;
const calSnap = (m) => Math.round(m / SNAP) * SNAP;
const dateAt = (day, min) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(min / 60), min % 60);

// Real operating-hours/holiday state for a day — replaces the old plain Sat/Sun
// "weekend" heuristic used for shading + blocking create, so a branch's actual
// closed days (from Locations → Hours & Holidays) drive the calendar instead.
const calBranch = () => {
  const tree = (window.locStore ? window.locStore.load() : window.LOCATION_TREE) || [];
  return tree.find((b) => b.id === (window.getCurrentBranchId && window.getCurrentBranchId())) || tree[0] || null;
};
const calDayInfo = (date) => (window.locIsOpen ? window.locIsOpen(calBranch(), null, date) : { open: true });

// ── one-time injected Schedule-X motion (ripple, grow-in, slide-in modal) ──────
const CalMotion = () => (
  <style dangerouslySetInnerHTML={{ __html: `
    @keyframes sx-grow-event { 0% { transform: scale(0.6); opacity: 0; } 100% { transform: scale(1); opacity: 1; } }
    @keyframes sx-ripple { 0% { width:0; height:0; opacity:.18; } 40% { width:240px; height:240px; opacity:.08; } 100% { width:340px; height:340px; opacity:0; } }
    @keyframes sx-slide-in { from { opacity:0; transform: translateX(var(--sx-slide,-12px)); } to { opacity:1; transform: translateX(0); } }
    .sx-event.is-new { animation: sx-grow-event .3s cubic-bezier(.2,.7,.3,1) both; }
    .sx-event { transition: top .14s ease, height .14s ease, left .14s ease, width .14s ease, box-shadow .14s ease; }
    .sx-event.is-dragging { transition: none; }
    .sx-ripple { position: relative; overflow: hidden; }
    .sx-ripple::after { content:''; position:absolute; top:50%; left:50%; width:0; height:0; transform: translate(-50%,-50%); border-radius:50%; background: currentColor; opacity:0; pointer-events:none; }
    .sx-ripple:active::after { animation: sx-ripple .6s cubic-bezier(0,.1,.8,1); }
    .sx-modal-in { animation: sx-slide-in .26s cubic-bezier(.2,.7,.3,1) both; }
    .sx-ghost { box-shadow: 0 8px 22px rgba(0,0,0,.18); }
  `}} />
);

// ── lightweight dropdown popover (anchored under its trigger) ──────────────────
const Popover = ({ open, onClose, children, align = 'left', width = 260, top = 42 }) => {
  if (!open) return null;
  return (
    <>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
      <div className="sx-modal-in" style={{ position: 'absolute', top, [align]: 0, width, zIndex: 41, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 14 }}>
        {children}
      </div>
    </>
  );
};

// ── one timed event block (draggable + resizable) ─────────────────────────────
const EventBlock = ({ ev, dayIndex, onOpen, onBeginDrag, dimmed }) => {
  const c = colorFor(ev);
  const cancelled = ev.status === 'cancelled';
  const left = `calc(${(ev.col / ev.cols) * 100}% + 2px)`;
  const width = `calc(${100 / ev.cols}% - 4px)`;
  const top = yFor(ev.s);
  const height = Math.max(20, yFor(ev.e2) - top - 2);
  const tall = height >= 40;
  const dragRef = useRef({ moved: false });

  const begin = (mode) => (e) => {
    e.stopPropagation();
    if (e.button !== undefined && e.button !== 0) return;
    dragRef.current.moved = false;
    onBeginDrag(ev, dayIndex, mode, e, () => { dragRef.current.moved = true; });
  };

  return (
    <button
      className={`sx-event sx-ripple${ev._new ? ' is-new' : ''}`}
      data-event-id={ev.id}
      onMouseDown={begin('move')}
      onClick={(e) => { e.stopPropagation(); if (dragRef.current.moved) { dragRef.current.moved = false; return; } onOpen(ev, e.currentTarget.getBoundingClientRect()); }}
      style={{ position: 'absolute', top, left, width, height, textAlign: 'left', padding: tall ? '4px 7px' : '2px 7px',
        background: c.bg, borderRadius: 6, border: `1px solid ${cancelled ? 'var(--border)' : c.border}`,
        borderLeft: `3px solid ${c.border}`, cursor: 'grab', overflow: 'hidden', display: 'flex', flexDirection: 'column',
        boxShadow: 'var(--shadow-xs)', opacity: dimmed ? 0.35 : (cancelled ? 0.6 : 1), color: c.text, userSelect: 'none', touchAction: 'none' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11.5, fontWeight: 600, color: 'var(--tile-fg)', lineHeight: 1.25, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textDecoration: cancelled ? 'line-through' : 'none' }}>{ev.seriesId && <Icon name="repeat" size={10} color="#1F2937" style={{ flexShrink: 0, opacity: .6 }} />}<span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{ev.title}</span></div>
      {tall && <div style={{ fontSize: 10.5, color: c.text, lineHeight: 1.3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{calFmtHM(ev.start)} · {ev.service}</div>}
      {height >= 64 && ev.room && <div style={{ fontSize: 10, color: 'var(--tile-fg-muted)', marginTop: 'auto', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ev.room} · {ev.staff.replace(/^Dr\.\s/, '')}</div>}
      {/* resize handle (schedule-x: ns-resize, bottom strip) */}
      <span onMouseDown={begin('resize')} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 9, cursor: 'ns-resize' }} />
    </button>
  );
};

// ── drag ghost copy (semi-transparent, follows the snapped pointer) ────────────
const DragGhost = ({ drag, days }) => {
  if (!drag || !drag.moved) return null;
  const day = days[drag.curDayIndex] || days[0];
  const ev = drag.ev, c = colorFor(ev);
  const top = yFor(drag.curS);
  const height = Math.max(20, yFor(drag.curE2) - top - 2);
  return (
    <div className="sx-ghost" style={{ position: 'absolute', top, left: '2px', width: 'calc(100% - 4px)', height, zIndex: 20,
      background: c.bg, borderRadius: 6, border: `1px solid ${c.border}`, borderLeft: `3px solid ${c.border}`, padding: '4px 7px',
      opacity: 0.92, pointerEvents: 'none', color: c.text, overflow: 'hidden' }}>
      <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--tile-fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ev.title}</div>
      <div style={{ fontSize: 10.5, fontWeight: 600, fontFamily: 'var(--font-mono)' }}>{calFmtHM(dateAt(day, drag.curS))} – {calFmtHM(dateAt(day, drag.curE2))}</div>
    </div>
  );
};

// ── now indicator (live: tracks real wall-clock minute) ────────────────────────
const NowLine = ({ nowMin }) => {
  const top = yFor(nowMin);
  if (top < 0 || top > GRID_H) return null;
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, top, zIndex: 6, pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', left: -5, top: -4, width: 9, height: 9, borderRadius: '50%', background: 'var(--status-error)' }} />
      <div style={{ height: 2, background: 'var(--status-error)' }} />
    </div>
  );
};

// ── drag/resize confirmation — dropping a dragged or resized event always asks
// before committing (the block visually snaps back to its original slot until
// confirmed), and whether to notify the client of the new time. Same pattern as
// Appointments' cancel confirm: an explicit choice logged to the audit trail.
const RescheduleConfirmDialog = ({ pending, onClose, onConfirm }) => {
  const cfg = useTerms();
  const [notify, setNotify] = useState(true);
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [onClose]);
  const { ev, start, end, mode } = pending;
  const isResize = mode === 'resize';
  const dayFmt = (d) => d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const sameDayMove = sameDay(ev.start, start);
  return ReactDOM.createPortal(
    <div onMouseDown={onClose} style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.44)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div className="sx-modal-in" role="dialog" aria-modal="true" aria-label="Confirm reschedule" onMouseDown={(e) => e.stopPropagation()}
        style={{ width: 440, maxWidth: '100%', background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 22 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <div style={{ width: 34, height: 34, borderRadius: 'var(--radius-md)', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name={isResize ? 'maximize-2' : 'move'} size={16} color="var(--primary)" /></div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 650, color: 'var(--fg)' }}>{isResize ? `Change ${term('appointment', 'singular', cfg).toLowerCase()} length?` : `Reschedule this ${term('appointment', 'singular', cfg).toLowerCase()}?`}</div>
            <div style={{ fontSize: 12, color: 'var(--fg-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.title}{ev.displayNo ? ' · ' + ev.displayNo : ''}</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', marginBottom: 16, background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 10.5, color: 'var(--fg-tertiary)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 2 }}>Was</div>
            <div style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg-secondary)', textDecoration: 'line-through' }}>{dayFmt(ev.start)} · {calFmtTime(ev.start)}–{calFmtTime(ev.end)}</div>
          </div>
          <Icon name="arrow-right" size={14} color="var(--fg-tertiary)" style={{ flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 10.5, color: 'var(--primary)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 2 }}>Now</div>
            <div style={{ fontSize: 12.5, fontWeight: 650, color: 'var(--fg)' }}>{sameDayMove ? '' : dayFmt(start) + ' · '}{calFmtTime(start)}–{calFmtTime(end)}</div>
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: '10px 12px', marginBottom: 18, background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', cursor: 'pointer' }}>
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} style={{ accentColor: 'var(--primary)', width: 14, marginTop: 2, flexShrink: 0 }} />
          <span>
            <span style={{ display: 'block', fontSize: 12.5, fontWeight: 500, color: 'var(--fg)' }}>Notify client by email</span>
            <span style={{ display: 'block', fontSize: 11, color: 'var(--fg-tertiary)' }}>Let {ev.title.split(' ')[0]} know the {isResize ? 'duration' : 'time'} changed</span>
          </span>
        </label>
        <div style={{ display: 'flex', gap: 10 }}>
          <Button variant="secondary" size="md" onClick={onClose} style={{ flex: 1 }}>Keep original</Button>
          <Button variant="primary" size="md" icon="check" onClick={() => onConfirm(notify)} style={{ flex: 1 }}>Confirm</Button>
        </div>
      </div>
    </div>, document.body);
};

// ── week / day time grid ─────────────────────────────────────────────────────────
const TimeGrid = ({ days, events, onOpen, onUpdate, onCreate, nowMin }) => {
  const scrollRef = useRef(null);
  const gridRef = useRef(null);
  const [drag, setDrag] = useState(null);
  const dragRef = useRef(null);
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = yFor(8 * 60) - 6; }, []);
  const hours = Array.from({ length: END_H - START_H }, (_, i) => START_H + i);
  const single = days.length === 1;

  const timed = useMemo(() => days.map((d) => packDay(events.filter((e) => !e.allDay && sameDay(e.start, d)))), [events, days.map((d) => d.getTime()).join()]);
  const allDay = days.map((d) => events.filter((e) => e.allDay && sameDay(e.start, d)));
  const hasAllDay = allDay.some((a) => a.length);
  const GUT = 62;

  // pointer → {dayIndex, minute} within the scrollable grid
  const locate = (clientX, clientY) => {
    const r = gridRef.current.getBoundingClientRect();
    const colW = (r.width - GUT) / days.length;
    const di = Math.max(0, Math.min(days.length - 1, Math.floor((clientX - r.left - GUT) / colW)));
    const min = minForY(clientY - r.top);
    return { di, min };
  };

  const onBeginDrag = useCallback((ev, dayIndex, mode, e, markMoved) => {
    const r = gridRef.current.getBoundingClientRect();
    const grabOffset = minForY(e.clientY - r.top) - ev.s;   // keep grab point under the cursor
    const dur = ev.e2 - ev.s;
    dragRef.current = { ev, mode, origS: ev.s, origE2: ev.e2, dur, grabOffset, origDayIndex: dayIndex, curS: ev.s, curE2: ev.e2, curDayIndex: dayIndex, moved: false, markMoved };
    setDrag({ ...dragRef.current });
  }, []);

  useEffect(() => {
    if (!drag) return;
    const onMove = (e) => {
      const d = dragRef.current; if (!d) return;
      const { di, min } = locate(e.clientX, e.clientY);
      if (d.mode === 'move') {
        let ns = calSnap(min - d.grabOffset);
        ns = Math.max(START_H * 60, Math.min(END_H * 60 - d.dur, ns));
        d.curS = ns; d.curE2 = ns + d.dur; d.curDayIndex = di;
      } else {
        let ne = calSnap(min);
        ne = Math.max(d.origS + SNAP, Math.min(END_H * 60, ne));
        d.curE2 = ne; d.curS = d.origS; d.curDayIndex = d.origDayIndex;
      }
      if (!d.moved && (d.curS !== d.origS || d.curE2 !== d.origE2 || d.curDayIndex !== d.origDayIndex)) { d.moved = true; d.markMoved && d.markMoved(); }
      setDrag({ ...d });
    };
    const onUp = () => {
      const d = dragRef.current;
      if (d && d.moved) {
        const day = days[d.curDayIndex] || days[d.origDayIndex];
        onUpdate(d.ev, dateAt(day, d.curS), dateAt(day, d.curE2), d.mode);
      }
      dragRef.current = null; setDrag(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, [drag && drag.ev && drag.ev.id, days.map((d) => d.getTime()).join()]);

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', overflow: 'hidden', background: 'var(--bg-surface)', boxShadow: 'var(--shadow-sm)' }}>
      {/* day headers */}
      <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', flexShrink: 0, background: 'var(--bg-subtle)' }}>
        <div style={{ width: GUT, flexShrink: 0, borderRight: '1px solid var(--border)' }} />
        {days.map((d, i) => {
          const today = sameDay(d, CAL_NOW);
          const info = calDayInfo(d);
          return (
            <div key={i} style={{ flex: 1, padding: '8px 0 9px', textAlign: 'center', borderRight: i < days.length - 1 ? '1px solid var(--border)' : 'none', background: today ? 'var(--primary-subtle)' : 'transparent' }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '.07em', textTransform: 'uppercase', color: today ? 'var(--primary)' : 'var(--fg-tertiary)' }}>{DOW[(d.getDay() + 6) % 7]}</div>
              <div style={{ fontSize: single ? 17 : 16, fontWeight: today ? 700 : 600, color: today ? 'var(--primary-fg)' : 'var(--fg)', width: 30, height: 30, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginTop: 3, background: today ? 'var(--primary)' : 'transparent' }}>{d.getDate()}</div>
              {!info.open && <div title={info.reason === 'holiday' ? info.holiday.name : 'Closed'} style={{ fontSize: 9, fontWeight: 600, color: 'var(--fg-tertiary)', marginTop: 2 }}>Closed</div>}
            </div>
          );
        })}
      </div>
      {/* all-day row */}
      {hasAllDay && (
        <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', flexShrink: 0, background: 'var(--bg-surface)', minHeight: 30 }}>
          <div style={{ width: GUT, flexShrink: 0, borderRight: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', padding: '0 8px', fontSize: 9.5, fontWeight: 600, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--fg-tertiary)' }}>All-day</div>
          {days.map((d, i) => (
            <div key={i} style={{ flex: 1, minWidth: 0, borderRight: i < days.length - 1 ? '1px solid var(--border)' : 'none', padding: '4px 4px', display: 'flex', flexDirection: 'column', gap: 3 }}>
              {allDay[i].map((ev) => {
                const c = colorFor(ev);
                return (
                  <button key={ev.id} className="sx-ripple" onClick={(e) => onOpen(ev, e.currentTarget.getBoundingClientRect())} style={{ textAlign: 'left', maxWidth: '100%', background: c.bg, border: `1px solid ${c.border}`, borderLeft: `3px solid ${c.border}`, borderRadius: 5, padding: '3px 7px', cursor: 'pointer', fontSize: 11, fontWeight: 600, color: c.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ev.title}</button>
                );
              })}
            </div>
          ))}
        </div>
      )}
      {/* scroll grid */}
      <div ref={scrollRef} style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden' }}>
        <div ref={gridRef} style={{ display: 'flex', position: 'relative', minHeight: GRID_H }}>
          {/* hour gutter */}
          <div style={{ width: GUT, flexShrink: 0, borderRight: '1px solid var(--border)', position: 'relative', background: 'var(--bg-subtle)' }}>
            {hours.map((h, i) => (
              <div key={h} style={{ position: 'absolute', top: yFor(h * 60) - 6, right: 8, fontSize: 10.5, fontWeight: 600, color: 'var(--fg-tertiary)', fontFamily: 'var(--font-mono)' }}>{i === 0 ? '' : (h % 12 || 12) + (h >= 12 ? ' PM' : ' AM')}</div>
            ))}
          </div>
          {/* day columns */}
          {days.map((d, i) => {
            const today = sameDay(d, CAL_NOW);
            const closed = !calDayInfo(d).open;
            return (
              <div key={i}
                onDoubleClick={(e) => { if (closed) return; const r = gridRef.current.getBoundingClientRect(); onCreate(d, Math.max(START_H * 60, Math.min(END_H * 60 - 60, calSnap(minForY(e.clientY - r.top))))); }}
                style={{ flex: 1, minWidth: 0, position: 'relative', borderRight: i < days.length - 1 ? '1px solid var(--border)' : 'none', minHeight: GRID_H,
                background: closed ? 'var(--bg-subtle)' : 'transparent', cursor: closed ? 'not-allowed' : 'default',
                backgroundImage: closed
                  ? `repeating-linear-gradient(-45deg, var(--border) 0 1px, transparent 1px 13px), repeating-linear-gradient(var(--border) 0 1px, transparent 1px ${HOUR_H}px)`
                  : `repeating-linear-gradient(var(--border) 0 1px, transparent 1px ${HOUR_H}px)` }}>
                {/* half-hour faint line — one per hour, drawn at the midpoint */}
                <div style={{ position: 'absolute', inset: 0, backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${HOUR_H / 2}px, var(--bg-overlay) ${HOUR_H / 2}px, var(--bg-overlay) ${HOUR_H / 2 + 1}px, transparent ${HOUR_H / 2 + 1}px, transparent ${HOUR_H}px)`, pointerEvents: 'none' }} />
                {timed[i].map((ev) => <EventBlock key={ev.id} ev={ev} dayIndex={i} onOpen={onOpen} onBeginDrag={onBeginDrag} dimmed={drag && drag.moved && drag.ev.id === ev.id} />)}
                {drag && drag.moved && drag.curDayIndex === i && <DragGhost drag={drag} days={days} />}
                {today && <NowLine nowMin={nowMin} />}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

// ── month grid ────────────────────────────────────────────────────────────────
const MonthGrid = ({ cursor, events, onOpen, onPickDay }) => {
  const first = startOfWeek(startOfMonth(cursor));
  const monthIdx = cursor.getMonth();
  const rows = Math.ceil((((startOfMonth(cursor).getDay() + 6) % 7) + new Date(cursor.getFullYear(), monthIdx + 1, 0).getDate()) / 7);
  const cells = Array.from({ length: rows * 7 }, (_, i) => addDays(first, i));

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', overflow: 'hidden', background: 'var(--bg-surface)', boxShadow: 'var(--shadow-sm)' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', borderBottom: '1px solid var(--border)', background: 'var(--bg-subtle)', flexShrink: 0 }}>
        {DOW.map((d, i) => (
          <div key={d} style={{ padding: '8px 0', textAlign: 'center', fontSize: 10.5, fontWeight: 700, letterSpacing: '.07em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', borderRight: i < 6 ? '1px solid var(--border)' : 'none' }}>{d}</div>
        ))}
      </div>
      <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gridTemplateRows: `repeat(${rows},1fr)`, minHeight: 0 }}>
        {cells.map((c, i) => {
          const muted = c.getMonth() !== monthIdx;
          const today = sameDay(c, CAL_NOW);
          const closed = !calDayInfo(c).open;
          const dayEvents = events.filter((e) => sameDay(e.start, c)).sort((a, b) => (b.allDay - a.allDay) || (a.start - b.start));
          const shown = dayEvents.slice(0, 3);
          const extra = dayEvents.length - shown.length;
          return (
            <div key={i} onClick={() => onPickDay(c)} style={{ borderRight: (i % 7) < 6 ? '1px solid var(--border)' : 'none', borderBottom: i < (rows - 1) * 7 ? '1px solid var(--border)' : 'none',
              padding: '5px 6px 6px', minHeight: 0, overflow: 'hidden', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 3,
              background: muted ? 'var(--bg-subtle)' : closed ? 'var(--bg-overlay)' : 'transparent' }}>
              <div style={{ display: 'flex', justifyContent: 'flex-end', flexShrink: 0 }}>
                <span style={{ fontSize: 12, fontWeight: today ? 700 : 500, minWidth: 20, height: 20, padding: '0 4px', borderRadius: 9999, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  background: today ? 'var(--primary)' : 'transparent', color: today ? 'var(--primary-fg)' : muted ? 'var(--fg-disabled)' : 'var(--fg-secondary)' }}>{c.getDate()}</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minHeight: 0, overflow: 'hidden' }}>
                {shown.map((ev) => {
                  const col = colorFor(ev);
                  if (ev.allDay) return (
                    <button key={ev.id} className="sx-event sx-ripple" onClick={(e) => { e.stopPropagation(); onOpen(ev, e.currentTarget.getBoundingClientRect()); }} style={{ textAlign: 'left', background: col.bg, border: `1px solid ${col.border}`, borderRadius: 4, padding: '1px 6px', fontSize: 10.5, fontWeight: 600, color: col.text, cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ev.title}</button>
                  );
                  return (
                    <button key={ev.id} className="sx-event" onClick={(e) => { e.stopPropagation(); onOpen(ev, e.currentTarget.getBoundingClientRect()); }} style={{ display: 'flex', alignItems: 'center', gap: 5, textAlign: 'left', background: 'transparent', border: 'none', padding: '1px 2px', cursor: 'pointer', minWidth: 0, opacity: ev.status === 'cancelled' ? 0.55 : 1 }}>
                      <span style={{ width: 6, height: 6, borderRadius: '50%', flexShrink: 0, background: col.border }} />
                      <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--fg-tertiary)', fontFamily: 'var(--font-mono)', flexShrink: 0 }}>{calFmtHM(ev.start)}</span>
                      <span style={{ fontSize: 11.5, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textDecoration: ev.status === 'cancelled' ? 'line-through' : 'none' }}>{ev.title}</span>
                      {ev.seriesId && <Icon name="repeat" size={9} color="var(--fg-tertiary)" style={{ flexShrink: 0 }} />}
                    </button>
                  );
                })}
                {extra > 0 && <span style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--fg-tertiary)', padding: '0 2px' }}>+{extra} more</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ── month agenda (list) ─────────────────────────────────────────────────────────
const AgendaView = ({ cursor, events, onOpen }) => {
  const cfg = useTerms();
  const monthIdx = cursor.getMonth();
  const days = [];
  const last = new Date(cursor.getFullYear(), monthIdx + 1, 0).getDate();
  for (let dn = 1; dn <= last; dn++) {
    const d = new Date(cursor.getFullYear(), monthIdx, dn);
    const evs = events.filter((e) => sameDay(e.start, d)).sort((a, b) => (b.allDay - a.allDay) || (a.start - b.start));
    if (evs.length) days.push({ d, evs });
  }
  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', background: 'var(--bg-surface)', boxShadow: 'var(--shadow-sm)' }}>
      {days.length === 0 && (
        <div style={{ padding: 48, textAlign: 'center', color: 'var(--fg-tertiary)', fontSize: 13 }}>No {term('appointment', 'plural', cfg).toLowerCase()} this month.</div>
      )}
      {days.map(({ d, evs }) => {
        const today = sameDay(d, CAL_NOW);
        return (
          <div key={d.getTime()} style={{ display: 'flex', borderBottom: '1px solid var(--border)' }}>
            <div style={{ width: 132, flexShrink: 0, padding: '16px 18px', borderRight: '1px solid var(--border)', background: today ? 'var(--primary-subtle)' : 'var(--bg-subtle)' }}>
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: today ? 'var(--primary)' : 'var(--fg-tertiary)' }}>{DOW_FULL[(d.getDay() + 6) % 7]}</div>
              <div style={{ fontSize: 26, fontWeight: 700, color: today ? 'var(--primary)' : 'var(--fg)', letterSpacing: '-0.02em', lineHeight: 1.1, marginTop: 2 }}>{d.getDate()}</div>
              <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>{MONTHS[d.getMonth()]}</div>
            </div>
            <div style={{ flex: 1, padding: '10px 16px', display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
              {evs.map((ev) => {
                const c = colorFor(ev);
                return (
                  <button key={ev.id} className="sx-ripple" onClick={(e) => onOpen(ev, e.currentTarget.getBoundingClientRect())} style={{ display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left', background: 'transparent', border: 'none', borderRadius: 'var(--radius-md)', padding: '7px 10px', cursor: 'pointer', minWidth: 0, opacity: ev.status === 'cancelled' ? 0.6 : 1 }}
                    onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'} onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
                    <span style={{ width: 100, flexShrink: 0, fontSize: 12, fontWeight: 600, color: 'var(--fg-secondary)', fontFamily: 'var(--font-mono)' }}>{ev.allDay ? 'All day' : `${calFmtHM(ev.start)} – ${calFmtHM(ev.end)}`}</span>
                    <span style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, background: c.border, flexShrink: 0 }} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                        <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textDecoration: ev.status === 'cancelled' ? 'line-through' : 'none' }}>{ev.title}</span>
                        {ev.seriesId && <Icon name="repeat" size={11} color="var(--fg-tertiary)" style={{ flexShrink: 0 }} />}
                      </span>
                      <span style={{ display: 'block', fontSize: 12, color: 'var(--fg-tertiary)' }}>{[ev.service, ev.staff && ev.staff.replace(/^Dr\.\s/, ''), ev.room].filter(Boolean).join(' · ')}</span>
                    </span>
                    {!ev.allDay && ev.status === 'pending' && <span style={{ flexShrink: 0, fontSize: 10.5, fontWeight: 600, color: 'var(--status-warning)', background: 'var(--status-warning-subtle)', borderRadius: 9999, padding: '2px 8px' }}>Pending</span>}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
};

// ── saved calendar views (filters + view mode, named, persisted) ───────────────
// Filtering itself now lives in the shared DS FilterDrawer (components/FilterDrawer.jsx) —
// see the Filters button + <FilterDrawer> in CalendarScreen below.
const SAVED_VIEWS_KEY = 'vitalhis_calendar_saved_views';
const loadSavedViews = () => { try { return JSON.parse(localStorage.getItem(SAVED_VIEWS_KEY)) || []; } catch (e) { return []; } };

// last-used Day/Week/Month/Agenda mode — persisted so reopening Schedule lands
// back on whatever view you were last using, instead of always resetting to Week.
const CAL_VIEW_KEY = 'vitalhis_calendar_view';
const loadSavedMode = () => { try { return localStorage.getItem(CAL_VIEW_KEY); } catch (e) { return null; } };

const viewSummary = (v, cfg) => {
  const bits = [];
  const f = v.filters || {};
  if ((f.type || []).length) bits.push(`${f.type.length}/${CAL_TYPES.length} types`);
  if ((f.practitioner || []).length) bits.push(`${f.practitioner.length} ${term('provider', f.practitioner.length > 1 ? 'plural' : 'singular', cfg).toLowerCase()}`);
  if ((f.client || []).length) bits.push(`${f.client.length} ${term('client', f.client.length > 1 ? 'plural' : 'singular', cfg).toLowerCase()}`);
  if (v.search) bits.push(`“${v.search}”`);
  return bits.length ? bits.join(' · ') : `All ${term('appointment', 'plural', cfg).toLowerCase()}`;
};

const SavedViewsPanel = ({ views, activeId, onApply, onDelete, onSaveCurrent, cfg }) => {
  const [drafting, setDrafting] = useState(false);
  const [name, setName] = useState('');
  const submit = () => { const n = name.trim(); if (!n) return; onSaveCurrent(n); setName(''); setDrafting(false); };
  return (
    <div>
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', padding: '0 4px 8px' }}>Saved views</div>
      {views.length === 0 && !drafting && (
        <div style={{ padding: '10px 6px 14px', fontSize: 12.5, color: 'var(--fg-tertiary)' }}>Save your filters and view mode for quick access later.</div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 1, maxHeight: 220, overflowY: 'auto' }}>
        {views.map((v) => (
          <div key={v.id} style={{ display: 'flex', alignItems: 'center', gap: 6, borderRadius: 'var(--radius-md)', background: v.id === activeId ? 'var(--primary-subtle)' : 'transparent' }}
            onMouseEnter={(e) => { if (v.id !== activeId) e.currentTarget.style.background = 'var(--bg-hover)'; }}
            onMouseLeave={(e) => { if (v.id !== activeId) e.currentTarget.style.background = 'transparent'; }}>
            <button onClick={() => onApply(v)} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 9, padding: '7px 4px 7px 8px', border: 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left' }}>
              <Icon name="bookmark" size={14} color={v.id === activeId ? 'var(--primary)' : 'var(--fg-tertiary)'} />
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 12.5, fontWeight: 600, color: v.id === activeId ? 'var(--primary)' : 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{v.name}</span>
                <span style={{ display: 'block', fontSize: 11, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{viewSummary(v, cfg)}</span>
              </span>
            </button>
            <button onClick={() => onDelete(v.id)} title="Delete view" style={{ flexShrink: 0, width: 26, height: 26, marginRight: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'transparent', color: 'var(--fg-tertiary)', cursor: 'pointer', borderRadius: 'var(--radius-sm)' }}
              onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--status-error)'; }} onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--fg-tertiary)'; }}>
              <Icon name="trash-2" size={13} />
            </button>
          </div>
        ))}
      </div>
      <div style={{ borderTop: views.length || drafting ? '1px solid var(--border)' : 'none', marginTop: 8, paddingTop: 8 }}>
        {drafting ? (
          <div style={{ display: 'flex', gap: 6 }}>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') setDrafting(false); }}
              placeholder="View name…" style={{ flex: 1, minWidth: 0, height: 32, padding: '0 9px', borderRadius: 'var(--radius-md)', border: '1px solid var(--ring)', boxShadow: 'var(--shadow-focus)', outline: 'none', fontSize: 12.5, fontFamily: 'var(--font-ui)', background: 'var(--bg-surface)', color: 'var(--fg)' }} />
            <Button variant="primary" size="sm" onClick={submit}>Save</Button>
          </div>
        ) : (
          <button onClick={() => setDrafting(true)} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 8px', border: 'none', background: 'transparent', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 12.5, fontWeight: 600, color: 'var(--primary)' }}
            onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'} onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
            <Icon name="plus" size={14} /> Save current view
          </button>
        )}
      </div>
    </div>
  );
};

// ── heading text per view ───────────────────────────────────────────────────────
const headingFor = (view, cursor) => {
  if (view === 'day') return `${DOW_FULL[(cursor.getDay() + 6) % 7]}, ${cursor.getDate()} ${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`;
  if (view === 'week') {
    const s = startOfWeek(cursor), e = addDays(s, 6);
    const sm = MON_ABBR[s.getMonth()], em = MON_ABBR[e.getMonth()];
    return s.getMonth() === e.getMonth()
      ? `${s.getDate()} – ${e.getDate()} ${em} ${e.getFullYear()}`
      : `${s.getDate()} ${sm} – ${e.getDate()} ${em} ${e.getFullYear()}`;
  }
  return `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`;
};

// ── screen ────────────────────────────────────────────────────────────────────
const CalendarScreen = ({ initialView, onNavigate }) => {
  const cfg = useTerms();
  const isMobile = useIsMobile();
  const [view, setView] = useState(initialView || loadSavedMode() || (isMobile ? 'day' : 'week'));
  useEffect(() => { try { localStorage.setItem(CAL_VIEW_KEY, view); } catch (e) {} }, [view]);
  const [cursor, setCursor] = useState(new Date(CAL_NOW));
  const [filters, setFilters] = useState({ type: [], practitioner: [], client: [] }); // facet filters — empty array = show all
  const [search, setSearch] = useState('');             // free-text search across title/service/staff/room
  const [sel, setSel] = useState(null); // { ev, rect }
  const [dpOpen, setDpOpen] = useState(false);  // date-picker dropdown
  const [filtersOpen, setFiltersOpen] = useState(false); // filters dropdown (type / practitioner / client)
  const [viewsOpen, setViewsOpen] = useState(false);     // saved-views dropdown
  const [savedViews, setSavedViews] = useState(loadSavedViews);
  const [activeViewId, setActiveViewId] = useState(null); // id of the saved view currently applied, if unmodified
  const [allEvents, setAllEvents] = useState(() => CAL_EVENTS);
  const [apptDraft, setApptDraft] = useState(null); // open New-Appointment drawer with optional prefill
  const [detailEv, setDetailEv] = useState(null);    // read-only "Open" side panel
  const [editEv, setEditEv] = useState(null);        // "Edit" drawer (booking form, edit mode)
  const [editScope, setEditScope] = useState(null);  // recurrence scope chosen for the current edit
  const [scopeDialog, setScopeDialog] = useState(null); // { ev, label, onChoose } — recurrence scope-picker
  const newId = useRef(1);

  // live now-line: re-read the real wall-clock minute every 30s
  const [nowMin, setNowMin] = useState(() => calToMin(new Date()));
  useEffect(() => { const t = setInterval(() => setNowMin(calToMin(new Date())), 30000); return () => clearInterval(t); }, []);

  // persist saved views
  useEffect(() => { localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(savedViews)); }, [savedViews]);

  const step = (dir) => setCursor((c) => {
    if (view === 'day') return addDays(c, dir);
    if (view === 'week') return addDays(c, dir * 7);
    return new Date(c.getFullYear(), c.getMonth() + dir, 1);
  });

  // practitioner / client filter option lists — every provider & client that
  // actually appears on the schedule, so an unused name never clutters the list
  const staffOptions = useMemo(() => {
    const names = Array.from(new Set(allEvents.filter((e) => e.staff).map((e) => e.staff)));
    return names.sort().map((n) => ({ id: n, label: n }));
  }, [allEvents]);
  const clientOptions = useMemo(() => {
    const names = Array.from(new Set(allEvents.filter((e) => !e.special).map((e) => e.title)));
    return names.sort().map((n) => ({ id: n, label: n }));
  }, [allEvents]);

  // any manual change to filters/search drops the "unmodified saved view" binding
  const onSearchChange = (v) => { setSearch(v); setActiveViewId(null); };
  const applyFilters = (next) => { setFilters(next); setActiveViewId(null); };
  const removeFilterValue = (key, v) => { setFilters((f) => ({ ...f, [key]: f[key].filter((x) => x !== v) })); setActiveViewId(null); };

  const matchesSearch = useCallback((ev) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [ev.title, ev.service, ev.staff, ev.room].filter(Boolean).some((s) => s.toLowerCase().includes(q));
  }, [search]);

  const matchesFilters = useCallback((ev, f) => {
    if (ev.allDay) return true;
    if (f.type.length && !f.type.includes(ev.type)) return false;
    if (f.practitioner.length && !f.practitioner.includes(ev.staff)) return false;
    if (f.client.length && !f.client.includes(ev.title)) return false;
    return true;
  }, []);

  const events = useMemo(() => allEvents.filter((e) => matchesSearch(e) && matchesFilters(e, filters)), [allEvents, filters, search, matchesSearch, matchesFilters]);

  const activeFilterCount = useMemo(() => filters.type.length + filters.practitioner.length + filters.client.length, [filters]);

  // facet option lists for the Filters drawer, with live counts (search-scoped, filter-agnostic)
  const searchScoped = useMemo(() => allEvents.filter((e) => !e.allDay && matchesSearch(e)), [allEvents, matchesSearch]);
  const typeCounts = useMemo(() => { const m = {}; searchScoped.forEach((e) => { m[e.type] = (m[e.type] || 0) + 1; }); return m; }, [searchScoped]);
  const practCounts = useMemo(() => { const m = {}; searchScoped.forEach((e) => { if (e.staff) m[e.staff] = (m[e.staff] || 0) + 1; }); return m; }, [searchScoped]);
  const clientCounts = useMemo(() => { const m = {}; searchScoped.filter((e) => !e.special).forEach((e) => { m[e.title] = (m[e.title] || 0) + 1; }); return m; }, [searchScoped]);
  const filterSections = useMemo(() => [
    { key: 'type', label: `${term('appointment', 'singular', cfg)} type`, options: CAL_TYPES.map((t) => ({ value: t.id, label: t.label, count: typeCounts[t.id] || 0 })) },
    { key: 'practitioner', label: term('provider', 'singular', cfg), options: staffOptions.map((o) => ({ value: o.id, label: o.label, count: practCounts[o.id] || 0 })) },
    { key: 'client', label: term('client', 'singular', cfg), options: clientOptions.map((o) => ({ value: o.id, label: o.label, count: clientCounts[o.id] || 0 })) },
  ], [typeCounts, practCounts, clientCounts, staffOptions, clientOptions]);
  const previewFilterCount = useCallback((draft) => allEvents.filter((e) => matchesSearch(e) && matchesFilters(e, draft)).length, [allEvents, matchesSearch, matchesFilters]);

  const weekDays = useMemo(() => { const s = startOfWeek(cursor); return Array.from({ length: 7 }, (_, i) => addDays(s, i)); }, [cursor]);
  const openEvent = (ev, rect) => setSel({ ev, rect });

  // saved views
  const applySavedView = useCallback((v) => {
    setFilters(v.filters || { type: [], practitioner: [], client: [] });
    setSearch(v.search || '');
    if (v.view) setView(v.view);
    setActiveViewId(v.id);
    setViewsOpen(false);
  }, []);
  const saveCurrentView = useCallback((name) => {
    const v = { id: 'sv' + Date.now(), name, filters, search, view };
    setSavedViews((prev) => [...prev, v]);
    setActiveViewId(v.id);
  }, [filters, search, view]);
  const deleteSavedView = useCallback((id) => {
    setSavedViews((prev) => prev.filter((v) => v.id !== id));
    setActiveViewId((cur) => cur === id ? null : cur);
  }, []);
  const activeView = savedViews.find((v) => v.id === activeViewId);

  // drag/resize request — always confirmed (with a notify-client choice) before
  // committing; see RescheduleConfirmDialog.
  const [rescheduleConfirm, setRescheduleConfirm] = useState(null); // { ev, start, end, mode }
  const requestUpdate = useCallback((ev, start, end, mode) => setRescheduleConfirm({ ev, start, end, mode }), []);
  const confirmReschedule = useCallback((notify) => {
    const p = rescheduleConfirm; if (!p) return;
    setAllEvents((prev) => prev.map((e) => e.id === p.ev.id ? { ...e, start: p.start, end: p.end, _new: false } : e));
    if (window.logAudit) window.logAudit({ action: 'changed', resourceType: 'Appointments', resource: p.ev.title,
      page: `Schedule › ${p.ev.title}`, summary: `${p.mode === 'resize' ? 'Changed length of' : 'Rescheduled'} appointment for ${p.ev.title} (${notify ? 'client notified' : 'client not notified'})`,
      diff: [{ field: 'Start', before: calFmtTime(p.ev.start), after: calFmtTime(p.start) }, { field: 'End', before: calFmtTime(p.ev.end), after: calFmtTime(p.end) }, { field: 'Client notified', before: '—', after: notify ? 'Yes' : 'No' }] });
    setRescheduleConfirm(null);
  }, [rescheduleConfirm]);

  // open the New-Appointment drawer. The "New Appointment" button opens it on the
  // current cursor day at 9:00; double-clicking an empty slot prefills day + time.
  const openNewAppt = useCallback((prefill) => setApptDraft(prefill || { day: cursor }), [cursor]);
  const createEvent = useCallback((day, startMin) => setApptDraft({ day, startMin, duration: 60 }), []);

  // drawer commit → add the fully-built event and reveal it (grow-in via _new flag)
  const commitAppt = useCallback((evOrEvs) => {
    const evs = Array.isArray(evOrEvs) ? evOrEvs : [evOrEvs];
    setAllEvents((prev) => [...prev, ...evs]);
    setCursor(new Date(evs[0].start));
    setView((v) => (v === 'month' || v === 'agenda') ? 'day' : v);
  }, []);

  // edit commit → replace the event (or, per editScope, propagate across the
  // series) and jump the view to its (possibly new) date
  const saveAppt = useCallback((updated) => {
    setAllEvents((prev) => editScope && editEv ? applySeriesFieldUpdate(prev, editEv, editScope, updated) : prev.map((e) => e.id === updated.id ? { ...updated, _new: false } : e));
    setCursor(new Date(updated.start));
    setEditScope(null);
  }, [editScope, editEv]);

  // opening Edit on a recurring occurrence asks which occurrences the edit
  // should apply to first (Google Calendar / Outlook's standard pattern)
  const beginEdit = useCallback((ev) => {
    if (ev.seriesId) setScopeDialog({ ev, label: 'Edit', onChoose: (scope) => { setEditScope(scope); setEditEv(ev); setScopeDialog(null); } });
    else { setEditScope(null); setEditEv(ev); }
  }, []);

  return (
    <div style={{ padding: isMobile ? '14px 14px 0' : '24px 28px', display: 'flex', flexDirection: 'column', height: isMobile ? '100%' : 'calc(100vh - 52px)', gap: isMobile ? 12 : 16 }}>
      <CalMotion />
      <PageHeader title="Schedule" subtitle="Downtown Wellness Center · Mon–Fri, 8:00–18:00" settingsCat="calendar" onNavigate={onNavigate}>
        <Button variant="secondary" size="sm" icon="download">Export</Button>
        <Button variant="primary" icon="plus" size="sm" onClick={() => openNewAppt()}>New {term('appointment', 'singular', cfg)}</Button>
      </PageHeader>

      {/* toolbar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Button variant="secondary" size="sm" onClick={() => setCursor(new Date(CAL_NOW))}>Today</Button>
          <div style={{ display: 'flex', gap: 2 }}>
            <IconBtn icon="chevron-left" size={30} onClick={() => step(-1)} title="Previous" />
            <IconBtn icon="chevron-right" size={30} onClick={() => step(1)} title="Next" />
          </div>
          {/* date heading → compact mini-month dropdown */}
          <div style={{ position: 'relative' }}>
            <button onClick={() => setDpOpen((o) => !o)} style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'transparent', border: 'none', cursor: 'pointer', padding: '4px 6px', borderRadius: 'var(--radius-md)', fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 600, color: 'var(--fg)', letterSpacing: '-0.01em' }}
              onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'} onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
              {headingFor(view, cursor)}
              <Icon name="chevron-down" size={16} color="var(--fg-tertiary)" />
            </button>
            <Popover open={dpOpen} onClose={() => setDpOpen(false)} width={266} top={44}>
              <MiniMonth cursor={cursor} onSelect={(d) => { setCursor(d); setDpOpen(false); if (view === 'month' || view === 'agenda') setView('day'); }} />
            </Popover>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {/* active saved-view chip */}
          {activeView && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 6px 5px 10px', borderRadius: 9999, background: 'var(--primary-subtle)', color: 'var(--primary)', fontSize: 12, fontWeight: 600 }}>
              <Icon name="bookmark" size={12} />{activeView.name}
              <button onClick={() => setActiveViewId(null)} title="Clear view" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 16, height: 16, borderRadius: '50%', border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 0 }}>
                <Icon name="x" size={11} />
              </button>
            </span>
          )}
          {/* search */}
          <div style={{ position: 'relative' }}>
            <Icon name="search" size={14} color="var(--fg-tertiary)" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
            <input value={search} onChange={(e) => onSearchChange(e.target.value)} placeholder={`Search ${term('appointment', 'plural', cfg).toLowerCase()}…`}
              style={{ width: isMobile ? 140 : 196, height: 32, padding: `0 ${search ? 28 : 10}px 0 30px`, borderRadius: 'var(--radius-md)', border: '1px solid var(--input)', background: 'var(--bg-surface)', fontSize: 13, fontFamily: 'var(--font-ui)', color: 'var(--fg)', outline: 'none', boxShadow: 'var(--shadow-xs)', transition: 'border-color 140ms ease, box-shadow 140ms ease' }}
              onFocus={(e) => { e.target.style.borderColor = 'var(--ring)'; e.target.style.boxShadow = 'var(--shadow-focus)'; }}
              onBlur={(e) => { e.target.style.borderColor = 'var(--input)'; e.target.style.boxShadow = 'var(--shadow-xs)'; }} />
            {search && (
              <button onClick={() => onSearchChange('')} title="Clear search" style={{ position: 'absolute', right: 7, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--fg-tertiary)', display: 'flex' }}>
                <Icon name="x" size={13} />
              </button>
            )}
          </div>
          {/* saved views → dropdown */}
          <div style={{ position: 'relative' }}>
            <Button variant="secondary" size="sm" icon="bookmark" onClick={() => setViewsOpen((o) => !o)}>{isMobile ? '' : 'Views'}</Button>
            <Popover open={viewsOpen} onClose={() => setViewsOpen(false)} align="right" width={260} top={40}>
              <SavedViewsPanel views={savedViews} activeId={activeViewId} onApply={applySavedView} onDelete={deleteSavedView} onSaveCurrent={saveCurrentView} cfg={cfg} />
            </Popover>
          </div>
          {/* filters → shared DS FilterDrawer (appointment type / practitioner / client) */}
          <Button variant="secondary" size="sm" icon="sliders" onClick={() => setFiltersOpen(true)}>
            {isMobile ? '' : 'Filters'}{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </Button>
          {/* applied-filter chips — one per selected value, independently removable */}
          {Object.entries(filters).flatMap(([key, vals]) => vals.map((v) => (
            <span key={key + v} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 6px 5px 10px', fontSize: 12,
              borderRadius: 9999, background: 'var(--muted)', color: 'var(--fg-secondary)' }}>
              {key === 'type' ? (CAL_TYPES.find((t) => t.id === v) || {}).label || v : v}
              <button onClick={() => removeFilterValue(key, v)} title="Remove filter"
                style={{ display: 'flex', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--fg-tertiary)', padding: 0 }}>
                <Icon name="x" size={11} />
              </button>
            </span>
          )))}
          <ViewMenu size="sm" value={view} onChange={(v) => { setView(v); }} label="View" options={[
            { id: 'day', label: 'Day', icon: 'square', title: 'Day' },
            { id: 'week', label: 'Week', icon: 'columns', title: 'Week' },
            { id: 'month', label: 'Month', icon: 'grid', title: 'Month' },
            { id: 'agenda', label: 'Agenda', icon: 'list', title: 'Agenda' },
          ]} align="right" />
        </div>
      </div>

      {/* body: full-width view */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        {view === 'week'   && <TimeGrid days={weekDays} events={events} onOpen={openEvent} onUpdate={requestUpdate} onCreate={createEvent} nowMin={nowMin} />}
        {view === 'day'    && <TimeGrid days={[cursor]} events={events} onOpen={openEvent} onUpdate={requestUpdate} onCreate={createEvent} nowMin={nowMin} />}
        {view === 'month'  && <MonthGrid cursor={cursor} events={events} onOpen={openEvent} onPickDay={(d) => { setCursor(d); setView('day'); }} />}
        {view === 'agenda' && <AgendaView cursor={cursor} events={events} onOpen={openEvent} />}
      </div>

      <FilterDrawer open={filtersOpen} onClose={() => setFiltersOpen(false)} title="Filter schedule"
        sections={filterSections} value={filters} onApply={applyFilters}
        previewCount={previewFilterCount} resultNoun={term('appointment', 'plural', cfg).toLowerCase()} />
      {sel && <EventPopover ev={sel.ev} rect={sel.rect} onClose={() => setSel(null)}
        onOpen={(ev) => { setSel(null); setDetailEv(ev); }}
        onEdit={(ev) => { setSel(null); beginEdit(ev); }} />}
      <AppointmentDetailDrawer ev={detailEv} onClose={() => setDetailEv(null)}
        onEdit={(ev) => { setDetailEv(null); beginEdit(ev); }} />
      {editEv && <AppointmentDrawer editEvent={editEv} editScope={editScope} events={allEvents} onClose={() => { setEditEv(null); setEditScope(null); }} onSave={saveAppt} />}
      {apptDraft && <AppointmentDrawer prefill={apptDraft} events={allEvents} onClose={() => setApptDraft(null)} onCreate={commitAppt} />}
      {scopeDialog && <RecurrenceScopeDialog open={true} actionLabel={scopeDialog.label} onChoose={scopeDialog.onChoose} onCancel={() => setScopeDialog(null)} />}
      {rescheduleConfirm && <RescheduleConfirmDialog pending={rescheduleConfirm} onClose={() => setRescheduleConfirm(null)} onConfirm={confirmReschedule} />}
    </div>
  );
};

Object.assign(window, { CalendarScreen });
