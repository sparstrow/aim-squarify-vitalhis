// pages/CalendarClient.jsx — Client view: a per-client weekly matrix (rows = clients, columns = days).
// Mirrors Staff view (CalendarStaff.jsx) but grouped by client instead of provider — same
// CAL_EVENTS dataset, same chip/legend/drawer conventions, just a different row axis.
// Globals: CAL_EVENTS, CAL_TYPES, CAL_NOW, colorFor, addDays, startOfWeek, sameDay, calFmtHM,
//   MON_ABBR, MiniMonth, EventPopover (CalendarKit) · PageHeader, Button, Avatar, Badge, Icon, useIsMobile (shared)
//   · Segmented, IconBtn (LocationKit) · AppointmentDrawer, AppointmentDetailDrawer (AppointmentForm)

const { useState, useMemo } = React;

// Real branch operating hours (Locations → Hours & Holidays) drive the week
// matrix's closed-day shading, replacing the plain Sat/Sun weekend guess.
// Scoped to the user's current branch (window.getCurrentBranchId(), set from
// session/location context — see data.jsx).
const ccBranch = () => {
  const tree = (window.locStore ? window.locStore.load() : window.LOCATION_TREE) || [];
  return tree.find((b) => b.id === (window.getCurrentBranchId && window.getCurrentBranchId())) || tree[0] || null;
};
const ccDayInfo = (date) => (window.locIsOpen ? window.locIsOpen(ccBranch(), null, date) : { open: true });

