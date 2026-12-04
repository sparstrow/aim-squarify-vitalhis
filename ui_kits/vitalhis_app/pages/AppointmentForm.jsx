// pages/AppointmentForm.jsx — "New Appointment" creation drawer (enterprise scheduling)
// A right-side slide-in panel: searchable client picker, appointment-type chips, provider,
// date + time with live-computed end, room, status, notes, enterprise notify toggles,
// live conflict detection (double-booked provider/room) and a live calendar-preview card.
// Motion: backdrop fade, panel spring-slide in/out, staggered field entrance, grow-in on commit.
// Globals: CLIENTS, STAFF_MEMBERS, colorFor, sameDay, Icon, Avatar, Button, Field, TextInput, Select,
//   Segmented, SectionLabel (shared / LocationKit / CalendarKit), MiniMonth (CalendarKit) —
//   the Date field's dropdown portals MiniMonth to document.body (see ApptDateField, same
//   pattern as ClientCombo) so its calendar chrome always matches the design system
//   instead of falling back to a native input[type=date]'s OS-rendered calendar.

const { useState, useRef, useEffect, useMemo } = React;
const { DatePicker } = window.VitalHISDesignSystem_865c6e;

// ── time + date helpers ───────────────────────────────────────────────────────
// Fallback bounds only, used before a branch's real hours have loaded — actual
// open/close and closed-day/holiday detection now come from the branch's
// operating-hours setting (see locations/README.md), not a fixed constant.
const APPT_START_H = 7, APPT_END_H = 21;
const timeOptsFor = (startMin, endMin) => { const a = []; for (let m = startMin; m <= endMin - 15; m += 15) a.push(m); return a; };
const fmtClock = (min) => { let h = Math.floor(min / 60), mm = min % 60; const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${h}:${String(mm).padStart(2, '0')} ${ap}`; };
const DUR_OPTS = [15, 30, 45, 60, 90, 120].map((v) => ({ value: String(v), label: v < 60 ? `${v} min` : v % 60 ? `${Math.floor(v / 60)} hr ${v % 60} min` : `${v / 60} hr` }));
const toISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromISO = (s) => { const [y, m, dd] = s.split('-').map(Number); return new Date(y, m - 1, dd); };
const apptDateAt = (day, min) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(min / 60), min % 60);
const overlaps = (aS, aE, bS, bE) => aS < bE && bS < aE;

// Type → default service name for the built-ins; a CUSTOM appointment type (added in
// Settings → Fixed field values) falls back to its own label.
const SERVICE_FOR_BUILTIN = { consultation: 'Guidance Call', treatment: 'ABA Therapy', followup: 'Speech Therapy', assessment: 'Assessment', group: 'Occupational Therapy' };
const SERVICE_FOR = new Proxy({}, { get: (_t, k) => SERVICE_FOR_BUILTIN[k] || (window.fixedLabel && typeof k === 'string' ? window.fixedLabel('appointment_type', k) : '') });
// Appointment-type chips — driven by the Appointment type fixed field; icons are a
// presentation detail keyed to the built-ins, custom types get a generic tag icon.
const TYPE_ICONS = { consultation: 'message-circle', treatment: 'activity', followup: 'refresh-cw', assessment: 'clipboard', group: 'users' };
const apptTypeList = () => (window.fixedActive ? window.fixedActive('appointment_type') : [])
  .map((v) => ({ id: v.id, label: v.label, icon: TYPE_ICONS[v.id] || 'tag' }));

// The drawer books at the user's current branch (window.getCurrentBranchId(),
// set from session/location context — see data.jsx). Rooms come from the real
// LOCATION_TREE for that branch, filtered to whatever the selected provider has
// location access to — so you can't book someone into a room they don't have
// access to. Falls back to every room at the branch if lookups fail.
const apptTree = () => (window.locStore ? window.locStore.load() : window.LOCATION_TREE) || [];
const apptBranch = () => { const id = window.getCurrentBranchId && window.getCurrentBranchId(); return apptTree().find((b) => b.id === id) || apptTree()[0] || null; };
// Open/close + holiday state for a given date, at the branch's default hours.
const apptDayInfo = (branch, date) => (window.locIsOpen ? window.locIsOpen(branch, null, date) : { open: true, start: '07:00', end: '21:00' });
const apptToMin = (t) => { const [h, m] = (t || '00:00').split(':').map(Number); return h * 60 + m; };
const findStaffRecord = (name) => {
  const list = (window.stfStore ? window.stfStore.load().staff : window.STAFF_MEMBERS) || [];
  if (!name) return null;
  const exact = list.find((m) => m.name === name);
  if (exact) return exact;
  const last = name.trim().split(' ').pop();
  return list.find((m) => m.name.trim().split(' ').pop() === last) || null;
};
const branchRoomOptions = () => {
  const branch = apptBranch();
  if (!branch) return [];
  const out = [];
  branch.buildings.forEach((bd) => bd.floors.forEach((fl) => fl.rooms.forEach((r) => {
    out.push({ value: `${r.number} · ${r.name}`, label: `${r.number} · ${r.name} — ${fl.name}`, branchId: branch.id, floorId: fl.id, roomId: r.id });
  })));
  return out;
};
const roomsForProvider = (providerName) => {
  if (!providerName) return [];
  const all = branchRoomOptions();
  const record = findStaffRecord(providerName);
  const grants = record ? record.locationAccess : null;
  return all.filter((o) => (window.locAccessHas ? window.locAccessHas(grants, { branchId: o.branchId, floorId: o.floorId, roomId: o.roomId }) : true));
};
// Providers offered in the drawer are scoped to whoever has location access to
// the current branch — no picking a provider who can't work at this branch.
const providersForBranch = (staffList) => {
  const branch = apptBranch();
  if (!branch) return staffList;
  return staffList.filter((s) => {
    const record = findStaffRecord(s.name);
    const grants = record ? record.locationAccess : null;
    return !grants || (window.locAccessHas ? window.locAccessHas(grants, { branchId: branch.id }) : true);
  });
};



// ── one-time injected drawer motion ───────────────────────────────────────────
const ApptDrawerMotion = () => (
  <style dangerouslySetInnerHTML={{ __html: `
    @keyframes appt-backdrop-in { from { opacity: 0; } to { opacity: 1; } }
    @keyframes appt-panel-in  { from { transform: translateX(28px); opacity: 0; } to { transform: none; opacity: 1; } }
    @keyframes appt-panel-out { from { transform: none; opacity: 1; } to { transform: translateX(36px); opacity: 0; } }
    @keyframes appt-field-in  { from { opacity: 0; transform: translateY(9px); } to { opacity: 1; transform: none; } }
    .appt-backdrop { animation: appt-backdrop-in .2s ease both; }
    .appt-backdrop.is-closing { animation: appt-backdrop-in .22s ease reverse both; }
    .appt-panel { animation: appt-panel-in .34s cubic-bezier(.16,.84,.36,1) both; }
    .appt-panel.is-closing { animation: appt-panel-out .24s cubic-bezier(.4,0,.7,.3) both; }
    .appt-stagger > * { animation: appt-field-in .4s cubic-bezier(.2,.7,.3,1) both; }
    @keyframes appt-dock-in  { from { width: 0; opacity: .4; } to { width: var(--appt-dock-w); opacity: 1; } }
    @keyframes appt-dock-out { from { width: var(--appt-dock-w); opacity: 1; } to { width: 0; opacity: .4; } }
    .appt-dock { --appt-dock-w: min(384px, 40vw); width: var(--appt-dock-w); animation: appt-dock-in .3s cubic-bezier(.16,.84,.36,1) both; }
    .appt-dock.is-closing { animation: appt-dock-out .22s cubic-bezier(.4,0,.7,.3) both; }
    @media (prefers-reduced-motion: reduce) { .appt-panel, .appt-backdrop, .appt-dock, .appt-stagger > * { animation: none !important; } }
  `}} />
);

// ── searchable client combobox ────────────────────────────────────────────────
// Uses position:fixed for the dropdown so it escapes the scroll container and any
// animation-created stacking contexts on sibling form rows (CSS animation → new
// stacking context → later siblings paint over absolute children, z-index notwithstanding).
const ClientCombo = ({ value, onChange }) => {
  const cfg = useTerms();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const triggerRef = useRef(null);
  const [dropPos, setDropPos] = useState({ top: 0, left: 0, width: 300 });
  const clients = window.CLIENTS || [];
  const matches = clients.filter((c) => c.name.toLowerCase().includes(q.toLowerCase()));
  const showAddNew = q.trim() && !clients.some((c) => c.name.toLowerCase() === q.trim().toLowerCase());

  const measureAndOpen = () => {
    if (triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      setDropPos({ top: r.bottom + 5, left: r.left, width: r.width });
    }
    setOpen(true);
    setQ('');
  };

  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => { if (triggerRef.current && !triggerRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  // Re-measure on scroll/resize so the menu stays glued to the trigger instead
  // of floating at its open-time position while the drawer body scrolls.
  useEffect(() => {
    if (!open) return;
    const reposition = () => {
      if (!triggerRef.current) return;
      const r = triggerRef.current.getBoundingClientRect();
      setDropPos({ top: r.bottom + 5, left: r.left, width: r.width });
    };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => { window.removeEventListener('scroll', reposition, true); window.removeEventListener('resize', reposition); };
  }, [open]);

  const pick = (name) => { onChange(name); setQ(''); setOpen(false); };

  return (
    <div ref={triggerRef}>
      {value && !open ? (
        <button onClick={measureAndOpen} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 9, padding: '6px 10px', border: '1px solid var(--input)', borderRadius: 'var(--radius-md)', background: 'var(--bg-surface)', boxShadow: 'var(--shadow-xs)', cursor: 'pointer', textAlign: 'left' }}>
          <Avatar name={value} size={26} />
          <span style={{ flex: 1, fontSize: 13, fontWeight: 500, color: 'var(--fg)' }}>{value}</span>
          <Icon name="chevron-down" size={14} color="var(--fg-tertiary)" />
        </button>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '8px 11px', border: `1px solid ${open ? 'var(--ring)' : 'var(--input)'}`, borderRadius: 'var(--radius-md)', background: 'var(--bg-surface)', boxShadow: open ? '0 0 0 3px var(--ring-subtle, rgba(2,135,197,.15))' : 'var(--shadow-xs)' }}>
          <Icon name="search" size={14} color="var(--fg-tertiary)" />
          <input autoFocus={open} value={q}
            onChange={(e) => { setQ(e.target.value); if (!open) measureAndOpen(); }}
            onFocus={() => { if (!open) measureAndOpen(); }}
            placeholder={`Search ${term('client', 'plural', cfg).toLowerCase()}…`}
            style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', fontFamily: 'var(--font-ui)', fontSize: 13, color: 'var(--fg)' }} />
        </div>
      )}
      {open && ReactDOM.createPortal(
        <div style={{ position: 'fixed', top: dropPos.top, left: dropPos.left, width: dropPos.width, zIndex: 9999, maxHeight: 248, overflowY: 'auto', background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-xl)', padding: 5, animation: 'appt-panel-in .16s cubic-bezier(.16,.84,.36,1) both' }}>
          {matches.map((c) => (
            <button key={c.name} onMouseDown={(e) => { e.preventDefault(); pick(c.name); }} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '7px 9px', border: 'none', borderRadius: 'var(--radius-md)', background: value === c.name ? 'var(--accent)' : 'transparent', cursor: 'pointer', textAlign: 'left' }}
              onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'} onMouseLeave={(e) => e.currentTarget.style.background = value === c.name ? 'var(--accent)' : 'transparent'}>
              <Avatar name={c.name} size={28} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 13, fontWeight: 500, color: 'var(--fg)' }}>{c.name}</span>
                <span style={{ display: 'block', fontSize: 11.5, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.phone} · {c.status === 'new' ? 'New client' : `Last visit ${c.last}`}</span>
              </span>
              {value === c.name && <Icon name="check" size={15} color="var(--primary)" />}
            </button>
          ))}
          {matches.length === 0 && !showAddNew && <div style={{ padding: '12px 10px', fontSize: 12.5, color: 'var(--fg-tertiary)', textAlign: 'center' }}>No {term('client', 'plural', cfg).toLowerCase()} found</div>}
          {showAddNew && (
            <button onMouseDown={(e) => { e.preventDefault(); pick(q.trim()); }} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '8px 9px', marginTop: matches.length ? 4 : 0, borderTop: matches.length ? '1px solid var(--border)' : 'none', border: 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left', color: 'var(--primary)' }}>
              <span style={{ width: 28, height: 28, borderRadius: '50%', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="user-plus" size={15} color="var(--primary)" /></span>
              <span style={{ fontSize: 13, fontWeight: 500 }}>Add new {term('client', 'singular', cfg).toLowerCase()} “{q.trim()}”</span>
            </button>
          )}
        </div>,
        document.body
      )}
    </div>
  );
};

// ── date field: trigger button + in-DS mini-month dropdown ────────────────────
// Portals the dropdown to document.body (position:fixed) for the same reason as
// ClientCombo above — sibling form rows each get a fill-mode animation, which makes
// every row its own stacking context, so an absolutely-positioned popover nested
// inside the Date row would paint underneath later rows regardless of z-index.
const ApptDateField = ({ value, onChange }) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const [dropPos, setDropPos] = useState({ top: 0, left: 0, width: 266 });

  const measureAndOpen = () => {
    if (triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      setDropPos({ top: r.bottom + 6, left: r.left, width: 266 });
    }
    setOpen((o) => !o);
  };

  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => { if (triggerRef.current && !triggerRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const reposition = () => {
      if (!triggerRef.current) return;
      const r = triggerRef.current.getBoundingClientRect();
      setDropPos({ top: r.bottom + 6, left: r.left, width: 266 });
    };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => { window.removeEventListener('scroll', reposition, true); window.removeEventListener('resize', reposition); };
  }, [open]);

  return (
    <div ref={triggerRef} style={{ flex: 1 }}>
      <button type="button" onClick={measureAndOpen} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', border: `1px solid ${open ? 'var(--ring)' : 'var(--input)'}`, borderRadius: 'var(--radius-md)', padding: '8px 11px', fontSize: 13, fontFamily: 'var(--font-ui)', color: 'var(--fg)', background: 'var(--bg-surface)', outline: 'none', boxShadow: open ? '0 0 0 3px var(--ring-subtle, rgba(2,135,197,.15))' : 'var(--shadow-xs)', cursor: 'pointer' }}>
        <Icon name="calendar" size={15} color="var(--fg-tertiary)" />
        <span style={{ flex: 1, textAlign: 'left' }}>{toISO(value)}</span>
        <Icon name="chevron-down" size={14} color="var(--fg-tertiary)" />
      </button>
      {open && ReactDOM.createPortal(
        // stopPropagation on mousedown: without it, the document-level mousedown
        // listener above (used to close on outside-click) fires and unmounts this
        // portal before the subsequent click reaches MiniMonth's day buttons —
        // the buttons appeared unclickable because the node was gone by click time.
        <div onMouseDown={(e) => e.stopPropagation()} style={{ position: 'fixed', top: dropPos.top, left: dropPos.left, width: dropPos.width, zIndex: 9999, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-xl)', padding: 14, animation: 'appt-panel-in .16s cubic-bezier(.16,.84,.36,1) both' }}>
          <MiniMonth cursor={value} onSelect={(d) => { onChange(d); setOpen(false); }} />
        </div>,
        document.body
      )}
    </div>
  );
};

// ── enterprise notify toggle row ──────────────────────────────────────────────
const ToggleRow = ({ icon, label, sub, on, onToggle }) => (
  <button onClick={onToggle} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '9px 11px', width: '100%', textAlign: 'left', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', background: 'var(--bg-surface)', cursor: 'pointer' }}>
    <span style={{ width: 30, height: 30, borderRadius: 'var(--radius-md)', background: on ? 'var(--primary-subtle)' : 'var(--muted)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, transition: 'background 140ms' }}>
      <Icon name={icon} size={15} color={on ? 'var(--primary)' : 'var(--fg-tertiary)'} />
    </span>
    <span style={{ flex: 1, minWidth: 0 }}>
      <span style={{ display: 'block', fontSize: 13, fontWeight: 500, color: 'var(--fg)' }}>{label}</span>
      <span style={{ display: 'block', fontSize: 11.5, color: 'var(--fg-tertiary)' }}>{sub}</span>
    </span>
    <span style={{ width: 36, height: 20, borderRadius: 9999, flexShrink: 0, padding: 2, background: on ? 'var(--primary)' : 'var(--border)', transition: 'background 160ms', display: 'flex' }}>
      <span style={{ width: 16, height: 16, borderRadius: '50%', background: '#fff', boxShadow: 'var(--shadow-sm)', transform: on ? 'translateX(16px)' : 'translateX(0)', transition: 'transform 180ms cubic-bezier(.2,.8,.3,1)' }} />
    </span>
  </button>
);

// ── recurrence configuration ───────────────────────────────────────────────────
const SCOPE_LABEL = { this: 'editing this event only', following: 'editing this and following events', all: 'editing all events in the series' };
const RECUR_FREQS = [
  { id: 'daily', label: 'Daily' }, { id: 'weekly', label: 'Weekly' },
  { id: 'biweekly', label: 'Biweekly' }, { id: 'monthly', label: 'Monthly' },
  { id: 'yearly', label: 'Yearly' }, { id: 'custom', label: 'Custom' },
];
const REC_DAYS_S = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const REC_DAYS_L = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const REC_ORDS  = ['first','second','third','fourth','last'];
const REC_MONS  = ['January','February','March','April','May','June','July','August','September','October','November','December'];

const buildRecurSummary = (recur, dateObj) => {
  const { freq, interval, days, monthlyType, endType, endDate, endCount } = recur;
  const dayList = (arr) => {
    const names = [...(arr||[])].sort((a,b)=>a-b).map(d=>REC_DAYS_L[d]);
    return names.length === 1 ? names[0] : names.slice(0,-1).join(', ') + ' and ' + names[names.length-1];
  };
  let s = '';
  if (freq === 'daily')     s = interval <= 1 ? 'Repeats daily' : `Repeats every ${interval} days`;
  else if (freq === 'biweekly') s = 'Repeats every 2 weeks';
  else if (freq === 'weekly')   s = 'Repeats weekly' + (days?.length ? ` on ${dayList(days)}` : '');
  else if (freq === 'custom')   s = `Repeats every ${interval} week${interval!==1?'s':''}` + (days?.length ? ` on ${dayList(days)}` : '');
  else if (freq === 'monthly') {
    if (monthlyType === 'dayofweek') {
      const ord = REC_ORDS[Math.min(3, Math.ceil(dateObj.getDate()/7)-1)];
      s = `Repeats monthly on the ${ord} ${REC_DAYS_L[dateObj.getDay()]}`;
    } else s = `Repeats monthly on day ${dateObj.getDate()}`;
  } else if (freq === 'yearly') s = `Repeats yearly on ${REC_MONS[dateObj.getMonth()]} ${dateObj.getDate()}`;
  if (endType === 'date' && endDate) {
    try { const d = fromISO(endDate); s += ` until ${REC_MONS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`; } catch(e) {}
  } else if (endType === 'count') s += `, ${endCount} occurrence${endCount!==1?'s':''}`;
  return s || 'Configure recurrence below';
};

const RecurringSection = ({ recur, onChange, dateObj, startMin }) => {
  const cfg = useTerms();
  const set = (k, v) => onChange({ ...recur, [k]: v });
  const toggleDay = (d) => {
    const next = recur.days.includes(d) ? recur.days.filter(x=>x!==d) : [...recur.days, d];
    if (next.length === 0) return;
    set('days', next);
  };
  const showDays     = ['weekly','biweekly','custom'].includes(recur.freq);
  const showInterval = recur.freq === 'custom';
  const showMonthly  = recur.freq === 'monthly';

  const Chip = ({ active, onClick, children }) => (
    <button onClick={onClick} style={{ padding:'5px 12px', borderRadius:9999, fontSize:12.5, fontWeight:500, cursor:'pointer', fontFamily:'var(--font-ui)', transition:'all 120ms',
      border:`1px solid ${active?'var(--primary)':'var(--input)'}`, background:active?'var(--primary-subtle)':'var(--bg-surface)', color:active?'var(--primary)':'var(--fg-secondary)' }}>
      {children}
    </button>
  );
  const SecLabel = ({ children }) => (
    <div style={{ fontSize:11, fontWeight:700, textTransform:'uppercase', letterSpacing:'.07em', color:'var(--fg-tertiary)', marginBottom:8 }}>{children}</div>
  );
  const Row = ({ children, last }) => (
    <div style={{ padding:'12px 14px', borderBottom: last ? 'none' : '1px solid var(--border)' }}>{children}</div>
  );

  return (
    <div style={{ borderRadius:'var(--radius-lg)', border:'1px solid var(--border)', background:'var(--bg-subtle)', overflow:'hidden', marginTop:2 }}>

      {/* Frequency */}
      <Row>
        <SecLabel>Frequency</SecLabel>
        <div style={{ display:'flex', flexWrap:'wrap', gap:5 }}>
          {RECUR_FREQS.map(f => <Chip key={f.id} active={recur.freq===f.id} onClick={()=>set('freq',f.id)}>{f.label}</Chip>)}
        </div>
      </Row>

      {/* Custom interval */}
      {showInterval && (
        <Row>
          <SecLabel>Repeat every</SecLabel>
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            <input type="number" min={1} max={52} value={recur.interval} onChange={e=>set('interval', Math.max(1, parseInt(e.target.value)||1))}
              style={{ width:60, border:'1px solid var(--input)', borderRadius:'var(--radius-md)', padding:'6px 8px', fontSize:13, fontFamily:'var(--font-ui)', color:'var(--fg)', background:'var(--bg-surface)', outline:'none', textAlign:'center' }} />
            <span style={{ fontSize:13, color:'var(--fg-secondary)' }}>week{recur.interval!==1?'s':''}</span>
          </div>
        </Row>
      )}

      {/* Days of week */}
      {showDays && (
        <Row>
          <SecLabel>Days of week</SecLabel>
          <div style={{ display:'flex', gap:5 }}>
            {REC_DAYS_S.map((d,i) => {
              const on = recur.days.includes(i);
              return (
                <button key={i} onClick={()=>toggleDay(i)} title={REC_DAYS_L[i]} style={{ width:34, height:34, borderRadius:'50%', fontSize:11.5, fontWeight:600, cursor:'pointer', fontFamily:'var(--font-ui)', flexShrink:0, transition:'all 120ms',
                  border:`1px solid ${on?'var(--primary)':'var(--input)'}`, background:on?'var(--primary)':'var(--bg-surface)', color:on?'var(--primary-fg)':'var(--fg-secondary)' }}>
                  {d[0]}
                </button>
              );
            })}
          </div>
        </Row>
      )}

      {/* Monthly options */}
      {showMonthly && (
        <Row>
          <SecLabel>Monthly on</SecLabel>
          <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
            {[
              { id:'dayofmonth', label:`Day ${dateObj.getDate()} of each month` },
              { id:'dayofweek',  label:`The ${REC_ORDS[Math.min(3, Math.ceil(dateObj.getDate()/7)-1)]} ${REC_DAYS_L[dateObj.getDay()]} of each month` },
            ].map(opt => (
              <button key={opt.id} onClick={()=>set('monthlyType',opt.id)} style={{ display:'flex', alignItems:'center', gap:9, padding:'8px 11px', cursor:'pointer', textAlign:'left',
                border:`1px solid ${recur.monthlyType===opt.id?'var(--primary)':'var(--input)'}`, borderRadius:'var(--radius-md)', background:recur.monthlyType===opt.id?'var(--primary-subtle)':'var(--bg-surface)' }}>
                <span style={{ width:16, height:16, borderRadius:'50%', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center',
                  border:`2px solid ${recur.monthlyType===opt.id?'var(--primary)':'var(--border)'}`, background:recur.monthlyType===opt.id?'var(--primary)':'transparent' }}>
                  {recur.monthlyType===opt.id && <span style={{ width:5, height:5, borderRadius:'50%', background:'#fff' }} />}
                </span>
                <span style={{ fontSize:13, color:recur.monthlyType===opt.id?'var(--primary)':'var(--fg-secondary)' }}>{opt.label}</span>
              </button>
            ))}
          </div>
        </Row>
      )}

      {/* End condition */}
      <Row>
        <SecLabel>Ends</SecLabel>
        <div style={{ display:'flex', flexWrap:'wrap', gap:5, marginBottom: recur.endType!=='never' ? 10 : 0 }}>
          {[{id:'never',label:'Never'},{id:'date',label:'On date'},{id:'count',label:'After N occurrences'}].map(o =>
            <Chip key={o.id} active={recur.endType===o.id} onClick={()=>set('endType',o.id)}>{o.label}</Chip>
          )}
        </div>
        {recur.endType==='date' && (
          <DatePicker value={recur.endDate} onChange={(v)=>set('endDate',v)} />
        )}
        {recur.endType==='count' && (
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            <input type="number" min={1} max={365} value={recur.endCount} onChange={e=>set('endCount', Math.max(1, parseInt(e.target.value)||1))}
              style={{ width:72, border:'1px solid var(--input)', borderRadius:'var(--radius-md)', padding:'7px 10px', fontSize:13, fontFamily:'var(--font-ui)', color:'var(--fg)', background:'var(--bg-surface)', outline:'none', textAlign:'center' }} />
            <span style={{ fontSize:13, color:'var(--fg-secondary)' }}>occurrences</span>
          </div>
        )}
      </Row>

      {/* Keep same time */}
      <Row>
        <button onClick={()=>set('sameTime',!recur.sameTime)} style={{ display:'flex', alignItems:'center', gap:10, width:'100%', padding:'8px 10px', border:'1px solid var(--border)', borderRadius:'var(--radius-md)', background:'var(--bg-surface)', cursor:'pointer', textAlign:'left' }}>
          <Icon name="clock" size={14} color={recur.sameTime?'var(--primary)':'var(--fg-tertiary)'} />
          <span style={{ flex:1 }}>
            <span style={{ display:'block', fontSize:13, fontWeight:500, color:'var(--fg)' }}>Keep same {term('appointment', 'singular', cfg).toLowerCase()} time</span>
            <span style={{ display:'block', fontSize:11.5, color:'var(--fg-tertiary)' }}>All occurrences at {fmtClock(startMin)}</span>
          </span>
          <span style={{ width:36, height:20, borderRadius:9999, padding:2, background:recur.sameTime?'var(--primary)':'var(--border)', transition:'background 160ms', display:'flex', flexShrink:0 }}>
            <span style={{ width:16, height:16, borderRadius:'50%', background:'#fff', boxShadow:'var(--shadow-sm)', transform:recur.sameTime?'translateX(16px)':'translateX(0)', transition:'transform 180ms cubic-bezier(.2,.8,.3,1)' }} />
          </span>
        </button>
      </Row>

      {/* Timezone */}
      <Row>
        <div style={{ display:'flex', alignItems:'center', gap:7, padding:'7px 11px', background:'var(--bg-base)', borderRadius:'var(--radius-md)', border:'1px solid var(--border)' }}>
          <Icon name="globe" size={13} color="var(--fg-tertiary)" />
          <span style={{ fontSize:12, color:'var(--fg-tertiary)' }}>Timezone: <strong style={{ color:'var(--fg-secondary)' }}>{recur.tz}</strong> · DST-aware scheduling</span>
        </div>
      </Row>

      {/* Summary */}
      <Row last>
        <div style={{ padding:'10px 13px', background:'var(--primary-subtle)', borderRadius:'var(--radius-md)', border:'1px solid rgba(2,135,197,.2)' }}>
          <div style={{ display:'flex', gap:8, alignItems:'flex-start' }}>
            <Icon name="repeat" size={14} color="var(--primary)" />
            <span style={{ fontSize:12.5, color:'var(--primary)', fontWeight:500, lineHeight:1.5 }}>{buildRecurSummary(recur, dateObj)}</span>
          </div>
        </div>
      </Row>
    </div>
  );
};

// ── the drawer ────────────────────────────────────────────────────────────────
const AppointmentDrawer = ({ onClose, onCreate, onSave, editEvent, events = [], prefill, editScope }) => {
  const cfg = useTerms();
  useFixedFields(); // re-render if the appointment type/status lists change while open
  const staff = useMemo(() => providersForBranch(((window.stfStore ? window.stfStore.load().staff : window.STAFF_MEMBERS) || []).filter((m) => (m.roleIds || []).includes('rl-pract'))), []);
  const isEdit = !!editEvent;
  const editDur = editEvent ? Math.max(15, Math.round((editEvent.end - editEvent.start) / 60000)) : null;
  const [closing, setClosing] = useState(false);
  const close = () => { if (closing) return; setClosing(true); setTimeout(onClose, 240); };

  const [client, setClient] = useState(editEvent?.title || prefill?.client || '');
  const [type, setType] = useState(editEvent?.type || prefill?.type || 'consultation');
  const [service, setService] = useState(editEvent?.service || SERVICE_FOR[prefill?.type || 'consultation']);
  const [serviceTouched, setServiceTouched] = useState(false);
  // No provider is auto-picked for a brand-new appointment — defaulting to
  // staff[0] made every fresh draft look like it already belonged to a specific
  // provider (and could immediately show a false scheduling conflict for them).
  const [provider, setProvider] = useState(editEvent?.staff || prefill?.staff || '');
  const [dateObj, setDateObj] = useState(editEvent?.start ? new Date(editEvent.start) : prefill?.day ? new Date(prefill.day) : new Date(window.CAL_NOW || Date.now()));

  // Real operating hours for the booking branch, resolved for whichever date is
  // selected — drives the time-picker bounds, the closing-time warning, and
  // blocks submission on a closed day/holiday (see locations/README.md).
  const branch = useMemo(() => apptBranch(), []);
  const dayInfo = useMemo(() => apptDayInfo(branch, dateObj), [branch, dateObj && dateObj.getTime()]);
  const dayStartMin = dayInfo.open ? apptToMin(dayInfo.start) : APPT_START_H * 60;
  const dayEndMin = dayInfo.open ? apptToMin(dayInfo.end) : APPT_END_H * 60;
  const timeOpts = useMemo(() => timeOptsFor(dayStartMin, dayEndMin), [dayStartMin, dayEndMin]);
  const [startMin, setStartMin] = useState(editEvent?.start ? (editEvent.start.getHours() * 60 + editEvent.start.getMinutes()) : (prefill?.startMin ?? null));
  const [duration, setDuration] = useState(editDur || prefill?.duration || 60);
  const [room, setRoom] = useState(editEvent?.room || '');
  const [status, setStatus] = useState(editEvent?.status || '');
  const [notes, setNotes] = useState(editEvent?.notes || '');
  const [notify, setNotify] = useState(true);
  const [block, setBlock] = useState(true);
  const [recurring, setRecurring] = useState(false);
  const [recur, setRecur] = useState({
    freq: 'weekly', interval: 2, days: [1, 3],
    monthlyType: 'dayofmonth', endType: 'never', endDate: '', endCount: 10, sameTime: true,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });

  // type drives service unless the user has overridden it
  const setTypeAndService = (t) => { setType(t); if (!serviceTouched) setService(SERVICE_FOR[t]); };

  // Room options are recomputed whenever the provider changes, scoped to that
  // provider's location access. If the current room falls outside the new list
  // (or none was set yet), snap to the first accessible room.
  const roomOptions = useMemo(() => roomsForProvider(provider), [provider]);
  useEffect(() => {
    if (!roomOptions.some((o) => o.value === room)) setRoom(roomOptions[0]?.value || '');
  }, [roomOptions]);

  const hasStart = startMin != null;
  const endMin = hasStart ? startMin + duration : null;
  const startDT = hasStart ? apptDateAt(dateObj, startMin) : null;
  const endDT = hasStart ? apptDateAt(dateObj, Math.min(endMin, dayEndMin)) : null;
  const overflow = hasStart && endMin > dayEndMin;

  // live conflict detection — same day, time overlap, same provider or room
  const conflicts = useMemo(() => {
    if (!hasStart) return [];
    const s = startDT.getTime(), e = endDT.getTime();
    return (events || []).filter((ev) => !ev.allDay && ev.status !== 'cancelled' && ev.start && sameDay(ev.start, dateObj)
      && (!editEvent || ev.id !== editEvent.id)
      && overlaps(s, e, ev.start.getTime(), ev.end.getTime()) && (ev.staff === provider || ev.room === room))
      .map((ev) => ({ ev, on: ev.staff === provider ? 'provider' : 'room' }));
  }, [events, dateObj && dateObj.getTime(), startMin, duration, provider, room, hasStart]);

  // Client availability fit — resolves the client's stated windows for this date,
  // scoped to the booking's location / service / provider (see docs/client-availability).
  const cavSettings = window.cavStore ? window.cavStore.load() : { enabled: false };
  const [availOverride, setAvailOverride] = useState(false);
  const availFit = useMemo(() => (window.clientAvailCheck && client.trim()
    ? window.clientAvailCheck(client.trim(), { date: dateObj, startMin, endMin, location: (branch && branch.name) || null, service, provider })
    : { state: 'off' }), [client, dateObj && dateObj.getTime(), startMin, endMin, service, provider, branch]);
  const availBad = availFit.state === 'away' || (availFit.state === 'outside' && hasStart);
  const availBlocked = availBad && availFit.enforcement === 'block' && !availOverride;
  useEffect(() => { setAvailOverride(false); }, [client, dateObj && dateObj.getTime(), startMin]);

  const canCreate = client.trim() && provider && hasStart && !overflow && dayInfo.open && !availBlocked;
  const c = colorFor({ type });

  const submit = () => {
    if (!canCreate) return;
    if (isEdit) {
      onSave({
        ...editEvent, type, special: null, title: client.trim(), service,
        staff: provider, room, start: startDT, end: endDT, allDay: false, status, notes,
      });
      close();
      return;
    }
    const built = {
      id: 'new-' + Date.now(), type, special: null, title: client.trim(), service,
      staff: provider, room, start: startDT, end: endDT, allDay: false, status, notes, _new: true,
    };
    onCreate(recurring ? expandRecurrence(built, recur) : built);
    close();
  };

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closing]);

  const dateLabel = `${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][dateObj.getDay()]}, ${dateObj.getDate()} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][dateObj.getMonth()]}`;
  const quick = [{ label: 'Today', d: new Date(window.CAL_NOW || Date.now()) }, { label: 'Tomorrow', d: (() => { const x = new Date(window.CAL_NOW || Date.now()); x.setDate(x.getDate() + 1); return x; })() }];

  return (
    <>
      <ApptDrawerMotion />
      <div className={`appt-backdrop${closing ? ' is-closing' : ''}`} onClick={close} style={{ position: 'fixed', inset: 0, zIndex: 200, background: 'rgba(15,23,42,.42)', backdropFilter: 'blur(2px)' }} />
      <div className={`appt-panel${closing ? ' is-closing' : ''}`} role="dialog" aria-label={isEdit ? `Edit ${term('appointment', 'singular', cfg).toLowerCase()}` : `New ${term('appointment', 'singular', cfg).toLowerCase()}`} style={{ position: 'fixed', top: 0, right: 0, bottom: 0, width: 'min(456px, 96vw)', zIndex: 201, background: 'var(--bg-base)', borderLeft: '1px solid var(--border)', boxShadow: '-12px 0 40px rgba(15,23,42,.18)', display: 'flex', flexDirection: 'column' }}>
        {/* header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 20px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <span style={{ width: 38, height: 38, borderRadius: 'var(--radius-lg)', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Icon name={isEdit ? 'edit-2' : 'calendar'} size={19} color="var(--primary)" />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 600, color: 'var(--fg)', letterSpacing: '-0.01em' }}>{isEdit ? `Edit ${term('appointment', 'singular', cfg)}` : `New ${term('appointment', 'singular', cfg)}`}</div>
            <div style={{ fontSize: 12.5, color: 'var(--fg-tertiary)' }}>{isEdit ? `Update this booking at ${(branch && branch.name) || 'the clinic'}${editEvent.seriesId && editScope ? ' · ' + SCOPE_LABEL[editScope] : ''}` : `Schedule a booking at ${(branch && branch.name) || 'the clinic'}`}</div>
          </div>
          <button onClick={close} style={{ width: 30, height: 30, borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg-surface)', color: 'var(--fg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 }}>
            <Icon name="x" size={16} />
          </button>
        </div>

        {/* scrollable body */}
        <div className="appt-stagger" style={{ flex: 1, overflowY: 'auto', padding: '18px 20px 8px', display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* live preview card */}
          <div style={{ animationDelay: '0ms', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border)', overflow: 'hidden', background: 'var(--bg-surface)', boxShadow: 'var(--shadow-xs)' }}>
            <div style={{ display: 'flex', alignItems: 'stretch', gap: 0 }}>
              <div style={{ width: 5, background: c.border, flexShrink: 0 }} />
              <div style={{ flex: 1, padding: '11px 13px', minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{client.trim() || `New ${term('appointment', 'singular', cfg).toLowerCase()}`}</span>
                  <span style={{ fontSize: 10.5, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em', color: c.text, background: c.bg, borderRadius: 9999, padding: '2px 8px', flexShrink: 0 }}>{SERVICE_FOR[type]}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 6, fontSize: 12, color: 'var(--fg-secondary)', flexWrap: 'wrap' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontFamily: 'var(--font-mono)', fontWeight: 600, color: overflow ? 'var(--status-error)' : hasStart ? 'var(--fg)' : 'var(--fg-tertiary)' }}><Icon name="clock" size={13} color="var(--fg-tertiary)" />{hasStart ? `${fmtClock(startMin)} – ${fmtClock(Math.min(endMin, dayEndMin))}` : 'Select a start time'}</span>
                  {room && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Icon name="map-pin" size={13} color="var(--fg-tertiary)" />{room}</span>}
                  {provider && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Icon name="user" size={13} color="var(--fg-tertiary)" />{provider.replace(/^Dr\.\s/, '')}</span>}
                </div>
              </div>
            </div>
          </div>

          {/* client */}
          <div style={{ animationDelay: '40ms', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg)' }}>Client <span style={{ color: 'var(--status-error)' }}>*</span></label>
            <ClientCombo value={client} onChange={setClient} />
          </div>

          {/* appointment type chips */}
          <div style={{ animationDelay: '80ms', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg)' }}>{term('appointment', 'singular', cfg)} type</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
              {apptTypeList().map((t) => {
                const tc = colorFor({ type: t.id }); const on = type === t.id;
                return (
                  <button key={t.id} onClick={() => setTypeAndService(t.id)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 11px', borderRadius: 9999, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 12.5, fontWeight: 500, transition: 'all 130ms', border: `1px solid ${on ? tc.border : 'var(--input)'}`, background: on ? tc.bg : 'var(--bg-surface)', color: on ? tc.text : 'var(--fg-secondary)' }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: tc.border, flexShrink: 0 }} />
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* service + provider */}
          <div style={{ animationDelay: '120ms', display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 14 }}>
            <Field label={term('service', 'singular', cfg)} span={1}>
              <TextInput value={service} onChange={(e) => { setService(e.target.value); setServiceTouched(true); }} />
            </Field>
            <Field label={term('provider', 'singular', cfg)} required span={1}>
              <Select value={provider} onChange={(e) => setProvider(e.target.value)} options={staff.map((s) => s.name)} placeholder={staff.length ? undefined : `No ${term('provider', 'plural', cfg).toLowerCase()} at this branch`} />
            </Field>
          </div>

          {/* date */}
          <div style={{ animationDelay: '150ms', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <label style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg)' }}>Date</label>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--primary)' }}>{dateLabel}</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <ApptDateField value={dateObj} onChange={setDateObj} />
              {quick.map((q) => (
                <button key={q.label} onClick={() => setDateObj(q.d)} style={{ padding: '8px 12px', borderRadius: 'var(--radius-md)', border: `1px solid ${sameDay(dateObj, q.d) ? 'var(--primary)' : 'var(--input)'}`, background: sameDay(dateObj, q.d) ? 'var(--primary-subtle)' : 'var(--bg-surface)', color: sameDay(dateObj, q.d) ? 'var(--primary)' : 'var(--fg-secondary)', fontSize: 12.5, fontWeight: 500, cursor: 'pointer', whiteSpace: 'nowrap' }}>{q.label}</button>
              ))}
            </div>
          </div>

          {/* clinic closed banner — holiday or a day the branch's weekly hours mark closed */}
          {!dayInfo.open && (
            <div style={{ animationDelay: '160ms', borderRadius: 'var(--radius-md)', border: '1px solid var(--status-error)', background: 'var(--status-error-subtle)', padding: '11px 13px', display: 'flex', alignItems: 'center', gap: 9 }}>
              <Icon name="alert-circle" size={15} color="var(--status-error)" />
              <span style={{ fontSize: 12.5, color: 'var(--status-error)', fontWeight: 500 }}>
                {dayInfo.reason === 'holiday'
                  ? <>Closed for <strong>{dayInfo.holiday.name}</strong> — choose another date.</>
                  : <>{(branch && branch.name) || 'This location'} is closed on {dateLabel.split(',')[0]}s — choose another date.</>}
              </span>
            </div>
          )}

          {/* time + duration */}
          <div style={{ animationDelay: '180ms', display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 14 }}>
            <Field label="Start time" span={1} hint={cavSettings.enabled && cavSettings.overlayCalendar && client.trim() && availFit.state !== 'off' && availFit.state !== 'none' && availFit.state !== 'away'
              ? ((availFit.windows || []).length ? `${client.trim().split(' ')[0]} prefers ${(availFit.windows || []).map((w) => `${w.start}–${w.end}`).join(', ')}` : `${client.trim().split(' ')[0]} has no window this day`)
              : undefined}>
              <Select value={hasStart ? String(startMin) : ''} onChange={(e) => setStartMin(Number(e.target.value))} options={timeOpts.map((m) => ({ value: String(m), label: fmtClock(m) }))} placeholder={dayInfo.open ? 'Select time' : 'Closed this day'} />
            </Field>
            <Field label="Duration" span={1} hint={!hasStart ? undefined : overflow ? `⚠ Ends after closing (${fmtClock(dayEndMin)})` : `Ends ${fmtClock(Math.min(endMin, dayEndMin))}`}>
              <Select value={String(duration)} onChange={(e) => setDuration(Number(e.target.value))} options={DUR_OPTS} />
            </Field>
          </div>

          {/* room + status */}
          <div style={{ animationDelay: '210ms', display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 14, alignItems: 'end' }}>
            <Field label="Room" span={1} hint={!provider ? 'Select a provider first' : roomOptions.length === 0 ? `${provider} has no accessible rooms here` : undefined}>
              <Select value={room} onChange={(e) => setRoom(e.target.value)} options={roomOptions} placeholder={provider ? 'No accessible rooms' : 'Select provider first'} />
            </Field>
            <Field label="Status" span={1}>
              <Select value={status} onChange={(e) => setStatus(e.target.value)} placeholder="Select status" options={(window.fixedOptions ? window.fixedOptions('appointment_status') : [
                { value: 'confirmed', label: 'Confirmed' },
                { value: 'pending', label: 'Requested' },
                { value: 'cancelled', label: 'Cancelled' },
              ])} />
            </Field>
          </div>

          {/* conflict banner */}
          {conflicts.length > 0 && (
            <div style={{ animationDelay: '230ms', borderRadius: 'var(--radius-md)', border: '1px solid var(--status-warning)', background: 'var(--status-warning-subtle)', padding: '11px 13px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                <Icon name="alert-triangle" size={15} color="var(--status-warning)" />
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--status-warning)' }}>{conflicts.length} scheduling conflict{conflicts.length > 1 ? 's' : ''}</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {conflicts.slice(0, 3).map(({ ev, on }, i) => (
                  <div key={i} style={{ fontSize: 12, color: 'var(--fg-secondary)' }}>
                    <strong style={{ color: 'var(--fg)' }}>{on === 'provider' ? provider.replace(/^Dr\.\s/, '') : room}</strong> is booked — {ev.title} ({fmtClock(ev.start.getHours() * 60 + ev.start.getMinutes())})
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* client availability fit */}
          {cavSettings.enabled && client.trim() && availFit.state !== 'off' && availFit.state !== 'none' && (() => {
            const bad = availBad;
            const tone = availFit.state === 'away' ? 'error' : bad ? 'warning' : 'success';
            const col = tone === 'success' ? 'var(--status-success, var(--primary))' : `var(--status-${tone})`;
            const bg = tone === 'success' ? 'var(--primary-subtle)' : `var(--status-${tone}-subtle)`;
            const first = client.trim().split(' ')[0];
            const wins = (availFit.windows || []).map((w) => `${w.start}–${w.end}`).join(', ');
            return (
              <div style={{ animationDelay: '235ms', borderRadius: 'var(--radius-md)', border: `1px solid ${col}`, background: bg, padding: '11px 13px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Icon name={availFit.state === 'away' ? 'x-circle' : bad ? 'alert-triangle' : 'check-circle'} size={15} color={col} />
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: col }}>
                    {availFit.state === 'away' ? `${first} is away on this date`
                      : bad ? `Outside ${first}'s stated availability`
                      : `Within ${first}'s stated availability`}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--fg-secondary)', lineHeight: 1.55, marginTop: 5 }}>
                  {availFit.state === 'away'
                    ? <>{availFit.exception.reason} — {availFit.exception.from} to {availFit.exception.to}.</>
                    : wins
                      ? <>Available {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][availFit.day]}: <strong style={{ color: 'var(--fg)' }}>{wins}</strong>{availFit.stale ? ' · not confirmed recently' : ''}</>
                      : <>No windows on this weekday for this {term('service', 'singular', cfg).toLowerCase()} or location.</>}
                </div>
                {availBlocked && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 9 }}>
                    {window.cavCanOverride && window.cavCanOverride(cavSettings)
                      ? <><Button variant="secondary" size="sm" icon="unlock" onClick={() => { setAvailOverride(true); if (window.logAudit) window.logAudit({ action: 'changed', resourceType: 'Appointments', resource: client.trim(), page: 'Calendar › New appointment', summary: `Overrode client availability to book ${client.trim()} outside their stated windows` }); }}>Override & book anyway</Button>
                        <span style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>Recorded in the audit log.</span></>
                      : <span style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>A manager can override this block.</span>}
                  </div>
                )}
                {availOverride && <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)', marginTop: 8 }}>Override applied — this booking will be logged as outside stated availability.</div>}
              </div>
            );
          })()}

          {/* notes */}
          <div style={{ animationDelay: '250ms', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg)' }}>Notes <span style={{ color: 'var(--fg-tertiary)', fontWeight: 400 }}>(optional)</span></label>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Reason for visit, prep instructions…" style={{ width: '100%', border: '1px solid var(--input)', borderRadius: 'var(--radius-md)', padding: '9px 11px', fontSize: 13, fontFamily: 'var(--font-ui)', color: 'var(--fg)', background: 'var(--bg-surface)', outline: 'none', resize: 'vertical', boxShadow: 'var(--shadow-xs)' }} />
          </div>

          {/* recurring series banner (edit mode only) */}
          {isEdit && editEvent.seriesId && (
            <div style={{ animationDelay: '255ms', display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 12px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg-subtle)' }}>
              <Icon name="repeat" size={14} color="var(--primary)" style={{ marginTop: 1, flexShrink: 0 }} />
              <span style={{ fontSize: 12, color: 'var(--fg-secondary)', lineHeight: 1.5 }}>
                Part of a recurring series — {buildRecurSummary(editEvent.recurrence || recur, editEvent.start).toLowerCase()}.
                {editEvent.seriesException ? ' This occurrence was previously modified and no longer follows the series.' : ''}
              </span>
            </div>
          )}

          {/* recurring appointment (creation only) */}
          {!isEdit && (
            <div style={{ animationDelay: '260ms', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <ToggleRow icon="repeat" label={`Recurring ${term('appointment', 'singular', cfg).toLowerCase()}`} sub="Repeat on a regular schedule" on={recurring} onToggle={() => setRecurring(v => !v)} />
              {recurring && (
                <RecurringSection recur={recur} onChange={setRecur} dateObj={dateObj} startMin={startMin} />
              )}
            </div>
          )}

          {/* enterprise toggles */}
          <div style={{ animationDelay: '270ms', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <ToggleRow icon="send" label="Notify client" sub="Email & SMS confirmation on booking" on={notify} onToggle={() => setNotify((v) => !v)} />
            <ToggleRow icon="lock" label="Block provider calendar" sub="Reserve the slot in the provider's schedule" on={block} onToggle={() => setBlock((v) => !v)} />
          </div>
        </div>

        {/* footer */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 20px', borderTop: '1px solid var(--border)', background: 'var(--bg-surface)', flexShrink: 0 }}>
          <span style={{ flex: 1, fontSize: 12, color: 'var(--fg-tertiary)' }}>{canCreate ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--status-success)' }} />{isEdit ? 'Ready to save' : 'Ready to schedule'}</span> : !client.trim() ? 'Select a client to continue' : !provider ? 'Select a provider to continue' : !dayInfo.open ? 'Choose a date the clinic is open' : !hasStart ? 'Select a start time to continue' : overflow ? 'Fix the closing-time overflow to continue' : 'Fix the time conflict to continue'}</span>
          <Button variant="secondary" size="md" onClick={close}>Cancel</Button>
          <Button variant="primary" size="md" icon="check" onClick={submit} disabled={!canCreate}>{isEdit ? 'Save Changes' : `Create ${term('appointment', 'singular', cfg)}`}</Button>
        </div>
      </div>
    </>
  );
};

// ── read-only appointment detail panel (slides in from the right) ──────────────
const AppointmentDetailDrawer = ({ ev: evProp, onClose, onEdit, onDuplicate, onDelete, docked }) => {
  const cfg = useTerms();
  // RBAC (advisory client-side; backend must enforce): clinical Notes is PHI,
  // hidden from roles without a clinical need-to-know; Edit is a manage action.
  const _role = (window.AUDIT_CURRENT_USER || { role: 'Administrator' }).role;
  const detailCanViewNotes = ['Administrator', 'Owner', 'Practice manager', 'Practitioner'].includes(_role);
  const detailCanManage = ['Administrator', 'Owner', 'Practice manager', 'Front desk', 'Practitioner'].includes(_role);
  const [closing, setClosing] = useState(false);
  // keep rendering the last appointment while the close animation plays, even
  // if the parent nulls `ev` directly (e.g. toggling the same row off) instead
  // of going through close() itself — so every dismissal path animates the same.
  const [shownEv, setShownEv] = useState(evProp);
  useEffect(() => {
    if (evProp) { setShownEv(evProp); setClosing(false); }
    else if (shownEv) { setClosing(true); const t = setTimeout(() => setShownEv(null), 240); return () => clearTimeout(t); }
  }, [evProp]);
  const close = () => { if (closing) return; setClosing(true); setTimeout(onClose, 240); };
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closing]);
  const ev = shownEv;
  if (!ev) return null;

  const c = colorFor(ev);
  const start = ev.start, end = ev.end;
  const DOWF = window.DOW_FULL, MO = window.MONTHS;
  const dateLabel = `${DOWF[(start.getDay() + 6) % 7]}, ${start.getDate()} ${MO[start.getMonth()]} ${start.getFullYear()}`;
  const timeLabel = ev.allDay ? 'All day' : `${window.calFmtTime(start)} \u2013 ${window.calFmtTime(end)}`;
  const durMin = Math.max(0, Math.round((end - start) / 60000));
  const durLabel = durMin >= 60 ? `${Math.floor(durMin / 60)} hr${durMin % 60 ? ' ' + (durMin % 60) + ' min' : ''}` : `${durMin} min`;
  const statusMeta = window.fixedMeta ? window.fixedMeta('appointment_status', ev.status) : { label: ev.status, fg: 'var(--fg-tertiary)' };
  const statusColor = ev.status ? statusMeta.fg : 'var(--fg-tertiary)';

  const Row = ({ icon, label, children }) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 0', borderBottom: '1px solid var(--border)' }}>
      <span style={{ width: 34, height: 34, borderRadius: 'var(--radius-md)', background: 'var(--bg-subtle)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        <Icon name={icon} size={15} color="var(--fg-tertiary)" />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)', marginBottom: 2 }}>{label}</div>
        <div style={{ fontSize: 13.5, color: 'var(--fg)', fontWeight: 500 }}>{children}</div>
      </div>
    </div>
  );

  const panelBody = (
    <>
        {/* header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 20px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <span style={{ width: 38, height: 38, borderRadius: 'var(--radius-lg)', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Icon name="calendar" size={19} color="var(--primary)" />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 600, color: 'var(--fg)', letterSpacing: '-0.01em' }}>{term('appointment', 'singular', cfg)} Details</div>
            <div style={{ fontSize: 12.5, color: 'var(--fg-tertiary)' }}>{ev.displayNo ? <><span style={{ fontFamily:'var(--font-mono, monospace)' }}>{ev.displayNo}</span> · </> : null}Mississauga Clinic</div>
          </div>
          <button onClick={close} style={{ width: 30, height: 30, borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg-surface)', color: 'var(--fg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 }}>
            <Icon name="x" size={16} />
          </button>
        </div>

        {/* body */}
        <div className="appt-stagger" style={{ flex: 1, overflowY: 'auto', padding: '18px 20px 8px' }}>
          {/* hero */}
          <div style={{ animationDelay: '0ms', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border)', overflow: 'hidden', background: 'var(--bg-surface)', boxShadow: 'var(--shadow-xs)', marginBottom: 18 }}>
            <div style={{ height: 4, background: c.border }} />
            <div style={{ padding: '15px 16px' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 600, color: 'var(--fg)', letterSpacing: '-0.01em', lineHeight: 1.2 }}>{ev.title}</div>
                  <div style={{ fontSize: 13, color: 'var(--fg-tertiary)', marginTop: 3 }}>{ev.service}</div>
                </div>
                <span style={{ fontSize: 10.5, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em', color: c.text, background: c.bg, borderRadius: 9999, padding: '3px 10px', flexShrink: 0 }}>{ev.service}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, padding: '9px 11px', background: 'var(--bg-subtle)', borderRadius: 'var(--radius-md)' }}>
                <Icon name="clock" size={15} color="var(--primary)" />
                <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--fg)', fontFamily: 'var(--font-mono)' }}>{timeLabel}</span>
                {!ev.allDay && <span style={{ fontSize: 12, color: 'var(--fg-tertiary)', marginLeft: 'auto' }}>{durLabel}</span>}
              </div>
            </div>
          </div>

          {/* detail rows */}
          <div style={{ animationDelay: '60ms' }}>
            <Row icon="calendar" label="Date">{dateLabel}</Row>
            {ev.staff && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 0', borderBottom: '1px solid var(--border)' }}>
                <Avatar name={ev.staff} size={34} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)', marginBottom: 2 }}>Provider</div>
                  <div style={{ fontSize: 13.5, color: 'var(--fg)', fontWeight: 500 }}>{ev.staff}</div>
                </div>
              </div>
            )}
            {ev.room && <Row icon="map-pin" label="Room">{ev.room}</Row>}
            <Row icon="activity" label="Status">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: statusColor }} />
                {ev.status ? statusMeta.label : '\u2014'}
              </span>
            </Row>
            {ev.seriesId && (
              <Row icon="repeat" label="Recurrence">
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {buildRecurSummary(ev.recurrence || {}, ev.start)}
                  {ev.seriesException && <span style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--status-warning)', background: 'var(--status-warning-subtle)', borderRadius: 9999, padding: '2px 8px' }}>Modified</span>}
                </span>
              </Row>
            )}
            {ev.notes && detailCanViewNotes && (
              <div style={{ padding: '14px 0 4px' }}>
                <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--fg-tertiary)', marginBottom: 7 }}>Notes</div>
                <div style={{ fontSize: 13, color: 'var(--fg-secondary)', lineHeight: 1.55, padding: '11px 13px', background: 'var(--bg-subtle)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)' }}>{ev.notes}</div>
              </div>
            )}
          </div>
        </div>

        {/* footer */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 20px', borderTop: '1px solid var(--border)', background: 'var(--bg-surface)', flexShrink: 0 }}>
          <Button variant="secondary" size="md" onClick={close} style={{ flex: 1 }}>Close</Button>
          {onDuplicate && detailCanManage && <IconBtn icon="copy" size={36} title={`Duplicate ${term('appointment', 'singular', cfg).toLowerCase()}`} onClick={() => onDuplicate(ev)} />}
          {onDelete && detailCanManage && <IconBtn icon="trash-2" size={36} title="Delete permanently" danger onClick={() => onDelete(ev)} />}
          {onEdit && detailCanManage && <Button variant="primary" size="md" icon="edit-2" onClick={() => onEdit(ev)} style={{ flex: 1 }}>Edit</Button>}
        </div>
    </>
  );

  if (docked) {
    return (
      <>
        <ApptDrawerMotion />
        <div className={`appt-dock${closing ? ' is-closing' : ''}`} role="dialog" aria-label={`${term('appointment', 'singular', cfg)} details`} style={{ alignSelf: 'stretch', flexShrink: 0, overflow: 'hidden', display: 'flex' }}>
          <div style={{ width: 'min(384px, 40vw)', height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--bg-base)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
            {panelBody}
          </div>
        </div>
      </>
    );
  }
  return (
    <>
      <ApptDrawerMotion />
      <div className={`appt-backdrop${closing ? ' is-closing' : ''}`} onClick={close} style={{ position: 'fixed', inset: 0, zIndex: 200, background: 'rgba(15,23,42,.42)', backdropFilter: 'blur(2px)' }} />
      <div className={`appt-panel${closing ? ' is-closing' : ''}`} role="dialog" aria-label={`${term('appointment', 'singular', cfg)} details`} style={{ position: 'fixed', top: 0, right: 0, bottom: 0, width: 'min(420px, 96vw)', zIndex: 201, background: 'var(--bg-base)', borderLeft: '1px solid var(--border)', boxShadow: '-12px 0 40px rgba(15,23,42,.18)', display: 'flex', flexDirection: 'column' }}>
        {panelBody}
      </div>
    </>
  );
};

Object.assign(window, { AppointmentDrawer, AppointmentDetailDrawer, buildRecurSummary });
