// pages/ClientsViews.jsx — Clients sub-pages: Segments · Intake forms · Waitlist
// Globals in: cliStore kit (ClientsKit.jsx) · shared.jsx · LocationKit primitives · StaffDrawer (StaffKit.jsx)
// Exports to window: CliSegmentsView, CliIntakeView, CliWaitlistView

const CliTH = ({ c, end }) => (
  <div style={{ fontSize:11, fontWeight:600, textTransform:'uppercase', letterSpacing:'.06em',
    color:'var(--fg-tertiary)', textAlign: end ? 'right' : 'left' }}>{c}</div>
);

const CliEmpty = ({ children }) => (
  <div style={{ padding:'56px 16px', textAlign:'center', color:'var(--fg-tertiary)', fontSize:13,
    background:'var(--bg-surface)', border:'1px dashed var(--border)', borderRadius:'var(--radius-xl)' }}>
    {children}
  </div>
);

// ── Segments ──────────────────────────────────────────────────────────────────
const CliSegmentCard = ({ seg, matched, onView, onEdit, onDelete }) => {
  const [hov, hoverProps] = useHover();
  return (
    <div {...hoverProps} onClick={onView} style={{ background:'var(--bg-surface)', border:'1px solid var(--border)',
      borderRadius:'var(--radius-xl)', padding:'20px 20px 16px', cursor:'pointer', minWidth:0,
      boxShadow: hov ? 'var(--shadow-md)' : 'var(--shadow-sm)',
      transform: hov ? 'translateY(-2px)' : 'translateY(0)',
      transition:'box-shadow 160ms ease, transform 160ms ease' }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:14 }}>
        <div style={{ width:38, height:38, borderRadius:'var(--radius-md)', background:'var(--primary-subtle)',
          display:'flex', alignItems:'center', justifyContent:'center' }}>
          <Icon name={seg.icon || 'users'} size={17} color="var(--primary)" />
        </div>
        {hov && (
          <span style={{ display:'flex', gap:4 }} onClick={(e) => e.stopPropagation()}>
            <IconBtn icon="edit-2" size={26} title="Edit" onClick={onEdit} />
            <IconBtn icon="trash-2" size={26} title="Delete" danger onClick={onDelete} />
          </span>
        )}
      </div>
      <div style={{ fontSize:15, fontWeight:600, color:'var(--fg)', marginBottom:3 }}>{seg.name}</div>
      <div style={{ fontSize:12.5, color:'var(--fg-secondary)', lineHeight:1.5, marginBottom:16, minHeight:38 }}>{seg.desc}</div>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', paddingTop:13, borderTop:'1px solid var(--border)' }}>
        <div style={{ fontSize:12, color:'var(--fg-secondary)' }}>
          <span style={{ fontWeight:700, color:'var(--fg)', fontSize:20, letterSpacing:'-0.02em' }}>{matched.length}</span>
          <span style={{ marginLeft:4 }}>client{matched.length !== 1 ? 's' : ''}</span>
        </div>
        <div style={{ display:'flex' }}>
          {matched.slice(0, 5).map((c, i) => (
            <div key={c.id} style={{ marginLeft: i === 0 ? 0 : -8, borderRadius:'50%', border:'2px solid var(--bg-surface)' }}>
              <Avatar name={c.name} size={26} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

const CliSegmentsView = ({ data, onOpenClient, onAdd, onEdit, onDelete, onNavigate }) => {
  const cfg = useTerms();
  const [viewSeg, setViewSeg] = React.useState(null);
  const seg = viewSeg ? data.segments.find(s => s.id === viewSeg) : null;
  const matched = seg ? segmentClients(seg, data.clients) : [];
  return (
    <div style={{ padding:'28px 28px 40px' }}>
      <PageHeader title="Segments" subtitle="Saved, rule-based groups — always up to date as records change" settingsCat="clients" onNavigate={onNavigate}>
        <Button variant="primary" icon="plus" size="sm" onClick={onAdd}>New Segment</Button>
      </PageHeader>
      {data.segments.length === 0 && <CliEmpty>No segments yet. Create one to group {term('client', 'plural', cfg).toLowerCase()} by a rule.</CliEmpty>}
      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(250px, 1fr))', gap:14 }}>
        {data.segments.map(s => (
          <CliSegmentCard key={s.id} seg={s} matched={segmentClients(s, data.clients)}
            onView={() => setViewSeg(s.id)} onEdit={() => onEdit(s)} onDelete={() => onDelete(s)} />
        ))}
      </div>
      {seg && (
        <StaffDrawer title={seg.name} subtitle={`${matched.length} matching ${term('client', matched.length !== 1 ? 'plural' : 'singular', cfg).toLowerCase()}`} width={420}
          onClose={() => setViewSeg(null)}
          footer={<Button variant="secondary" onClick={() => setViewSeg(null)}>Close</Button>}>
          {matched.length === 0 && <p style={{ margin:0, fontSize:13, color:'var(--fg-tertiary)' }}>No {term('client', 'plural', cfg).toLowerCase()} match this rule right now.</p>}
          <div style={{ display:'flex', flexDirection:'column' }}>
            {matched.map((c, i) => (
              <div key={c.id} onClick={() => { setViewSeg(null); onOpenClient(c); }} style={{ display:'flex', alignItems:'center', gap:11,
                padding:'10px 4px', cursor:'pointer',
                borderBottom: i < matched.length - 1 ? '1px solid var(--border)' : 'none' }}>
                <Avatar name={c.name} size={32} />
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:13.5, fontWeight:500, color:'var(--fg)' }}>{c.name}</div>
                  <div style={{ fontSize:12, color:'var(--fg-secondary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{c.email}</div>
                </div>
                <Badge status={(CLIENT_STATUS[c.status] || CLIENT_STATUS.active).badge} label={(CLIENT_STATUS[c.status] || CLIENT_STATUS.active).label} />
              </div>
            ))}
          </div>
        </StaffDrawer>
      )}
    </div>
  );
};

// ── Intake forms ──────────────────────────────────────────────────────────────
const CliIntakeView = ({ data, clientById, onOpen, onSetStatus, onNavigate }) => {
  const cfg = useTerms();
  const [tab, setTab] = React.useState('pending');
  const subs = data.intake;
  const pending = subs.filter(s => s.status === 'pending');
  const filtered = tab === 'all' ? subs : subs.filter(s => s.status === tab);
  const cols = '1.3fr 150px 1.2fr 130px 140px 80px';
  const [sort, onSort] = useSort();
  const sorted = sort ? applySort(filtered, sort, {
    client: (s) => { const c = clientById(s.clientId); return c ? c.name : ''; },
    no: (s) => s.displayNo || '',
    form: (s) => s.form || '',
    submitted: (s) => s.submitted || '',
    status: (s) => s.status || '',
  }) : filtered;
  return (
    <div style={{ padding:'28px 28px 40px' }}>
      <PageHeader title="Intake forms" subtitle={`${pending.length} submission${pending.length !== 1 ? 's' : ''} waiting for review`} settingsCat="intake" onNavigate={onNavigate} />
      <div style={{ display:'flex', gap:10, marginBottom:16, alignItems:'center' }}>
        <Tabs items={[
          { id:'pending',  label:'Pending',  count:pending.length },
          { id:'reviewed', label:'Reviewed', count:subs.length - pending.length },
          { id:'all',      label:'All',      count:subs.length },
        ]} active={tab} onChange={setTab} />
      </div>
      {filtered.length === 0
        ? <CliEmpty>Nothing here — new {term('client', 'singular', cfg).toLowerCase()} submissions will appear for review.</CliEmpty>
        : <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
            <div style={{ display:'grid', gridTemplateColumns:cols, gap:'0 12px', padding:'0 16px', height:38, alignItems:'center', borderBottom:'1px solid var(--border)' }}>
              <SortTH label={term('client', 'singular', cfg)} sortKey="client" sort={sort} onSort={onSort} />
              <SortTH label="Submission No." sortKey="no" sort={sort} onSort={onSort} />
              <SortTH label="Form" sortKey="form" sort={sort} onSort={onSort} />
              <SortTH label="Submitted" sortKey="submitted" sort={sort} onSort={onSort} />
              <SortTH label="Status" sortKey="status" sort={sort} onSort={onSort} />
              <div></div>
            </div>
            {sorted.map((s, i) => {
              const c = clientById(s.clientId);
              return (
                <div key={s.id} onClick={() => onOpen(s)} style={{ display:'grid', gridTemplateColumns:cols, gap:'0 12px', padding:'0 16px', height:52,
                  alignItems:'center', cursor:'pointer', borderBottom: i < filtered.length - 1 ? '1px solid var(--border)' : 'none' }}>
                  <div style={{ display:'flex', alignItems:'center', gap:9, minWidth:0 }}>
                    <Avatar name={c ? c.name : '?'} size={28} />
                    <span style={{ fontSize:13.5, fontWeight:500, color:'var(--fg)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{c ? c.name : 'Unknown'}</span>
                  </div>
                  <div style={{ fontSize:12, color:'var(--fg-secondary)', fontFamily:'var(--font-mono, monospace)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{s.displayNo || '—'}</div>
                  <div style={{ fontSize:12.5, color:'var(--fg-secondary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{s.form}</div>
                  <div style={{ fontSize:12.5, color:'var(--fg-secondary)' }}>{s.submitted}</div>
                  <div><Badge status={s.status === 'pending' ? 'pending' : 'completed'} label={s.status === 'pending' ? 'Pending review' : 'Reviewed'} /></div>
                  <div style={{ display:'flex', justifyContent:'flex-end', gap:6 }} onClick={(e) => e.stopPropagation()}>
                    <IconBtn icon="eye" size={28} title="Review" onClick={() => onOpen(s)} />
                    {s.status === 'pending' && <IconBtn icon="check" size={28} title="Mark reviewed" onClick={() => onSetStatus(s, 'reviewed')} />}
                  </div>
                </div>
              );
            })}
          </div>}
    </div>
  );
};

// ── Waitlist ──────────────────────────────────────────────────────────────────
const CliWaitlistView = ({ data, clientById, onOpenClient, onAdd, onSchedule, onDelete, onNavigate }) => {
  const cfg = useTerms();
  const svcName = (id) => ((window.SERVICES || []).find(s => s.id === id) || {}).name || '—';
  const staffName = (id) => (((window.STAFF_MEMBERS || []).find(m => m.id === id) || {}).name || '—');
  // Entries can name several services / preferred providers; empty means "any"
  const svcLabel = (w) => { const ids = waitServiceIds(w); return ids.length ? ids.map(svcName).join(', ') : `Any ${term('service', 'singular', cfg).toLowerCase()}`; };
  const pracLabel = (w) => { const ids = waitStaffIds(w); return ids.length ? ids.map(staffName).join(', ') : `Any ${term('provider', 'singular', cfg).toLowerCase()}`; };
  const waiting = data.waitlist.filter(w => w.status === 'waiting');
  const cols = '1.3fr 120px 1fr 1fr 1fr 90px 100px 100px 76px';
  const [sort, onSort] = useSort();
  const sorted = sort ? applySort(data.waitlist, sort, {
    client: (w) => { const c = clientById(w.clientId); return c ? c.name : ''; },
    no: (w) => w.displayNo || '',
    service: (w) => svcLabel(w),
    practitioner: (w) => pracLabel(w),
    window: (w) => w.window || '',
    priority: (w) => w.priority || '',
    added: (w) => w.added || '',
    status: (w) => w.status || '',
  }) : data.waitlist;
  return (
    <div style={{ padding:'28px 28px 40px' }}>
      <PageHeader title="Waitlist" subtitle={`${waiting.length} ${term('client', waiting.length !== 1 ? 'plural' : 'singular', cfg).toLowerCase()} waiting for an opening`} settingsCat="clients" onNavigate={onNavigate}>
        <Button variant="primary" icon="plus" size="sm" onClick={onAdd}>Add to Waitlist</Button>
      </PageHeader>
      {data.waitlist.length === 0
        ? <CliEmpty>The waitlist is empty. Add {termArticle('client', cfg)} {term('client', 'singular', cfg).toLowerCase()} to be notified when a slot opens.</CliEmpty>
        : <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
            <div style={{ display:'grid', gridTemplateColumns:cols, gap:'0 12px', padding:'0 16px', height:38, alignItems:'center', borderBottom:'1px solid var(--border)' }}>
              <SortTH label={term('client', 'singular', cfg)} sortKey="client" sort={sort} onSort={onSort} />
              <SortTH label="Waitlist No." sortKey="no" sort={sort} onSort={onSort} />
              <SortTH label={term('service', 'plural', cfg)} sortKey="service" sort={sort} onSort={onSort} />
              <SortTH label={`Preferred ${term('provider', 'plural', cfg).toLowerCase()}`} sortKey="practitioner" sort={sort} onSort={onSort} />
              <SortTH label="Preferred times" sortKey="window" sort={sort} onSort={onSort} />
              <SortTH label="Priority" sortKey="priority" sort={sort} onSort={onSort} />
              <SortTH label="Added" sortKey="added" sort={sort} onSort={onSort} />
              <SortTH label="Status" sortKey="status" sort={sort} onSort={onSort} />
              <div></div>
            </div>
            {sorted.map((w, i) => {
              const c = clientById(w.clientId);
              const pr = WAIT_PRIORITY[w.priority] || WAIT_PRIORITY.medium;
              const st = WAIT_STATUS[w.status] || WAIT_STATUS.waiting;
              return (
                <div key={w.id} style={{ display:'grid', gridTemplateColumns:cols, gap:'0 12px', padding:'8px 16px', minHeight:52,
                  alignItems:'center', borderBottom: i < data.waitlist.length - 1 ? '1px solid var(--border)' : 'none' }}>
                  <div onClick={() => c && onOpenClient(c)} style={{ display:'flex', alignItems:'center', gap:9, minWidth:0, cursor:'pointer' }}>
                    <Avatar name={c ? c.name : '?'} size={28} />
                    <div style={{ minWidth:0 }}>
                      <div style={{ fontSize:13.5, fontWeight:500, color:'var(--fg)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{c ? c.name : 'Unknown'}</div>
                      <div style={{ fontSize:11.5, color:'var(--fg-tertiary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{w.note || '—'}</div>
                    </div>
                  </div>
                  <div style={{ fontSize:12, color:'var(--fg-secondary)', fontFamily:'var(--font-mono, monospace)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{w.displayNo || '—'}</div>
                  <div title={svcLabel(w)} style={{ fontSize:12.5, color:'var(--fg-secondary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{svcLabel(w)}</div>
                  <div title={pracLabel(w)} style={{ fontSize:12.5, color:'var(--fg-secondary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{pracLabel(w)}</div>
                  <div style={{ fontSize:12.5, color:'var(--fg-secondary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{w.window || '—'}</div>
                  <div><Badge status={pr.badge} label={pr.label} /></div>
                  <div style={{ fontSize:12.5, color:'var(--fg-secondary)' }}>{fmtISO(w.added)}</div>
                  <div><Badge status={st.badge} label={st.label} /></div>
                  <div style={{ display:'flex', justifyContent:'flex-end', gap:6 }}>
                    {w.status === 'waiting' && <IconBtn icon="calendar" size={28} title="Schedule" onClick={() => onSchedule(w)} />}
                    <IconBtn icon="trash-2" size={28} title="Remove" danger onClick={() => onDelete(w)} />
                  </div>
                </div>
              );
            })}
          </div>}
    </div>
  );
};

Object.assign(window, { CliSegmentsView, CliIntakeView, CliWaitlistView, CliTH, CliEmpty });
