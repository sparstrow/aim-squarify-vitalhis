// pages/CalendarFloor.jsx — Appointment floor view
// Two synced views of one clinical day: a spatial floor map and a room-row timeline,
// both driven by a shared day scrubber. Reads real floor geometry from LOCATION_TREE.
// Globals: LOCATION_TREE, APPT_C, CLIENTS, STAFF_MEMBERS, ROOM_TYPES, roomMetrics, clamp,
//          PageHeader, Button, Segmented, Select, Icon, Avatar

const { useState, useRef, useEffect, useMemo } = React;

// ── time domain (08:00 – 18:00) ───────────────────────────────────────────────
// Real branch/building operating hours (Locations → Hours & Holidays) now drive
// the floor's day window — see floorHoursSpan/floorDayInfo below — instead of a
// fixed 08:00–18:00 constant.
const DEMO_NOW  = 11 * 60 + 20; // 11:20 — the demo "current time"

const floorHoursSpan = (floor) => {
  const eff = window.locEffectiveHours ? window.locEffectiveHours(floor.branchObj, floor.buildingObj) : null;
  return window.locHoursSpanMinutes ? window.locHoursSpanMinutes(eff) : { startMin: 480, endMin: 1080 };
};
// Is this floor's branch/building closed on the demo day (holiday or a closed
// weekday)? Reuses the same demo "now" date (CAL_NOW) the rest of Calendar uses.
const floorDayInfo = (floor) => (window.locIsOpen ? window.locIsOpen(floor.branchObj, floor.buildingObj, window.CAL_NOW || new Date()) : { open: true });

