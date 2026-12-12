// pages/Locations.jsx — Locations hub: Branch → Building → Floor → Room
// Globals: LOCATION_TREE, ROOM_TYPES, ROOM_TYPE_LIST, ROOM_STATUS, locStore, deepClone, uid, roomMetrics,
//          LocationFloorEditor, PageHeader, Button, Badge, Icon, Field, TextInput, NumberInput, Select,
//          SectionLabel, Segmented, Chip, IconBtn, StatCard
//          DatePicker (design system bundle)
const { DatePicker } = window.VitalHISDesignSystem_865c6e;

const FLOOR_SIZES = [
  { id: 'sm', label: 'Small', gw: 720, gh: 480 },
  { id: 'md', label: 'Medium', gw: 840, gh: 540 },
  { id: 'lg', label: 'Large', gw: 984, gh: 600 },
];

// ── mini floor-plan thumbnail ─────────────────────────────────────────────────
const MiniPlan = ({ floor, width = 220, pad = 0, labels = false }) => {
  const scale = width / floor.gw;
  const h = floor.gh * scale;
  return (
    <div style={{ position: 'relative', width, height: h, background: 'var(--bg-base)',
      border: '1px solid var(--border)', borderRadius: 6, overflow: 'hidden' }}>
      {floor.rooms.map((r) => {
        const t = ROOM_TYPES[r.type] || ROOM_TYPES.office;
        return (
          <div key={r.id} style={{ position: 'absolute', left: r.x * scale, top: r.y * scale, width: r.w * scale, height: r.h * scale,
            transform: `rotate(${r.rotation}deg)`, transformOrigin: 'center', background: t.fill, border: `1px solid ${t.color}`, borderRadius: 2,
            display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
            {labels && r.w * scale > 34 && <span style={{ fontSize: 8, fontFamily: 'var(--font-mono)', color: t.color, fontWeight: 600 }}>{r.number}</span>}
          </div>
        );
      })}
      {!floor.rooms.length && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: 'var(--fg-tertiary)' }}>Empty floor</div>
      )}
    </div>
  );
};

// Measures its own width so the floor-plan preview scales to fit any container
// (phone shell, narrow panes) instead of overflowing at a fixed 560px.
const FitPlan = ({ floor, labels }) => {
  const ref = React.useRef(null);
  const [w, setW] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el); setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} style={{ width: '100%', display: 'flex', justifyContent: 'center' }}>
      {w > 0 && <MiniPlan floor={floor} width={Math.min(560, floor.gw, w)} labels={labels} />}
    </div>
  );
};

const countRooms = (node) => {
  if (node.rooms) return node.rooms.length;
  if (node.floors) return node.floors.reduce((a, f) => a + f.rooms.length, 0);
  if (node.buildings) return node.buildings.reduce((a, b) => a + countRooms(b), 0);
  return 0;
};
const countFloors = (b) => b.floors.length;
const branchRooms = (br) => br.buildings.reduce((a, b) => a + countRooms(b), 0);
const branchFloors = (br) => br.buildings.reduce((a, b) => a + b.floors.length, 0);

// ── status badge for rooms ─────────────────────────────────────────────────────
const RoomStatusBadge = ({ status }) => {
  const s = ROOM_STATUS[status] || ROOM_STATUS.available;
  return <Badge status={s.badge} label={s.label} />;
};

