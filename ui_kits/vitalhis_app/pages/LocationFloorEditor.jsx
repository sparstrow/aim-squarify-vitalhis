// pages/LocationFloorEditor.jsx — interactive floor-plan designer
// Globals: ROOM_TYPES, ROOM_TYPE_LIST, ROOM_STATUS, ROOM_PRESETS, snap, clamp, uid,
//          roomMetrics, Icon, Badge, Button, Field, Select, Segmented, Chip, IconBtn, NumberInput, TextInput

const FE_SERVICES = ['Guidance Call', 'ABA Therapy', 'Occupational Therapy', 'Speech Therapy', 'Assessment', 'Supervision', 'Therapy Assistance'];
const HANDLES = [
  { id: 'nw', sx: -1, sy: -1, x: 0,   y: 0   }, { id: 'n', sx: 0,  sy: -1, x: 0.5, y: 0 },
  { id: 'ne', sx: 1,  sy: -1, x: 1,   y: 0   }, { id: 'e', sx: 1,  sy: 0,  x: 1,   y: 0.5 },
  { id: 'se', sx: 1,  sy: 1,  x: 1,   y: 1   }, { id: 's', sx: 0,  sy: 1,  x: 0.5, y: 1 },
  { id: 'sw', sx: -1, sy: 1,  x: 0,   y: 1   }, { id: 'w', sx: -1, sy: 0,  x: 0,   y: 0.5 },
];

// ── single room on the canvas ────────────────────────────────────────────────
const FloorRoom = ({ room, selected, zoom, tool, onBodyDown, onHandleDown }) => {
  const t = ROOM_TYPES[room.type] || ROOM_TYPES.office;
  const m = roomMetrics(room);
  const big = room.w >= 150 && room.h >= 110;
  const med = room.w >= 110 && room.h >= 80;
  const st = ROOM_STATUS[room.status] || ROOM_STATUS.available;
  const isL = room.shape === 'L';
  const clip = isL ? 'polygon(0 0, 60% 0, 60% 55%, 100% 55%, 100% 100%, 0 100%)' : 'none';

  return (
    <div
      onPointerDown={(e) => onBodyDown(e, room.id)}
      style={{
        position: 'absolute', left: room.x * zoom, top: room.y * zoom,
        width: room.w * zoom, height: room.h * zoom,
        transform: `rotate(${room.rotation}deg)`, transformOrigin: 'center',
        cursor: tool === 'select' ? 'move' : 'crosshair', userSelect: 'none',
      }}>
      <div style={{
        position: 'absolute', inset: 0, clipPath: clip,
        background: t.fill, border: `1.5px solid ${selected ? 'var(--primary)' : t.color}`,
        borderRadius: isL ? 2 : 6, boxShadow: selected ? '0 0 0 2px var(--primary-subtle)' : 'none',
        opacity: room.status === 'maintenance' ? 0.78 : 1,
        transition: 'border-color 100ms',
      }} />
      {room.status === 'maintenance' && (
        <div style={{ position: 'absolute', inset: 0, clipPath: clip, borderRadius: 6, pointerEvents: 'none',
          backgroundImage: 'repeating-linear-gradient(45deg, transparent, transparent 6px, rgba(217,119,6,.18) 6px, rgba(217,119,6,.18) 12px)' }} />
      )}
      {/* label */}
      <div style={{ position: 'absolute', inset: 0, padding: med ? '8px 9px' : '3px 4px', display: 'flex',
        flexDirection: 'column', justifyContent: big ? 'space-between' : 'center', pointerEvents: 'none', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
          <Icon name={t.icon} size={med ? 13 : 11} color={t.color} />
          {med && <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 600, color: t.color }}>{room.number}</span>}
        </div>
        {big && (
          <div>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg)', lineHeight: 1.2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{room.name}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, fontSize: 10.5, color: 'var(--fg-secondary)' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', flexShrink: 0, background: st.badge === 'active' ? 'var(--status-success)' : st.badge === 'pending' ? 'var(--status-warning)' : 'var(--status-info)' }} />
                {t.label}
              </span>
              <span>{m.wft}×{m.hft} ft</span>
              {room.capacity > 0 && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}><Icon name="user" size={10} color="var(--fg-tertiary)" />{room.capacity}</span>}
            </div>
          </div>
        )}
      </div>
      {/* handles */}
      {selected && tool === 'select' && (
        <>
          {HANDLES.map((h) => (
            <div key={h.id} onPointerDown={(e) => onHandleDown(e, room.id, h)}
              style={{ position: 'absolute', left: `${h.x * 100}%`, top: `${h.y * 100}%`, width: 10, height: 10,
                transform: 'translate(-50%,-50%)', background: 'var(--bg-surface)', border: '1.5px solid var(--primary)',
                borderRadius: 2, cursor: 'pointer', zIndex: 3,
                ...(h.id === 'n' || h.id === 's' ? { cursor: 'ns-resize' } : {}),
                ...(h.id === 'e' || h.id === 'w' ? { cursor: 'ew-resize' } : {}) }} />
          ))}
          {/* rotate handle */}
          <div onPointerDown={(e) => onHandleDown(e, room.id, { id: 'rotate' })}
            style={{ position: 'absolute', left: '50%', top: -26, width: 14, height: 14, transform: 'translate(-50%,-50%)',
              background: 'var(--bg-surface)', border: '1.5px solid var(--primary)', borderRadius: '50%', cursor: 'grab',
              display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3 }}>
            <Icon name="rotate-cw" size={9} color="var(--primary)" />
          </div>
          <div style={{ position: 'absolute', left: '50%', top: -19, width: 1.5, height: 19, background: 'var(--primary)', transform: 'translateX(-50%)', pointerEvents: 'none' }} />
        </>
      )}
    </div>
  );
};

