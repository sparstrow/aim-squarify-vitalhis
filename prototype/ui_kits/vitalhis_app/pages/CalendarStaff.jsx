// pages/CalendarStaff.jsx — Staff view: a per-therapist weekly matrix (rows = staff, columns = days).
// Replaces the manually-maintained "Weekly Schedule" spreadsheet: rows come straight from the
// Staff directory and cells read the same CAL_EVENTS dataset Schedule uses, so this view and
// Schedule can never drift apart the way a spreadsheet copy does.
// Globals: CAL_EVENTS, CAL_TYPES, CAL_NOW, colorFor, addDays, startOfWeek, sameDay, calFmtHM,
//   MON_ABBR, MiniMonth, EventPopover (CalendarKit) · PageHeader, Button, Avatar, Icon, useIsMobile (shared)
//   · Segmented, IconBtn (LocationKit) · AppointmentDrawer, AppointmentDetailDrawer (AppointmentForm)

const { useState, useMemo, useEffect } = React;

// ── Day view: per-therapist time grid (columns = staff, rows = hours) ──────────
// A single-day resource view alongside the weekly matrix above — same event
// dataset, same click → EventPopover flow, laid out schedule-x style so a busy
// day's overlaps and gaps across the team read at a glance.
const SD_HOUR_H = 56;
const sdYFor = (min, startH) => ((min - startH * 60) / 60) * SD_HOUR_H;
const sdMinForY = (y, startH) => startH * 60 + (y / SD_HOUR_H) * 60;
const sdGridH = (startH, endH) => (endH - startH) * SD_HOUR_H;
const sdSnap = (m) => Math.round(m / 30) * 30;

// Real branch operating hours (Locations → Hours & Holidays) drive the day
// view's time span and the week matrix's closed-day shading, replacing the old
// fixed 8:00–20:00 window and plain Sat/Sun weekend guess. Scoped to the user's
// current branch (window.getCurrentBranchId(), set from session/location
// context — see data.jsx).
const csBranch = () => {
  const tree = (window.locStore ? window.locStore.load() : window.LOCATION_TREE) || [];
  return tree.find((b) => b.id === (window.getCurrentBranchId && window.getCurrentBranchId())) || tree[0] || null;
};
const csDayInfo = (date) => (window.locIsOpen ? window.locIsOpen(csBranch(), null, date) : { open: true });
const csHoursSpanH = () => {
  const branch = csBranch();
  const eff = window.locEffectiveHours ? window.locEffectiveHours(branch, null) : null;
  const span = window.locHoursSpanMinutes ? window.locHoursSpanMinutes(eff) : { startMin: 8 * 60, endMin: 20 * 60 };
  return { startH: Math.floor(span.startMin / 60), endH: Math.ceil(span.endMin / 60) };
};
const fmtISODate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// approved time-off, keyed by staff name (joins STAFF_MEMBERS.id → STAFF_TIMEOFF.staffId
// so the "Blocked" banner reflects the same requests the Staff section approves)
const TIMEOFF_BY_NAME = (() => {
  const idToName = Object.fromEntries((window.STAFF_MEMBERS || []).map((m) => [m.id, m.name]));
  const out = {};
  (window.STAFF_TIMEOFF || []).forEach((t) => {
    if (t.status !== 'approved') return;
    const name = idToName[t.staffId];
    if (!name) return;
    (out[name] = out[name] || []).push({ from: t.from, to: t.to });
  });
  return out;
})();
const blockedFor = (name, day) => {
  const ranges = TIMEOFF_BY_NAME[name];
  if (!ranges) return false;
  const iso = fmtISODate(day);
  return ranges.some((r) => iso >= r.from && iso <= r.to);
};

const SdNowLine = ({ nowMin, startH, endH }) => {
  const top = sdYFor(nowMin, startH);
  if (top < 0 || top > sdGridH(startH, endH)) return null;
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, top, zIndex: 6, pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', left: -5, top: -4, width: 9, height: 9, borderRadius: '50%', background: 'var(--status-error)' }} />
      <div style={{ height: 2, background: 'var(--status-error)' }} />
    </div>
  );
};