// ── left tree (split layout) ───────────────────────────────────────────────────
const Tree = ({ tree, sel, go }) => {
  const Row = ({ depth, icon, label, meta, active, onClick, chev, open, color }) => (
    <button onClick={onClick} style={{ display: 'flex', alignItems: 'center', gap: 7, width: '100%', textAlign: 'left',
      padding: '6px 10px', paddingLeft: 10 + depth * 16, border: 'none', cursor: 'pointer', borderRadius: 'var(--radius-sm)',
      background: active ? 'var(--primary-subtle)' : 'transparent', color: active ? 'var(--primary)' : 'var(--fg)', fontFamily: 'var(--font-ui)' }}>
      {chev != null
        ? <Icon name={open ? 'chevron-down' : 'chevron-right'} size={13} color="var(--fg-tertiary)" />
        : <span style={{ width: 13, flexShrink: 0 }} />}
      <Icon name={icon} size={13} color={color || (active ? 'var(--primary)' : 'var(--fg-tertiary)')} />
      <span style={{ flex: 1, fontSize: 12.5, fontWeight: active ? 600 : 400, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
      {meta != null && <span style={{ fontSize: 11, color: 'var(--fg-tertiary)' }}>{meta}</span>}
    </button>
  );
  return (
    <div style={{ width: 244, flexShrink: 0, borderRight: '1px solid var(--border)', background: 'var(--bg-surface)', overflowY: 'auto', padding: 8 }}>
      <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', padding: '6px 10px 8px' }}>Structure</div>
      {tree.map((br) => {
        const bOpen = sel.branchId === br.id;
        return (
          <div key={br.id}>
            <Row depth={0} chev icon="map-pin" label={br.name} meta={`${br.buildings.length}`} open={bOpen}
              active={bOpen && !sel.buildingId} onClick={() => go({ branchId: br.id })} />
            {bOpen && br.buildings.map((bd) => {
              const dOpen = sel.buildingId === bd.id;
              return (
                <div key={bd.id}>
                  <Row depth={1} chev icon="home" label={bd.name} meta={`${bd.floors.length}`} open={dOpen}
                    active={dOpen && !sel.floorId} onClick={() => go({ branchId: br.id, buildingId: bd.id })} />
                  {dOpen && bd.floors.map((fl) => (
                    <div key={fl.id}>
                      <Row depth={2} chev icon="layers" label={fl.name} meta={`${fl.rooms.length}`} open={sel.floorId === fl.id}
                        active={sel.floorId === fl.id} onClick={() => go({ branchId: br.id, buildingId: bd.id, floorId: fl.id })} />
                      {sel.floorId === fl.id && fl.rooms.map((rm) => (
                        <Row key={rm.id} depth={3} icon={ROOM_TYPES[rm.type].icon} color={ROOM_TYPES[rm.type].color}
                          label={`${rm.number} · ${rm.name}`} onClick={() => go({ branchId: br.id, buildingId: bd.id, floorId: fl.id })} />
                      ))}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
};

// ── building stack (cross-section slabs) ───────────────────────────────────────
const BuildingStack = ({ building, onFloor }) => (
  <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
    <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 10 }}>
      <span style={{ width: 32, height: 32, borderRadius: 'var(--radius-md)', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        <Icon name="home" size={16} color="var(--primary)" />
      </span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--fg)' }}>{building.name}</div>
        <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>Building {building.code} · {building.floors.length} floors · {countRooms(building)} rooms</div>
      </div>
    </div>
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column-reverse', gap: 6 }}>
      {building.floors.map((fl) => {
        const mix = ROOM_TYPE_LIST.map((t) => ({ t, n: fl.rooms.filter((r) => r.type === t).length })).filter((x) => x.n);
        return (
          <button key={fl.id} onClick={() => onFloor(fl)} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 13px', cursor: 'pointer',
            border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', background: 'var(--bg-subtle)', textAlign: 'left' }}>
            <span style={{ width: 30, height: 30, borderRadius: 6, background: 'var(--bg-surface)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
              fontFamily: 'var(--font-mono)', fontSize: 12, fontWeight: 600, color: 'var(--fg-secondary)' }}>{fl.level === 0 ? 'G' : fl.level}</span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)' }}>{fl.name}</div>
              <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>{fl.rooms.length} rooms</div>
            </div>
            <div style={{ display: 'flex', gap: 3, alignItems: 'center' }}>
              {mix.map(({ t, n }) => (
                <span key={t} title={`${n} ${ROOM_TYPES[t].label}`} style={{ display: 'flex', gap: 2 }}>
                  {Array.from({ length: Math.min(n, 4) }).map((_, i) => (
                    <span key={i} style={{ width: 8, height: 14, borderRadius: 2, background: ROOM_TYPES[t].fill, border: `1px solid ${ROOM_TYPES[t].color}` }} />
                  ))}
                </span>
              ))}
            </div>
            <Icon name="chevron-right" size={15} color="var(--fg-tertiary)" />
          </button>
        );
      })}
    </div>
  </div>
);

// ── staff-with-access helpers/UI (reads the same locationAccess grants the
// Staff profile's Locations tab writes) ──────────────────────────────────────
const AccessAvatarStack = ({ list, max = 3, size = 20 }) => (
  <div style={{ display: 'flex', alignItems: 'center' }}>
    {list.slice(0, max).map((m, i) => (
      <span key={m.id} title={m.name} style={{ marginLeft: i === 0 ? 0 : -7, border: '2px solid var(--bg-surface)', borderRadius: '50%', display: 'inline-flex' }}>
        <Avatar name={m.name} size={size} />
      </span>
    ))}
    {list.length > max && <span style={{ marginLeft: 6, fontSize: 10.5, color: 'var(--fg-tertiary)' }}>+{list.length - max}</span>}
  </div>
);

const FloorStaffAccessCard = ({ staff, branch, floor }) => {
  const list = staff.filter((m) => locAccessAnyOnFloor(m.locationAccess, branch.id, floor));
  return (
    <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
      <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 8 }}>
        <Icon name="users" size={14} color="var(--fg-tertiary)" />
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)' }}>Staff with access ({list.length})</span>
      </div>
      <div style={{ maxHeight: 280, overflowY: 'auto' }}>
        {list.length === 0 && <div style={{ padding: 24, textAlign: 'center', fontSize: 12.5, color: 'var(--fg-tertiary)' }}>No staff have access to this floor.</div>}
        {list.map((m, i) => (
          <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', borderBottom: i < list.length - 1 ? '1px solid var(--border)' : 'none' }}>
            <Avatar name={m.name} size={28} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.name}</div>
              <div style={{ fontSize: 11, color: 'var(--fg-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.title}</div>
            </div>
            {(!m.locationAccess || m.locationAccess.mode === 'all') && <Badge status="draft" label="All locations" />}
          </div>
        ))}
      </div>
    </div>
  );
};

// ── operating hours & holidays (Branch defaults, Building override) ────────────
const WeeklyHoursEditor = ({ hours, onChange, disabled }) => (
  <div style={{ display: 'flex', flexDirection: 'column', opacity: disabled ? 0.55 : 1, pointerEvents: disabled ? 'none' : 'auto' }}>
    {hours.map((d, i) => (
      <div key={i} style={{ display: 'grid', gridTemplateColumns: '96px 128px 1fr 1fr', gap: 10, alignItems: 'center', padding: '9px 2px', borderBottom: i < hours.length - 1 ? '1px solid var(--border)' : 'none' }}>
        <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--fg)' }}>{DOW_LABELS[i]}</span>
        <Segmented size="sm" value={d.on ? 'open' : 'closed'} onChange={(v) => onChange(i, { ...d, on: v === 'open' })}
          options={[{ id: 'open', label: 'Open' }, { id: 'closed', label: 'Closed' }]} />
        {d.on ? <>
          <input type="time" value={d.start} onChange={(e) => onChange(i, { ...d, start: e.target.value })} style={{ ...FIELD_INPUT, padding: '6px 9px' }} />
          <input type="time" value={d.end} onChange={(e) => onChange(i, { ...d, end: e.target.value })} style={{ ...FIELD_INPUT, padding: '6px 9px' }} />
        </> : <span style={{ gridColumn: 'span 2', fontSize: 12.5, color: 'var(--fg-tertiary)' }}>Closed all day</span>}
      </div>
    ))}
  </div>
);

const HolidaysEditor = ({ holidays, onAdd, onRemove }) => {
  const [f, setF] = React.useState({ name: '', date: '', recurring: true });
  const canAdd = f.name.trim() && f.date;
  const add = () => { if (!canAdd) return; onAdd(f); setF({ name: '', date: '', recurring: true }); };
  return (
    <div>
      <div style={{ marginBottom: holidays.length ? 14 : 4 }}>
        {holidays.length === 0 && <div style={{ padding: '4px 0 14px', fontSize: 12.5, color: 'var(--fg-tertiary)' }}>No holidays added yet.</div>}
        {holidays.map((h, i) => (
          <div key={h.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderBottom: i < holidays.length - 1 ? '1px solid var(--border)' : 'none' }}>
            <Icon name="calendar" size={14} color="var(--fg-tertiary)" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--fg)' }}>{h.name}</div>
              <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>{locFmtHolDate(h.date)}{h.recurring ? ' · Repeats yearly' : ' · One-time'}</div>
            </div>
            <IconBtn icon="trash-2" title="Remove holiday" danger onClick={() => onRemove(h.id)} />
          </div>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr auto auto', gap: 8, alignItems: 'end' }}>
        <Field label="Holiday name" span={1}><TextInput value={f.name} onChange={(e) => setF((s) => ({ ...s, name: e.target.value }))} placeholder="Thanksgiving" /></Field>
        <Field label="Date" span={1}><DatePicker value={f.date} onChange={(v) => setF((s) => ({ ...s, date: v }))} /></Field>
        <Field label="Repeats yearly" span={1}>
          <Segmented size="sm" value={f.recurring ? 'yes' : 'no'} onChange={(v) => setF((s) => ({ ...s, recurring: v === 'yes' }))} options={[{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }]} />
        </Field>
        <Button variant="secondary" size="sm" icon="plus" disabled={!canAdd} onClick={add}>Add</Button>
      </div>
    </div>
  );
};

// scope: 'branch' (owns the default weekly grid + holiday list) or 'building'
// (can inherit the branch grid or override it wholesale; holidays are branch-wide).
const HoursHolidaysPanel = ({ scope, branch, building, onBranchHours, onAddHoliday, onRemoveHoliday, onBuildingOverrideToggle, onBuildingHours }) => {
  const isBuilding = scope === 'building';
  const overriding = isBuilding && !!building.hoursOverride;
  const hours = isBuilding ? (building.hoursOverride || branch.hours || DEFAULT_HOURS) : (branch.hours || DEFAULT_HOURS);
  const setDay = (i, day) => {
    const next = hours.map((d, idx) => idx === i ? day : d);
    isBuilding ? onBuildingHours(next) : onBranchHours(next);
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 640 }}>
      {isBuilding && (
        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', padding: '16px 18px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--fg)' }}>Operating hours</div>
              <div style={{ fontSize: 12, color: 'var(--fg-secondary)', marginTop: 2 }}>
                {overriding ? 'This building has its own hours.' : <>Inheriting <strong style={{ color: 'var(--fg)' }}>{branch.name}</strong>'s default hours.</>}
              </div>
            </div>
            <Segmented value={overriding ? 'custom' : 'inherit'} onChange={(v) => onBuildingOverrideToggle(v === 'custom')}
              options={[{ id: 'inherit', label: 'Inherit branch' }, { id: 'custom', label: 'Custom hours' }]} />
          </div>
        </div>
      )}
      <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', padding: '16px 18px' }}>
        <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--fg)', marginBottom: 4 }}>Weekly hours</div>
        <div style={{ fontSize: 12, color: 'var(--fg-secondary)', marginBottom: 10 }}>
          {isBuilding ? 'These hours apply to every floor and room in this building.' : 'Default hours for this branch. Calendar and booking use these unless a building overrides them.'}
        </div>
        <WeeklyHoursEditor hours={hours} onChange={setDay} disabled={isBuilding && !overriding} />
      </div>
      {!isBuilding && (
        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', padding: '16px 18px' }}>
          <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--fg)', marginBottom: 4 }}>Holidays & closures</div>
          <div style={{ fontSize: 12, color: 'var(--fg-secondary)', marginBottom: 10 }}>
            Full-day closures on top of the weekly schedule above — statutory holidays, festivals, or a
            one-off closure. Applies to every building at this branch, including any with custom hours.
          </div>
          <HolidaysEditor holidays={branch.holidays || []} onAdd={onAddHoliday} onRemove={onRemoveHoliday} />
        </div>
      )}
    </div>
  );
};

// ── content cards ──────────────────────────────────────────────────────────────
const TileCard = ({ icon, title, sub, stats, onClick, accent, children }) => (
  <button onClick={onClick} style={{ display: 'block', width: '100%', textAlign: 'left', cursor: 'pointer', padding: 0,
    background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
    <div style={{ padding: '16px 18px' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <span style={{ width: 38, height: 38, borderRadius: 'var(--radius-lg)', background: accent || 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Icon name={icon} size={17} color="var(--primary)" />
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</div>
          <div style={{ fontSize: 12, color: 'var(--fg-secondary)', marginTop: 2 }}>{sub}</div>
        </div>
        <Icon name="chevron-right" size={16} color="var(--fg-tertiary)" />
      </div>
      {children}
      {stats && (
        <div style={{ display: 'flex', gap: 18, marginTop: 14 }}>
          {stats.map((s, i) => (
            <div key={i} style={{ fontSize: 12, color: 'var(--fg-secondary)' }}>
              <span style={{ fontWeight: 700, color: 'var(--fg)', fontSize: 15, letterSpacing: '-0.01em' }}>{s.n}</span>
              <span style={{ marginLeft: 4 }}>{s.l}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  </button>
);

// ── building / branch detail — Overview tab (existing content) + Hours & Holidays tab ──
const BuildingDetail = ({ branch, building, sel, go, openAdd, hoursActions }) => {
  const [tab, setTab] = React.useState(sel.tab === 'hours' ? 'hours' : 'overview');
  return (
    <div>
      <div style={{ marginBottom: 20 }}>
        <SectionTabs items={[{ id: 'overview', label: 'Overview' }, { id: 'hours', label: 'Hours & Holidays' }]} active={tab} onChange={setTab} />
      </div>
      {tab === 'overview' ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 16 }}>
          {building.floors.map((fl) => (
            <TileCard key={fl.id} icon="layers" title={fl.name} sub={`${fl.rooms.length} rooms`}
              stats={[{ n: fl.rooms.length, l: 'rooms' }, { n: fl.rooms.reduce((a, r) => a + r.capacity, 0), l: 'capacity' }]}
              onClick={() => go({ ...sel, floorId: fl.id })}>
              <div style={{ marginTop: 12 }}><MiniPlan floor={fl} width={228} /></div>
            </TileCard>
          ))}
          <button onClick={() => openAdd('floor', { branchId: branch.id, buildingId: building.id })}
            style={{ minHeight: 180, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, cursor: 'pointer',
              border: '1.5px dashed var(--border-strong)', borderRadius: 'var(--radius-xl)', background: 'transparent', color: 'var(--fg-secondary)' }}>
            <Icon name="plus-circle" size={22} color="var(--fg-tertiary)" />
            <span style={{ fontSize: 13, fontWeight: 500 }}>Add floor</span>
          </button>
        </div>
      ) : (
        <HoursHolidaysPanel scope="building" branch={branch} building={building}
          onBuildingOverrideToggle={(on) => hoursActions.setBuildingOverride(branch.id, building.id, on)}
          onBuildingHours={(hours) => hoursActions.setBuildingHours(branch.id, building.id, hours)} />
      )}
    </div>
  );
};

const BranchDetail = ({ branch, sel, go, openAdd, layout, staff, hoursActions }) => {
  const [tab, setTab] = React.useState(sel.tab === 'hours' ? 'hours' : (sel.tab === 'settings' ? 'settings' : 'overview'));
  return (
    <div>
      <div style={{ marginBottom: 20 }}>
        <SectionTabs items={[{ id: 'overview', label: 'Overview' }, { id: 'hours', label: 'Hours & Holidays' }, { id: 'settings', label: 'Settings' }]} active={tab} onChange={setTab} />
      </div>
      {tab === 'settings' ? (
        <LocationSettingsPanel branch={branch} />
      ) : tab === 'overview' ? (
        <div>
          <div style={{ display: 'flex', gap: 14, marginBottom: 20, flexWrap: 'wrap' }}>
            <StatCard icon="home" value={branch.buildings.length} label="Buildings" />
            <StatCard icon="layers" value={branchFloors(branch)} label="Floors" />
            <StatCard icon="grid" value={branchRooms(branch)} label="Rooms" />
            <StatCard icon="users" value={staff.filter((m) => locAccessAnyOnBranch(m.locationAccess, branch)).length} label="Staff with access" />
            <StatCard icon="map-pin" value={branch.code} label="Branch code" />
          </div>
          {layout === 'stack'
            ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 16, alignItems: 'start' }}>
                {branch.buildings.map((bd) => <BuildingStack key={bd.id} building={bd} onFloor={(fl) => go({ branchId: branch.id, buildingId: bd.id, floorId: fl.id })} />)}
                <AddTile label="Add building" onClick={() => openAdd('building', { branchId: branch.id })} />
              </div>
            : <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
                {branch.buildings.map((bd) => (
                  <TileCard key={bd.id} icon="home" title={bd.name} sub={bd.desc}
                    stats={[{ n: bd.floors.length, l: 'floors' }, { n: countRooms(bd), l: 'rooms' }]}
                    onClick={() => go({ branchId: branch.id, buildingId: bd.id })} />
                ))}
                <AddTile label="Add building" onClick={() => openAdd('building', { branchId: branch.id })} />
              </div>}
        </div>
      ) : (
        <HoursHolidaysPanel scope="branch" branch={branch}
          onBranchHours={(hours) => hoursActions.setBranchHours(branch.id, hours)}
          onAddHoliday={(hol) => hoursActions.addHoliday(branch.id, hol)}
          onRemoveHoliday={(id) => hoursActions.removeHoliday(branch.id, id)} />
      )}
    </div>
  );
};

// ── focus content (the right/main area for the current scope) ───────────────────
const FocusContent = ({ tree, sel, go, openEditor, openAdd, layout, isMobile, staff, hoursActions }) => {
  const branch = tree.find((b) => b.id === sel.branchId);
  const building = branch && branch.buildings.find((b) => b.id === sel.buildingId);
  const floor = building && building.floors.find((f) => f.id === sel.floorId);

  // ── floor detail ──
  if (floor) {
    const mix = ROOM_TYPE_LIST.map((t) => ({ t, n: floor.rooms.filter((r) => r.type === t).length })).filter((x) => x.n);
    return (
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(0,1.4fr) minmax(280px,1fr)', gap: isMobile ? 14 : 20, alignItems: 'start' }}>
        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', padding: isMobile ? 14 : 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)' }}>Floor plan preview</div>
            <Button variant="primary" size="sm" icon="edit-2" onClick={() => openEditor(branch, building, floor)}>Edit layout</Button>
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', background: 'var(--bg-base)', borderRadius: 'var(--radius-md)', padding: isMobile ? 10 : 16 }}>
            <FitPlan floor={floor} labels />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 14 }}>
            {mix.map(({ t, n }) => (
              <span key={t} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--fg-secondary)' }}>
                <span style={{ width: 11, height: 11, borderRadius: 3, background: ROOM_TYPES[t].fill, border: `1.5px solid ${ROOM_TYPES[t].color}` }} />
                {ROOM_TYPES[t].label} · {n}
              </span>
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
          <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)' }}>Rooms ({floor.rooms.length})</div>
            <Button variant="secondary" size="sm" icon="plus" onClick={() => openEditor(branch, building, floor)}>Add room</Button>
          </div>
          <div style={{ maxHeight: 460, overflowY: 'auto' }}>
            {floor.rooms.map((r) => {
              const roomStaff = staff.filter((m) => locAccessHas(m.locationAccess, { branchId: branch.id, floorId: floor.id, roomId: r.id }));
              return (
              <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', borderBottom: '1px solid var(--border)' }}>
                <span style={{ width: 28, height: 28, borderRadius: 6, flexShrink: 0, background: ROOM_TYPES[r.type].fill, border: `1.5px solid ${ROOM_TYPES[r.type].color}`,
                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={ROOM_TYPES[r.type].icon} size={13} color={ROOM_TYPES[r.type].color} />
                </span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--fg-secondary)', marginRight: 5 }}>{r.number}</span>{r.name}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--fg-tertiary)' }}>{ROOM_TYPES[r.type].label} · cap {r.capacity}</div>
                </div>
                <AccessAvatarStack list={roomStaff} />
                <RoomStatusBadge status={r.status} />
              </div>
              );
            })}
            {!floor.rooms.length && <div style={{ padding: 24, textAlign: 'center', fontSize: 12.5, color: 'var(--fg-tertiary)' }}>No rooms — open the editor to draw some.</div>}
          </div>
        </div>
        <FloorStaffAccessCard staff={staff} branch={branch} floor={floor} />
        </div>
      </div>
    );
  }

  // ── building detail (floors) ──
  if (building) {
    return <BuildingDetail branch={branch} building={building} sel={sel} go={go} openAdd={openAdd} hoursActions={hoursActions} />;
  }

  // ── branch detail (buildings + stack) ──
  if (branch) {
    return <BranchDetail branch={branch} sel={sel} go={go} openAdd={openAdd} layout={layout} staff={staff} hoursActions={hoursActions} />;
  }

  // ── all branches ──
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16 }}>
      {tree.map((br) => (
        <TileCard key={br.id} icon="map-pin" title={br.name} sub={`${br.type} · ${br.city}, ${br.region}`}
          stats={[{ n: br.buildings.length, l: 'buildings' }, { n: branchFloors(br), l: 'floors' }, { n: branchRooms(br), l: 'rooms' }]}
          onClick={() => go({ branchId: br.id })}>
          <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Badge status={br.status === 'active' ? 'active' : 'draft'} label={br.status === 'active' ? 'Active' : 'Inactive'} />
            <span style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>{br.manager}</span>
          </div>
        </TileCard>
      ))}
      <AddTile label="Add branch" onClick={() => openAdd('branch', {})} />
    </div>
  );
};

const AddTile = ({ label, onClick }) => (
  <button onClick={onClick} style={{ minHeight: 140, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, cursor: 'pointer',
    border: '1.5px dashed var(--border-strong)', borderRadius: 'var(--radius-xl)', background: 'transparent', color: 'var(--fg-secondary)' }}>
    <Icon name="plus-circle" size={22} color="var(--fg-tertiary)" />
    <span style={{ fontSize: 13, fontWeight: 500 }}>{label}</span>
  </button>
);

// ── add modal ──────────────────────────────────────────────────────────────────
const AddModal = ({ kind, onClose, onCreate, isMobile }) => {
  const [f, setF] = React.useState(kind === 'branch' ? { type: 'Branch' } : kind === 'floor' ? { size: 'lg' } : {});
  if (!kind) return null;
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target?.value ?? e }));
  const titles = { branch: 'Add branch', building: 'Add building', floor: 'Add floor', room: 'Add room' };
  const subs = { branch: 'Create a new clinic location', building: 'Add a building to this branch', floor: 'Add a floor to this building', room: 'Add a room to this floor' };
  return (
    <div style={{ position: isMobile ? 'absolute' : 'fixed', inset: 0, zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'oklch(0 0 0 / 0.45)', animation: 'locFade 150ms ease' }} />
      <div style={{ position: 'relative', width: 460, maxWidth: isMobile ? 'calc(100% - 24px)' : '94vw', background: 'var(--bg-surface)', borderRadius: 'var(--radius-2xl)', boxShadow: 'var(--shadow-xl)', overflow: 'hidden', animation: 'locPop 180ms cubic-bezier(0.32,0.72,0,1)' }}>
        <div style={{ padding: '18px 22px', borderBottom: '1px solid var(--border)' }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, color: 'var(--fg)', margin: 0 }}>{titles[kind]}</h2>
          <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--fg-secondary)' }}>{subs[kind]}</p>
        </div>
        <div style={{ padding: '20px 22px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px 12px' }}>
          {kind === 'branch' && <>
            <Field label="Branch name" required span={2}><TextInput value={f.name || ''} onChange={set('name')} placeholder="Eastside Clinic" /></Field>
            <Field label="Code" required span={1}><TextInput value={f.code || ''} onChange={set('code')} placeholder="EST" /></Field>
            <Field label="Type" span={1}><Select value={f.type} onChange={set('type')} options={['Main Branch', 'Branch', 'Satellite']} /></Field>
            <Field label="City" span={1}><TextInput value={f.city || ''} onChange={set('city')} placeholder="Toronto" /></Field>
            <Field label="Province" span={1}><TextInput value={f.region || ''} onChange={set('region')} placeholder="ON" /></Field>
          </>}
          {kind === 'building' && <>
            <Field label="Building name" required span={2}><TextInput value={f.name || ''} onChange={set('name')} placeholder="South Wing" /></Field>
            <Field label="Code" required span={1}><TextInput value={f.code || ''} onChange={set('code')} placeholder="C" /></Field>
            <Field label="Description" span={2}><TextInput value={f.desc || ''} onChange={set('desc')} placeholder="Outpatient services" /></Field>
          </>}
          {kind === 'floor' && <>
            <Field label="Floor name" required span={1}><TextInput value={f.name || ''} onChange={set('name')} placeholder="Level 3" /></Field>
            <Field label="Level number" span={1}><NumberInput value={f.level ?? ''} onChange={set('level')} placeholder="3" /></Field>
            <Field label="Plan size" span={2}>
              <Segmented value={f.size} onChange={(v) => setF((s) => ({ ...s, size: v }))} options={FLOOR_SIZES.map((s) => ({ id: s.id, label: `${s.label} (${s.gw}×${s.gh})` }))} />
            </Field>
          </>}
          {kind === 'room' && <>
            <Field label="Room name" required span={2}><TextInput value={f.name || ''} onChange={set('name')} placeholder="Consult 205" /></Field>
            <Field label="Number" span={1}><TextInput value={f.number || ''} onChange={set('number')} placeholder="205" /></Field>
            <Field label="Type" span={1}><Select value={f.type || 'consultation'} onChange={set('type')} options={ROOM_TYPE_LIST.map((t) => ({ value: t, label: ROOM_TYPES[t].label }))} /></Field>
          </>}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, padding: '14px 22px', borderTop: '1px solid var(--border)' }}>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon="check" onClick={() => onCreate(kind, f)} disabled={!f.name}>Create</Button>
        </div>
      </div>
    </div>
  );
};