const fmtTime = (min) => {
  const h = Math.floor(min / 60), m = min % 60;
  const h12 = ((h + 11) % 12) + 1;
  return `${h12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
const fmtHour = (h) => `${((h + 11) % 12) + 1}${h >= 12 ? 'p' : 'a'}`;

// ── deterministic per-floor session generator ─────────────────────────────────
const flrMulberry32 = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const flrHashStr = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

// room type → the appointment types it hosts
const SCHED = {
  consultation: ['consultation', 'followup'],
  exam:         ['assessment'],
  treatment:    ['treatment', 'group'],
  lab:          ['assessment'],
};
const TYPE_LABEL = { consultation: 'Guidance Call', followup: 'Speech Therapy', treatment: 'ABA Therapy', assessment: 'Assessment', group: 'Occupational Therapy' };

const allFloors = () => {
  const out = [];
  const tree = (window.locStore ? window.locStore.load() : window.LOCATION_TREE) || [];
  tree.forEach((br) => br.buildings.forEach((bd) => bd.floors.forEach((fl) => {
    out.push({ ...fl, branch: br.name, building: bd.name, crumb: `${br.name} · ${bd.name} · ${fl.name}`, key: `${br.id}/${bd.id}/${fl.id}`, branchObj: br, buildingObj: bd });
  })));
  return out;
};

const genSessions = (floor, dayStart, dayEnd) => {
  const clients = (window.CLIENTS || []).map((c) => c.name);
  const staff = ((window.stfStore ? window.stfStore.load().staff : window.STAFF_MEMBERS) || []).filter((m) => (m.roleIds || []).includes('rl-pract')).map((m) => m.name);
  const out = [];
  let sid = 0;
  floor.rooms.forEach((room) => {
    const types = SCHED[room.type];
    if (!types || room.status === 'maintenance') return;
    const rnd = flrMulberry32(flrHashStr(floor.id + room.number));
    let cur = dayStart + Math.floor(rnd() * 3) * 30;
    while (cur < dayEnd - 30) {
      if (rnd() < 0.16) { cur += 30; continue; }
      const dur = [30, 45, 60, 90][Math.floor(rnd() * 4)];
      const end = Math.min(cur + dur, dayEnd);
      const type = types[Math.floor(rnd() * types.length)];
      out.push({
        id: 's' + (sid++), room: room.number, roomName: room.name, roomType: room.type,
        start: cur, end, type, service: TYPE_LABEL[type],
        client: clients[Math.floor(rnd() * clients.length)],
        staff: staff[Math.floor(rnd() * staff.length)],
      });
      cur = end + [15, 15, 30, 30, 45][Math.floor(rnd() * 5)];
    }
  });
  return out;
};

const lastName = (n) => n.replace(/^Dr\.\s+/, '').split(' ').slice(-1)[0];

// ── a single room on the floor map ────────────────────────────────────────────
const FloorMapRoom = ({ room, occ, next, selected, zoom, onSelect }) => {
  const t = ROOM_TYPES[room.type] || ROOM_TYPES.office;
  const sched = !!SCHED[room.type];
  const maint = room.status === 'maintenance';
  const c = occ ? (APPT_C[occ.type] || APPT_C.consultation) : null;
  const W = room.w * zoom, H = room.h * zoom;
  const big = W >= 128 && H >= 90, med = W >= 92 && H >= 60;

  let bg = 'var(--bg-surface)', border = 'var(--border)';
  if (maint)      { bg = 'var(--bg-subtle)'; border = 'var(--border-strong)'; }
  else if (occ)   { bg = c.bg; border = c.border; }
  else if (!sched) { bg = t.fill; border = 'transparent'; }

  return (
    <div onClick={() => sched && onSelect(room.number)}
      style={{ position: 'absolute', left: room.x * zoom, top: room.y * zoom, width: W, height: H, cursor: sched ? 'pointer' : 'default' }}>
      <div style={{ position: 'absolute', inset: 0, borderRadius: 6, background: bg,
        border: `${occ || selected ? 2 : 1.5}px solid ${selected ? 'var(--primary)' : border}`,
        boxShadow: selected ? '0 0 0 3px var(--primary-subtle)' : occ ? 'var(--shadow-sm)' : 'none',
        transition: 'background 200ms, border-color 200ms' }} />
      {maint && (
        <div style={{ position: 'absolute', inset: 0, borderRadius: 6, pointerEvents: 'none',
          backgroundImage: 'repeating-linear-gradient(45deg, transparent, transparent 6px, rgba(217,119,6,.15) 6px, rgba(217,119,6,.15) 12px)' }} />
      )}
      <div style={{ position: 'absolute', inset: 0, padding: med ? '7px 8px' : '3px 4px', display: 'flex', flexDirection: 'column',
        justifyContent: big ? 'flex-start' : 'center', gap: big ? 3 : 1, overflow: 'hidden', pointerEvents: 'none' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
          <Icon name={t.icon} size={med ? 12 : 10} color={occ ? c.text : t.color} />
          {med && <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, fontWeight: 600, color: occ ? c.text : 'var(--fg-tertiary)' }}>{room.number}</span>}
          {occ && med && <span style={{ marginLeft: 'auto', width: 7, height: 7, borderRadius: '50%', flexShrink: 0, background: c.border, animation: 'floorPulse 1.8s ease-in-out infinite' }} />}
        </div>
        {big && occ && (
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{occ.client}</div>
            <div style={{ fontSize: 10.5, color: 'var(--fg-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{occ.service} · {lastName(occ.staff)}</div>
            <div style={{ fontSize: 10, fontWeight: 600, color: c.text, marginTop: 2 }}>{fmtTime(occ.start)} – {fmtTime(occ.end)}</div>
          </div>
        )}
        {big && !occ && sched && (
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--fg-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{room.name}</div>
            <div style={{ fontSize: 10.5, color: maint ? 'var(--status-warning)' : 'var(--fg-tertiary)', marginTop: 2 }}>
              {maint ? 'Maintenance' : next ? `Next ${fmtTime(next.start)}` : 'Open · rest of day'}
            </div>
          </div>
        )}
        {big && !sched && (
          <div style={{ fontSize: 11.5, fontWeight: 600, color: t.color, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{room.name}</div>
        )}
      </div>
    </div>
  );
};

// ── floor map (scaled canvas) ─────────────────────────────────────────────────
const FloorMap = ({ floor, sessions, cur, selRoom, onSelect }) => {
  const wrapRef = useRef(null);
  const [zoom, setZoom] = useState(0.62);

  useEffect(() => {
    const fit = () => {
      const el = wrapRef.current; if (!el) return;
      const w = el.clientWidth - 48, h = el.clientHeight - 48;
      setZoom(clamp(Math.min(w / floor.gw, h / floor.gh), 0.32, 1.15));
    };
    fit();
    const ro = new ResizeObserver(fit);
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [floor.key, floor.gw, floor.gh]);

  const occ = {}, nxt = {};
  floor.rooms.forEach((r) => {
    const here = sessions.filter((s) => s.room === r.number);
    occ[r.number] = here.find((s) => s.start <= cur && cur < s.end) || null;
    nxt[r.number] = here.filter((s) => s.start > cur).sort((a, b) => a.start - b.start)[0] || null;
  });

  const grid = `linear-gradient(var(--border) 1px, transparent 1px) 0 0 / ${24 * zoom}px ${24 * zoom}px,
                linear-gradient(90deg, var(--border) 1px, transparent 1px) 0 0 / ${24 * zoom}px ${24 * zoom}px`;

  return (
    <div ref={wrapRef} style={{ flex: 1, minWidth: 0, overflow: 'auto', borderRadius: 'var(--radius-xl)',
      border: '1px solid var(--border)', background: 'var(--bg-base)',
      backgroundImage: 'radial-gradient(var(--border) 1px, transparent 1px)', backgroundSize: '18px 18px',
      display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 24 }}>
      <div style={{ position: 'relative', width: floor.gw * zoom, height: floor.gh * zoom, flexShrink: 0,
        background: 'var(--bg-surface)', backgroundImage: grid, border: '1px solid var(--border-strong)',
        borderRadius: 4, boxShadow: 'var(--shadow-md)' }}>
        {floor.rooms.map((r) => (
          <FloorMapRoom key={r.id} room={r} occ={occ[r.number]} next={nxt[r.number]}
            selected={selRoom === r.number} zoom={zoom} onSelect={onSelect} />
        ))}
      </div>
    </div>
  );
};

// ── right rail: "now" summary or selected-room day ────────────────────────────
const RoomDayRail = ({ floor, sessions, cur, selRoom, onSelect }) => {
  const schedRooms = floor.rooms.filter((r) => SCHED[r.type]);
  const total = schedRooms.length;
  const inUse = schedRooms.filter((r) => sessions.some((s) => s.room === r.number && s.start <= cur && cur < s.end)).length;

  if (selRoom) {
    const room = floor.rooms.find((r) => r.number === selRoom);
    const t = ROOM_TYPES[room.type] || ROOM_TYPES.office;
    const day = sessions.filter((s) => s.room === selRoom).sort((a, b) => a.start - b.start);
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 10 }}>
          <button onClick={() => onSelect(null)} style={{ width: 28, height: 28, flexShrink: 0, borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--fg-secondary)' }}>
            <Icon name="arrow-left" size={14} />
          </button>
          <span style={{ width: 30, height: 30, flexShrink: 0, borderRadius: 'var(--radius-md)', background: t.fill, border: `1.5px solid ${t.color}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={t.icon} size={14} color={t.color} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{room.name}</div>
            <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)', fontFamily: 'var(--font-mono)' }}>{room.number} · {t.label}</div>
          </div>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px' }}>
          <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', marginBottom: 10 }}>Today · {day.length} sessions</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            {day.map((s) => {
              const c = APPT_C[s.type] || APPT_C.consultation;
              const live = s.start <= cur && cur < s.end;
              const done = s.end <= cur;
              return (
                <div key={s.id} style={{ display: 'flex', gap: 10, padding: '9px 11px', borderRadius: 'var(--radius-md)',
                  border: `1px solid ${live ? c.border : 'var(--border)'}`, background: live ? c.bg : 'var(--bg-surface)', opacity: done ? 0.55 : 1 }}>
                  <div style={{ width: 3, borderRadius: 2, background: c.border, flexShrink: 0 }} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg)' }}>{s.client}</span>
                      {live && <span style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: '.05em', color: c.text, background: c.bg, border: `1px solid ${c.border}`, borderRadius: 4, padding: '1px 5px' }}>NOW</span>}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--fg-secondary)', marginTop: 1 }}>{s.service} · {lastName(s.staff)}</div>
                  </div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', fontFamily: 'var(--font-mono)' }}>{fmtTime(s.start)}</div>
                </div>
              );
            })}
            {!day.length && <span style={{ fontSize: 12, color: 'var(--fg-tertiary)' }}>No sessions booked today.</span>}
          </div>
        </div>
      </div>
    );
  }

  const liveNow = sessions.filter((s) => s.start <= cur && cur < s.end).sort((a, b) => a.end - b.end);
  const upNext = sessions.filter((s) => s.start > cur).sort((a, b) => a.start - b.start).slice(0, 4);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={{ padding: '16px 16px 14px', borderBottom: '1px solid var(--border)' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span style={{ fontFamily: 'var(--font-display)', fontSize: 26, fontWeight: 700, color: 'var(--fg)', letterSpacing: '-0.02em' }}>{fmtTime(cur)}</span>
          <span style={{ fontSize: 12, color: 'var(--fg-tertiary)' }}>Today</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12 }}>
          <div style={{ flex: 1, height: 6, borderRadius: 9999, background: 'var(--muted)', overflow: 'hidden' }}>
            <div style={{ width: `${total ? (inUse / total) * 100 : 0}%`, height: '100%', borderRadius: 9999, background: 'var(--primary)' }} />
          </div>
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fg-secondary)', whiteSpace: 'nowrap' }}>{inUse}/{total} in use</span>
        </div>
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px' }}>
        <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', marginBottom: 9 }}>In session now</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          {liveNow.map((s) => {
            const c = APPT_C[s.type] || APPT_C.consultation;
            const left = s.end - cur;
            return (
              <button key={s.id} onClick={() => onSelect(s.room)} style={{ textAlign: 'left', display: 'flex', gap: 10, padding: '9px 11px', borderRadius: 'var(--radius-md)', border: `1px solid var(--border)`, background: 'var(--bg-surface)', cursor: 'pointer' }}>
                <div style={{ width: 3, borderRadius: 2, background: c.border, flexShrink: 0 }} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.client}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--fg-secondary)', marginTop: 1 }}>{s.roomName} · {lastName(s.staff)}</div>
                </div>
                <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, fontWeight: 600, color: c.text }}>{s.room}</div>
                  <div style={{ fontSize: 10.5, color: 'var(--fg-tertiary)', marginTop: 1 }}>{left}m left</div>
                </div>
              </button>
            );
          })}
          {!liveNow.length && <span style={{ fontSize: 12, color: 'var(--fg-tertiary)' }}>No active sessions at this time.</span>}
        </div>
        {upNext.length > 0 && (
          <>
            <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', margin: '18px 0 9px' }}>Up next</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {upNext.map((s) => {
                const c = APPT_C[s.type] || APPT_C.consultation;
                return (
                  <button key={s.id} onClick={() => onSelect(s.room)} style={{ textAlign: 'left', display: 'flex', alignItems: 'center', gap: 9, padding: '6px 4px', background: 'transparent', border: 'none', cursor: 'pointer' }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', flexShrink: 0, background: c.border }} />
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, fontWeight: 600, color: 'var(--fg-secondary)', whiteSpace: 'nowrap' }}>{fmtTime(s.start)}</span>
                    <span style={{ flex: 1, fontSize: 12, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.client}</span>
                    <span style={{ fontSize: 11, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap' }}>{s.room}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

// ── timeline (room rows × time) ───────────────────────────────────────────────
const Timeline = ({ floor, sessions, cur, selRoom, onSelect, onScrub, dayStart, dayEnd }) => {
  const lanes = floor.rooms.filter((r) => SCHED[r.type]);
  const trackRef = useRef(null);
  const GUT = 150;
  const daySpan = dayEnd - dayStart;
  const pct = (cur - dayStart) / daySpan;
  const hours = Array.from({ length: (dayEnd - dayStart) / 60 + 1 }, (_, i) => dayStart / 60 + i);

  const setFromX = (clientX) => {
    const el = trackRef.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const p = clamp((clientX - r.left) / r.width, 0, 1);
    onScrub(Math.round((dayStart + p * daySpan) / 5) * 5);
  };

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', overflow: 'hidden', background: 'var(--bg-surface)' }}>
      {/* axis */}
      <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', background: 'var(--bg-subtle)', flexShrink: 0 }}>
        <div style={{ width: GUT, flexShrink: 0, borderRight: '1px solid var(--border)', display: 'flex', alignItems: 'center', padding: '0 14px', fontSize: 11, fontWeight: 600, color: 'var(--fg-tertiary)' }}>Room</div>
        <div style={{ flex: 1, position: 'relative', height: 32 }}>
          {hours.map((h, i) => (
            <span key={h} style={{ position: 'absolute', left: `${(i / (hours.length - 1)) * 100}%`, top: '50%', transform: 'translate(-50%,-50%)', fontSize: 11, fontWeight: 600, color: 'var(--fg-tertiary)', fontFamily: 'var(--font-mono)' }}>{fmtHour(h)}</span>
          ))}
        </div>
      </div>
      {/* rows */}
      <div style={{ flex: 1, overflowY: 'auto', position: 'relative' }} ref={trackRef}>
        {/* now line spanning all rows */}
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: `calc(${GUT}px + (100% - ${GUT}px) * ${pct})`, width: 2, background: 'var(--primary)', zIndex: 5, pointerEvents: 'none' }}>
          <div style={{ position: 'absolute', top: 4, left: '50%', transform: 'translateX(-50%)', background: 'var(--primary)', color: 'var(--primary-fg)', fontSize: 10, fontWeight: 700, fontFamily: 'var(--font-mono)', padding: '1px 5px', borderRadius: 4, whiteSpace: 'nowrap' }}>{fmtTime(cur)}</div>
        </div>
        {lanes.map((room) => {
          const t = ROOM_TYPES[room.type] || ROOM_TYPES.office;
          const maint = room.status === 'maintenance';
          const blocks = sessions.filter((s) => s.room === room.number);
          const sel = selRoom === room.number;
          return (
            <div key={room.id} style={{ display: 'flex', borderBottom: '1px solid var(--border)', background: sel ? 'var(--primary-subtle)' : 'transparent' }}>
              <button onClick={() => onSelect(sel ? null : room.number)} style={{ width: GUT, flexShrink: 0, borderRight: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 8, padding: '0 14px', height: 50, background: 'transparent', border: 'none', borderRight: '1px solid var(--border)', cursor: 'pointer', textAlign: 'left' }}>
                <span style={{ width: 22, height: 22, flexShrink: 0, borderRadius: 5, background: t.fill, border: `1.5px solid ${t.color}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={t.icon} size={11} color={t.color} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{room.name}</div>
                  <div style={{ fontSize: 10.5, color: 'var(--fg-tertiary)', fontFamily: 'var(--font-mono)' }}>{room.number}</div>
                </div>
              </button>
              <div onPointerDown={(e) => setFromX(e.clientX)} style={{ flex: 1, position: 'relative', height: 50, cursor: 'crosshair',
                backgroundImage: `repeating-linear-gradient(90deg, var(--border) 0 1px, transparent 1px ${100 / (hours.length - 1)}%)`,
                ...(maint ? { backgroundImage: `repeating-linear-gradient(45deg, transparent, transparent 7px, rgba(217,119,6,.1) 7px, rgba(217,119,6,.1) 14px), repeating-linear-gradient(90deg, var(--border) 0 1px, transparent 1px ${100 / (hours.length - 1)}%)` } : {}) }}>
                {maint && <span style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', fontSize: 11, fontWeight: 600, color: 'var(--status-warning)' }}>Maintenance — no bookings</span>}
                {blocks.map((s) => {
                  const c = APPT_C[s.type] || APPT_C.consultation;
                  const live = s.start <= cur && cur < s.end;
                  const L = ((s.start - dayStart) / daySpan) * 100;
                  const Wd = ((s.end - s.start) / daySpan) * 100;
                  return (
                    <div key={s.id} onPointerDown={(e) => { e.stopPropagation(); onSelect(room.number); }}
                      style={{ position: 'absolute', left: `${L}%`, width: `${Wd}%`, top: 6, bottom: 6, background: c.bg,
                        border: `1px solid ${c.border}`, borderLeft: `3px solid ${c.border}`, borderRadius: 4, padding: '3px 7px',
                        overflow: 'hidden', cursor: 'pointer', boxShadow: live ? 'var(--shadow-sm)' : 'none' }}>
                      <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.client}</div>
                      <div style={{ fontSize: 10, color: c.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{fmtTime(s.start)}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ── shared scrubber bar ───────────────────────────────────────────────────────
const Scrubber = ({ cur, onScrub, playing, onTogglePlay, onNow, dayStart, dayEnd }) => {
  const trackRef = useRef(null);
  const dragRef = useRef(false);
  const daySpan = dayEnd - dayStart;
  const pct = (cur - dayStart) / daySpan;
  const hours = Array.from({ length: (dayEnd - dayStart) / 60 + 1 }, (_, i) => dayStart / 60 + i);

  const setFromX = (clientX) => {
    const el = trackRef.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const p = clamp((clientX - r.left) / r.width, 0, 1);
    onScrub(Math.round((dayStart + p * daySpan) / 5) * 5);
  };
  useEffect(() => {
    const move = (e) => { if (dragRef.current) setFromX(e.clientX); };
    const up = () => { dragRef.current = false; };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, []);

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 18px', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', background: 'var(--bg-surface)', boxShadow: 'var(--shadow-sm)' }}>
      <button onClick={onTogglePlay} title={playing ? 'Pause' : 'Play day'} style={{ width: 36, height: 36, flexShrink: 0, borderRadius: '50%', border: 'none', background: 'var(--primary)', color: 'var(--primary-fg)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: 'var(--shadow-sm)' }}>
        <Icon name={playing ? 'pause' : 'play'} size={16} />
      </button>
      <button onClick={onNow} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 12px', flexShrink: 0, borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg-surface)', fontFamily: 'var(--font-ui)', fontSize: 12.5, fontWeight: 500, color: 'var(--fg-secondary)', cursor: 'pointer' }}>
        <Icon name="clock" size={13} />Now
      </button>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div ref={trackRef} onPointerDown={(e) => { dragRef.current = true; setFromX(e.clientX); }}
          style={{ position: 'relative', height: 30, cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
          <div style={{ position: 'absolute', left: 0, right: 0, height: 5, borderRadius: 9999, background: 'var(--muted)' }} />
          <div style={{ position: 'absolute', left: 0, width: `${pct * 100}%`, height: 5, borderRadius: 9999, background: 'var(--primary)' }} />
          {hours.map((h, i) => (
            <span key={h} style={{ position: 'absolute', left: `${(i / (hours.length - 1)) * 100}%`, bottom: -4, transform: 'translateX(-50%)', fontSize: 9.5, color: 'var(--fg-tertiary)', fontFamily: 'var(--font-mono)' }}>{fmtHour(h)}</span>
          ))}
          <div style={{ position: 'absolute', left: `${pct * 100}%`, transform: 'translateX(-50%)', width: 16, height: 16, borderRadius: '50%', background: 'var(--bg-surface)', border: '3px solid var(--primary)', boxShadow: 'var(--shadow-sm)' }} />
        </div>
      </div>
      <div style={{ flexShrink: 0, fontFamily: 'var(--font-mono)', fontSize: 14, fontWeight: 600, color: 'var(--fg)', minWidth: 78, textAlign: 'right' }}>{fmtTime(cur)}</div>
    </div>
  );
};

const LEGEND = [
  { type: 'consultation', label: 'Guidance Call' },
  { type: 'treatment', label: 'ABA' },
  { type: 'followup', label: 'Speech' },
  { type: 'assessment', label: 'Assessment' },
  { type: 'group', label: 'OT' },
];

// ── screen ────────────────────────────────────────────────────────────────────
const CalendarFloorScreen = ({ onNavigate }) => {
  const floors = useMemo(allFloors, []);
  const [floorKey, setFloorKey] = useState(floors[0].key);
  const [view, setView] = useState('map');
  const [cur, setCur] = useState(DEMO_NOW);
  const [selRoom, setSelRoom] = useState(null);
  const [playing, setPlaying] = useState(false);

  const floor = floors.find((f) => f.key === floorKey) || floors[0];
  const { startMin: dayStart, endMin: dayEnd } = useMemo(() => floorHoursSpan(floor), [floor.key]);
  const dayInfo = useMemo(() => floorDayInfo(floor), [floor.key]);
  const sessions = useMemo(() => genSessions(floor, dayStart, dayEnd), [floor.key, dayStart, dayEnd]);

  useEffect(() => { setSelRoom(null); }, [floor.key]);

  // Switching to a floor with a different operating window (e.g. the Wellness
  // Annex's 9:00–20:00 override) keeps the scrubber inside that floor's hours.
  useEffect(() => { setCur((c) => clamp(c, dayStart, dayEnd)); }, [floor.key, dayStart, dayEnd]);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setCur((c) => (c >= dayEnd ? dayStart : c + 4)), 120);
    return () => clearInterval(t);
  }, [playing, dayStart, dayEnd]);

  const scrub = (v) => { setCur(v); setPlaying(false); };

  return (
    <div style={{ padding: '24px 28px', display: 'flex', flexDirection: 'column', height: 'calc(100vh - 52px)', gap: 16 }}>
      <PageHeader title="Floor view" subtitle={floor.crumb} settingsCat="calendar" onNavigate={onNavigate}>
        <Select value={floorKey} onChange={(e) => setFloorKey(e.target.value)} options={floors.map((f) => ({ value: f.key, label: f.crumb }))} />
        <Button variant="primary" icon="plus" size="sm" disabled={!dayInfo.open}>New Appointment</Button>
      </PageHeader>

      {!dayInfo.open && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 14px', borderRadius: 'var(--radius-lg)', background: 'var(--status-error-subtle)', border: '1px solid var(--status-error)', color: 'var(--status-error)', fontSize: 12.5, fontWeight: 600 }}>
          <Icon name="alert-circle" size={14} />
          {dayInfo.reason === 'holiday' ? `Closed today — ${dayInfo.holiday.name}` : 'Closed today'}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <Segmented value={view} onChange={setView} options={[
          { id: 'map', label: 'Floor map', icon: 'grid' },
          { id: 'timeline', label: 'Timeline', icon: 'bar-chart-2' },
        ]} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 13, flexWrap: 'wrap' }}>
          {LEGEND.map((l) => {
            const c = APPT_C[l.type] || APPT_C.consultation;
            return (
              <span key={l.type} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--fg-secondary)' }}>
                <span style={{ width: 11, height: 11, borderRadius: 3, background: c.bg, border: `1.5px solid ${c.border}` }} />{l.label}
              </span>
            );
          })}
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 16 }}>
        {view === 'map' ? (
          <>
            <FloorMap floor={floor} sessions={sessions} cur={cur} selRoom={selRoom} onSelect={(r) => setSelRoom(r)} />
            <div style={{ width: 316, flexShrink: 0, border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', background: 'var(--bg-surface)', overflow: 'hidden' }}>
              <RoomDayRail floor={floor} sessions={sessions} cur={cur} selRoom={selRoom} onSelect={(r) => setSelRoom(r)} />
            </div>
          </>
        ) : (
          <Timeline floor={floor} sessions={sessions} cur={cur} selRoom={selRoom} onSelect={setSelRoom} onScrub={scrub} dayStart={dayStart} dayEnd={dayEnd} />
        )}
      </div>

      <Scrubber cur={cur} onScrub={scrub} playing={playing} onTogglePlay={() => setPlaying((p) => !p)} onNow={() => { setCur(clamp(DEMO_NOW, dayStart, dayEnd)); setPlaying(false); }} dayStart={dayStart} dayEnd={dayEnd} />
    </div>
  );
};

Object.assign(window, { CalendarFloorScreen });
