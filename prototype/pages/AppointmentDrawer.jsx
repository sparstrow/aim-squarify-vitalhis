// pages/AppointmentForm.jsx — "New Appointment" creation drawer (enterprise scheduling)
// A right-side slide-in panel: searchable client picker, appointment-type chips, provider,
// date + time with live-computed end, room, status, notes, enterprise notify toggles,
// live conflict detection (double-booked provider/room) and a live calendar-preview card.
// Motion: backdrop fade, panel spring-slide in/out, staggered field entrance, grow-in on commit.
// Globals: CLIENTS, STAFF, colorFor, sameDay, Icon, Avatar, Button, Field, TextInput, Select,
//   Segmented, SectionLabel (shared / LocationKit / CalendarKit).

const { useState, useRef, useEffect, useMemo } = React;

// ── time + date helpers ───────────────────────────────────────────────────────
const APPT_START_H = 7,APPT_END_H = 21;
const TIME_OPTS = (() => {const a = [];for (let m = APPT_START_H * 60; m <= APPT_END_H * 60 - 15; m += 15) a.push(m);return a;})();
const fmtClock = (min) => {let h = Math.floor(min / 60),mm = min % 60;const ap = h >= 12 ? 'PM' : 'AM';h = h % 12 || 12;return `${h}:${String(mm).padStart(2, '0')} ${ap}`;};
const DUR_OPTS = [15, 30, 45, 60, 90, 120].map((v) => ({ value: String(v), label: v < 60 ? `${v} min` : v % 60 ? `${Math.floor(v / 60)} hr ${v % 60} min` : `${v / 60} hr` }));
const toISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromISO = (s) => {const [y, m, dd] = s.split('-').map(Number);return new Date(y, m - 1, dd);};
const apptDateAt = (day, min) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(min / 60), min % 60);
const overlaps = (aS, aE, bS, bE) => aS < bE && bS < aE;

const SERVICE_FOR = { consultation: 'Consultation', treatment: 'Physiotherapy', followup: 'Follow-up', assessment: 'Assessment', group: 'Group Therapy' };
const APPT_TYPE_LIST = [
{ id: 'consultation', label: 'Consultation', icon: 'message-circle' },
{ id: 'treatment', label: 'Physiotherapy', icon: 'activity' },
{ id: 'followup', label: 'Follow-up', icon: 'refresh-cw' },
{ id: 'assessment', label: 'Assessment', icon: 'clipboard' },
{ id: 'group', label: 'Group Therapy', icon: 'users' }];

const APPT_ROOMS = ['Room 1', 'Room 2', 'Room 3', 'Room 4', 'Suite A'];

// ── one-time injected drawer motion ───────────────────────────────────────────
const ApptDrawerMotion = () =>
<style dangerouslySetInnerHTML={{ __html: `
    @keyframes appt-backdrop-in { from { opacity: 0; } to { opacity: 1; } }
    @keyframes appt-panel-in  { from { transform: translateX(28px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
    @keyframes appt-panel-out { from { transform: translateX(0); opacity: 1; } to { transform: translateX(36px); opacity: 0; } }
    @keyframes appt-field-in  { from { opacity: 0; transform: translateY(9px); } to { opacity: 1; transform: translateY(0); } }
    .appt-backdrop { animation: appt-backdrop-in .2s ease both; }
    .appt-backdrop.is-closing { animation: appt-backdrop-in .22s ease reverse both; }
    .appt-panel { animation: appt-panel-in .34s cubic-bezier(.16,.84,.36,1) both; }
    .appt-panel.is-closing { animation: appt-panel-out .24s cubic-bezier(.4,0,.7,.3) both; }
    .appt-stagger > * { animation: appt-field-in .4s cubic-bezier(.2,.7,.3,1) both; }
    @media (prefers-reduced-motion: reduce) { .appt-panel, .appt-backdrop, .appt-stagger > * { animation: none !important; } }
  ` }} />;