// ── the editor ───────────────────────────────────────────────────────────────
const LocationFloorEditor = ({ floor, crumbs, initialRooms, onCommit, onClose }) => {
  const [rooms, setRooms] = React.useState(() => initialRooms.map((r) => ({ ...r })));
  const [selId, setSelId] = React.useState(null);
  const [tool, setTool] = React.useState('select');
  const [drawType, setDrawType] = React.useState('consultation');
  const [zoom, setZoom] = React.useState(0.72);
  const [showGrid, setShowGrid] = React.useState(true);
  const [snapOn, setSnapOn] = React.useState(true);
  const [layout, setLayout] = React.useState('docked'); // docked | floating
  const [draft, setDraft] = React.useState(null);       // {x,y,w,h} while drawing
  const [ghost, setGhost] = React.useState(null);       // preset drag ghost {preset, cx, cy, over}
  const [saved, setSaved] = React.useState(true);

  const canvasRef = React.useRef(null);
  const wrapRef = React.useRef(null);
  const dragRef = React.useRef(null);
  const zoomRef = React.useRef(zoom);
  const snapRef = React.useRef(snapOn);
  zoomRef.current = zoom; snapRef.current = snapOn;

  const sel = rooms.find((r) => r.id === selId) || null;
  const sq = (v) => (snapRef.current ? snap(v) : Math.round(v));

  // fit zoom on mount / floor change
  React.useEffect(() => {
    const w = wrapRef.current ? wrapRef.current.clientWidth : 700;
    setZoom(clamp((w - 56) / floor.gw, 0.4, 1));
  }, [floor.id, floor.gw]);

  // persist upward (debounced via effect)
  React.useEffect(() => { onCommit(rooms); setSaved(true); }, [rooms]);

  const toWorld = (e) => {
    const r = canvasRef.current.getBoundingClientRect();
    return { x: (e.clientX - r.left) / zoomRef.current, y: (e.clientY - r.top) / zoomRef.current };
  };

  // ── global pointer handling ────────────────────────────────────────────────
  React.useEffect(() => {
    const move = (e) => {
      // preset ghost
      if (ghost) {
        const cr = canvasRef.current.getBoundingClientRect();
        const over = e.clientX >= cr.left && e.clientX <= cr.right && e.clientY >= cr.top && e.clientY <= cr.bottom;
        setGhost((g) => g && ({ ...g, cx: e.clientX, cy: e.clientY, over }));
        return;
      }
      const d = dragRef.current;
      if (!d) return;
      const P = toWorld(e);
      if (d.mode === 'draw') {
        const x = Math.min(d.sx, P.x), y = Math.min(d.sy, P.y);
        const w = Math.abs(P.x - d.sx), h = Math.abs(P.y - d.sy);
        setDraft({ x: sq(x), y: sq(y), w: Math.max(24, sq(w)), h: Math.max(24, sq(h)) });
      } else if (d.mode === 'move') {
        const nx = sq(d.ox + (P.x - d.px));
        const ny = sq(d.oy + (P.y - d.py));
        setRooms((rs) => rs.map((r) => r.id === d.id ? { ...r, x: clamp(nx, 0, floor.gw - r.w), y: clamp(ny, 0, floor.gh - r.h) } : r));
      } else if (d.mode === 'resize') {
        const g = computeResize(d.room0, d.h, P, snapRef.current);
        setRooms((rs) => rs.map((r) => r.id === d.id ? { ...r, ...g } : r));
      } else if (d.mode === 'rotate') {
        let deg = Math.atan2(P.y - d.cy, P.x - d.cx) * 180 / Math.PI + 90;
        deg = Math.round(deg / 15) * 15;
        deg = ((deg % 360) + 360) % 360;
        setRooms((rs) => rs.map((r) => r.id === d.id ? { ...r, rotation: deg } : r));
      }
    };
    const up = (e) => {
      if (ghost) {
        if (ghost.over) {
          const P = toWorld(e);
          const p = ghost.preset;
          addRoom(p.type, sq(P.x - p.w / 2), sq(P.y - p.h / 2), p.w, p.h);
        }
        setGhost(null);
        return;
      }
      const d = dragRef.current;
      if (d && d.mode === 'draw') {
        if (draftRef.current && draftRef.current.w >= 48 && draftRef.current.h >= 48) {
          const dr = draftRef.current;
          addRoom(drawType, dr.x, dr.y, dr.w, dr.h);
          setTool('select');
        }
        setDraft(null);
      }
      dragRef.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [ghost, drawType, floor.gw, floor.gh]);

  const draftRef = React.useRef(null);
  draftRef.current = draft;

  // ── room ops ────────────────────────────────────────────────────────────────
  const addRoom = (type, x, y, w, h) => {
    const count = rooms.filter((r) => r.type === type).length + 1;
    const t = ROOM_TYPES[type];
    const nr = {
      id: uid('rm'), type, number: (t.label[0] + (100 + count)).toUpperCase(),
      name: `${t.label} ${count}`, x: clamp(x, 0, floor.gw - w), y: clamp(y, 0, floor.gh - h),
      w, h, rotation: 0, shape: 'rect', capacity: type === 'waiting' ? 12 : type === 'office' ? 3 : 2,
      status: 'available', services: [], equipment: [],
    };
    setRooms((rs) => [...rs, nr]);
    setSelId(nr.id);
    setSaved(false);
  };
  const updateRoom = (id, patch) => { setRooms((rs) => rs.map((r) => r.id === id ? { ...r, ...patch } : r)); setSaved(false); };
  const deleteRoom = (id) => { setRooms((rs) => rs.filter((r) => r.id !== id)); if (selId === id) setSelId(null); setSaved(false); };
  const duplicateRoom = (id) => {
    const r = rooms.find((x) => x.id === id); if (!r) return;
    const nr = { ...r, id: uid('rm'), x: clamp(r.x + 24, 0, floor.gw - r.w), y: clamp(r.y + 24, 0, floor.gh - r.h), name: r.name + ' copy' };
    setRooms((rs) => [...rs, nr]); setSelId(nr.id); setSaved(false);
  };

  // ── pointer starts ────────────────────────────────────────────────────────────
  const onCanvasDown = (e) => {
    if (e.target !== canvasRef.current) return;
    if (tool === 'draw') {
      const P = toWorld(e);
      dragRef.current = { mode: 'draw', sx: sq(P.x), sy: sq(P.y) };
      setDraft({ x: sq(P.x), y: sq(P.y), w: 0, h: 0 });
    } else {
      setSelId(null);
    }
  };
  const onBodyDown = (e, id) => {
    e.stopPropagation();
    if (tool !== 'select') return;
    setSelId(id);
    const r = rooms.find((x) => x.id === id);
    const P = toWorld(e);
    dragRef.current = { mode: 'move', id, ox: r.x, oy: r.y, px: P.x, py: P.y };
  };
  const onHandleDown = (e, id, h) => {
    e.stopPropagation();
    const r = rooms.find((x) => x.id === id);
    if (h.id === 'rotate') {
      dragRef.current = { mode: 'rotate', id, cx: r.x + r.w / 2, cy: r.y + r.h / 2 };
    } else {
      dragRef.current = { mode: 'resize', id, h, room0: { ...r } };
    }
  };
  const startPreset = (e, preset) => { e.preventDefault(); setGhost({ preset, cx: e.clientX, cy: e.clientY, over: false }); };

  // keyboard
  React.useEffect(() => {
    const onKey = (e) => {
      if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selId) { e.preventDefault(); deleteRoom(selId); }
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd' && selId) { e.preventDefault(); duplicateRoom(selId); }
      else if (e.key === 'v') setTool('select');
      else if (e.key === 'r') setTool('draw');
      else if (e.key === 'Escape') setSelId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selId, rooms]);

  const typeCounts = ROOM_TYPE_LIST.map((t) => ({ t, n: rooms.filter((r) => r.type === t).length })).filter((x) => x.n);
  const totalArea = rooms.reduce((a, r) => a + roomMetrics(r).area, 0);

  // ── render ────────────────────────────────────────────────────────────────────
  const gridBg = showGrid
    ? `linear-gradient(var(--border) 1px, transparent 1px) 0 0 / ${24 * zoom}px ${24 * zoom}px,
       linear-gradient(90deg, var(--border) 1px, transparent 1px) 0 0 / ${24 * zoom}px ${24 * zoom}px`
    : 'none';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: 'var(--bg-base)' }}>
      {/* editor header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 16px',
        background: 'var(--bg-surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <Button variant="secondary" size="sm" icon="arrow-left" onClick={onClose}>Back</Button>
          <div style={{ width: 1, height: 22, background: 'var(--border)' }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{crumbs}</div>
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--fg)', letterSpacing: '-0.01em', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Icon name="layers" size={15} color="var(--primary)" /><span>{(floor && floor.name ? floor.name : 'Floor') + ' — Floor Plan'}</span>
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Segmented value={layout} size="sm" onChange={setLayout} options={[
            { id: 'docked', label: 'Docked', icon: 'sidebar' }, { id: 'floating', label: 'Floating', icon: 'square' }]} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, color: saved ? 'var(--status-success)' : 'var(--fg-tertiary)' }}>
            <Icon name={saved ? 'check-circle' : 'loader'} size={13} />{saved ? 'Saved' : 'Saving…'}
          </div>
        </div>
      </div>

      {/* body */}
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        {/* tool rail (docked) */}
        {layout === 'docked' && (
          <ToolRail {...{ tool, setTool, drawType, setDrawType, startPreset }} />
        )}

        {/* canvas */}
        <div ref={wrapRef} style={{ flex: 1, position: 'relative', overflow: 'auto', minWidth: 0,
          background: 'var(--bg-base)',
          backgroundImage: 'radial-gradient(var(--border) 1px, transparent 1px)', backgroundSize: '18px 18px' }}>
          <div style={{ padding: 28, minWidth: 'min-content', minHeight: '100%', display: 'flex', justifyContent: 'center', alignItems: 'flex-start' }}>
            <div ref={canvasRef} onPointerDown={onCanvasDown}
              style={{ position: 'relative', width: floor.gw * zoom, height: floor.gh * zoom, flexShrink: 0,
                background: 'var(--bg-surface)', backgroundImage: gridBg,
                border: '1px solid var(--border-strong)', borderRadius: 4, boxShadow: 'var(--shadow-md)',
                cursor: tool === 'draw' ? 'crosshair' : 'default' }}>
              {rooms.map((r) => (
                <FloorRoom key={r.id} room={r} selected={r.id === selId} zoom={zoom} tool={tool}
                  onBodyDown={onBodyDown} onHandleDown={onHandleDown} />
              ))}
              {draft && (
                <div style={{ position: 'absolute', left: draft.x * zoom, top: draft.y * zoom, width: draft.w * zoom, height: draft.h * zoom,
                  border: '1.5px dashed var(--primary)', background: 'var(--primary-subtle)', borderRadius: 4, pointerEvents: 'none',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--primary)' }}>
                  {Math.round(draft.w / 24)}×{Math.round(draft.h / 24)} ft
                </div>
              )}
            </div>
          </div>

          {/* floating tools */}
          {layout === 'floating' && (
            <FloatingTools {...{ tool, setTool, drawType, setDrawType, startPreset }} />
          )}

          {/* zoom controls */}
          <div style={{ position: 'absolute', bottom: 16, right: layout === 'floating' ? 16 : 16, display: 'flex', alignItems: 'center', gap: 6,
            background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', padding: 4, boxShadow: 'var(--shadow-md)' }}>
            <IconBtn icon="grid" size={28} active={showGrid} title="Toggle grid" onClick={() => setShowGrid((v) => !v)} />
            <IconBtn icon="magnet" size={28} active={snapOn} title="Snap to grid" onClick={() => setSnapOn((v) => !v)} />
            <div style={{ width: 1, height: 20, background: 'var(--border)' }} />
            <IconBtn icon="minus" size={28} title="Zoom out" onClick={() => setZoom((z) => clamp(+(z - 0.1).toFixed(2), 0.4, 1.4))} />
            <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: 'var(--fg-secondary)', minWidth: 38, textAlign: 'center' }}>{Math.round(zoom * 100)}%</span>
            <IconBtn icon="plus" size={28} title="Zoom in" onClick={() => setZoom((z) => clamp(+(z + 0.1).toFixed(2), 0.4, 1.4))} />
          </div>
        </div>

        {/* inspector */}
        {layout === 'docked'
          ? <div style={{ width: 304, flexShrink: 0, borderLeft: '1px solid var(--border)', background: 'var(--bg-surface)', overflowY: 'auto' }}>
              <FloorInspector {...{ sel, rooms, typeCounts, totalArea, updateRoom, deleteRoom, duplicateRoom }} />
            </div>
          : sel && <div style={{ position: 'absolute', top: 0, right: 0, width: 300, maxHeight: 'calc(100% - 0px)', overflowY: 'auto',
              margin: 0, marginTop: 0 }}>
              <div style={{ position: 'absolute', top: 16, right: 16, width: 288, background: 'var(--bg-surface)', border: '1px solid var(--border)',
                borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-lg)', overflow: 'hidden' }}>
                <FloorInspector {...{ sel, rooms, typeCounts, totalArea, updateRoom, deleteRoom, duplicateRoom }} />
              </div>
            </div>}
      </div>

      {/* preset ghost */}
      {ghost && (
        <div style={{ position: 'fixed', left: ghost.cx, top: ghost.cy, transform: 'translate(-50%,-50%)', pointerEvents: 'none', zIndex: 999,
          width: ghost.preset.w * zoom, height: ghost.preset.h * zoom, background: ROOM_TYPES[ghost.preset.type].fill,
          border: `1.5px solid ${ROOM_TYPES[ghost.preset.type].color}`, borderRadius: 6, opacity: ghost.over ? 0.92 : 0.5,
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, color: ROOM_TYPES[ghost.preset.type].color, fontSize: 12, fontWeight: 600 }}>
          <Icon name={ROOM_TYPES[ghost.preset.type].icon} size={14} />{ghost.preset.label}
        </div>
      )}
    </div>
  );
};

// ── resize math (works under rotation) ────────────────────────────────────────
function computeResize(r0, h, P, snapOn) {
  const a = r0.rotation * Math.PI / 180;
  const ux = { x: Math.cos(a), y: Math.sin(a) }, uy = { x: -Math.sin(a), y: Math.cos(a) };
  const C0 = { x: r0.x + r0.w / 2, y: r0.y + r0.h / 2 };
  const MIN = 48;
  const ax = -h.sx * r0.w / 2, ay = -h.sy * r0.h / 2;
  const O = { x: C0.x + ax * ux.x + ay * uy.x, y: C0.y + ax * ux.y + ay * uy.y };
  const d = { x: P.x - O.x, y: P.y - O.y };
  let w = r0.w, hh = r0.h;
  const sq = (v) => (snapOn ? snap(v) : Math.round(v));
  if (h.sx !== 0) w = Math.max(MIN, sq((d.x * ux.x + d.y * ux.y) * h.sx));
  if (h.sy !== 0) hh = Math.max(MIN, sq((d.x * uy.x + d.y * uy.y) * h.sy));
  const cx = O.x + h.sx * (w / 2) * ux.x + h.sy * (hh / 2) * uy.x;
  const cy = O.y + h.sx * (w / 2) * ux.y + h.sy * (hh / 2) * uy.y;
  let x = cx - w / 2, y = cy - hh / 2;
  if (r0.rotation === 0 && snapOn) { x = snap(x); y = snap(y); }
  return { x, y, w, h: hh };
}

// ── tool rail (docked) ─────────────────────────────────────────────────────────
const ToolRail = ({ tool, setTool, drawType, setDrawType, startPreset }) => (
  <div style={{ width: 188, flexShrink: 0, borderRight: '1px solid var(--border)', background: 'var(--bg-surface)',
    display: 'flex', flexDirection: 'column', overflowY: 'auto' }}>
    <div style={{ padding: '14px 14px 10px' }}>
      <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', marginBottom: 9 }}>Tools</div>
      <div style={{ display: 'flex', gap: 6 }}>
        <ToolBtn icon="mouse-pointer" label="Select" active={tool === 'select'} onClick={() => setTool('select')} />
        <ToolBtn icon="square" label="Draw" active={tool === 'draw'} onClick={() => setTool('draw')} />
      </div>
    </div>
    <div style={{ padding: '4px 14px 10px' }}>
      <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', marginBottom: 8 }}>Drag a room onto the plan</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        {ROOM_PRESETS.map((p) => (
          <button key={p.type + p.label} onPointerDown={(e) => startPreset(e, p)}
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 5, padding: '8px 9px', cursor: 'grab',
              border: `1px solid var(--border)`, borderRadius: 'var(--radius-md)', background: 'var(--bg-surface)', textAlign: 'left' }}>
            <span style={{ width: 22, height: 22, borderRadius: 5, background: ROOM_TYPES[p.type].fill, border: `1.5px solid ${ROOM_TYPES[p.type].color}`,
              display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={ROOM_TYPES[p.type].icon} size={12} color={ROOM_TYPES[p.type].color} />
            </span>
            <span style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--fg)' }}>{p.label}</span>
          </button>
        ))}
      </div>
    </div>
    {tool === 'draw' && (
      <div style={{ padding: '4px 14px 14px', marginTop: 'auto' }}>
        <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', marginBottom: 8 }}>Draw as</div>
        <Select value={drawType} onChange={(e) => setDrawType(e.target.value)} options={ROOM_TYPE_LIST.map((t) => ({ value: t, label: ROOM_TYPES[t].label }))} />
        <p style={{ margin: '8px 0 0', fontSize: 11, color: 'var(--fg-tertiary)', lineHeight: 1.4 }}>Click-drag on the grid to draw a room.</p>
      </div>
    )}
  </div>
);