// ── lightweight dropdown popover (same pattern as Schedule's / Staff view's) ───
const CcPopover = ({ open, onClose, children, width = 266, top = 44 }) => {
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
const ClientChip = ({ ev, onOpen }) => {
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
      <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11.5, fontWeight: 600, color: 'var(--tile-fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textDecoration: cancelled ? 'line-through' : 'none' }}>{ev.service}{ev.seriesId && <Icon name="repeat" size={9} color="#1F2937" style={{ flexShrink: 0, opacity: .6 }} />}</span>
      <span style={{ fontSize: 10.5, color: pending ? c.border : c.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ev.staff ? ev.staff.replace(/^Dr\.\s/, '') : ''}</span>
    </button>
  );
};

// ── color legend (types + the pending treatment) ───────────────────────────────
const ClientLegend = () => (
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
const CalendarClientScreen = ({ onNavigate }) => {
  const cfg = useTerms();
  const isMobile = useIsMobile();
  const [cursor, setCursor] = useState(new Date(CAL_NOW));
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
  const step = (dir) => setCursor((c) => addDays(c, dir * 7));

  const heading = useMemo(() => {
    const s = weekDays[0], e = weekDays[6];
    const sm = MON_ABBR[s.getMonth()], em = MON_ABBR[e.getMonth()];
    return s.getMonth() === e.getMonth() ? `${s.getDate()} – ${e.getDate()} ${em} ${e.getFullYear()}` : `${s.getDate()} ${sm} – ${e.getDate()} ${em} ${e.getFullYear()}`;
  }, [weekDays]);

  const clientList = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = window.CLIENTS || [];
    return q ? all.filter((c) => c.name.toLowerCase().includes(q)) : all;
  }, [search]);

  const eventsFor = (clientName, day) => allEvents
    .filter((e) => !e.allDay && e.title === clientName && sameDay(e.start, day))
    .sort((a, b) => a.start - b.start);

  const openEvent = (ev, rect) => setSel({ ev, rect });
  const defaultDay = weekDays.find((d) => sameDay(d, CAL_NOW)) || weekDays[0];
  const openNewAppt = (day, clientName) => setApptDraft({ day, client: clientName });

  const commitAppt = (evOrEvs) => setAllEvents((prev) => [...prev, ...(Array.isArray(evOrEvs) ? evOrEvs : [evOrEvs])]);
  const saveAppt = (updated) => { setAllEvents((prev) => editScope && editEv ? applySeriesFieldUpdate(prev, editEv, editScope, updated) : prev.map((e) => (e.id === updated.id ? { ...updated, _new: false } : e))); setEditScope(null); };
  const beginEdit = (ev) => { if (ev.seriesId) setScopeDialog({ ev, label: 'Edit', onChoose: (scope) => { setEditScope(scope); setEditEv(ev); setScopeDialog(null); } }); else { setEditScope(null); setEditEv(ev); } };

  const GUT = isMobile ? 168 : 216;
  const COLW = isMobile ? 148 : 168;

  return (
    <div style={{ padding: isMobile ? '14px 14px 0' : '24px 28px', display: 'flex', flexDirection: 'column', height: isMobile ? '100%' : 'calc(100vh - 52px)', gap: isMobile ? 12 : 16 }}>
      <PageHeader title={`${term('client', 'singular', cfg)} view`} subtitle={`Mississauga Clinic · per-${term('client', 'singular', cfg).toLowerCase()} weekly schedule`} settingsCat="calendar" onNavigate={onNavigate}>
        <Button variant="primary" icon="plus" size="sm" onClick={() => openNewAppt(defaultDay, null)}>New Appointment</Button>
      </PageHeader>

      {/* toolbar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Button variant="secondary" size="sm" onClick={() => setCursor(new Date(CAL_NOW))}>Today</Button>
          <div style={{ display: 'flex', gap: 2 }}>
            <IconBtn icon="chevron-left" size={30} onClick={() => step(-1)} title="Previous week" />
            <IconBtn icon="chevron-right" size={30} onClick={() => step(1)} title="Next week" />
          </div>
          <div style={{ position: 'relative' }}>
            <button onClick={() => setDpOpen((o) => !o)} style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'transparent', border: 'none', cursor: 'pointer', padding: '4px 6px', borderRadius: 'var(--radius-md)', fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 600, color: 'var(--fg)', letterSpacing: '-0.01em' }}
              onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'} onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
              {heading}
              <Icon name="chevron-down" size={16} color="var(--fg-tertiary)" />
            </button>
            <CcPopover open={dpOpen} onClose={() => setDpOpen(false)} width={266} top={44}>
              <MiniMonth cursor={cursor} onSelect={(d) => { setCursor(d); setDpOpen(false); }} />
            </CcPopover>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative' }}>
            <Icon name="search" size={14} color="var(--fg-tertiary)" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${term('client', 'plural', cfg).toLowerCase()}…`}
              style={{ width: isMobile ? 140 : 180, height: 32, padding: `0 ${search ? 28 : 10}px 0 30px`, borderRadius: 'var(--radius-md)', border: '1px solid var(--input)', background: 'var(--bg-surface)', fontSize: 13, fontFamily: 'var(--font-ui)', color: 'var(--fg)', outline: 'none', boxShadow: 'var(--shadow-xs)', transition: 'border-color 140ms ease, box-shadow 140ms ease' }}
              onFocus={(e) => { e.target.style.borderColor = 'var(--ring)'; e.target.style.boxShadow = 'var(--shadow-focus)'; }}
              onBlur={(e) => { e.target.style.borderColor = 'var(--input)'; e.target.style.boxShadow = 'var(--shadow-xs)'; }} />
            {search && (
              <button onClick={() => setSearch('')} title="Clear search" style={{ position: 'absolute', right: 7, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--fg-tertiary)', display: 'flex' }}>
                <Icon name="x" size={13} />
              </button>
            )}
          </div>
          {!isMobile && <ClientLegend />}
        </div>
      </div>

      {/* matrix */}
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', background: 'var(--bg-surface)', boxShadow: 'var(--shadow-sm)' }}>
        <div style={{ display: 'grid', gridTemplateColumns: `${GUT}px repeat(7, minmax(${COLW}px, 1fr))`, minWidth: GUT + 7 * COLW }}>
          {/* corner */}
          <div style={{ position: 'sticky', top: 0, left: 0, zIndex: 5, background: 'var(--bg-subtle)', borderBottom: '1px solid var(--border)', borderRight: '1px solid var(--border)' }} />
          {/* day headers */}
          {weekDays.map((d, i) => {
            const today = sameDay(d, CAL_NOW);
            const info = ccDayInfo(d);
            return (
              <div key={i} style={{ position: 'sticky', top: 0, zIndex: 4, padding: '10px 0 11px', textAlign: 'center', borderBottom: '1px solid var(--border)', borderRight: i < 6 ? '1px solid var(--border)' : 'none', background: today ? 'var(--primary-subtle)' : !info.open ? 'var(--bg-overlay)' : 'var(--bg-subtle)' }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '.07em', textTransform: 'uppercase', color: today ? 'var(--primary)' : 'var(--fg-tertiary)' }}>{DOW[i]}</div>
                <div style={{ fontSize: 15, fontWeight: today ? 700 : 600, color: today ? 'var(--primary-fg)' : 'var(--fg)', width: 26, height: 26, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginTop: 3, background: today ? 'var(--primary)' : 'transparent' }}>{d.getDate()}</div>
                {!info.open && <div style={{ fontSize: 9, fontWeight: 600, color: 'var(--fg-tertiary)', marginTop: 2 }}>Closed</div>}
              </div>
            );
          })}

          {/* client rows */}
          {clientList.map((cl, ri) => {
            const last = ri === clientList.length - 1;
            return (
              <React.Fragment key={cl.name}>
                <div style={{ position: 'sticky', left: 0, zIndex: 2, background: 'var(--bg-subtle)', borderRight: '1px solid var(--border)', borderBottom: last ? 'none' : '1px solid var(--border)', padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <Avatar name={cl.name} size={30} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cl.name}</div>
                    <div style={{ marginTop: 2 }}><Badge status={cl.status} label={cl.status === 'new' ? 'New' : 'Active'} /></div>
                  </div>
                </div>
                {weekDays.map((d, ci) => {
                  const today = sameDay(d, CAL_NOW);
                  const closed = !ccDayInfo(d).open;
                  const evs = eventsFor(cl.name, d);
                  return (
                    <div key={ci} onClick={() => { if (!closed) openNewAppt(d, cl.name); }}
                      style={{ minHeight: 92, padding: 6, display: 'flex', flexDirection: 'column', gap: 5, cursor: closed ? 'not-allowed' : 'pointer',
                        borderRight: ci < 6 ? '1px solid var(--border)' : 'none', borderBottom: last ? 'none' : '1px solid var(--border)',
                        background: today ? 'var(--primary-subtle)' : closed ? 'var(--bg-subtle)' : 'transparent', opacity: today ? 0.94 : 1,
                        backgroundImage: closed ? 'repeating-linear-gradient(-45deg, var(--border) 0 1px, transparent 1px 13px)' : 'none' }}>
                      {evs.length === 0
                        ? <span style={{ margin: 'auto', fontSize: 11, color: 'var(--fg-disabled)' }}>{closed ? 'Closed' : '—'}</span>
                        : evs.map((ev) => <ClientChip key={ev.id} ev={ev} onOpen={openEvent} />)}
                    </div>
                  );
                })}
              </React.Fragment>
            );
          })}
        </div>
      </div>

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

Object.assign(window, { CalendarClientScreen });