// ── searchable client combobox ────────────────────────────────────────────────
// Uses position:fixed for the dropdown so it escapes the scroll container and any
// animation-created stacking contexts on sibling form rows (CSS animation → new
// stacking context → later siblings paint over absolute children, z-index notwithstanding).
const ClientCombo = ({ value, onChange }) => {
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
    const onDoc = (e) => {if (triggerRef.current && !triggerRef.current.contains(e.target)) setOpen(false);};
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const pick = (name) => {onChange(name);setQ('');setOpen(false);};

  return (
    <div ref={triggerRef}>
      {value && !open ?
      <button onClick={measureAndOpen} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 9, padding: '6px 10px', border: '1px solid var(--input)', borderRadius: 'var(--radius-md)', background: 'var(--bg-surface)', boxShadow: 'var(--shadow-xs)', cursor: 'pointer', textAlign: 'left' }}>
          <Avatar name={value} size={26} />
          <span style={{ flex: 1, fontSize: 13, fontWeight: 500, color: 'var(--fg)' }}>{value}</span>
          <Icon name="chevron-down" size={14} color="var(--fg-tertiary)" />
        </button> :

      <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '8px 11px', border: `1px solid ${open ? 'var(--ring)' : 'var(--input)'}`, borderRadius: 'var(--radius-md)', background: 'var(--bg-surface)', boxShadow: open ? '0 0 0 3px var(--ring-subtle, rgba(2,135,197,.15))' : 'var(--shadow-xs)' }}>
          <Icon name="search" size={14} color="var(--fg-tertiary)" />
          <input autoFocus={open} value={q}
        onChange={(e) => {setQ(e.target.value);if (!open) measureAndOpen();}}
        onFocus={() => {if (!open) measureAndOpen();}}
        placeholder="Search clients…"
        style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', fontFamily: 'var(--font-ui)', fontSize: 13, color: 'var(--fg)' }} />
        </div>
      }
      {open &&
      <div style={{ position: 'fixed', top: dropPos.top, left: dropPos.left, width: dropPos.width, zIndex: 9999, maxHeight: 248, overflowY: 'auto', background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-xl)', padding: 5, animation: 'appt-panel-in .16s cubic-bezier(.16,.84,.36,1) both' }}>
          {matches.map((c) =>
        <button key={c.name} onMouseDown={(e) => {e.preventDefault();pick(c.name);}} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '7px 9px', border: 'none', borderRadius: 'var(--radius-md)', background: value === c.name ? 'var(--accent)' : 'transparent', cursor: 'pointer', textAlign: 'left' }}
        onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'} onMouseLeave={(e) => e.currentTarget.style.background = value === c.name ? 'var(--accent)' : 'transparent'}>
              <Avatar name={c.name} size={28} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 13, fontWeight: 500, color: 'var(--fg)' }}>{c.name}</span>
                <span style={{ display: 'block', fontSize: 11.5, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.phone} · {c.status === 'new' ? 'New client' : `Last visit ${c.last}`}</span>
              </span>
              {value === c.name && <Icon name="check" size={15} color="var(--primary)" />}
            </button>
        )}
          {matches.length === 0 && !showAddNew && <div style={{ padding: '12px 10px', fontSize: 12.5, color: 'var(--fg-tertiary)', textAlign: 'center' }}>No clients found</div>}
          {showAddNew &&
        <button onMouseDown={(e) => {e.preventDefault();pick(q.trim());}} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '8px 9px', marginTop: matches.length ? 4 : 0, borderTop: matches.length ? '1px solid var(--border)' : 'none', border: 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left', color: 'var(--primary)' }}>
              <span style={{ width: 28, height: 28, borderRadius: '50%', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="user-plus" size={15} color="var(--primary)" /></span>
              <span style={{ fontSize: 13, fontWeight: 500 }}>Add new client “{q.trim()}”</span>
            </button>
        }
        </div>
      }
    </div>);

};

// ── enterprise notify toggle row ──────────────────────────────────────────────
const ToggleRow = ({ icon, label, sub, on, onToggle }) =>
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
  </button>;