// ── ribbon ──────────────────────────────────────────────────────────────────────
const Crumb = ({ label, onClick, active }) => (
  <button onClick={onClick} disabled={active} style={{ background: 'transparent', border: 'none', cursor: active ? 'default' : 'pointer', padding: '2px 0',
    fontFamily: 'var(--font-ui)', fontSize: 13, fontWeight: active ? 600 : 400, color: active ? 'var(--fg)' : 'var(--fg-secondary)', whiteSpace: 'nowrap' }}>{label}</button>
);

const Ribbon = ({ tree, sel, go, openAdd, openEditor, layout, setLayout, variant, setVariant, isMobile, onNavigate }) => {
  const branch = tree.find((b) => b.id === sel.branchId);
  const building = branch && branch.buildings.find((b) => b.id === sel.buildingId);
  const floor = building && building.floors.find((f) => f.id === sel.floorId);

  const crumbs = [{ label: 'All Locations', go: {} }];
  if (branch) crumbs.push({ label: branch.name, go: { branchId: branch.id } });
  if (building) crumbs.push({ label: building.name, go: { branchId: branch.id, buildingId: building.id } });
  if (floor) crumbs.push({ label: floor.name, go: { branchId: branch.id, buildingId: building.id, floorId: floor.id } });

  // contextual actions
  const actions = floor
    ? [{ icon: 'edit-2', label: 'Edit layout', primary: true, on: () => openEditor(branch, building, floor) }]
    : building
    ? [{ icon: 'plus', label: 'Add floor', primary: true, on: () => openAdd('floor', { branchId: branch.id, buildingId: building.id }) }]
    : branch
    ? [{ icon: 'plus', label: 'Add building', primary: true, on: () => openAdd('building', { branchId: branch.id }) }]
    : [{ icon: 'plus', label: 'Add branch', primary: true, on: () => openAdd('branch', {}) }];

  const compact = variant === 'compact' || isMobile;

  // Mobile: the split (tree) layout doesn't fit a phone column, so it's not offered.
  const layoutOptions = [
    { id: 'split', label: compact ? '' : 'Split', icon: 'sidebar', title: 'Split tree' },
    { id: 'cards', label: compact ? '' : 'Cards', icon: 'grid', title: 'Cards' },
    { id: 'stack', label: compact ? '' : 'Stack', icon: 'layers', title: 'Building stack' },
  ].filter((o) => !isMobile || o.id !== 'split');

  return (
    <div style={{ position: 'sticky', top: 0, zIndex: 20, background: 'var(--bg-surface)', borderBottom: '1px solid var(--border)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: isMobile ? 8 : 14, padding: isMobile ? '8px 14px' : compact ? '8px 24px' : '11px 24px', flexWrap: 'wrap' }}>
        {/* breadcrumb */}
        <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 4 : 7, minWidth: 0, flexWrap: 'wrap', rowGap: 2 }}>
          {crumbs.map((c, i) => (
            <React.Fragment key={i}>
              {i > 0 && <Icon name="chevron-right" size={13} color="var(--fg-tertiary)" />}
              <Crumb label={c.label} active={i === crumbs.length - 1} onClick={() => go(c.go)} />
            </React.Fragment>
          ))}
        </div>
        {/* actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 6 : 10 }}>
          <ViewMenu size="sm" value={layout} onChange={setLayout} options={layoutOptions} label="View" />
          {!isMobile && <div style={{ width: 1, height: 22, background: 'var(--border)' }} />}
          {!isMobile && <Button variant="secondary" size="sm" icon="download">{compact ? '' : 'Export'}</Button>}
          {!isMobile && onNavigate && <IconBtn size={30} icon="settings" title="Location settings" onClick={() => onNavigate('settings.locations')} />}
          {actions.map((a, i) => (
            <Button key={i} variant={a.primary ? 'primary' : 'secondary'} size="sm" icon={a.icon} onClick={a.on}>{compact ? '' : a.label}</Button>
          ))}
          {!isMobile && <IconBtn size={30} icon={variant === 'compact' ? 'maximize-2' : 'minimize-2'} title="Toggle ribbon density" onClick={() => setVariant(variant === 'compact' ? 'full' : 'compact')} />}
        </div>
      </div>
    </div>
  );
};

// ── flat "all floors" view (submenu → Floors) ──────────────────────────────────
const AllFloors = ({ tree, go }) => {
  const floors = [];
  tree.forEach((br) => br.buildings.forEach((bd) => bd.floors.forEach((fl) => floors.push({ br, bd, fl }))));
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 16 }}>
      {floors.map(({ br, bd, fl }) => (
        <TileCard key={fl.id} icon="layers" title={fl.name} sub={`${br.name} · ${bd.name}`}
          stats={[{ n: fl.rooms.length, l: 'rooms' }, { n: fl.rooms.reduce((a, r) => a + r.capacity, 0), l: 'capacity' }]}
          onClick={() => go({ branchId: br.id, buildingId: bd.id, floorId: fl.id })}>
          <div style={{ marginTop: 12 }}><MiniPlan floor={fl} width={228} /></div>
        </TileCard>
      ))}
      {!floors.length && <div style={{ padding: 24, fontSize: 13, color: 'var(--fg-tertiary)' }}>No floors yet.</div>}
    </div>
  );
};

// ── flat "all rooms" view (submenu → Rooms) ─────────────────────────────────────
const AllRooms = ({ tree, go }) => {
  const rooms = [];
  tree.forEach((br) => br.buildings.forEach((bd) => bd.floors.forEach((fl) => fl.rooms.forEach((rm) => rooms.push({ br, bd, fl, rm })))));
  const [sort, onSort] = useSort();
  const sorted = sort ? applySort(rooms, sort, {
    room: (x) => x.rm.name || '',
    location: (x) => `${x.br.name} · ${x.bd.name} · ${x.fl.name}`,
    type: (x) => (ROOM_TYPES[x.rm.type] || {}).label || '',
    status: (x) => x.rm.status || '',
  }) : rooms;
  return (
    <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1.6fr 1fr 0.9fr', gap: 12, padding: '11px 18px', borderBottom: '1px solid var(--border)',
        fontSize: 10.5, fontWeight: 600, letterSpacing: '.07em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', background: 'var(--bg-subtle)' }}>
        <SortTH label="Room" sortKey="room" sort={sort} onSort={onSort} />
        <SortTH label="Location" sortKey="location" sort={sort} onSort={onSort} />
        <SortTH label="Type" sortKey="type" sort={sort} onSort={onSort} />
        <SortTH label="Status" sortKey="status" sort={sort} onSort={onSort} />
      </div>
      {sorted.map(({ br, bd, fl, rm }) => (
        <button key={rm.id} onClick={() => go({ branchId: br.id, buildingId: bd.id, floorId: fl.id })}
          style={{ display: 'grid', gridTemplateColumns: '1.4fr 1.6fr 1fr 0.9fr', gap: 12, width: '100%', textAlign: 'left',
            alignItems: 'center', padding: '11px 18px', borderBottom: '1px solid var(--border)', border: 'none', borderTop: 'none',
            borderLeft: 'none', borderRight: 'none', cursor: 'pointer', background: 'transparent', fontFamily: 'var(--font-ui)' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
            <span style={{ width: 26, height: 26, borderRadius: 6, flexShrink: 0, background: ROOM_TYPES[rm.type].fill, border: `1.5px solid ${ROOM_TYPES[rm.type].color}`,
              display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={ROOM_TYPES[rm.type].icon} size={12} color={ROOM_TYPES[rm.type].color} />
            </span>
            <span style={{ minWidth: 0 }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--fg-secondary)', marginRight: 5 }}>{rm.number}</span>
              <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--fg)' }}>{rm.name}</span>
            </span>
          </span>
          <span style={{ fontSize: 12, color: 'var(--fg-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{br.name} · {bd.name} · {fl.name}</span>
          <span style={{ fontSize: 12, color: 'var(--fg-secondary)' }}>{ROOM_TYPES[rm.type].label}</span>
          <span><RoomStatusBadge status={rm.status} /></span>
        </button>
      ))}
      {!rooms.length && <div style={{ padding: 24, fontSize: 13, color: 'var(--fg-tertiary)' }}>No rooms yet.</div>}
    </div>
  );
};

// ── flat "hours & holidays" view (submenu → Hours) ──────────────────────────────
const AllHours = ({ tree, go }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
    {tree.map((br) => {
      const overriddenBuildings = br.buildings.filter((bd) => bd.hoursOverride);
      return (
        <div key={br.id} style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 18px' }}>
            <span style={{ width: 36, height: 36, borderRadius: 'var(--radius-md)', background: 'var(--primary-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <Icon name="map-pin" size={16} color="var(--primary)" />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--fg)' }}>{br.name}</div>
              <div style={{ fontSize: 12, color: 'var(--fg-secondary)', marginTop: 2 }}>
                {(br.hours || []).filter((d) => d.on).length} days/week · {locHoursRangeLabel(br.hours)} · {(br.holidays || []).length} holiday{(br.holidays || []).length === 1 ? '' : 's'}
              </div>
            </div>
            <Button variant="secondary" size="sm" icon="clock" onClick={() => go({ branchId: br.id, tab: 'hours' })}>Manage</Button>
          </div>
          {overriddenBuildings.map((bd) => (
            <div key={bd.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 18px 11px 46px', borderTop: '1px solid var(--border)' }}>
              <Icon name="home" size={13} color="var(--fg-tertiary)" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg)' }}>{bd.name} <span style={{ color: 'var(--fg-tertiary)', fontWeight: 400 }}>· custom hours</span></div>
                <div style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>{locHoursRangeLabel(bd.hoursOverride)}</div>
              </div>
              <Button variant="secondary" size="sm" icon="clock" onClick={() => go({ branchId: br.id, buildingId: bd.id, tab: 'hours' })}>Manage</Button>
            </div>
          ))}
        </div>
      );
    })}
    {!tree.length && <div style={{ padding: 24, fontSize: 13, color: 'var(--fg-tertiary)' }}>No branches yet.</div>}
  </div>
);

// ── flat-view header (Floors / Rooms) ───────────────────────────────────────────
const FlatHeader = ({ title, count, label, action, onAction }) => (
  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
    <div>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 600, color: 'var(--fg)', margin: 0, letterSpacing: '-0.01em' }}>{title}</h1>
      <div style={{ fontSize: 12.5, color: 'var(--fg-tertiary)', marginTop: 2 }}>{count} {label}</div>
    </div>
    {action && <Button variant="secondary" size="sm" icon="download">Export</Button>}
  </div>
);

// ── screen ────────────────────────────────────────────────────────────────────
const LocationsScreen = ({ route = 'overview', onNavigate }) => {
  const isMobile = useIsMobile();
  const [tree, setTree] = React.useState(() => locStore.load());
  const [staffData, setStaffData] = React.useState(() => (window.stfStore ? window.stfStore.load() : { staff: [] }));
  const [sel, setSel] = React.useState({});
  const [view, setView] = React.useState('browse');
  const [editorCtx, setEditorCtx] = React.useState(null);
  const [layout, setLayout] = React.useState(() => localStorage.getItem('vitalhis_loc_layout') || 'split');
  const [variant, setVariant] = React.useState('full');
  const [add, setAdd] = React.useState(null); // {kind, parent}

  React.useEffect(() => { locStore.save(tree); }, [tree]);
  React.useEffect(() => { localStorage.setItem('vitalhis_loc_layout', layout); }, [layout]);

  // When the submenu route changes, reset the browse selection — the layout itself
  // (split / cards / stack) is a view toggle owned by the Ribbon, not the route.
  React.useEffect(() => { setSel({}); setView('browse'); }, [route]);

  const go = (s) => { setSel(s); setView('browse'); };
  const openEditor = (branch, building, floor) => { setEditorCtx({ branchId: branch.id, buildingId: building.id, floorId: floor.id }); setSel({ branchId: branch.id, buildingId: building.id, floorId: floor.id }); setView('editor'); };

  const commitRooms = React.useCallback((branchId, buildingId, floorId, rooms) => {
    setTree((t) => t.map((br) => br.id !== branchId ? br : { ...br, buildings: br.buildings.map((bd) => bd.id !== buildingId ? bd : { ...bd, floors: bd.floors.map((fl) => fl.id !== floorId ? fl : { ...fl, rooms }) }) }));
  }, []);

  // ── operating hours & holidays mutations ──
  const hoursActions = React.useMemo(() => ({
    setBranchHours: (branchId, hours) => {
      setTree((t) => t.map((br) => br.id !== branchId ? br : { ...br, hours }));
      const br = tree.find((b) => b.id === branchId);
      if (window.logAudit && br) window.logAudit({ action: 'changed', resourceType: 'Locations', resource: br.name, page: `Locations › ${br.name} › Hours & Holidays`, summary: `Updated operating hours for ${br.name}` });
    },
    addHoliday: (branchId, hol) => {
      setTree((t) => t.map((br) => br.id !== branchId ? br : { ...br, holidays: [...(br.holidays || []), { id: uid('hol'), name: hol.name, date: hol.date, recurring: hol.recurring }] }));
      const br = tree.find((b) => b.id === branchId);
      if (window.logAudit && br) window.logAudit({ action: 'created', resourceType: 'Locations', resource: br.name, page: `Locations › ${br.name} › Hours & Holidays`, summary: `Added holiday "${hol.name}" for ${br.name}` });
    },
    removeHoliday: (branchId, holId) => {
      const br = tree.find((b) => b.id === branchId);
      const hol = br && (br.holidays || []).find((h) => h.id === holId);
      setTree((t) => t.map((br2) => br2.id !== branchId ? br2 : { ...br2, holidays: (br2.holidays || []).filter((h) => h.id !== holId) }));
      if (window.logAudit && br) window.logAudit({ action: 'deleted', resourceType: 'Locations', resource: br.name, page: `Locations › ${br.name} › Hours & Holidays`, summary: `Removed holiday "${hol ? hol.name : ''}" from ${br.name}` });
    },
    setBuildingOverride: (branchId, buildingId, on) => setTree((t) => t.map((br) => br.id !== branchId ? br : { ...br, buildings: br.buildings.map((bd) => bd.id !== buildingId ? bd : { ...bd, hoursOverride: on ? deepClone(bd.hoursOverride || br.hours || DEFAULT_HOURS) : null }) })),
    setBuildingHours: (branchId, buildingId, hours) => setTree((t) => t.map((br) => br.id !== branchId ? br : { ...br, buildings: br.buildings.map((bd) => bd.id !== buildingId ? bd : { ...bd, hoursOverride: hours }) })),
  }), [tree]);

  const openAdd = (kind, parent) => setAdd({ kind, parent });
  const onCreate = (kind, f) => {
    setTree((t) => {
      const nt = deepClone(t);
      if (kind === 'branch') {
        nt.push({ id: uid('br'), name: f.name, code: (f.code || f.name.slice(0, 3)).toUpperCase(), type: f.type || 'Branch', status: 'active',
          city: f.city || '', region: f.region || '', street: '', postal: '', country: 'Canada', phone: '', email: '', manager: '', timezone: 'America/Toronto',
          hours: deepClone(DEFAULT_HOURS), holidays: [], buildings: [] });
      } else if (kind === 'building') {
        const br = nt.find((b) => b.id === add.parent.branchId);
        br.buildings.push({ id: uid('bd'), name: f.name, code: (f.code || 'X').toUpperCase(), desc: f.desc || '', hoursOverride: null, floors: [] });
      } else if (kind === 'floor') {
        const br = nt.find((b) => b.id === add.parent.branchId);
        const bd = br.buildings.find((x) => x.id === add.parent.buildingId);
        const sz = FLOOR_SIZES.find((s) => s.id === (f.size || 'lg'));
        bd.floors.push({ id: uid('fl'), name: f.name, level: f.level != null && f.level !== '' ? +f.level : bd.floors.length, gw: sz.gw, gh: sz.gh, rooms: [] });
      }
      return nt;
    });
    setAdd(null);
    if (window.logAudit) {
      const label = kind === 'branch' ? 'branch' : kind === 'building' ? 'building' : 'floor';
      window.logAudit({ action: 'created', resourceType: 'Locations', resource: f.name, page: 'Locations › All locations', summary: `Added ${label} "${f.name}"` });
    }
  };

  // resolve editor floor
  const eBranch = editorCtx && tree.find((b) => b.id === editorCtx.branchId);
  const eBuilding = eBranch && eBranch.buildings.find((b) => b.id === editorCtx.buildingId);
  const eFloor = eBuilding && eBuilding.floors.find((f) => f.id === editorCtx.floorId);

  if (view === 'editor' && eFloor) {
    return (
      <div style={{ height: '100%' }}>
        <style>{`@keyframes locFade{from{opacity:0}to{opacity:1}}@keyframes locPop{from{transform:scale(.97);opacity:.5}to{transform:scale(1);opacity:1}}`}</style>
        <LocationFloorEditor key={eFloor.id} floor={eFloor} initialRooms={eFloor.rooms}
          crumbs={`${eBranch.name} · ${eBuilding.name}`}
          onCommit={(rooms) => commitRooms(eBranch.id, eBuilding.id, eFloor.id, rooms)}
          onClose={() => setView('browse')} />
      </div>
    );
  }

  const noSelection = !sel.branchId && !sel.buildingId && !sel.floorId;

  // The split (tree) layout can't fit the phone column — fall back to cards.
  const effLayout = isMobile && layout === 'split' ? 'cards' : layout;
  const contentPad = isMobile ? '14px 14px 32px' : '22px 24px 40px';

  // Flat submenu views (Floors / Rooms / Hours) — shown until the user drills into a specific item.
  if (view === 'browse' && noSelection && (route === 'floors' || route === 'rooms' || route === 'hours')) {
    return (
      <div style={{ height: '100%', overflowY: 'auto' }}>
        <style>{`@keyframes locFade{from{opacity:0}to{opacity:1}}@keyframes locPop{from{transform:scale(.97);opacity:.5}to{transform:scale(1);opacity:1}}`}</style>
        <div style={{ padding: contentPad }}>
          {route === 'floors'
            ? <><FlatHeader title="Floors" count={tree.reduce((a, br) => a + branchFloors(br), 0)} label="floors across all branches" action onAction={() => {}} /><AllFloors tree={tree} go={go} /></>
            : route === 'rooms'
            ? <><FlatHeader title="Rooms" count={tree.reduce((a, br) => a + branchRooms(br), 0)} label="rooms across all branches" action onAction={() => {}} /><AllRooms tree={tree} go={go} /></>
            : <><FlatHeader title="Hours & Holidays" count={tree.length} label="branches" /><AllHours tree={tree} go={go} /></>}
        </div>
      </div>
    );
  }

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <style>{`@keyframes locFade{from{opacity:0}to{opacity:1}}@keyframes locPop{from{transform:scale(.97);opacity:.5}to{transform:scale(1);opacity:1}}`}</style>
      <Ribbon {...{ tree, sel, go, openAdd, openEditor, setLayout, variant, setVariant, isMobile, onNavigate }} layout={effLayout} />
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        {effLayout === 'split' && <Tree tree={tree} sel={sel} go={go} />}
        <div style={{ flex: 1, overflowY: 'auto', padding: contentPad, minWidth: 0 }}>
          <FocusContent {...{ tree, sel, go, openEditor, openAdd, isMobile, hoursActions }} layout={effLayout} staff={staffData.staff} />
        </div>
      </div>
      <AddModal kind={add && add.kind} onClose={() => setAdd(null)} onCreate={onCreate} isMobile={isMobile} />
    </div>
  );
};

Object.assign(window, { LocationsScreen });
