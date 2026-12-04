// pages/Staff.jsx — Staff section: Directory · Profile · Roles & access · Schedules · Time off
// Globals in: stfStore + kit components/constants (StaffKit.jsx) · APPT_C, TODAY_IDX, SERVICES (data.jsx)
//   PageHeader, Button, Tabs, Badge, Avatar, Icon, StatCard, useHover (shared.jsx) · Segmented, IconBtn (LocationKit.jsx)
// Exports to window: StaffScreen

const STF_DAY_LABEL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const stfSvcName = (id) => ((window.SERVICES || []).find(s => s.id === id) || {}).name || id;

// ── Directory: staff card ─────────────────────────────────────────────────────
const StaffCard = ({ m, roles, todayCount, orgSettings, onOpen, onEdit, onDelete }) => {
  const [hov, hoverProps] = useHover();
  const st = STAFF_STATUS[m.status] || STAFF_STATUS.available;
  return (
    <div {...hoverProps} onClick={onOpen} style={{ background:'var(--bg-surface)', border:'1px solid var(--border)',
      borderRadius:'var(--radius-xl)', padding:'20px 20px 16px', cursor:'pointer', minWidth:0,
      boxShadow: hov ? 'var(--shadow-md)' : 'var(--shadow-sm)',
      transform: hov ? 'translateY(-2px)' : 'translateY(0)',
      transition:'box-shadow 160ms ease, transform 160ms ease' }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:13 }}>
        <Avatar name={m.name} size={52} />
        <div style={{ display:'flex', alignItems:'center', gap:6, flexWrap:'wrap', justifyContent:'flex-end', minWidth:0, maxWidth:'calc(100% - 62px)' }}>
          {hov && (
            <span style={{ display:'flex', gap:4 }} onClick={(e) => e.stopPropagation()}>
              <IconBtn icon="edit-2" size={26} title="Edit" onClick={onEdit} />
              <IconBtn icon="trash-2" size={26} title="Delete" danger onClick={onDelete} />
            </span>
          )}
          {orgSettings?.staffLocationAccess && m.locationAccess && m.locationAccess.mode === 'custom' && <Badge status="draft" label="Custom access" />}
          <Badge status={st.badge} label={st.label} />
        </div>
      </div>
      <div style={{ fontSize:15, fontWeight:600, color:'var(--fg)', marginBottom:2 }}>{m.name}</div>
      <div style={{ fontSize:12.5, color:'var(--fg-secondary)', marginBottom:8 }}>{m.title}</div>
      <div style={{ display:'flex', alignItems:'center', gap:6, fontSize:11.5, color:'var(--fg-tertiary)', marginBottom:14, minWidth:0 }}>
        {m.displayNo && <><span style={{ fontFamily:'var(--font-mono, monospace)', flexShrink:0 }}>{m.displayNo}</span><span>·</span></>}
        <Icon name="map-pin" size={11} />
        <span style={{ whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{m.location}</span>
        <span>·</span>
        <span style={{ whiteSpace:'nowrap' }}>{m.employment}</span>
      </div>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', paddingTop:13, borderTop:'1px solid var(--border)' }}>
        <div style={{ fontSize:12, color:'var(--fg-secondary)' }}>
          <span style={{ fontWeight:700, color:'var(--fg)', fontSize:20, letterSpacing:'-0.02em' }}>{todayCount}</span>
          <span style={{ marginLeft:4 }}>today</span>
        </div>
        <span style={{ display:'flex', alignItems:'center', gap:5, fontSize:12, color:'var(--fg-tertiary)', minWidth:0 }}>
          <Icon name="shield" size={11} style={{ flexShrink:0 }} />
          <span style={{ whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{roles.length ? roles.map(r => r.name).join(', ') : '—'}</span>
        </span>
      </div>
    </div>
  );
};

// ── Directory view ────────────────────────────────────────────────────────────
const DirectoryView = ({ data, rolesOf, todayOf, pendingCount, orgSettings, onOpen, onAdd, onEdit, onDelete, onNavigate }) => {
  const cfg = useTerms();
  const [tab, setTab] = React.useState('all');
  const [q, setQ] = React.useState('');
  const [layout, setLayout] = React.useState('grid');
  const staff = data.staff;
  const isPract = (m) => (m.roleIds || []).includes('rl-pract');
  const tabs = [
    { id:'all', label:'All', count: staff.length },
    { id:'pract', label: term('provider', 'plural', cfg), count: staff.filter(isPract).length },
    { id:'support', label:'Support', count: staff.filter(m => !isPract(m)).length },
  ];
  const filtered = staff.filter(m =>
    (tab === 'all' || (tab === 'pract' ? isPract(m) : !isPract(m))) &&
    (m.name + ' ' + m.title + ' ' + m.email + ' ' + (m.displayNo || '')).toLowerCase().includes(q.toLowerCase())
  );
  const available = staff.filter(m => m.status === 'available').length;
  const apptsToday = staff.reduce((a, m) => a + todayOf(m), 0);
  const cols = '230px 120px 1fr 190px 130px 70px 110px 76px';
  const [sort, onSort] = useSort();
  const sorted = sort ? applySort(filtered, sort, {
    name: (m) => m.name || '',
    staffNo: (m) => m.displayNo || '',
    contact: (m) => m.email || '',
    location: (m) => m.location || '',
    role: (m) => rolesOf(m).map(r => r.name).join(', '),
    today: (m) => todayOf(m),
    status: (m) => m.status || '',
  }) : filtered;

  return (
    <div style={{ padding:'28px 28px 40px' }}>
      <PageHeader title="Staff" subtitle={`${staff.length} team members · ${available} available today`} settingsCat="team" onNavigate={onNavigate}>
        <Button variant="secondary" icon="download" size="sm">Export</Button>
        <Button variant="primary" icon="plus" size="sm" onClick={onAdd}>Add Staff</Button>
      </PageHeader>

      <div style={{ display:'flex', gap:14, marginBottom:22 }}>
        <StatCard icon="users"        value={staff.length} label="Team members" />
        <StatCard icon="check-circle" value={available}    label="Available today" />
        <StatCard icon="clock"        value={apptsToday}   label="Appointments today" />
        <StatCard icon="sun"          value={pendingCount} label="Pending time off" />
      </div>

      <div style={{ display:'flex', gap:10, marginBottom:16, alignItems:'center', flexWrap:'wrap' }}>
        <Tabs items={tabs} active={tab} onChange={setTab} />
        <div style={{ flex:1 }}></div>
        <div style={{ display:'flex', alignItems:'center', gap:7, background:'var(--bg-surface)', border:'1px solid var(--input)', borderRadius:'var(--radius-md)', padding:'7px 11px', width:240 }}>
          <Icon name="search" size={14} color="var(--fg-tertiary)" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search staff…"
            style={{ border:'none', outline:'none', fontFamily:'var(--font-ui)', fontSize:13, color:'var(--fg)', background:'transparent', flex:1 }} />
        </div>
        <Segmented value={layout} onChange={setLayout} options={[{ id:'grid', label:'Cards', icon:'grid' }, { id:'list', label:'List', icon:'list' }]} />
      </div>

      {filtered.length === 0 && (
        <div style={{ padding:'56px 16px', textAlign:'center', color:'var(--fg-tertiary)', fontSize:13,
          background:'var(--bg-surface)', border:'1px dashed var(--border)', borderRadius:'var(--radius-xl)' }}>
          No staff match your search.
        </div>
      )}

      {layout === 'grid' && filtered.length > 0 && (
        <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(238px, 1fr))', gap:14 }}>
          {filtered.map(m => (
            <StaffCard key={m.id} m={m} roles={rolesOf(m)} todayCount={todayOf(m)} orgSettings={orgSettings}
              onOpen={() => onOpen(m)} onEdit={() => onEdit(m)} onDelete={() => onDelete(m)} />
          ))}
        </div>
      )}

      {layout === 'list' && filtered.length > 0 && (
        <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
          <div style={{ display:'grid', gridTemplateColumns:cols, gap:'0 12px', padding:'0 16px', height:38, alignItems:'center', borderBottom:'1px solid var(--border)' }}>
            <SortTH label="Name" sortKey="name" sort={sort} onSort={onSort} />
            <SortTH label="Staff No." sortKey="staffNo" sort={sort} onSort={onSort} />
            <SortTH label="Contact" sortKey="contact" sort={sort} onSort={onSort} />
            <SortTH label="Location" sortKey="location" sort={sort} onSort={onSort} />
            <SortTH label="Role" sortKey="role" sort={sort} onSort={onSort} />
            <SortTH label="Today" sortKey="today" sort={sort} onSort={onSort} />
            <SortTH label="Status" sortKey="status" sort={sort} onSort={onSort} />
            <div></div>
          </div>
          {sorted.map((m, i) => {
            const st = STAFF_STATUS[m.status] || STAFF_STATUS.available;
            const roles = rolesOf(m);
            return (
              <div key={m.id} onClick={() => onOpen(m)} style={{ display:'grid', gridTemplateColumns:cols, gap:'0 12px', padding:'0 16px',
                minHeight:56, alignItems:'center', cursor:'pointer',
                borderBottom: i < filtered.length - 1 ? '1px solid var(--border)' : 'none' }}>
                <div style={{ display:'flex', alignItems:'center', gap:10, minWidth:0 }}>
                  <Avatar name={m.name} size={32} />
                  <div style={{ minWidth:0 }}>
                    <div style={{ fontSize:13.5, fontWeight:500, color:'var(--fg)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{m.name}</div>
                    <div style={{ fontSize:11.5, color:'var(--fg-tertiary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{m.title}</div>
                  </div>
                </div>
                <div style={{ fontSize:12, color:'var(--fg-secondary)', fontFamily:'var(--font-mono, monospace)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{m.displayNo || '—'}</div>
                <div style={{ minWidth:0 }}>
                  <div style={{ fontSize:12.5, color:'var(--fg-secondary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{m.email}</div>
                  <div style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>{m.phone}</div>
                </div>
                <div style={{ fontSize:12.5, color:'var(--fg-secondary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{m.location}</div>
                <div style={{ fontSize:12.5, color:'var(--fg-secondary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{roles.length ? roles.map(r => r.name).join(', ') : '—'}</div>
                <div style={{ fontSize:13, fontWeight:600, color:'var(--fg)' }}>{todayOf(m)}</div>
                <div><Badge status={st.badge} label={st.label} /></div>
                <span onClick={(e) => e.stopPropagation()}>
                  <StfRowActions onEdit={() => onEdit(m)} onDelete={() => onDelete(m)} />
                </span>
              </div>
            );
          })}
        </div>
      )}
      <div style={{ marginTop:14, fontSize:12, color:'var(--fg-tertiary)' }}>{filtered.length} of {staff.length} team members</div>
    </div>
  );
};

// ── Profile view ──────────────────────────────────────────────────────────────
const ProfileCardShell = ({ title, icon, children, action }) => (
  <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'13px 18px', borderBottom:'1px solid var(--border)' }}>
      <div style={{ display:'flex', alignItems:'center', gap:8, fontSize:13, fontWeight:600, color:'var(--fg)' }}>
        <Icon name={icon} size={14} color="var(--fg-tertiary)" />
        {title}
      </div>
      {action}
    </div>
    <div style={{ padding:'14px 18px 16px' }}>{children}</div>
  </div>
);

// Same shell, but the header is a toggle: the body collapses/expands with a
// smooth height transition (grid-template-rows 0fr → 1fr, so no JS measuring
// of content height is needed) and the chevron rotates in step. Used for the
// advanced/custom-permissions section, which stays collapsed by default now
// that role assignment (see "Access role" card) covers the common case.
const AccordionCardShell = ({ title, icon, summary, defaultOpen = false, children }) => {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
      <button onClick={() => setOpen(o => !o)} aria-expanded={open}
        style={{ all:'unset', boxSizing:'border-box', display:'flex', alignItems:'center', justifyContent:'space-between', gap:12,
          width:'100%', padding:'13px 18px', cursor:'pointer', fontFamily:'var(--font-ui)',
          borderBottom: open ? '1px solid var(--border)' : '1px solid transparent', transition:'border-color 200ms ease' }}>
        <div style={{ display:'flex', alignItems:'center', gap:8, fontSize:13, fontWeight:600, color:'var(--fg)' }}>
          <Icon name={icon} size={14} color="var(--fg-tertiary)" />
          {title}
        </div>
        <div style={{ display:'flex', alignItems:'center', gap:10 }}>
          {summary}
          <Icon name="chevron-down" size={15} color="var(--fg-tertiary)"
            style={{ transform:`rotate(${open ? 180 : 0}deg)`, transition:'transform 200ms ease' }} />
        </div>
      </button>
      <div style={{ display:'grid', gridTemplateRows: open ? '1fr' : '0fr', transition:'grid-template-rows 240ms ease' }}>
        <div style={{ overflow:'hidden' }}>
          <div style={{ padding:'14px 18px 16px' }}>{children}</div>
        </div>
      </div>
    </div>
  );
};

// Timeline strip — one 06:00–21:00 track per day with a positioned bar for
// the shift. Click the bar to edit it, click empty track to add one.
const STF_TL_START = 6 * 60, STF_TL_END = 21 * 60, STF_TL_SPAN = STF_TL_END - STF_TL_START;
const STF_TL_MARKS = [6, 9, 12, 15, 18, 21];
const ScheduleTimeline = ({ avail, onEditShift }) => (
  <div>
    <div style={{ display:'flex', paddingLeft:92, marginBottom:6 }}>
      {STF_TL_MARKS.map((h, i) => (
        <span key={h} style={{ flex: i === STF_TL_MARKS.length - 1 ? '0 0 auto' : 1,
          fontSize:10.5, color:'var(--fg-tertiary)', fontVariantNumeric:'tabular-nums' }}>
          {String(h).padStart(2, '0')}:00
        </span>
      ))}
    </div>
    <div style={{ display:'flex', flexDirection:'column' }}>
      {avail.map((d, i) => {
        const leftPct = d.on ? Math.max(0, (toMin(d.start) - STF_TL_START) / STF_TL_SPAN * 100) : 0;
        const widthPct = d.on ? Math.max(2, (toMin(d.end) - toMin(d.start)) / STF_TL_SPAN * 100) : 0;
        return (
          <div key={i} style={{ display:'flex', alignItems:'center', gap:12, padding:'6px 0' }}>
            <span style={{ fontSize:12.5, color:'var(--fg-secondary)', width:80, flexShrink:0 }}>{STF_DAY_LABEL[i].slice(0, 3)}</span>
            <button onClick={() => onEditShift(i)} title="Edit shift" style={{
              position:'relative', flex:1, height:28, borderRadius:'var(--radius-sm)', cursor:'pointer', padding:0,
              border:'1px solid transparent', font:'inherit', textAlign:'left',
              background:'repeating-linear-gradient(90deg, var(--muted) 0, var(--muted) calc(100%/15 - 1px), var(--border) calc(100%/15 - 1px), var(--border) calc(100%/15))' }}
              onMouseEnter={(e) => { e.currentTarget.style.borderColor = 'var(--primary)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'transparent'; }}>
              {d.on ? (
                <span style={{ position:'absolute', top:2, bottom:2, left:leftPct + '%', width:widthPct + '%',
                  background:'var(--primary)', borderRadius:'var(--radius-sm)', display:'flex', alignItems:'center', justifyContent:'center',
                  minWidth:34, boxShadow:'var(--shadow-xs)' }}>
                  <span style={{ fontSize:10.5, fontWeight:600, color:'var(--primary-fg)', whiteSpace:'nowrap', padding:'0 6px', fontVariantNumeric:'tabular-nums' }}>
                    {d.start}–{d.end}
                  </span>
                </span>
              ) : (
                <span style={{ position:'absolute', inset:0, display:'flex', alignItems:'center', justifyContent:'center', fontSize:11, color:'var(--fg-tertiary)' }}>
                  Off · click to add
                </span>
              )}
            </button>
          </div>
        );
      })}
    </div>
  </div>
);

const ProfileFact = ({ icon, label, value }) => (
  <div style={{ display:'flex', alignItems:'center', gap:9, minWidth:0 }}>
    <Icon name={icon} size={13} color="var(--fg-tertiary)" />
    <div style={{ minWidth:0 }}>
      <div style={{ fontSize:10.5, fontWeight:600, textTransform:'uppercase', letterSpacing:'.06em', color:'var(--fg-tertiary)' }}>{label}</div>
      <div style={{ fontSize:12.5, color:'var(--fg)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{value || '—'}</div>
    </div>
  </div>
);

// ── Location fact in the profile header — shows every assigned branch as a
// chip (with a PRIMARY tag) instead of a single location string. Assignment
// itself happens via the Edit-staff drawer's "Primary location" + "Also works
// at" fields; each assigned location drives its own weekly card on Schedule.
const ProfileLocationsFact = ({ m }) => {
  const locs = m.locations && m.locations.length ? m.locations : [m.location].filter(Boolean);
  return (
    <div style={{ display:'flex', alignItems:'flex-start', gap:9, minWidth:0 }}>
      <Icon name="map-pin" size={13} color="var(--fg-tertiary)" style={{ marginTop:2 }} />
      <div style={{ minWidth:0 }}>
        <div style={{ fontSize:10.5, fontWeight:600, textTransform:'uppercase', letterSpacing:'.06em', color:'var(--fg-tertiary)' }}>{locs.length > 1 ? 'Locations' : 'Location'}</div>
        {locs.length === 0 ? (
          <div style={{ fontSize:12.5, color:'var(--fg)' }}>—</div>
        ) : (
          <div style={{ display:'flex', flexWrap:'wrap', gap:5, marginTop:2 }}>
            {locs.map(name => (
              <span key={name} style={{ display:'inline-flex', alignItems:'center', gap:5, fontSize:12, color:'var(--fg)' }}>
                {name}
                {name === m.location && locs.length > 1 && <span style={{ fontSize:9, fontWeight:700, letterSpacing:'.05em', padding:'1px 5px', borderRadius:9999, background:'var(--primary-subtle)', color:'var(--primary)' }}>PRIMARY</span>}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// ── Location access tab (per-staff Branch/Floor/Room grants) ─────────────────
const AccessCheckbox = ({ state, onClick }) => (
  <button onClick={onClick} style={{ width:18, height:18, borderRadius:5, flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center',
    cursor:'pointer', padding:0, border:`1.5px solid ${state === 'none' ? 'var(--input)' : 'var(--primary)'}`,
    background: state === 'full' ? 'var(--primary)' : state === 'partial' ? 'var(--primary-subtle)' : 'var(--bg-surface)' }}>
    {state === 'full' && <Icon name="check" size={12} color="var(--primary-fg)" strokeWidth={3} />}
    {state === 'partial' && <span style={{ width:8, height:2, borderRadius:1, background:'var(--primary)' }} />}
  </button>
);

const AccessRow = ({ depth, icon, label, meta, state, onToggle, chevOpen, onChev, hasChev }) => (
  <div style={{ display:'flex', alignItems:'center', gap:9, padding:'7px 8px', paddingLeft:8 + depth * 22, borderRadius:'var(--radius-sm)' }}>
    {hasChev
      ? <button onClick={onChev} style={{ width:16, height:16, display:'flex', alignItems:'center', justifyContent:'center', background:'none', border:'none', cursor:'pointer', padding:0, flexShrink:0 }}>
          <Icon name={chevOpen ? 'chevron-down' : 'chevron-right'} size={13} color="var(--fg-tertiary)" />
        </button>
      : <span style={{ width:16, flexShrink:0 }} />}
    <AccessCheckbox state={state} onClick={onToggle} />
    <Icon name={icon} size={13} color="var(--fg-tertiary)" />
    <span style={{ flex:1, fontSize:12.5, color:'var(--fg)', minWidth:0, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{label}</span>
    {meta != null && <span style={{ fontSize:11, color:'var(--fg-tertiary)', flexShrink:0 }}>{meta}</span>}
  </div>
);

const LocationAccessTree = ({ tree, grants, onChange }) => {
  const [openBranches, setOpenBranches] = React.useState(() => new Set(tree.map(b => b.id)));
  const [openFloors, setOpenFloors] = React.useState(() => new Set());
  const toggleOpenBranch = (id) => setOpenBranches(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleOpenFloor = (id) => setOpenFloors(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:2 }}>
      {tree.map(br => {
        const bState = locAccessBranchState(grants, tree, br.id);
        const floors = br.buildings.flatMap(bd => bd.floors.map(fl => ({ bd, fl })));
        const multiBuilding = br.buildings.length > 1;
        return (
          <div key={br.id}>
            <AccessRow depth={0} icon="map-pin" label={br.name} meta={`${floors.length} floor${floors.length !== 1 ? 's' : ''}`}
              state={bState} hasChev chevOpen={openBranches.has(br.id)} onChev={() => toggleOpenBranch(br.id)}
              onToggle={() => onChange(locToggleBranch(grants, tree, br.id, bState !== 'full'))} />
            {openBranches.has(br.id) && floors.map(({ bd, fl }) => {
              const fState = locAccessFloorState(grants, tree, br.id, fl.id);
              const label = multiBuilding ? `${bd.name} · ${fl.name}` : fl.name;
              return (
                <div key={fl.id}>
                  <AccessRow depth={1} icon="layers" label={label} meta={`${fl.rooms.length} room${fl.rooms.length !== 1 ? 's' : ''}`}
                    state={fState} hasChev={fl.rooms.length > 0} chevOpen={openFloors.has(fl.id)} onChev={() => toggleOpenFloor(fl.id)}
                    onToggle={() => onChange(locToggleFloor(grants, tree, br.id, fl.id, fState !== 'full'))} />
                  {openFloors.has(fl.id) && fl.rooms.map(r => {
                    const rState = locAccessRoomState(grants, tree, br.id, fl.id, r.id);
                    return (
                      <AccessRow key={r.id} depth={2} icon={(ROOM_TYPES[r.type] || {}).icon || 'grid'}
                        label={`${r.number} · ${r.name}`} state={rState}
                        onToggle={() => onChange(locToggleRoom(grants, tree, br.id, fl.id, r.id, rState !== 'full'))} />
                    );
                  })}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
};

const ProfileLocationsView = ({ m, onChange }) => {
  const tree = React.useMemo(() => (window.locStore ? window.locStore.load() : []), []);
  const grants = m.locationAccess || { mode:'all', branches:[], floors:[], rooms:[] };
  const summary = locAccessSummary(grants, tree);
  const setMode = (mode) => {
    if (mode === 'custom' && grants.mode === 'all') {
      // Seed with everything granted so switching modes never silently revokes access —
      // the admin then unchecks what they want to remove.
      onChange({ mode:'custom', branches: tree.map(b => b.id), floors:[], rooms:[] });
    } else {
      onChange({ ...grants, mode });
    }
  };
  return (
    <ProfileCardShell title="Location access" icon="map-pin"
      action={<Segmented value={grants.mode} onChange={setMode} options={[{ id:'all', label:'All locations' }, { id:'custom', label:'Custom' }]} />}>
      {grants.mode === 'all' ? (
        <div style={{ display:'flex', alignItems:'center', gap:10, padding:'12px 14px', background:'var(--muted)', borderRadius:'var(--radius-md)' }}>
          <Icon name="globe" size={16} color="var(--fg-tertiary)" />
          <span style={{ fontSize:12.5, color:'var(--fg-secondary)' }}>{m.name.split(' ')[0]} can book and view every location, floor and room across the practice.</span>
        </div>
      ) : (
        <>
          <div style={{ display:'flex', gap:16, marginBottom:14, fontSize:12, color:'var(--fg-tertiary)' }}>
            <span><strong style={{ color:'var(--fg)' }}>{summary.branches}</strong> of {summary.tb} locations</span>
            <span><strong style={{ color:'var(--fg)' }}>{summary.floors}</strong> of {summary.tf} floors</span>
            <span><strong style={{ color:'var(--fg)' }}>{summary.rooms}</strong> of {summary.tr} rooms</span>
          </div>
          <LocationAccessTree tree={tree} grants={grants} onChange={onChange} />
        </>
      )}
    </ProfileCardShell>
  );
};

// ── Access & security tab (per-staff CRUD on top of role defaults) ────────────
const SecurityRow = ({ icon, label, value, tone, action }) => (
  <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:12, padding:'10px 2px' }}>
    <div style={{ display:'flex', alignItems:'center', gap:10, minWidth:0 }}>
      <span style={{ width:30, height:30, borderRadius:'var(--radius-md)', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center',
        background: tone === 'error' ? 'var(--status-error-subtle)' : 'var(--muted)' }}>
        <Icon name={icon} size={14} color={tone === 'error' ? 'var(--status-error)' : 'var(--fg-tertiary)'} />
      </span>
      <div style={{ minWidth:0 }}>
        <div style={{ fontSize:13, fontWeight:500, color:'var(--fg)' }}>{label}</div>
        <div style={{ fontSize:12, color: tone === 'error' ? 'var(--status-error)' : 'var(--fg-tertiary)' }}>{value}</div>
      </div>
    </div>
    {action}
  </div>
);

const ProfileAccessView = ({ m, memberRoles, allRoles, onSetRoles, onSetOverride, onManageRoles }) => {
  const acc = m.access || { mfaEnabled:false, suspended:false, passwordChanged:'—', sessions:[], auditLog:[], overrides:{} };
  const roleDefaults = combinedRoleDefaults(memberRoles);
  const overrideCount = Object.keys(acc.overrides || {}).length;
  const roleNames = memberRoles.map(r => r.name).join(', ');
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
      <ProfileCardShell title="Access role" icon="shield"
        action={onManageRoles ? <Button variant="ghost" size="sm" icon="arrow-up-right" onClick={onManageRoles}>Manage roles</Button> : null}>
        <div style={{ display:'flex', alignItems:'flex-start', gap:18, flexWrap:'wrap' }}>
          <div style={{ minWidth:260 }}>
            <div style={{ fontSize:11, fontWeight:600, letterSpacing:'.04em', textTransform:'uppercase', color:'var(--fg-tertiary)', marginBottom:6 }}>Roles</div>
            <RoleCombo roles={allRoles || []} value={memberRoles.map(mr => mr.id)}
              onChange={(ids) => onSetRoles(ids)} />
            {(allRoles || []).length === 0 && <span style={{ fontSize:12.5, color:'var(--fg-tertiary)' }}>No roles defined yet.</span>}
            <div style={{ marginTop:7, fontSize:11.5, color:'var(--fg-tertiary)' }}>Select one or more — permissions combine, most permissive wins per module.</div>
          </div>
          <div style={{ flex:'1 1 240px', minWidth:220, fontSize:12.5, color:'var(--fg-tertiary)', paddingTop:24 }}>
            {memberRoles.length > 0
              ? (memberRoles.length === 1
                  ? (memberRoles[0].desc || `Grants this person the ${memberRoles[0].name} permission set below.`)
                  : `Grants this person the combined permissions of ${roleNames} shown below.`)
              : 'No role assigned — choose one or more to grant a default permission set instantly.'}
          </div>
        </div>
      </ProfileCardShell>

      <AccordionCardShell title="Advanced permissions" icon="sliders"
        summary={<span style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>
          {overrideCount > 0 ? `${overrideCount} custom · ` : ''}Inherits from <strong style={{ color:'var(--fg-secondary)' }}>{memberRoles.length ? roleNames : 'no role'}</strong>
        </span>}>
        <div style={{ fontSize:12, color:'var(--fg-tertiary)', marginBottom:10 }}>
          Fine-tune access for this person only, resource by resource. Most people only need the role above — use this for one-off exceptions.
        </div>
        <div style={{ display:'flex', flexDirection:'column' }}>
          {PERM_RESOURCES.map((res, i) => {
            const roleLvl = roleDefaults[res.id] || 'none';
            const override = acc.overrides[res.id];
            const effective = override || roleLvl;
            return (
              <div key={res.id} style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:12, flexWrap:'wrap',
                padding:'10px 2px', borderBottom: i < PERM_RESOURCES.length - 1 ? '1px solid var(--border)' : 'none' }}>
                <div style={{ display:'flex', alignItems:'center', gap:9, minWidth:0 }}>
                  <Icon name={res.icon} size={14} color="var(--fg-tertiary)" />
                  <span style={{ fontSize:13, color:'var(--fg)' }}>{res.label}</span>
                  {override
                    ? <span style={{ fontSize:10, fontWeight:700, letterSpacing:'.04em', padding:'2px 7px', borderRadius:9999, background:'var(--primary-subtle)', color:'var(--primary)' }}>CUSTOM</span>
                    : <span style={{ fontSize:10, fontWeight:600, letterSpacing:'.04em', padding:'2px 7px', borderRadius:9999, background:'var(--muted)', color:'var(--fg-tertiary)' }}>ROLE DEFAULT</span>}
                </div>
                <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                  <Segmented value={effective} onChange={(v) => onSetOverride(res.id, v, roleLvl)}
                    options={PERM_LEVELS.map(l => ({ id:l.id, label:l.label }))} />
                  {override && <IconBtn icon="rotate-ccw" size={28} title="Reset to role default" onClick={() => onSetOverride(res.id, roleLvl, roleLvl)} />}
                </div>
              </div>
            );
          })}
        </div>
      </AccordionCardShell>
    </div>
  );
};

// ── Security tab (auth, sessions, audit log) ──────────────────────────────────
const ProfileSecurityView = ({ m, onToggleMfa, onToggleSuspend, onForceReset, onRevokeSession, onRevokeAllSessions }) => {
  const acc = m.access || { mfaEnabled:false, suspended:false, passwordChanged:'—', sessions:[], auditLog:[], overrides:{} };
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
      {acc.suspended && (
        <div style={{ display:'flex', alignItems:'center', gap:10, padding:'12px 16px', background:'var(--status-error-subtle)', borderRadius:'var(--radius-lg)' }}>
          <Icon name="shield-off" size={16} color="var(--status-error)" />
          <span style={{ fontSize:13, fontWeight:500, color:'var(--status-error)' }}>Access is suspended — {m.name.split(' ')[0]} cannot sign in until it's restored.</span>
        </div>
      )}
      {!acc.mfaEnabled && !acc.suspended && (
        <div style={{ display:'flex', alignItems:'center', gap:10, padding:'12px 16px', background:'var(--status-warning-subtle)', borderRadius:'var(--radius-lg)' }}>
          <Icon name="alert-triangle" size={16} color="var(--status-warning)" />
          <span style={{ fontSize:13, color:'var(--fg)' }}>Two-factor authentication is not enabled for this account.</span>
        </div>
      )}

      <ProfileCardShell title="Account security" icon="lock">
        <div style={{ display:'flex', flexDirection:'column' }}>
          <div style={{ borderBottom:'1px solid var(--border)' }}>
            <SecurityRow icon="shield" label="Two-factor authentication"
              value={acc.mfaEnabled ? 'Enabled' : 'Not enabled'} tone={acc.mfaEnabled ? undefined : 'error'}
              action={<Button variant={acc.mfaEnabled ? 'secondary' : 'primary'} size="sm" onClick={onToggleMfa}>{acc.mfaEnabled ? 'Disable' : 'Enable'}</Button>} />
          </div>
          <div style={{ borderBottom:'1px solid var(--border)' }}>
            <SecurityRow icon="key" label="Password" value={`Last changed ${acc.passwordChanged}`}
              action={<Button variant="secondary" size="sm" onClick={onForceReset}>Force reset</Button>} />
          </div>
          <SecurityRow icon={acc.suspended ? 'shield-off' : 'shield'} label="Account access"
            value={acc.suspended ? 'Suspended — sign-in blocked' : 'Active'} tone={acc.suspended ? 'error' : undefined}
            action={<Button variant={acc.suspended ? 'secondary' : 'danger'} size="sm" icon={acc.suspended ? 'shield' : 'shield-off'} onClick={onToggleSuspend}>
              {acc.suspended ? 'Restore access' : 'Suspend'}
            </Button>} />
        </div>
      </ProfileCardShell>

      <ProfileCardShell title="Active sessions" icon="monitor"
        action={acc.sessions.length > 0 ? <Button variant="ghost" size="sm" icon="log-out" onClick={onRevokeAllSessions}>Revoke all</Button> : null}>
        {acc.sessions.length === 0
          ? <div style={{ fontSize:12.5, color:'var(--fg-tertiary)' }}>No active sessions.</div>
          : <div style={{ display:'flex', flexDirection:'column' }}>
              {acc.sessions.map((s, i) => (
                <div key={s.id} style={{ display:'flex', alignItems:'center', gap:12, padding:'9px 2px',
                  borderBottom: i < acc.sessions.length - 1 ? '1px solid var(--border)' : 'none' }}>
                  <span style={{ width:32, height:32, borderRadius:'var(--radius-md)', background:'var(--muted)', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
                    <Icon name={s.icon} size={14} color="var(--fg-secondary)" />
                  </span>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:12.5, fontWeight:500, color:'var(--fg)' }}>{s.device} <span style={{ fontWeight:400, color:'var(--fg-tertiary)' }}>· {s.detail}</span></div>
                    <div style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>{s.location} · {s.ip} · {s.lastActive}</div>
                  </div>
                  <IconBtn icon="log-out" size={28} title="Revoke session" danger onClick={() => onRevokeSession(s.id)} />
                </div>
              ))}
            </div>}
      </ProfileCardShell>

      <ProfileCardShell title="Access log" icon="activity">
        {acc.auditLog.length === 0
          ? <div style={{ fontSize:12.5, color:'var(--fg-tertiary)' }}>No activity recorded.</div>
          : <div style={{ display:'flex', flexDirection:'column' }}>
              {acc.auditLog.map((e, i) => (
                <div key={e.id} style={{ display:'flex', alignItems:'flex-start', gap:12, padding:'9px 2px',
                  borderBottom: i < acc.auditLog.length - 1 ? '1px solid var(--border)' : 'none' }}>
                  <span style={{ width:26, height:26, borderRadius:'50%', background:'var(--muted)', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0, marginTop:1 }}>
                    <Icon name={e.icon} size={12} color="var(--fg-tertiary)" />
                  </span>
                  <div style={{ flex:1, minWidth:0, fontSize:12.5, color:'var(--fg)' }}>
                    {e.action}{e.detail ? <span style={{ color:'var(--fg-tertiary)' }}> · {e.detail}</span> : null}
                  </div>
                  <div style={{ fontSize:11, color:'var(--fg-tertiary)', whiteSpace:'nowrap', flexShrink:0 }}>{e.ts}</div>
                </div>
              ))}
            </div>}
      </ProfileCardShell>
    </div>
  );
};

const ProfileView = ({ m, memberRoles, allRoles, timeoff, orgSettings, onBack, onEdit, onDelete, onRequestTimeoff, onEditShift, onToggleMfa, onToggleSuspend, onForceReset, onSetRoles, onSetOverride, onRevokeSession, onRevokeAllSessions, onSetLocationAccess, onManageRoles, onToggleLocation, onSetPrimaryLocation, onToggleService, onDocChange }) => {
  const cfg = useTerms();
  const st = STAFF_STATUS[m.status] || STAFF_STATUS.available;
  const appts = apptsFor(m).slice().sort((a, b) => a.day - b.day || toMin(a.start) - toMin(b.start));
  const todayCount = appts.filter(a => a.day === TODAY_IDX).length;
  const myTimeoff = timeoff.filter(t => t.staffId === m.id);
  const locs = m.locations && m.locations.length ? m.locations : [m.location].filter(Boolean);
  const hrs = hoursAcrossLocations(m);
  const [tab, setTab] = React.useState('overview');
  const [locEditing, setLocEditing] = React.useState(false);
  const [svcEditing, setSvcEditing] = React.useState(false);
  const allLocations = window.LOCATIONS || [];
  const allServices = window.SERVICES || [];
  return (
    <div style={{ padding:'22px 28px 40px' }}>
      {/* Header card — the back control lives inside the card next to the avatar,
          so the profile no longer spends a full row on one button. */}
      <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', padding:'22px 24px', marginBottom:14 }}>
        <div style={{ display:'flex', gap:18, alignItems:'flex-start', flexWrap:'wrap' }}>
          <div style={{ display:'flex', gap:14, alignItems:'flex-start' }}>
            <div style={{ marginTop:16 }}>
              <IconBtn icon="arrow-left" title="Back to all staff" onClick={onBack} />
            </div>
            <Avatar name={m.name} size={64} />
          </div>
          <div style={{ flex:1, minWidth:200 }}>
            <div style={{ display:'flex', alignItems:'center', gap:10, flexWrap:'wrap', marginBottom:3 }}>
              <h1 style={{ fontFamily:'var(--font-display)', fontSize:20, fontWeight:600, color:'var(--fg)', letterSpacing:'-0.01em', margin:0 }}>{m.name}</h1>
              {m.displayNo && <span title="Staff number (see docs/record-numbering)" style={{ fontFamily:'var(--font-mono, monospace)', fontSize:11.5, color:'var(--fg-secondary)', background:'var(--muted)', border:'1px solid var(--border)', borderRadius:'var(--radius-sm, 6px)', padding:'2px 7px' }}>{m.displayNo}</span>}
              <Badge status={st.badge} label={st.label} />
              {memberRoles.length > 0
                ? memberRoles.map(r => <Badge key={r.id} status="draft" label={r.name} />)
                : <Badge status="draft" label="No role" />}
            </div>
            <div style={{ fontSize:13, color:'var(--fg-secondary)', marginBottom:14 }}>{m.title} · {m.employment}</div>
            <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(170px, 1fr))', gap:'12px 18px' }}>
              <ProfileFact icon="mail"     label="Email"    value={m.email} />
              <ProfileFact icon="phone"    label="Phone"    value={m.phone} />
              <ProfileLocationsFact m={m} />
              <ProfileFact icon="calendar" label="Started"  value={m.hired} />
            </div>
          </div>
          <div style={{ display:'flex', gap:8 }}>
            <Button variant="secondary" icon="edit-2" size="sm" onClick={onEdit}>Edit</Button>
            <IconBtn icon="trash-2" title="Delete" danger onClick={onDelete} />
          </div>
        </div>
      </div>

      {/* Section tabs */}
      <div style={{ marginBottom:20 }}>
        <SectionTabs items={[
          { id:'overview',  label:'Overview' },
          { id:'schedule',  label:'Schedule' },
          { id:'services',  label:'Services', count:(m.services || []).length },
          { id:'documents', label:'Documents', count:(m.documents || []).length,
              warn: (() => { const dp = staffDocProgress(m);
                return dp.expired > 0 ? `${dp.expired} expired document${dp.expired > 1 ? 's' : ''}`
                  : dp.done < dp.total ? 'Onboarding incomplete' : undefined; })() },
          { id:'timeoff',   label:'Time off', count: myTimeoff.length },
          { id:'access',    label:'Access' },
          { id:'security',  label:'Security', warn: (m.access?.suspended && 'Access suspended')
              || (!m.access?.mfaEnabled && 'Two-factor authentication not enabled') },
        ]} active={tab} onChange={setTab} />
      </div>

      {tab === 'overview' && (
        <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
          <div style={{ display:'flex', gap:14 }}>
            <StatCard icon="clock"     value={todayCount}     label="Appointments today" />
            <StatCard icon="calendar"  value={appts.length}   label="This week" />
            <StatCard icon="briefcase" value={(m.services || []).length} label="Services provided" />
            <StatCard icon="watch"     value={`${hrs}h`}      label="Scheduled / week" />
          </div>
          <ProfileCardShell title="This week" icon="calendar">
            {appts.length === 0 && <div style={{ fontSize:12.5, color:'var(--fg-tertiary)', padding:'8px 0' }}>No appointments scheduled this week.</div>}
            <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
              {appts.map(a => {
                const c = APPT_C[a.type] || APPT_C.consultation;
                const today = a.day === TODAY_IDX;
                return (
                  <div key={a.id} style={{ display:'flex', alignItems:'center', gap:12, padding:'9px 12px',
                    background: today ? 'var(--primary-subtle)' : 'var(--muted)', borderRadius:'var(--radius-md)' }}>
                    <span style={{ width:3, alignSelf:'stretch', borderRadius:2, background:c.border, flexShrink:0 }}></span>
                    <div style={{ width:64, flexShrink:0 }}>
                      <div style={{ fontSize:11, fontWeight:600, color: today ? 'var(--primary)' : 'var(--fg-tertiary)', textTransform:'uppercase', letterSpacing:'.05em' }}>
                        {today ? 'Today' : STF_DAY_LABEL[a.day].slice(0, 3)}
                      </div>
                      <div style={{ fontSize:12, color:'var(--fg-secondary)' }}>{a.start}</div>
                    </div>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:13, fontWeight:500, color:'var(--fg)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{a.client}</div>
                      <div style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>{a.service} · {a.room}</div>
                    </div>
                    <Badge status={a.type} label={a.service} />
                  </div>
                );
              })}
            </div>
          </ProfileCardShell>
        </div>
      )}

      {tab === 'schedule' && (
        <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:8 }}>
            {locs.length > 1 ? (
              <div style={{ display:'flex', alignItems:'center', gap:8, fontSize:12.5, color:'var(--fg-secondary)' }}>
                <Icon name="clock" size={13} color="var(--fg-tertiary)" />
                <span><strong style={{ color:'var(--fg)' }}>{hrs}h</strong> total across {locs.length} locations</span>
              </div>
            ) : <div />}
            <Button variant="ghost" size="sm" icon={locEditing ? 'check' : 'edit-2'} onClick={() => setLocEditing(v => !v)}>
              {locEditing ? 'Done' : 'Edit locations'}
            </Button>
          </div>

          {locEditing && (
            <ProfileCardShell title="Assigned locations" icon="map-pin">
              <div style={{ display:'flex', flexWrap:'wrap', gap:7, marginBottom: locs.length > 1 ? 14 : 0 }}>
                {allLocations.map(l => (
                  <Chip key={l.id} active={locs.includes(l.name)} onClick={() => onToggleLocation(l.name)}>{l.name}</Chip>
                ))}
              </div>
              {locs.length > 1 && (
                <div>
                  <div style={{ fontSize:10.5, fontWeight:600, textTransform:'uppercase', letterSpacing:'.06em', color:'var(--fg-tertiary)', marginBottom:7 }}>Primary location</div>
                  <Segmented value={m.location} onChange={onSetPrimaryLocation} options={locs.map(l => ({ id:l, label:l }))} />
                </div>
              )}
            </ProfileCardShell>
          )}

          {locs.map(loc => (
            <ProfileCardShell key={loc} title={locs.length > 1 ? loc : 'Weekly availability'} icon="clock"
              action={<span style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>{hoursPerWeek(m.availByLocation[loc] || [])}h / week</span>}>
              {locs.length > 1 && loc === m.location && (
                <div style={{ display:'inline-block', marginBottom:10, fontSize:9.5, fontWeight:700, letterSpacing:'.05em', padding:'2px 7px', borderRadius:9999, background:'var(--primary-subtle)', color:'var(--primary)' }}>PRIMARY</div>
              )}
              <ScheduleTimeline avail={m.availByLocation[loc] || []} onEditShift={(day) => onEditShift(m, loc, day)} />
            </ProfileCardShell>
          ))}
        </div>
      )}

      {tab === 'services' && (
        <ProfileCardShell title={`${term('service', 'plural', cfg)} provided`} icon="briefcase"
          action={<Button variant="ghost" size="sm" icon={svcEditing ? 'check' : 'edit-2'} onClick={() => setSvcEditing(v => !v)}>
            {svcEditing ? 'Done' : 'Edit'}
          </Button>}>
          {svcEditing ? (
            <div style={{ display:'flex', flexWrap:'wrap', gap:7 }}>
              {allServices.map(s => (
                <Chip key={s.id} active={(m.services || []).includes(s.id)} onClick={() => onToggleService(s.id)}>{s.name}</Chip>
              ))}
            </div>
          ) : (m.services || []).length === 0
            ? <div style={{ fontSize:12.5, color:'var(--fg-tertiary)' }}>No bookable {term('service', 'plural', cfg).toLowerCase()}. Click Edit to assign some.</div>
            : <div style={{ display:'flex', flexWrap:'wrap', gap:6 }}>
                {m.services.map(id => (
                  <span key={id} style={{ fontSize:11.5, fontWeight:500, padding:'4px 10px', borderRadius:9999, background:'var(--muted)', color:'var(--fg-secondary)' }}>{stfSvcName(id)}</span>
                ))}
              </div>}
        </ProfileCardShell>
      )}

      {tab === 'documents' && (
        <StaffDocumentsTab m={m} onChange={onDocChange} />
      )}

      {tab === 'timeoff' && (
        <ProfileCardShell title="Time off" icon="sun"
          action={<Button variant="ghost" size="sm" icon="plus" onClick={onRequestTimeoff}>Request</Button>}>
          {myTimeoff.length === 0
            ? <div style={{ fontSize:12.5, color:'var(--fg-tertiary)' }}>No requests on file.</div>
            : <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                {myTimeoff.map(t => {
                  const meta = TIMEOFF_META[t.type] || TIMEOFF_TYPES[0];
                  const sb = t.status === 'approved' ? { s:'active', l:'Approved' } : t.status === 'declined' ? { s:'cancelled', l:'Declined' } : { s:'pending', l:'Pending' };
                  return (
                    <div key={t.id} style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:10 }}>
                      <div style={{ minWidth:0 }}>
                        <div style={{ fontSize:12.5, fontWeight:500, color:'var(--fg)' }}>{meta.label}</div>
                        <div style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>{fmtISO(t.from)}{t.to !== t.from ? ` – ${fmtISO(t.to)}` : ''} · {t.days}d</div>
                      </div>
                      <Badge status={sb.s} label={sb.l} />
                    </div>
                  );
                })}
              </div>}
        </ProfileCardShell>
      )}

      {tab === 'access' && (
        <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
          {orgSettings?.staffLocationAccess && (
            <ProfileLocationsView m={m} onChange={onSetLocationAccess} />
          )}
          <ProfileAccessView m={m} memberRoles={memberRoles} allRoles={allRoles}
            onSetRoles={onSetRoles} onManageRoles={onManageRoles} onSetOverride={onSetOverride} />
        </div>
      )}

      {tab === 'security' && (
        <ProfileSecurityView m={m}
          onToggleMfa={onToggleMfa} onToggleSuspend={onToggleSuspend} onForceReset={onForceReset}
          onRevokeSession={onRevokeSession} onRevokeAllSessions={onRevokeAllSessions} />
      )}
    </div>
  );
};

// ── Roles & access view ───────────────────────────────────────────────────────
const RolesView = ({ data, onAdd, onEdit, onDelete, onNavigate }) => {
  const membersOf = (id) => data.staff.filter(m => (m.roleIds || []).includes(id));
  return (
    <div style={{ padding:'28px 28px 40px' }}>
      <PageHeader title="Roles & access" subtitle="Control what each role can see and do" settingsCat="roles" onNavigate={onNavigate}>
        <Button variant="primary" icon="plus" size="sm" onClick={onAdd}>Add Role</Button>
      </PageHeader>

      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(280px, 1fr))', gap:16, marginBottom:26 }}>
        {data.roles.map(r => {
          const members = membersOf(r.id);
          const full = PERM_RESOURCES.filter(res => (r.perms[res.id] || 'none') === 'manage').length;
          return (
            <div key={r.id} style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', padding:'18px', display:'flex', flexDirection:'column', gap:12 }}>
              <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', gap:10 }}>
                <div style={{ display:'flex', alignItems:'center', gap:11, minWidth:0 }}>
                  <span style={{ width:38, height:38, borderRadius:'var(--radius-md)', background:'var(--primary-subtle)', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center' }}>
                    <Icon name={r.icon || 'shield'} size={17} color="var(--primary)" />
                  </span>
                  <div style={{ minWidth:0 }}>
                    <div style={{ fontSize:14.5, fontWeight:600, color:'var(--fg)' }}>{r.name}</div>
                    <div style={{ fontSize:12, color:'var(--fg-tertiary)' }}>{members.length} member{members.length !== 1 ? 's' : ''} · {full} full-access</div>
                  </div>
                </div>
                <StfRowActions onEdit={() => onEdit(r)} onDelete={() => onDelete(r)} />
              </div>
              <p style={{ margin:0, fontSize:12.5, color:'var(--fg-secondary)', lineHeight:1.5, flex:1 }}>{r.desc}</p>
              <div style={{ display:'flex', alignItems:'center', paddingTop:12, borderTop:'1px solid var(--border)', minHeight:30 }}>
                {members.length === 0
                  ? <span style={{ fontSize:12, color:'var(--fg-tertiary)' }}>No members assigned</span>
                  : <div style={{ display:'flex' }}>
                      {members.slice(0, 5).map((m, i) => (
                        <span key={m.id} title={m.name} style={{ marginLeft: i === 0 ? 0 : -8, border:'2px solid var(--bg-surface)', borderRadius:'50%', display:'inline-flex' }}>
                          <Avatar name={m.name} size={26} />
                        </span>
                      ))}
                      {members.length > 5 && <span style={{ marginLeft:6, fontSize:12, color:'var(--fg-tertiary)', alignSelf:'center' }}>+{members.length - 5}</span>}
                    </div>}
              </div>
            </div>
          );
        })}
      </div>

      {/* Permission matrix */}
      <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
        <div style={{ padding:'13px 18px', borderBottom:'1px solid var(--border)', display:'flex', alignItems:'center', gap:8 }}>
          <Icon name="lock" size={14} color="var(--fg-tertiary)" />
          <span style={{ fontSize:13, fontWeight:600, color:'var(--fg)' }}>Permission matrix</span>
        </div>
        <div style={{ overflowX:'auto' }}>
          <div style={{ minWidth:640 }}>
            <div style={{ display:'grid', gridTemplateColumns:`220px repeat(${data.roles.length}, 1fr)`, borderBottom:'1px solid var(--border)' }}>
              <div style={{ padding:'10px 18px', fontSize:11, fontWeight:600, textTransform:'uppercase', letterSpacing:'.06em', color:'var(--fg-tertiary)' }}>Module</div>
              {data.roles.map(r => (
                <div key={r.id} style={{ padding:'10px 12px', fontSize:12, fontWeight:600, color:'var(--fg)', textAlign:'center' }}>{r.name}</div>
              ))}
            </div>
            {PERM_RESOURCES.map((res, i) => (
              <div key={res.id} style={{ display:'grid', gridTemplateColumns:`220px repeat(${data.roles.length}, 1fr)`, alignItems:'center',
                borderBottom: i < PERM_RESOURCES.length - 1 ? '1px solid var(--border)' : 'none' }}>
                <div style={{ padding:'11px 18px', display:'flex', alignItems:'center', gap:9, fontSize:13, color:'var(--fg)' }}>
                  <Icon name={res.icon} size={13} color="var(--fg-tertiary)" />
                  {res.label}
                </div>
                {data.roles.map(r => {
                  const lvl = r.perms[res.id] || 'none';
                  const tint = PERM_TINT[lvl];
                  return (
                    <div key={r.id} style={{ padding:'8px 12px', textAlign:'center' }}>
                      <span style={{ display:'inline-block', fontSize:11.5, fontWeight:500, padding:'3px 10px', borderRadius:9999, background:tint.bg, color:tint.fg }}>
                        {(PERM_LEVELS.find(l => l.id === lvl) || {}).label || lvl}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

// ── Schedules view ────────────────────────────────────────────────────────────
const SchedulesView = ({ data, onEditShift, onNavigate }) => {
  const totalHrs = data.staff.reduce((a, m) => a + hoursAcrossLocations(m), 0);
  const rows = data.staff.flatMap(m => {
    const locs = m.locations && m.locations.length ? m.locations : [m.location].filter(Boolean);
    return locs.map(loc => ({ m, loc }));
  });
  return (
    <div style={{ padding:'28px 28px 40px' }}>
      <PageHeader title="Schedules" subtitle={`Standard working week · ${Math.round(totalHrs)}h scheduled across the team`} settingsCat="availability" onNavigate={onNavigate}>
        <Button variant="secondary" icon="download" size="sm">Export</Button>
      </PageHeader>
      <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
        <div style={{ overflowX:'auto' }}>
          <div style={{ minWidth:860 }}>
            <div style={{ display:'grid', gridTemplateColumns:'210px repeat(7, 1fr)', borderBottom:'1px solid var(--border)' }}>
              <div style={{ padding:'10px 16px', fontSize:11, fontWeight:600, textTransform:'uppercase', letterSpacing:'.06em', color:'var(--fg-tertiary)' }}>Team member</div>
              {STAFF_DAYS.map((d, i) => (
                <div key={d} style={{ padding:'10px 8px', fontSize:11, fontWeight:600, textTransform:'uppercase', letterSpacing:'.06em', textAlign:'center',
                  color: i >= 5 ? 'var(--fg-tertiary)' : 'var(--fg-secondary)' }}>{d}</div>
              ))}
            </div>
            {rows.map(({ m, loc }, ri) => (
              <div key={m.id + '·' + loc} style={{ display:'grid', gridTemplateColumns:'210px repeat(7, 1fr)', alignItems:'stretch',
                borderBottom: ri < rows.length - 1 ? '1px solid var(--border)' : 'none' }}>
                <div style={{ padding:'11px 16px', display:'flex', alignItems:'center', gap:10, minWidth:0 }}>
                  <Avatar name={m.name} size={30} />
                  <div style={{ minWidth:0 }}>
                    <div style={{ fontSize:13, fontWeight:500, color:'var(--fg)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{m.name}</div>
                    <div style={{ fontSize:11, color:'var(--fg-tertiary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{loc} · {hoursPerWeek(m.availByLocation[loc] || [])}h / week</div>
                  </div>
                </div>
                {(m.availByLocation[loc] || []).map((d, di) => (
                  <div key={di} style={{ padding:6, display:'flex' }}>
                    <button onClick={() => onEditShift(m, loc, di)} title="Edit shift" style={{
                      flex:1, minHeight:40, border:'1px solid transparent', borderRadius:'var(--radius-md)', cursor:'pointer',
                      fontFamily:'var(--font-ui)', fontSize:11.5, fontWeight:500, fontVariantNumeric:'tabular-nums',
                      background: d.on ? 'var(--primary-subtle)' : 'transparent',
                      color: d.on ? 'var(--primary)' : 'var(--fg-tertiary)',
                      transition:'border-color 120ms ease' }}
                      onMouseEnter={(e) => { e.currentTarget.style.borderColor = 'var(--primary)'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'transparent'; }}>
                      {d.on ? `${d.start}–${d.end}` : 'Off'}
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div style={{ marginTop:14, fontSize:12, color:'var(--fg-tertiary)', display:'flex', alignItems:'center', gap:6 }}>
        <Icon name="info" size={12} />
        Click any cell to change that day's working hours.
      </div>
    </div>
  );
};

// ── Time off view ─────────────────────────────────────────────────────────────
const TimeoffView = ({ data, staffById, onAdd, onSetStatus, onDelete, onNavigate }) => {
  const [tab, setTab] = React.useState('all');
  const timeoff = data.timeoff.slice().sort((a, b) => (a.from < b.from ? 1 : -1));
  const tabs = [
    { id:'all',      label:'All',      count: timeoff.length },
    { id:'pending',  label:'Pending',  count: timeoff.filter(t => t.status === 'pending').length },
    { id:'approved', label:'Approved', count: timeoff.filter(t => t.status === 'approved').length },
    { id:'declined', label:'Declined', count: timeoff.filter(t => t.status === 'declined').length },
  ];
  const filtered = tab === 'all' ? timeoff : timeoff.filter(t => t.status === tab);
  const pending = timeoff.filter(t => t.status === 'pending').length;
  const onLeaveToday = timeoff.filter(t => t.status === 'approved' && isoInRange(TODAY_ISO, t.from, t.to)).length;
  const upcoming = timeoff.filter(t => t.status === 'approved' && t.from > TODAY_ISO).length;
  const daysApproved = timeoff.filter(t => t.status === 'approved').reduce((a, t) => a + t.days, 0);
  const cols = '200px 120px 110px 1fr 60px 110px 108px';
  const [sort, onSort] = useSort();
  const sorted = sort ? applySort(filtered, sort, {
    member: (t) => { const m = staffById(t.staffId); return m ? m.name : ''; },
    no: (t) => t.displayNo || '',
    type: (t) => (TIMEOFF_META[t.type] || TIMEOFF_TYPES[0]).label,
    dates: (t) => t.from || '',
    days: (t) => t.days || 0,
    status: (t) => t.status || '',
  }) : filtered;

  return (
    <div style={{ padding:'28px 28px 40px' }}>
      <PageHeader title="Time off" subtitle="Leave requests and approvals" settingsCat="team" onNavigate={onNavigate}>
        <Button variant="primary" icon="plus" size="sm" onClick={onAdd}>Request Time Off</Button>
      </PageHeader>

      <div style={{ display:'flex', gap:14, marginBottom:22 }}>
        <StatCard icon="inbox"        value={pending}      label="Pending requests" />
        <StatCard icon="sun"          value={onLeaveToday} label="On leave today" />
        <StatCard icon="calendar"     value={upcoming}     label="Upcoming approved" />
        <StatCard icon="check-circle" value={daysApproved} label="Days approved (2026)" />
      </div>

      <div style={{ marginBottom:16 }}>
        <Tabs items={tabs} active={tab} onChange={setTab} />
      </div>

      <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
        <div style={{ display:'grid', gridTemplateColumns:cols, gap:'0 12px', padding:'0 16px', height:38, alignItems:'center', borderBottom:'1px solid var(--border)' }}>
          <SortTH label="Team member" sortKey="member" sort={sort} onSort={onSort} />
          <SortTH label="Request No." sortKey="no" sort={sort} onSort={onSort} />
          <SortTH label="Type" sortKey="type" sort={sort} onSort={onSort} />
          <SortTH label="Dates" sortKey="dates" sort={sort} onSort={onSort} />
          <SortTH label="Days" sortKey="days" sort={sort} onSort={onSort} />
          <SortTH label="Status" sortKey="status" sort={sort} onSort={onSort} />
          <div />
        </div>
        {filtered.length === 0 && (
          <div style={{ padding:'48px 16px', textAlign:'center', color:'var(--fg-tertiary)', fontSize:13 }}>No requests in this view.</div>
        )}
        {sorted.map((t, i) => {
          const m = staffById(t.staffId);
          const meta = TIMEOFF_META[t.type] || TIMEOFF_TYPES[0];
          const sb = t.status === 'approved' ? { s:'active', l:'Approved' } : t.status === 'declined' ? { s:'cancelled', l:'Declined' } : { s:'pending', l:'Pending' };
          return (
            <div key={t.id} style={{ display:'grid', gridTemplateColumns:cols, gap:'0 12px', padding:'10px 16px', minHeight:56, alignItems:'center',
              borderBottom: i < filtered.length - 1 ? '1px solid var(--border)' : 'none' }}>
              <div style={{ display:'flex', alignItems:'center', gap:10, minWidth:0 }}>
                <Avatar name={m ? m.name : '?'} size={30} />
                <div style={{ minWidth:0 }}>
                  <div style={{ fontSize:13, fontWeight:500, color:'var(--fg)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{m ? m.name : 'Former staff'}</div>
                  <div style={{ fontSize:11, color:'var(--fg-tertiary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{m ? m.title : ''}</div>
                </div>
              </div>
              <div style={{ fontSize:12, color:'var(--fg-secondary)', fontFamily:'var(--font-mono, monospace)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{t.displayNo || '—'}</div>
              <div><Badge status={meta.badge} label={meta.label} /></div>
              <div style={{ minWidth:0 }}>
                <div style={{ fontSize:12.5, color:'var(--fg)' }}>{fmtISO(t.from)}{t.to !== t.from ? ` – ${fmtISO(t.to)}` : ''}</div>
                {t.note && <div style={{ fontSize:11.5, color:'var(--fg-tertiary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{t.note}</div>}
              </div>
              <div style={{ fontSize:13, fontWeight:600, color:'var(--fg)' }}>{t.days}</div>
              <div><Badge status={sb.s} label={sb.l} /></div>
              <div style={{ display:'flex', gap:6, justifyContent:'flex-end' }}>
                {t.status === 'pending' && <>
                  <IconBtn icon="check" size={28} title="Approve" onClick={() => onSetStatus(t, 'approved')} />
                  <IconBtn icon="x" size={28} title="Decline" onClick={() => onSetStatus(t, 'declined')} />
                </>}
                <IconBtn icon="trash-2" size={28} title="Delete" danger onClick={() => onDelete(t)} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ── screen ────────────────────────────────────────────────────────────────────
const StaffScreen = ({ route = 'overview', onNavigate }) => {
  const [data, setData] = React.useState(() => stfStore.load());
  const [orgSettings, setOrgSettings] = React.useState(() => (window.orgStore ? window.orgStore.load() : { staffLocationAccess:false }));
  const [modal, setModal] = React.useState(null);   // { kind, editing?, staffId?, member?, location?, day? }
  const [del, setDel] = React.useState(null);       // { kind, item }
  const [profileId, setProfileId] = React.useState(null);

  React.useEffect(() => { setProfileId(null); }, [route]);

  // Global-search jump (CommandPalette): open the requested profile on arrival.
  React.useEffect(() => {
    const consume = () => {
      const j = window.__recordJump;
      if (j && j.type === 'staff') { window.__recordJump = null; setProfileId(j.id); }
    };
    consume();
    window.addEventListener('vh-record-jump', consume);
    return () => window.removeEventListener('vh-record-jump', consume);
  }, []);

  const persist = (next) => { setData(next); stfStore.save(next); };
  const rolesOf = (m) => data.roles.filter(r => (m.roleIds || []).includes(r.id));
  const staffById = (id) => data.staff.find(m => m.id === id);
  const todayOf = (m) => apptsFor(m).filter(a => a.day === TODAY_IDX).length;
  const pendingCount = data.timeoff.filter(t => t.status === 'pending').length;

  const upsert = (key, item) => {
    const list = data[key];
    const idx = list.findIndex(x => x.id === item.id);
    const withDefaults = key === 'staff' ? withAccessDefaults(item) : item;
    persist({ ...data, [key]: idx >= 0 ? list.map(x => x.id === item.id ? withDefaults : x) : [...list, withDefaults] });
    setModal(null);
  };
  const remove = () => {
    if (!del) return;
    const key = del.kind === 'staff' ? 'staff' : del.kind === 'role' ? 'roles' : 'timeoff';
    let next = { ...data, [key]: data[key].filter(x => x.id !== del.item.id) };
    if (del.kind === 'staff') next.timeoff = next.timeoff.filter(t => t.staffId !== del.item.id);
    if (del.kind === 'role') next.staff = next.staff.map(m => (m.roleIds || []).includes(del.item.id) ? { ...m, roleIds: m.roleIds.filter(id => id !== del.item.id) } : m);
    persist(next);
    if (del.kind === 'staff' && profileId === del.item.id) setProfileId(null);
    setDel(null);
  };
  const setTimeoffStatus = (t, status) => persist({ ...data, timeoff: data.timeoff.map(x => x.id === t.id ? { ...x, status } : x) });
  const saveShift = (memberId, location, day, shift) => {
    persist({ ...data, staff: data.staff.map(m => m.id === memberId
      ? { ...m, availByLocation: { ...m.availByLocation, [location]: m.availByLocation[location].map((d, i) => i === day ? shift : d) } }
      : m) });
    setModal(null);
  };

  // ── per-staff access & security — every change is logged, matching the
  // audit-trail expectation of a clinical/HIS access-control system ──────────
  const logEvent = (acc, icon, action, detail) => ({
    ...acc, auditLog: [{ id: uid('ev'), ts:'Just now', icon, action, detail }, ...acc.auditLog],
  });
  const patchAccess = (memberId, fn) => persist({ ...data, staff: data.staff.map(m => {
    if (m.id !== memberId) return m;
    const acc = fn(m.access);
    const entry = acc.auditLog[0];
    if (entry && window.logAudit) window.logAudit({ action: 'security', resourceType: 'Staff', resource: m.name,
      page: `Staff › ${m.name} › Security`, summary: `${entry.action}${entry.detail ? ' — ' + entry.detail : ''} (${m.name})` });
    return { ...m, access: acc };
  }) });
  const toggleMfa = (member) => patchAccess(member.id, (acc) => {
    const next = !acc.mfaEnabled;
    return logEvent({ ...acc, mfaEnabled: next }, next ? 'lock' : 'unlock',
      next ? 'Two-factor authentication enabled' : 'Two-factor authentication disabled');
  });
  const toggleSuspend = (member) => patchAccess(member.id, (acc) => {
    const next = !acc.suspended;
    return logEvent({ ...acc, suspended: next }, next ? 'shield-off' : 'shield',
      next ? 'Access suspended' : 'Access restored');
  });
  const forceReset = (member) => patchAccess(member.id, (acc) =>
    logEvent({ ...acc, passwordChanged:'Just now' }, 'key', 'Password reset forced', 'Sign-in required at next attempt'));
  const setRoles = (member, roleIds) => {
    const roleNames = data.roles.filter(r => roleIds.includes(r.id)).map(r => r.name).join(', ') || 'No role';
    if (window.logAudit) window.logAudit({ action: 'changed', resourceType: 'Staff', resource: member.name,
      page: `Staff › ${member.name} › Roles & access`, summary: `Updated ${member.name}'s role`,
      diff: [{ field: 'Role', before: (member.roleIds || []).length ? 'previous role(s)' : 'No role', after: roleNames }] });
    persist({ ...data, staff: data.staff.map(m => m.id === member.id
      ? { ...m, roleIds, access: logEvent(m.access, 'shield', 'Role updated', `Assigned ${roleNames}`) }
      : m) });
  };
  const setOverride = (member, resId, level, roleLvl) => patchAccess(member.id, (acc) => {
    const overrides = { ...acc.overrides };
    const resLabel = (PERM_RESOURCES.find(r => r.id === resId) || {}).label || resId;
    const lvlLabel = (PERM_LEVELS.find(l => l.id === level) || {}).label || level;
    if (level === roleLvl) { delete overrides[resId]; return logEvent({ ...acc, overrides }, 'rotate-ccw', `${resLabel} reset to role default`, `${lvlLabel} (from role)`); }
    overrides[resId] = level;
    return logEvent({ ...acc, overrides }, 'sliders', `${resLabel} access overridden`, `Set to ${lvlLabel}`);
  });
  const revokeSession = (member, sessionId) => patchAccess(member.id, (acc) =>
    logEvent({ ...acc, sessions: acc.sessions.filter(s => s.id !== sessionId) }, 'log-out', 'Session revoked'));
  const revokeAllSessions = (member) => patchAccess(member.id, (acc) =>
    logEvent({ ...acc, sessions: [] }, 'log-out', 'All sessions revoked'));
  const setLocationAccess = (member, grants) =>
    persist({ ...data, staff: data.staff.map(m => m.id === member.id ? { ...m, locationAccess: grants } : m) });

  // Inline editing from the profile tabs (Schedule/Services) — no side panel.
  const toggleStaffLocation = (member, name) => persist({ ...data, staff: data.staff.map(m => {
    if (m.id !== member.id) return m;
    const cur = m.locations && m.locations.length ? m.locations : [m.location].filter(Boolean);
    const has = cur.includes(name);
    if (has && cur.length <= 1) return m; // must keep at least one location
    const nextLocs = has ? cur.filter(x => x !== name) : [...cur, name];
    const availByLocation = { ...m.availByLocation };
    if (!has) availByLocation[name] = availByLocation[name] || (window.blankWeek ? window.blankWeek() : []);
    const location = has && m.location === name ? nextLocs[0] : m.location;
    return { ...m, locations: nextLocs, location, availByLocation };
  }) });
  const setPrimaryLocation = (member, name) => persist({ ...data, staff: data.staff.map(m => m.id === member.id ? { ...m, location: name } : m) });
  const toggleService = (member, id) => persist({ ...data, staff: data.staff.map(m => m.id === member.id
    ? { ...m, services: (m.services || []).includes(id) ? m.services.filter(x => x !== id) : [...(m.services || []), id] }
    : m) });

  const profile = profileId ? staffById(profileId) : null;

  const view = route === 'roles' ? (
    <RolesView data={data} onNavigate={onNavigate}
      onAdd={() => setModal({ kind:'role' })}
      onEdit={(r) => setModal({ kind:'role', editing:r })}
      onDelete={(r) => setDel({ kind:'role', item:r })} />
  ) : route === 'schedules' ? (
    <SchedulesView data={data} onNavigate={onNavigate} onEditShift={(m, loc, day) => setModal({ kind:'shift', member:m, location:loc, day })} />
  ) : route === 'timeoff' ? (
    <TimeoffView data={data} staffById={staffById} onNavigate={onNavigate}
      onAdd={() => setModal({ kind:'timeoff' })}
      onSetStatus={setTimeoffStatus}
      onDelete={(t) => setDel({ kind:'request', item:{ ...t, name:'This time-off request' } })} />
  ) : profile ? (
    <ProfileView m={profile} memberRoles={rolesOf(profile)} allRoles={data.roles} timeoff={data.timeoff} orgSettings={orgSettings}
      onBack={() => setProfileId(null)}
      onEditShift={(mem, loc, day) => setModal({ kind:'shift', member:mem, location:loc, day })}
      onEdit={() => setModal({ kind:'staff', editing:profile })}
      onDelete={() => setDel({ kind:'staff', item:profile })}
      onRequestTimeoff={() => setModal({ kind:'timeoff', staffId:profile.id })}
      onToggleMfa={() => toggleMfa(profile)}
      onToggleSuspend={() => toggleSuspend(profile)}
      onForceReset={() => forceReset(profile)}
      onSetRoles={(roleIds) => setRoles(profile, roleIds)}
      onManageRoles={onNavigate ? () => onNavigate('staff.roles') : undefined}
      onSetOverride={(resId, level, roleLvl) => setOverride(profile, resId, level, roleLvl)}
      onRevokeSession={(sessionId) => revokeSession(profile, sessionId)}
      onRevokeAllSessions={() => revokeAllSessions(profile)}
      onSetLocationAccess={(grants) => setLocationAccess(profile, grants)}
      onToggleLocation={(name) => toggleStaffLocation(profile, name)}
      onSetPrimaryLocation={(name) => setPrimaryLocation(profile, name)}
      onToggleService={(id) => toggleService(profile, id)}
      onDocChange={(patch) => persist({ ...data, staff: data.staff.map(m => m.id === profile.id ? { ...m, ...patch } : m) })} />
  ) : (
    <DirectoryView data={data} rolesOf={rolesOf} todayOf={todayOf} pendingCount={pendingCount} orgSettings={orgSettings} onNavigate={onNavigate}
      onOpen={(m) => setProfileId(m.id)}
      onAdd={() => setModal({ kind:'staff' })}
      onEdit={(m) => setModal({ kind:'staff', editing:m })}
      onDelete={(m) => setDel({ kind:'staff', item:m })} />
  );

  return (
    <div style={{ height:'100%', overflowY:'auto' }}>
      <style>{`@keyframes stfFade{from{opacity:0}to{opacity:1}}@keyframes stfPop{from{transform:scale(.97);opacity:.5}to{transform:scale(1);opacity:1}}@keyframes stfSlideIn{from{transform:translateX(100%)}to{transform:translateX(0)}}@keyframes stfSlideOut{from{transform:translateX(0)}to{transform:translateX(100%)}}@media (prefers-reduced-motion: reduce){[style*="stfSlide"],[style*="stfPop"]{animation:none !important}[style*="grid-template-rows"],[style*="rotate("]{transition:none !important}}`}</style>
      {view}
      {modal?.kind === 'staff'   && <StaffMemberModal editing={modal.editing} roles={data.roles} onClose={() => setModal(null)} onSave={(m) => upsert('staff', m)} />}
      {modal?.kind === 'role'    && <StaffRoleModal editing={modal.editing} onClose={() => setModal(null)} onSave={(r) => upsert('roles', r)} />}
      {modal?.kind === 'timeoff' && <TimeoffModal staff={data.staff} initialStaffId={modal.staffId} onClose={() => setModal(null)} onSave={(t) => upsert('timeoff', t)} />}
      {modal?.kind === 'shift'   && <ShiftModal member={modal.member} location={modal.location} day={modal.day} onClose={() => setModal(null)} onSave={(shift) => saveShift(modal.member.id, modal.location, modal.day, shift)} />}
      {del && <StaffConfirmDelete label={del.kind === 'staff' ? 'staff member' : del.kind} name={del.item.name} onClose={() => setDel(null)} onConfirm={remove} />}
    </div>
  );
};

Object.assign(window, { StaffScreen });