// ── the drawer ────────────────────────────────────────────────────────────────
const AppointmentDrawer = ({ onClose, onCreate, events = [], prefill }) => {
  const staff = window.STAFF || [];
  const [closing, setClosing] = useState(false);
  const close = () => {if (closing) return;setClosing(true);setTimeout(onClose, 240);};

  const [client, setClient] = useState('');
  const [type, setType] = useState(prefill?.type || 'consultation');
  const [service, setService] = useState(SERVICE_FOR[prefill?.type || 'consultation']);
  const [serviceTouched, setServiceTouched] = useState(false);
  const [provider, setProvider] = useState(staff[0]?.name || '');
  const [dateObj, setDateObj] = useState(prefill?.day ? new Date(prefill.day) : new Date(window.CAL_NOW || Date.now()));
  const [startMin, setStartMin] = useState(prefill?.startMin ?? 9 * 60);
  const [duration, setDuration] = useState(prefill?.duration || 60);
  const [room, setRoom] = useState(APPT_ROOMS[0]);
  const [status, setStatus] = useState('confirmed');
  const [notes, setNotes] = useState('');
  const [notify, setNotify] = useState(true);
  const [block, setBlock] = useState(true);

  // type drives service unless the user has overridden it
  const setTypeAndService = (t) => {setType(t);if (!serviceTouched) setService(SERVICE_FOR[t]);};

  const endMin = startMin + duration;
  const startDT = apptDateAt(dateObj, startMin);
  const endDT = apptDateAt(dateObj, Math.min(endMin, APPT_END_H * 60));
  const overflow = endMin > APPT_END_H * 60;

  // live conflict detection — same day, time overlap, same provider or room
  const conflicts = useMemo(() => {
    const s = startDT.getTime(),e = endDT.getTime();
    return (events || []).filter((ev) => !ev.allDay && ev.status !== 'cancelled' && ev.start && sameDay(ev.start, dateObj) &&
    overlaps(s, e, ev.start.getTime(), ev.end.getTime()) && (ev.staff === provider || ev.room === room)).
    map((ev) => ({ ev, on: ev.staff === provider ? 'provider' : 'room' }));
  }, [events, dateObj && dateObj.getTime(), startMin, duration, provider, room]);

  const canCreate = client.trim() && provider && !overflow;
  const c = colorFor({ type });

  const submit = () => {
    if (!canCreate) return;
    onCreate({
      id: 'new-' + Date.now(), type, special: null, title: client.trim(), service,
      staff: provider, room, start: startDT, end: endDT, allDay: false, status, notes, _new: true
    });
    close();
  };

  useEffect(() => {
    const onKey = (e) => {if (e.key === 'Escape') close();};
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closing]);

  const dateLabel = `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dateObj.getDay()]}, ${dateObj.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][dateObj.getMonth()]}`;
  const quick = [{ label: 'Today', d: new Date(window.CAL_NOW || Date.now()) }, { label: 'Tomorrow', d: (() => {const x = new Date(window.CAL_NOW || Date.now());x.setDate(x.getDate() + 1);return x;})() }];

  return (
    <>
      <ApptDrawerMotion />
      <div className={`appt-backdrop${closing ? ' is-closing' : ''}`} onClick={close} style={{ position: 'fixed', inset: 0, zIndex: 200, background: 'rgba(15,23,42,.42)', backdropFilter: 'blur(2px)' }} />
      <div className={`appt-panel${closing ? ' is-closing' : ''}`} role="dialog" aria-label="New appointment" style={{ position: 'fixed', top: 0, right: 0, bottom: 0, width: 'min(456px, 96vw)', zIndex: 201, background: 'var(--bg-base)', borderLeft: '1px solid var(--border)', boxShadow: '-12px 0 40px rgba(15,23,42,.18)', display: 'flex', flexDirection: 'column' }}>
        {/* header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 20px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <span style={{ width: 38, height: 38, borderRadius: 'var(--radius-lg)', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Icon name="calendar" size={19} color="var(--primary)" />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 600, color: 'var(--fg)', letterSpacing: '-0.01em' }}>New Appointment</div>
            <div style={{ fontSize: 12.5, color: 'var(--fg-tertiary)' }}>Schedule a booking at Downtown Wellness Center</div>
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
                  <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{client.trim() || 'New appointment'}</span>
                  <span style={{ fontSize: 10.5, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em', color: c.text, background: c.bg, borderRadius: 9999, padding: '2px 8px', flexShrink: 0 }}>{SERVICE_FOR[type]}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 6, fontSize: 12, color: 'var(--fg-secondary)', flexWrap: 'wrap' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontFamily: 'var(--font-mono)', fontWeight: 600, color: overflow ? 'var(--status-error)' : 'var(--fg)' }}><Icon name="clock" size={13} color="var(--fg-tertiary)" />{fmtClock(startMin)} – {fmtClock(Math.min(endMin, APPT_END_H * 60))}</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Icon name="map-pin" size={13} color="var(--fg-tertiary)" />{room}</span>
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
            <label style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg)' }}>Appointment type</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
              {APPT_TYPE_LIST.map((t) => {
                const tc = colorFor({ type: t.id });const on = type === t.id;
                return (
                  <button key={t.id} onClick={() => setTypeAndService(t.id)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 11px', borderRadius: 9999, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 12.5, fontWeight: 500, transition: 'all 130ms', border: `1px solid ${on ? tc.border : 'var(--input)'}`, background: on ? tc.bg : 'var(--bg-surface)', color: on ? tc.text : 'var(--fg-secondary)' }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: tc.border, flexShrink: 0 }} />
                    {t.label}
                  </button>);

              })}
            </div>
          </div>

          {/* service + provider */}
          <div style={{ animationDelay: '120ms', display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 14 }}>
            <Field label="Service" span={1}>
              <TextInput value={service} onChange={(e) => {setService(e.target.value);setServiceTouched(true);}} />
            </Field>
            <Field label="Provider" required span={1}>
              <Select value={provider} onChange={(e) => setProvider(e.target.value)} options={staff.map((s) => s.name)} />
            </Field>
          </div>

          {/* date */}
          <div style={{ animationDelay: '150ms', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <label style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg)' }}>Date</label>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--primary)' }}>{dateLabel}</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="date" value={toISO(dateObj)} onChange={(e) => e.target.value && setDateObj(fromISO(e.target.value))} style={{ flex: 1, border: '1px solid var(--input)', borderRadius: 'var(--radius-md)', padding: '8px 11px', fontSize: 13, fontFamily: 'var(--font-ui)', color: 'var(--fg)', background: 'var(--bg-surface)', outline: 'none', boxShadow: 'var(--shadow-xs)' }} />
              {quick.map((q) =>
              <button key={q.label} onClick={() => setDateObj(q.d)} style={{ padding: '8px 12px', borderRadius: 'var(--radius-md)', border: `1px solid ${sameDay(dateObj, q.d) ? 'var(--primary)' : 'var(--input)'}`, background: sameDay(dateObj, q.d) ? 'var(--primary-subtle)' : 'var(--bg-surface)', color: sameDay(dateObj, q.d) ? 'var(--primary)' : 'var(--fg-secondary)', fontSize: 12.5, fontWeight: 500, cursor: 'pointer', whiteSpace: 'nowrap' }}>{q.label}</button>
              )}
            </div>
          </div>

          {/* time + duration */}
          <div style={{ animationDelay: '180ms', display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 14 }}>
            <Field label="Start time" span={1}>
              <Select value={String(startMin)} onChange={(e) => setStartMin(Number(e.target.value))} options={TIME_OPTS.map((m) => ({ value: String(m), label: fmtClock(m) }))} />
            </Field>
            <Field label="Duration" span={1} hint={overflow ? '⚠ Ends after closing (9:00 PM)' : `Ends ${fmtClock(Math.min(endMin, APPT_END_H * 60))}`}>
              <Select value={String(duration)} onChange={(e) => setDuration(Number(e.target.value))} options={DUR_OPTS} />
            </Field>
          </div>

          {/* room + status */}
          <div style={{ animationDelay: '210ms', display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 14, alignItems: 'end' }}>
            <Field label="Room" span={1}>
              <Select value={room} onChange={(e) => setRoom(e.target.value)} options={APPT_ROOMS} />
            </Field>
            <Field label="Status" span={1}>
              <Segmented value={status} onChange={setStatus} options={[{ id: 'confirmed', label: 'Confirmed' }, { id: 'pending', label: 'Pending' }]} />
            </Field>
          </div>

          {/* conflict banner */}
          {conflicts.length > 0 &&
          <div style={{ animationDelay: '230ms', borderRadius: 'var(--radius-md)', border: '1px solid var(--status-warning)', background: 'var(--status-warning-subtle)', padding: '11px 13px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                <Icon name="alert-triangle" size={15} color="var(--status-warning)" />
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--status-warning)' }}>{conflicts.length} scheduling conflict{conflicts.length > 1 ? 's' : ''}</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {conflicts.slice(0, 3).map(({ ev, on }, i) =>
              <div key={i} style={{ fontSize: 12, color: 'var(--fg-secondary)' }}>
                    <strong style={{ color: 'var(--fg)' }}>{on === 'provider' ? provider.replace(/^Dr\.\s/, '') : room}</strong> is booked — {ev.title} ({fmtClock(ev.start.getHours() * 60 + ev.start.getMinutes())})
                  </div>
              )}
              </div>
            </div>
          }

          {/* notes */}
          <div style={{ animationDelay: '250ms', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg)' }}>Notes <span style={{ color: 'var(--fg-tertiary)', fontWeight: 400 }}>(optional)</span></label>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Reason for visit, prep instructions…" style={{ width: '100%', border: '1px solid var(--input)', borderRadius: 'var(--radius-md)', padding: '9px 11px', fontSize: 13, fontFamily: 'var(--font-ui)', color: 'var(--fg)', background: 'var(--bg-surface)', outline: 'none', resize: 'vertical', boxShadow: 'var(--shadow-xs)' }} />
          </div>

          {/* enterprise toggles */}
          <div style={{ animationDelay: '270ms', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <ToggleRow icon="send" label="Notify client" sub="Email & SMS confirmation on booking" on={notify} onToggle={() => setNotify((v) => !v)} />
            <ToggleRow icon="lock" label="Block provider calendar" sub="Reserve the slot in the provider's schedule" on={block} onToggle={() => setBlock((v) => !v)} />
          </div>
        </div>

        {/* footer */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 20px', borderTop: '1px solid var(--border)', background: 'var(--bg-surface)', flexShrink: 0 }}>
          <span style={{ flex: 1, fontSize: 12, color: 'var(--fg-tertiary)' }}>{canCreate ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--status-success)' }} />Ready to schedule</span> : 'Select a client to continue'}</span>
          <Button variant="secondary" size="md" onClick={close}>Cancel</Button>
          <Button variant="primary" size="md" icon="check" onClick={submit} disabled={!canCreate}>Create Appointment</Button>
        </div>
      </div>
    </>);

};

Object.assign(window, { AppointmentDrawer });