// ── one appointment block inside a staff column (absolute-positioned by time) ──
const SdEventChip = ({ ev, onOpen, startH }) => {
  const c = colorFor(ev);
  const pending = ev.status === 'pending';
  const cancelled = ev.status === 'cancelled';
  const left = `calc(${(ev.col / ev.cols) * 100}% + 2px)`;
  const width = `calc(${100 / ev.cols}% - 4px)`;
  const top = sdYFor(ev.s, startH);
  const height = Math.max(22, sdYFor(ev.e2, startH) - top - 2);
  const tall = height >= 42;
  return (
    <button className="sx-ripple" onClick={(e) => { e.stopPropagation(); onOpen(ev, e.currentTarget.getBoundingClientRect()); }}
      style={{ position: 'absolute', top, left, width, height, textAlign: 'left', padding: tall ? '5px 8px' : '2px 8px', cursor: 'pointer',
        borderRadius: 6, background: pending ? 'transparent' : c.bg, border: `1px solid ${c.border}`, borderStyle: pending ? 'dashed' : 'solid',
        borderLeft: `3px solid ${c.border}`, boxShadow: pending ? 'none' : 'var(--shadow-xs)', opacity: cancelled ? 0.55 : 1,
        overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: 1 }}>
      <span style={{ fontSize: 10.5, fontWeight: 600, fontFamily: 'var(--font-mono)', color: pending ? c.border : c.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{calFmtHM(ev.start)}–{calFmtHM(ev.end)}</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11.5, fontWeight: 600, color: 'var(--tile-fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textDecoration: cancelled ? 'line-through' : 'none' }}>{ev.title}{ev.seriesId && <Icon name="repeat" size={9} color="#1F2937" style={{ flexShrink: 0, opacity: .6 }} />}</span>
      {tall && <span style={{ fontSize: 10.5, color: pending ? c.border : c.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ev.service}{ev.room ? ` · ${ev.room}` : ''}</span>}
    </button>
  );
};

// ── the day-view grid itself: hour gutter + one scrollable column per staff ────
const StaffDayGrid = ({ day, staffList, allEvents, onOpen, onCreate, nowMin, isMobile }) => {
  const { startH, endH } = csHoursSpanH();
  const gridH = sdGridH(startH, endH);
  const dayInfo = csDayInfo(day);
  const dayClosed = !dayInfo.open;
  const scrollRef = React.useRef(null);
  React.useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = sdYFor(Math.max(8 * 60, startH * 60), startH) - 6; }, [startH]);
  const hours = Array.from({ length: endH - startH }, (_, i) => startH + i);
  const GUT = isMobile ? 52 : 64;
  const COLW = isMobile ? 136 : 168;
  const today = sameDay(day, CAL_NOW);

  const packed = useMemo(() => {
    const map = {};
    staffList.forEach((m) => { map[m.name] = packDay(allEvents.filter((e) => !e.allDay && e.staff === m.name && sameDay(e.start, day))); });
    return map;
  }, [staffList, allEvents, day.getTime()]);

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', overflow: 'hidden', background: 'var(--bg-surface)', boxShadow: 'var(--shadow-sm)' }}>
      {dayClosed && (
        <div style={{ padding: '8px 16px', borderBottom: '1px solid var(--border)', background: 'var(--status-error-subtle)', color: 'var(--status-error)', fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <Icon name="alert-circle" size={14} />
          {dayInfo.reason === 'holiday' ? `Closed — ${dayInfo.holiday.name}` : 'Closed'}
        </div>
      )}
      {/* staff column headers */}
      <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', flexShrink: 0, background: 'var(--bg-subtle)' }}>
        <div style={{ width: GUT, flexShrink: 0, borderRight: '1px solid var(--border)' }} />
        {staffList.map((m, i) => {
          const blocked = !dayClosed && blockedFor(m.name, day);
          return (
            <div key={m.name} style={{ flex: `1 0 ${COLW}px`, minWidth: COLW, borderRight: i < staffList.length - 1 ? '1px solid var(--border)' : 'none' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px' }}>
                <Avatar name={m.name} size={26} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.name}</div>
                </div>
              </div>
              {blocked && (
                <div style={{ margin: '0 10px 9px', padding: '3px 8px', borderRadius: 'var(--radius-sm)', background: 'var(--status-error)', color: '#fff', fontSize: 10.5, fontWeight: 700, letterSpacing: '.03em', textAlign: 'center' }}>Blocked</div>
              )}
            </div>
          );
        })}
      </div>
      {/* scroll grid */}
      <div ref={scrollRef} style={{ flex: 1, overflow: 'auto' }}>
        <div style={{ display: 'flex', position: 'relative', minHeight: gridH }}>
          <div style={{ width: GUT, flexShrink: 0, borderRight: '1px solid var(--border)', position: 'relative', background: 'var(--bg-subtle)' }}>
            {hours.map((h, i) => (
              <div key={h} style={{ position: 'absolute', top: sdYFor(h * 60, startH) - 6, right: 8, fontSize: 10.5, fontWeight: 600, color: 'var(--fg-tertiary)', fontFamily: 'var(--font-mono)' }}>{i === 0 ? '' : (h % 12 || 12) + (h >= 12 ? ' PM' : ' AM')}</div>
            ))}
          </div>
          {staffList.map((m, i) => {
            const blocked = dayClosed || blockedFor(m.name, day);
            const evs = packed[m.name] || [];
            return (
              <div key={m.name}
                onClick={(e) => {
                  if (blocked) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  onCreate(m.name, Math.max(startH * 60, Math.min(endH * 60 - 60, sdSnap(sdMinForY(e.clientY - r.top, startH)))));
                }}
                style={{ flex: `1 0 ${COLW}px`, minWidth: COLW, position: 'relative', cursor: blocked ? 'not-allowed' : 'pointer', minHeight: gridH,
                  borderRight: i < staffList.length - 1 ? '1px solid var(--border)' : 'none',
                  backgroundImage: blocked
                    ? 'repeating-linear-gradient(45deg, var(--bg-subtle) 0, var(--bg-subtle) 8px, var(--bg-overlay) 8px, var(--bg-overlay) 16px)'
                    : `repeating-linear-gradient(var(--border) 0 1px, transparent 1px ${SD_HOUR_H}px)` }}>
                {!blocked && evs.map((ev) => <SdEventChip key={ev.id} ev={ev} onOpen={onOpen} startH={startH} />)}
                {!blocked && evs.length === 0 && <span style={{ position: 'absolute', top: 10, left: 0, right: 0, textAlign: 'center', fontSize: 11, color: 'var(--fg-disabled)' }}>—</span>}
                {today && !blocked && <SdNowLine nowMin={nowMin} startH={startH} endH={endH} />}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

// ── lightweight dropdown popover (same pattern as Schedule's) ──────────────────
const CsPopover = ({ open, onClose, children, width = 266, top = 44 }) => {
  if (!open) return null;
  return (
    <>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
      <div className="sx-modal-in" style={{ position: 'absolute', top, left: 0, width, zIndex: 41, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 14 }}>
        {children}
      </div>
    </>
  );
};

// ── one appointment chip inside a day cell ─────────────────────────────────────
const StaffChip = ({ ev, onOpen }) => {
  const c = colorFor(ev);
  const pending = ev.status === 'pending';
  const cancelled = ev.status === 'cancelled';
  return (
    <button className="sx-ripple" onClick={(e) => { e.stopPropagation(); onOpen(ev, e.currentTarget.getBoundingClientRect()); }}
      style={{ textAlign: 'left', width: '100%', borderRadius: 6, padding: '5px 8px', cursor: 'pointer',
        background: pending ? 'transparent' : c.bg, border: `1px solid ${c.border}`, borderStyle: pending ? 'dashed' : 'solid',
        borderLeft: `3px solid ${c.border}`, borderLeftStyle: 'solid', boxShadow: pending ? 'none' : 'var(--shadow-xs)',
        opacity: cancelled ? 0.55 : 1, display: 'flex', flexDirection: 'column', gap: 1, overflow: 'hidden' }}>
      <span style={{ fontSize: 10.5, fontWeight: 600, fontFamily: 'var(--font-mono)', color: pending ? c.border : c.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{calFmtHM(ev.start)}–{calFmtHM(ev.end)}</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11.5, fontWeight: 600, color: 'var(--tile-fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textDecoration: cancelled ? 'line-through' : 'none' }}>{ev.title}{ev.seriesId && <Icon name="repeat" size={9} color="#1F2937" style={{ flexShrink: 0, opacity: .6 }} />}</span>
      <span style={{ fontSize: 10.5, color: pending ? c.border : c.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ev.service}{ev.room ? ` · ${ev.room}` : ''}</span>
    </button>
  );
};

// ── color legend (types + the pending treatment) ───────────────────────────────
const StaffLegend = () => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
    {CAL_TYPES.map((t) => {
      const c = colorFor({ type: t.id });
      return (
        <span key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: 'var(--fg-tertiary)' }}>
          <span style={{ width: 9, height: 9, borderRadius: 3, background: c.bg, border: `1.5px solid ${c.border}`, flexShrink: 0 }} />{t.label}
        </span>
      );
    })}
    <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: 'var(--fg-tertiary)' }}>
      <span style={{ width: 9, height: 9, borderRadius: 3, border: '1.5px dashed var(--fg-tertiary)', flexShrink: 0 }} />Pending
    </span>
  </div>
);

// ── screen ──────────────────────────────────────────────────────────────────────
const CalendarStaffScreen = ({ onNavigate }) => {
  const isMobile = useIsMobile();
  const [mode, setMode] = useState(() => { try { return localStorage.getItem('vitalhis_staff_view') || 'week'; } catch (e) { return 'week'; } });
  useEffect(() => { try { localStorage.setItem('vitalhis_staff_view', mode); } catch (e) {} }, [mode]);
  const [cursor, setCursor] = useState(new Date(CAL_NOW));
  const [nowMin, setNowMin] = useState(() => calToMin(new Date()));
  useEffect(() => { const t = setInterval(() => setNowMin(calToMin(new Date())), 30000); return () => clearInterval(t); }, []);
  const [search, setSearch] = useState('');
  const [dpOpen, setDpOpen] = useState(false);
  const [sel, setSel] = useState(null);          // EventPopover { ev, rect }
  const [detailEv, setDetailEv] = useState(null); // read-only detail drawer
  const [editEv, setEditEv] = useState(null);     // edit drawer
  const [editScope, setEditScope] = useState(null); // recurrence scope chosen for the current edit
  const [scopeDialog, setScopeDialog] = useState(null); // { ev, label, onChoose } — recurrence scope-picker
  const [apptDraft, setApptDraft] = useState(null); // new-appointment drawer, prefilled
  const [allEvents, setAllEvents] = useState(() => CAL_EVENTS);

  const weekDays = useMemo(() => { const s = startOfWeek(cursor); return Array.from({ length: 7 }, (_, i) => addDays(s, i)); }, [cursor]);
  const step = (dir) => setCursor((c) => addDays(c, mode === 'day' ? dir : dir * 7));

  const weekHeading = useMemo(() => {
    const s = weekDays[0], e = weekDays[6];
    const sm = MON_ABBR[s.getMonth()], em = MON_ABBR[e.getMonth()];
    return s.getMonth() === e.getMonth() ? `${s.getDate()} – ${e.getDate()} ${em} ${e.getFullYear()}` : `${s.getDate()} ${sm} – ${e.getDate()} ${em} ${e.getFullYear()}`;
  }, [weekDays]);
  const dayHeading = useMemo(() => `${DOW_FULL[(cursor.getDay() + 6) % 7]}, ${cursor.getDate()} ${MON_ABBR[cursor.getMonth()]} ${cursor.getFullYear()}`, [cursor]);
  const heading = mode === 'day' ? dayHeading : weekHeading;

  const staffList = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = ((window.stfStore ? window.stfStore.load().staff : window.STAFF_MEMBERS) || []).filter((m) => (m.roleIds || []).includes('rl-pract'));
    return q ? all.filter((m) => m.name.toLowerCase().includes(q)) : all;
  }, [search]);

  const eventsFor = (staffName, day) => allEvents
    .filter((e) => !e.allDay && e.staff === staffName && sameDay(e.start, day))
    .sort((a, b) => a.start - b.start);

  const openEvent = (ev, rect) => setSel({ ev, rect });
  const defaultDay = mode === 'day' ? cursor : (weekDays.find((d) => sameDay(d, CAL_NOW)) || weekDays[0]);
  const openNewAppt = (day, staffName) => setApptDraft({ day, staff: staffName });

  const commitAppt = (evOrEvs) => setAllEvents((prev) => [...prev, ...(Array.isArray(evOrEvs) ? evOrEvs : [evOrEvs])]);
  const saveAppt = (updated) => { setAllEvents((prev) => editScope && editEv ? applySeriesFieldUpdate(prev, editEv, editScope, updated) : prev.map((e) => (e.id === updated.id ? { ...updated, _new: false } : e))); setEditScope(null); };
  const beginEdit = (ev) => { if (ev.seriesId) setScopeDialog({ ev, label: 'Edit', onChoose: (scope) => { setEditScope(scope); setEditEv(ev); setScopeDialog(null); } }); else { setEditScope(null); setEditEv(ev); } };

  const GUT = isMobile ? 168 : 216;
  const COLW = isMobile ? 148 : 168;

  return (
    <div style={{ padding: isMobile ? '14px 14px 0' : '24px 28px', display: 'flex', flexDirection: 'column', height: isMobile ? '100%' : 'calc(100vh - 52px)', gap: isMobile ? 12 : 16 }}>
      <PageHeader title="Staff view" subtitle="Downtown Wellness Center · per-therapist weekly schedule" settingsCat="calendar" onNavigate={onNavigate}>
        <Button variant="primary" icon="plus" size="sm" onClick={() => openNewAppt(defaultDay, null)}>New Appointment</Button>
      </PageHeader>

      {/* toolbar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Button variant="secondary" size="sm" onClick={() => setCursor(new Date(CAL_NOW))}>Today</Button>
          <div style={{ display: 'flex', gap: 2 }}>
            <IconBtn icon="chevron-left" size={30} onClick={() => step(-1)} title={mode === 'day' ? 'Previous day' : 'Previous week'} />
            <IconBtn icon="chevron-right" size={30} onClick={() => step(1)} title={mode === 'day' ? 'Next day' : 'Next week'} />
          </div>
          <div style={{ position: 'relative' }}>
            <button onClick={() => setDpOpen((o) => !o)} style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'transparent', border: 'none', cursor: 'pointer', padding: '4px 6px', borderRadius: 'var(--radius-md)', fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 600, color: 'var(--fg)', letterSpacing: '-0.01em' }}
              onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'} onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
              {heading}
              <Icon name="chevron-down" size={16} color="var(--fg-tertiary)" />
            </button>
            <CsPopover open={dpOpen} onClose={() => setDpOpen(false)} width={266} top={44}>
              <MiniMonth cursor={cursor} onSelect={(d) => { setCursor(d); setDpOpen(false); }} />
            </CsPopover>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative' }}>
            <Icon name="search" size={14} color="var(--fg-tertiary)" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search staff…"
              style={{ width: isMobile ? 140 : 180, height: 32, padding: `0 ${search ? 28 : 10}px 0 30px`, borderRadius: 'var(--radius-md)', border: '1px solid var(--input)', background: 'var(--bg-surface)', fontSize: 13, fontFamily: 'var(--font-ui)', color: 'var(--fg)', outline: 'none', boxShadow: 'var(--shadow-xs)', transition: 'border-color 140ms ease, box-shadow 140ms ease' }}
              onFocus={(e) => { e.target.style.borderColor = 'var(--ring)'; e.target.style.boxShadow = 'var(--shadow-focus)'; }}
              onBlur={(e) => { e.target.style.borderColor = 'var(--input)'; e.target.style.boxShadow = 'var(--shadow-xs)'; }} />
            {search && (
              <button onClick={() => setSearch('')} title="Clear search" style={{ position: 'absolute', right: 7, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--fg-tertiary)', display: 'flex' }}>
                <Icon name="x" size={13} />
              </button>
            )}
          </div>
          <Segmented value={mode} onChange={setMode} options={[
            { id: 'week', label: isMobile ? '' : 'Week', icon: 'grid', title: 'Week' },
            { id: 'day', label: isMobile ? '' : 'Day', icon: 'columns', title: 'Day' },
          ]} />
          {!isMobile && <StaffLegend />}
        </div>
      </div>

      {/* week matrix */}
      {mode === 'week' && (
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', background: 'var(--bg-surface)', boxShadow: 'var(--shadow-sm)' }}>
        <div style={{ display: 'grid', gridTemplateColumns: `${GUT}px repeat(7, minmax(${COLW}px, 1fr))`, minWidth: GUT + 7 * COLW }}>
          {/* corner */}
          <div style={{ position: 'sticky', top: 0, left: 0, zIndex: 5, background: 'var(--bg-subtle)', borderBottom: '1px solid var(--border)', borderRight: '1px solid var(--border)' }} />
          {/* day headers */}
          {weekDays.map((d, i) => {
            const today = sameDay(d, CAL_NOW);
            const info = csDayInfo(d);
            return (
              <div key={i} style={{ position: 'sticky', top: 0, zIndex: 4, padding: '10px 0 11px', textAlign: 'center', borderBottom: '1px solid var(--border)', borderRight: i < 6 ? '1px solid var(--border)' : 'none', background: today ? 'var(--primary-subtle)' : !info.open ? 'var(--bg-overlay)' : 'var(--bg-subtle)' }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '.07em', textTransform: 'uppercase', color: today ? 'var(--primary)' : 'var(--fg-tertiary)' }}>{DOW[i]}</div>
                <div style={{ fontSize: 15, fontWeight: today ? 700 : 600, color: today ? 'var(--primary-fg)' : 'var(--fg)', width: 26, height: 26, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginTop: 3, background: today ? 'var(--primary)' : 'transparent' }}>{d.getDate()}</div>
                {!info.open && <div style={{ fontSize: 9, fontWeight: 600, color: 'var(--fg-tertiary)', marginTop: 2 }}>Closed</div>}
              </div>
            );
          })}

          {/* staff rows */}
          {staffList.map((m, ri) => {
            const last = ri === staffList.length - 1;
            return (
              <React.Fragment key={m.name}>
                <div style={{ position: 'sticky', left: 0, zIndex: 2, background: 'var(--bg-subtle)', borderRight: '1px solid var(--border)', borderBottom: last ? 'none' : '1px solid var(--border)', padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <Avatar name={m.name} size={30} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.name}</div>
                    <div style={{ fontSize: 11, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.role}</div>
                  </div>
                </div>
                {weekDays.map((d, ci) => {
                  const today = sameDay(d, CAL_NOW);
                  const closed = !csDayInfo(d).open;
                  const evs = eventsFor(m.name, d);
                  return (
                    <div key={ci} onClick={() => { if (!closed) openNewAppt(d, m.name); }}
                      style={{ minHeight: 92, padding: 6, display: 'flex', flexDirection: 'column', gap: 5, cursor: closed ? 'not-allowed' : 'pointer',
                        borderRight: ci < 6 ? '1px solid var(--border)' : 'none', borderBottom: last ? 'none' : '1px solid var(--border)',
                        background: today ? 'var(--primary-subtle)' : closed ? 'var(--bg-subtle)' : 'transparent', opacity: today ? 0.94 : 1,
                        backgroundImage: closed ? 'repeating-linear-gradient(-45deg, var(--border) 0 1px, transparent 1px 13px)' : 'none' }}>
                      {evs.length === 0
                        ? <span style={{ margin: 'auto', fontSize: 11, color: 'var(--fg-disabled)' }}>{closed ? 'Closed' : '—'}</span>
                        : evs.map((ev) => <StaffChip key={ev.id} ev={ev} onOpen={openEvent} />)}
                    </div>
                  );
                })}
              </React.Fragment>
            );
          })}
        </div>
      </div>
      )}

      {/* day view: staff-as-columns, hour timeline */}
      {mode === 'day' && (
        <StaffDayGrid day={cursor} staffList={staffList} allEvents={allEvents} onOpen={openEvent} nowMin={nowMin} isMobile={isMobile}
          onCreate={(staffName, startMin) => setApptDraft({ day: cursor, staff: staffName, startMin })} />
      )}

      {sel && <EventPopover ev={sel.ev} rect={sel.rect} onClose={() => setSel(null)}
        onOpen={(ev) => { setSel(null); setDetailEv(ev); }}
        onEdit={(ev) => { setSel(null); beginEdit(ev); }} />}
      <AppointmentDetailDrawer ev={detailEv} onClose={() => setDetailEv(null)}
        onEdit={(ev) => { setDetailEv(null); beginEdit(ev); }} />
      {editEv && <AppointmentDrawer editEvent={editEv} editScope={editScope} events={allEvents} onClose={() => { setEditEv(null); setEditScope(null); }} onSave={saveAppt} />}
      {apptDraft && <AppointmentDrawer prefill={apptDraft} events={allEvents} onClose={() => setApptDraft(null)} onCreate={commitAppt} />}
      {scopeDialog && <RecurrenceScopeDialog open={true} actionLabel={scopeDialog.label} onChoose={scopeDialog.onChoose} onCancel={() => setScopeDialog(null)} />}
    </div>
  );
};

Object.assign(window, { CalendarStaffScreen });