const ToolBtn = ({ icon, label, active, onClick }) => (
  <button onClick={onClick} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, padding: '9px 6px', cursor: 'pointer',
    border: `1px solid ${active ? 'var(--primary)' : 'var(--border)'}`, borderRadius: 'var(--radius-md)',
    background: active ? 'var(--primary-subtle)' : 'var(--bg-surface)', color: active ? 'var(--primary)' : 'var(--fg-secondary)' }}>
    <Icon name={icon} size={16} />
    <span style={{ fontSize: 11, fontWeight: 500 }}>{label}</span>
  </button>
);

// ── floating tools ─────────────────────────────────────────────────────────────
const FloatingTools = ({ tool, setTool, drawType, setDrawType, startPreset }) => (
  <div style={{ position: 'absolute', bottom: 16, left: '50%', transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: 8,
    background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 9999, padding: 6, boxShadow: 'var(--shadow-lg)' }}>
    <IconBtn icon="mouse-pointer" active={tool === 'select'} title="Select (V)" onClick={() => setTool('select')} />
    <IconBtn icon="square" active={tool === 'draw'} title="Draw (R)" onClick={() => setTool('draw')} />
    <div style={{ width: 1, height: 22, background: 'var(--border)' }} />
    {ROOM_PRESETS.slice(0, 6).map((p) => (
      <button key={p.type} onPointerDown={(e) => startPreset(e, p)} title={`Drag ${p.label} onto plan`}
        style={{ width: 32, height: 32, borderRadius: 'var(--radius-md)', cursor: 'grab', display: 'flex', alignItems: 'center', justifyContent: 'center',
          border: '1px solid var(--border)', background: ROOM_TYPES[p.type].fill }}>
        <Icon name={ROOM_TYPES[p.type].icon} size={15} color={ROOM_TYPES[p.type].color} />
      </button>
    ))}
  </div>
);

// ── inspector ──────────────────────────────────────────────────────────────────
const FloorInspector = ({ sel, rooms, typeCounts, totalArea, updateRoom, deleteRoom, duplicateRoom }) => {
  if (!sel) {
    return (
      <div style={{ padding: '18px 18px 24px' }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)', marginBottom: 4 }}>Floor summary</div>
        <p style={{ margin: '0 0 16px', fontSize: 12, color: 'var(--fg-secondary)' }}>Select a room to edit it, or drag a preset onto the plan.</p>
        <div style={{ display: 'flex', gap: 10, marginBottom: 18 }}>
          <SummaryStat n={rooms.length} label="Rooms" />
          <SummaryStat n={totalArea.toLocaleString()} label="ft² total" />
        </div>
        <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', marginBottom: 10 }}>By type</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          {typeCounts.map(({ t, n }) => {
            const rt = ROOM_TYPES[t] || ROOM_TYPES.office;
            return (
              <div key={t} style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <span style={{ width: 22, height: 22, borderRadius: 5, flexShrink: 0, background: rt.fill, border: `1.5px solid ${rt.color}`,
                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={rt.icon} size={12} color={rt.color} />
                </span>
                <span style={{ flex: 1, fontSize: 12.5, color: 'var(--fg)' }}>{rt.label}</span>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg-secondary)' }}>{n}</span>
              </div>
            );
          })}
          {!typeCounts.length && <span style={{ fontSize: 12, color: 'var(--fg-tertiary)' }}>No rooms yet.</span>}
        </div>
      </div>
    );
  }
  const t = ROOM_TYPES[sel.type];
  const m = roomMetrics(sel);
  const toggleSvc = (s) => updateRoom(sel.id, { services: sel.services.includes(s) ? sel.services.filter((x) => x !== s) : [...sel.services, s] });
  return (
    <div>
      <div style={{ padding: '16px 18px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ width: 34, height: 34, borderRadius: 'var(--radius-md)', flexShrink: 0, background: t.fill, border: `1.5px solid ${t.color}`,
          display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={t.icon} size={16} color={t.color} />
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{sel.name}</div>
          <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)', fontFamily: 'var(--font-mono)' }}>{sel.number} · {m.wft}×{m.hft} ft · {m.area} ft²</div>
        </div>
      </div>
      <div style={{ padding: '16px 18px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '13px 12px' }}>
        <Field label="Room name" span={2}><TextInput value={sel.name} onChange={(e) => updateRoom(sel.id, { name: e.target.value })} /></Field>
        <Field label="Number" span={1}><TextInput value={sel.number} onChange={(e) => updateRoom(sel.id, { number: e.target.value })} /></Field>
        <Field label="Capacity" span={1}><NumberInput min="0" value={sel.capacity} onChange={(e) => updateRoom(sel.id, { capacity: +e.target.value })} /></Field>
        <Field label="Type" span={2}><Select value={sel.type} onChange={(e) => updateRoom(sel.id, { type: e.target.value })} options={ROOM_TYPE_LIST.map((t) => ({ value: t, label: ROOM_TYPES[t].label }))} /></Field>
        <Field label="Status" span={2}>
          <Segmented size="sm" value={sel.status} onChange={(v) => updateRoom(sel.id, { status: v })}
            options={Object.keys(ROOM_STATUS).map((s) => ({ id: s, label: ROOM_STATUS[s].label }))} />
        </Field>
        <Field label="Shape" span={1}>
          <Segmented size="sm" value={sel.shape} onChange={(v) => updateRoom(sel.id, { shape: v })}
            options={[{ id: 'rect', label: 'Rect' }, { id: 'L', label: 'L' }]} />
        </Field>
        <Field label="Rotation" span={1}>
          <Segmented size="sm" value={String(sel.rotation)} onChange={(v) => updateRoom(sel.id, { rotation: +v })}
            options={[{ id: '0', label: '0°' }, { id: '90', label: '90°' }]} />
        </Field>
        <Field label="Services" span={2}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {FE_SERVICES.map((s) => <Chip key={s} active={sel.services.includes(s)} onClick={() => toggleSvc(s)}>{s}</Chip>)}
          </div>
        </Field>
        <Field label="Equipment" span={2} hint="Comma-separated">
          <TextInput value={sel.equipment.join(', ')} onChange={(e) => updateRoom(sel.id, { equipment: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} placeholder="Exam table, Desk" />
        </Field>
      </div>
      <div style={{ display: 'flex', gap: 8, padding: '4px 18px 18px' }}>
        <Button variant="secondary" size="sm" icon="copy" onClick={() => duplicateRoom(sel.id)} style={{ flex: 1 }}>Duplicate</Button>
        <Button variant="danger" size="sm" icon="trash-2" onClick={() => deleteRoom(sel.id)} style={{ flex: 1 }}>Delete</Button>
      </div>
    </div>
  );
};

const SummaryStat = ({ n, label }) => (
  <div style={{ flex: 1, background: 'var(--bg-subtle)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', padding: '10px 12px' }}>
    <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--fg)', letterSpacing: '-0.02em', lineHeight: 1 }}>{n}</div>
    <div style={{ fontSize: 11, color: 'var(--fg-secondary)', marginTop: 3 }}>{label}</div>
  </div>
);

Object.assign(window, { LocationFloorEditor });
