// pages/Clients.jsx — Clients section: All clients · Profile · Segments · Intake forms · Waitlist
// Globals in: cliStore kit (ClientsKit.jsx) · Cli*View (ClientsViews.jsx) · shared.jsx ·
//   LocationKit primitives · StaffDrawer/StaffDialog/StaffConfirmDelete, fmtISO (StaffKit.jsx)
// Exports to window: ClientsScreen

// ── shared bits ───────────────────────────────────────────────────────────────
// Status meta resolves through the Client status fixed field, so custom statuses
// render with their configured label + colour and deleted ones still degrade gracefully.
const cliStatusMeta = (s) => (window.fixedMeta ? window.fixedMeta('client_status', s)
  : (window.CLIENT_STATUS[s] || window.CLIENT_STATUS.active));
const HIST_BADGE = { completed:'completed', 'no-show':'cancelled', cancelled:'cancelled', upcoming:'confirmed' };

// ── All-clients directory ──────────────────────────────────────────────────────
const CliDirectory = ({ data, onOpen, onAdd, onEdit, onDelete, onWaitlist, onNavigate }) => {
  const cfg = useTerms();
  const isMobile = useIsMobile();
  useFixedFields(); // tabs follow the Client status fixed field
  const cliStatuses = window.fixedActive ? window.fixedActive('client_status') : [];
  const [tab, setTab] = React.useState('all');
  const [q, setQ] = React.useState('');
  const clients = data.clients;
  const byStatus = clients.reduce((m, c) => { m[c.status] = (m[c.status] || 0) + 1; return m; }, {});
  const counts = {
    all: clients.length,
    active: byStatus.active || 0,
    new: byStatus.new || 0,
    inactive: byStatus.inactive || 0,
  };
  const filtered = clients.filter(c => {
    if (tab !== 'all' && c.status !== tab) return false;
    if (!q.trim()) return true;
    const s = q.toLowerCase();
    return c.name.toLowerCase().includes(s) || (c.email || '').toLowerCase().includes(s) || (c.phone || '').includes(s) || (c.displayNo || '').toLowerCase().includes(s);
  });
  const cols = '1fr 150px 190px 130px 108px 108px 84px';
  const [sort, onSort] = useSort();
  const sorted = sort ? applySort(filtered, sort, {
    client: (c) => c.name || '',
    clientNo: (c) => c.mrnSeq || 0,
    contact: (c) => c.email || '',
    practitioner: (c) => c.practitioner || '',
    last: (c) => c.last || '',
    next: (c) => c.next || '',
  }) : filtered;

  return (
    <div style={{ padding:'28px 28px 40px' }}>
      <PageHeader title={term('client', 'plural', cfg)} subtitle={`Every ${term('client', 'singular', cfg).toLowerCase()} record — search, filter, and open a full chart`} settingsCat="clients" onNavigate={onNavigate}>
        <Button variant="secondary" icon="user-plus" size="sm" onClick={onWaitlist}>Waitlist</Button>
        <Button variant="primary" icon="plus" size="sm" onClick={onAdd}>Add {term('client', 'singular', cfg)}</Button>
      </PageHeader>

      <div style={{ display:'flex', gap:14, marginBottom:22 }}>
        <StatCard icon="users"        value={counts.all}    label={`Total ${term('client', 'plural', cfg).toLowerCase()}`} />
        <StatCard icon="user-check"   value={counts.active} label="Active" />
        <StatCard icon="user-plus"    value={counts.new}    label="New" />
        <StatCard icon="dollar-sign"  value={clients.filter(c => (c.balance||0) > 0).length} label="With a balance" />
      </div>

      <div style={{ display:'flex', gap:10, marginBottom:16, alignItems:'center', flexWrap:'wrap' }}>
        <Tabs items={[
          { id:'all', label:'All', count:counts.all },
          ...cliStatuses.map(s => ({ id:s.id, label:s.label, count:byStatus[s.id] || 0 })),
        ]} active={tab} onChange={setTab} />
        <div style={{ flex:1 }} />
        <SearchBar placeholder={`Search ${term('client', 'plural', cfg).toLowerCase()}…`} value={q} onChange={(e) => setQ(e.target.value)}
          style={{ width: isMobile ? undefined : 240, flex: isMobile ? '1 1 150px' : 'none' }} />
      </div>

      <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
        {!isMobile && (
          <div style={{ display:'grid', gridTemplateColumns:cols, gap:'0 12px', padding:'0 16px', height:38, alignItems:'center', borderBottom:'1px solid var(--border)' }}>
            <SortTH label={term('client', 'singular', cfg)} sortKey="client" sort={sort} onSort={onSort} />
            <SortTH label={`${term('client', 'singular', cfg)} No.`} sortKey="clientNo" sort={sort} onSort={onSort} />
            <SortTH label="Contact" sortKey="contact" sort={sort} onSort={onSort} />
            <SortTH label={term('provider', 'singular', cfg)} sortKey="practitioner" sort={sort} onSort={onSort} />
            <SortTH label="Last visit" sortKey="last" sort={sort} onSort={onSort} />
            <SortTH label="Next appt" sortKey="next" sort={sort} onSort={onSort} />
            <div />
          </div>
        )}
        {filtered.length === 0 && (
          <div style={{ padding:'48px 16px', textAlign:'center', color:'var(--fg-tertiary)', fontSize:13 }}>No {term('client', 'plural', cfg).toLowerCase()} match this view.</div>
        )}
        {isMobile ? sorted.map((c, i) => {
          const sm = cliStatusMeta(c.status);
          return (
            <div key={c.id} onClick={() => onOpen(c)} style={{ display:'flex', alignItems:'center', gap:11, padding:'11px 14px',
              borderBottom: i < filtered.length - 1 ? '1px solid var(--border)' : 'none', cursor:'pointer' }}>
              <Avatar name={c.name} size={38} />
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                  <span style={{ fontSize:13.5, fontWeight:500, color:'var(--fg)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{c.name}</span>
                  {c.status === 'new' && <Badge status={cliStatusMeta('new').badge} label={cliStatusMeta('new').label} />}
                </div>
                <div style={{ fontSize:12, color:'var(--fg-secondary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{c.phone} · Next: {c.next}</div>
              </div>
              <Icon name="chevron-right" size={16} color="var(--fg-tertiary)" />
            </div>
          );
        }) : sorted.map((c, i) => (
          <div key={c.id} onClick={() => onOpen(c)} style={{ display:'grid', gridTemplateColumns:cols, gap:'0 12px', padding:'0 16px', minHeight:56, alignItems:'center',
            borderBottom: i < filtered.length - 1 ? '1px solid var(--border)' : 'none', cursor:'pointer' }}>
            <div style={{ display:'flex', alignItems:'center', gap:10, minWidth:0 }}>
              <Avatar name={c.name} size={32} />
              <div style={{ minWidth:0 }}>
                <div style={{ display:'flex', alignItems:'center', gap:7 }}>
                  <span style={{ fontSize:13.5, fontWeight:500, color:'var(--fg)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{c.name}</span>
                  {c.status !== 'active' && <Badge status={cliStatusMeta(c.status).badge} label={cliStatusMeta(c.status).label} />}
                </div>
                <div style={{ fontSize:11.5, color:'var(--fg-tertiary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
                  {(c.tags || []).slice(0, 2).join(' · ') || c.city || '—'}
                </div>
              </div>
            </div>
            <div style={{ fontSize:12, color:'var(--fg-secondary)', fontFamily:'var(--font-mono, monospace)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{c.displayNo || '—'}</div>
            <div style={{ minWidth:0 }}>
              <div style={{ fontSize:12.5, color:'var(--fg-secondary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{c.email}</div>
              <div style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>{c.phone}</div>
            </div>
            <div style={{ fontSize:12.5, color:'var(--fg-secondary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{c.practitioner || '—'}</div>
            <div style={{ fontSize:12.5, color:'var(--fg-secondary)' }}>{c.last}</div>
            <div style={{ fontSize:12.5, color:'var(--fg-secondary)' }}>{c.next}</div>
            <span onClick={(e) => e.stopPropagation()} style={{ justifySelf:'end' }}>
              <StfRowActions onEdit={() => onEdit(c)} onDelete={() => onDelete(c)} />
            </span>
          </div>
        ))}
      </div>
      <div style={{ marginTop:14, fontSize:12, color:'var(--fg-tertiary)' }}>{filtered.length} of {clients.length} {term('client', 'plural', cfg).toLowerCase()}</div>
    </div>
  );
};

// ── Profile card shells (mirrors Staff profile) ────────────────────────────────
const CliCard = ({ title, icon, children, action }) => (
  <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'13px 18px', borderBottom:'1px solid var(--border)' }}>
      <div style={{ display:'flex', alignItems:'center', gap:8, fontSize:13, fontWeight:600, color:'var(--fg)' }}>
        <Icon name={icon} size={14} color="var(--fg-tertiary)" />{title}
      </div>
      {action}
    </div>
    <div style={{ padding:'14px 18px 16px' }}>{children}</div>
  </div>
);
const CliFact = ({ icon, label, value, grow }) => (
  <div style={{ display:'flex', alignItems:'flex-start', gap:9, minWidth:0, flex: grow ? '1 1 220px' : '0 1 auto' }}>
    <Icon name={icon} size={13} color="var(--fg-tertiary)" style={{ marginTop:2 }} />
    <div style={{ minWidth:0 }}>
      <div style={{ fontSize:10.5, fontWeight:600, textTransform:'uppercase', letterSpacing:'.06em', color:'var(--fg-tertiary)' }}>{label}</div>
      <div style={{ fontSize:12.5, color:'var(--fg)', lineHeight:1.45 }}>{value || '—'}</div>
    </div>
  </div>
);

// ── Client profile ─────────────────────────────────────────────────────────────
const CliProfile = ({ c, intake, onBack, onEdit, onDelete, onWaitlist, onAddNote, onDeleteNote, onOpenIntake, onSaveAvailability, onSetTracked }) => {
  const cfg = useTerms();
  // Schedule tab appears whenever the org tracks client availability
  // (Settings → Scheduling → Client availability). It stays present for a client who is
  // not tracked — that panel is where the per-client include control lives.
  const cav = useCavSettings();
  const availOn = cav.enabled;
  const availTracked = cavTracked(c, cav);
  const sm = cliStatusMeta(c.status);
  const age = cliAge(c.dob);
  const appts = apptsForClient(c.name);
  const subs = intake.filter(s => s.clientId === c.id);
  const [note, setNote] = React.useState('');
  const [tab, setTab] = React.useState('overview');
  const addr = [c.street, [c.city, c.region].filter(Boolean).join(', '), c.postal, c.country].filter(Boolean).join(', ');
  const ins = c.insurance || {};

  return (
    <div style={{ padding:'22px 28px 40px' }}>
      {/* Header — the back control lives inside the card next to the avatar, so the
          profile no longer spends a full row on one button. */}
      <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', padding:'22px 24px', marginBottom:14 }}>
        <div style={{ display:'flex', gap:18, alignItems:'flex-start', flexWrap:'wrap' }}>
          <div style={{ display:'flex', gap:14, alignItems:'flex-start' }}>
            <div style={{ marginTop:16 }}>
              <IconBtn icon="arrow-left" title={`Back to all ${term('client', 'plural', cfg).toLowerCase()}`} onClick={onBack} />
            </div>
            <Avatar name={c.name} size={64} />
          </div>
          <div style={{ flex:1, minWidth:200 }}>
            <div style={{ display:'flex', alignItems:'center', gap:10, flexWrap:'wrap', marginBottom:4 }}>
              <h1 style={{ fontFamily:'var(--font-display)', fontSize:20, fontWeight:600, color:'var(--fg)', letterSpacing:'-0.01em', margin:0 }}>{c.name}</h1>
              {c.displayNo && <span title="Medical record number — opaque, non-sequential (see docs/record-numbering)" style={{ fontFamily:'var(--font-mono, monospace)', fontSize:11.5, color:'var(--fg-secondary)', background:'var(--muted)', border:'1px solid var(--border)', borderRadius:'var(--radius-sm, 6px)', padding:'2px 7px' }}>{c.displayNo}</span>}
              <Badge status={sm.badge} label={sm.label} />
              {(c.tags || []).map(t => <Badge key={t} status="draft" label={t} />)}
            </div>
            <div style={{ fontSize:13, color:'var(--fg-secondary)', marginBottom:14 }}>
              {age != null ? `${age} yrs` : '—'}{c.gender ? ` · ${c.gender}` : ''} · {term('client', 'singular', cfg)} since {c.joined}
            </div>
            <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
              <div style={{ display:'flex', flexWrap:'wrap', gap:'10px 32px' }}>
                <CliFact icon="mail"     label="Email"        value={c.email} />
                <CliFact icon="phone"    label="Phone"        value={c.phone} />
                <CliFact icon="map-pin"  label="Address"      value={addr} grow />
              </div>
              <div style={{ height:1, background:'var(--border)' }} />
              <div style={{ display:'flex', flexWrap:'wrap', gap:'10px 32px' }}>
                <CliFact icon="heart"    label={term('provider', 'singular', cfg)} value={c.practitioner} />
                <CliFact icon="home"     label="Home location" value={c.location} />
                <CliFact icon="git-branch" label="Referral"   value={c.referral} />
              </div>
            </div>
          </div>
          <div style={{ display:'flex', gap:8, flexShrink:0 }}>
            <Button variant="secondary" icon="user-plus" size="sm" onClick={onWaitlist}>Waitlist</Button>
            <Button variant="secondary" icon="edit-2" size="sm" onClick={onEdit}>Edit</Button>
            <IconBtn icon="trash-2" title="Delete" danger onClick={onDelete} />
          </div>
        </div>
        {(c.alerts || []).length > 0 && (
          <div style={{ display:'flex', flexDirection:'column', gap:6, marginTop:16 }}>
            {c.alerts.map((a, i) => (
              <div key={i} style={{ display:'flex', alignItems:'center', gap:9, padding:'9px 13px', borderRadius:'var(--radius-md)',
                background:'var(--status-error-subtle)', color:'var(--status-error)', fontSize:12.5, fontWeight:500 }}>
                <Icon name="alert-triangle" size={14} />{a}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Section tabs */}
      <div style={{ marginBottom:20 }}>
        <SectionTabs items={[
          { id:'overview',     label:'Overview' },
          { id:'appointments', label:'Appointments', count:(c.history || []).length },
          ...(availOn ? [{ id:'schedule', label:'Schedule',
            warn: (() => { const av = clientAvailability(c); return availTracked && av && av.pending && cav.clientSubmitted && cav.requireApproval ? 'Client submitted new availability' : undefined; })() }] : []),
          { id:'notes',        label:'Notes', count:(c.notes || []).length },
          { id:'forms',        label:'Forms', count: subs.length },
        ]} active={tab} onChange={setTab} />
      </div>

      {tab === 'overview' && (
        <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
          <div style={{ display:'flex', gap:14 }}>
            <StatCard icon="calendar"   value={c.next && c.next !== '—' ? c.next : 'None'} label="Next appointment" />
            <StatCard icon="clock"      value={(c.history || []).length} label="Total visits" />
            <StatCard icon="dollar-sign" value={cliMoney(c.balance)} label="Outstanding balance" />
            <StatCard icon="check-circle" value={c.last} label="Last visit" />
          </div>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:14, alignItems:'start' }}>
            <CliCard title="Insurance" icon="shield">
              {ins.provider
                ? <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
                    <CliFact icon="briefcase" label="Provider" value={ins.provider} />
                    <CliFact icon="hash"      label="Policy number" value={ins.policy} />
                    <CliFact icon="calendar"  label="Expires" value={fmtISO(ins.expires)} />
                  </div>
                : <div style={{ fontSize:12.5, color:'var(--fg-tertiary)' }}>Self-pay — no insurance on file.</div>}
            </CliCard>
            <CliCard title="Emergency contact" icon="phone">
              {(c.emergency && c.emergency.name)
                ? <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
                    <CliFact icon="user"  label="Name" value={c.emergency.name} />
                    <CliFact icon="users" label="Relationship" value={c.emergency.relation} />
                    <CliFact icon="phone" label="Phone" value={c.emergency.phone} />
                  </div>
                : <div style={{ fontSize:12.5, color:'var(--fg-tertiary)' }}>No emergency contact on file.</div>}
            </CliCard>
          </div>
        </div>
      )}

      {tab === 'appointments' && (
        <CliCard title="Appointment history" icon="calendar">
          {(c.history || []).length === 0
            ? <div style={{ fontSize:12.5, color:'var(--fg-tertiary)', padding:'6px 0' }}>No visits on record yet.</div>
            : <div style={{ display:'flex', flexDirection:'column' }}>
                {c.history.map((h, i) => (
                  <div key={i} style={{ display:'flex', alignItems:'center', gap:12, padding:'10px 0',
                    borderBottom: i < c.history.length - 1 ? '1px solid var(--border)' : 'none' }}>
                    <div style={{ width:64, fontSize:12, color:'var(--fg-tertiary)', flexShrink:0 }}>{h.date}</div>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:13, fontWeight:500, color:'var(--fg)' }}>{h.service}</div>
                      <div style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>{h.staff}</div>
                    </div>
                    <Badge status={HIST_BADGE[h.status] || 'draft'} label={h.status === 'no-show' ? 'No-show' : h.status.charAt(0).toUpperCase() + h.status.slice(1)} />
                  </div>
                ))}
              </div>}
        </CliCard>
      )}

      {tab === 'schedule' && availOn && (
        <ClientScheduleTab c={c} onSave={onSaveAvailability} onSetTracked={onSetTracked} />
      )}

      {tab === 'notes' && (
        <CliCard title="Clinical notes" icon="edit-3">
          <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
            {(c.notes || []).map(n => (
              <div key={n.id} style={{ padding:'11px 13px', background:'var(--muted)', borderRadius:'var(--radius-md)' }}>
                <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:8, marginBottom:5 }}>
                  <span style={{ fontSize:12, fontWeight:600, color:'var(--fg)' }}>{n.author}</span>
                  <span style={{ display:'flex', alignItems:'center', gap:8 }}>
                    <span style={{ fontSize:11, color:'var(--fg-tertiary)' }}>{n.date}</span>
                    <button onClick={() => onDeleteNote(n)} title="Delete note" style={{ display:'inline-flex', border:'none', background:'transparent', color:'var(--fg-tertiary)', cursor:'pointer', padding:0 }}><Icon name="x" size={13} /></button>
                  </span>
                </div>
                <div style={{ fontSize:12.5, color:'var(--fg)', lineHeight:1.55 }}>{n.text}</div>
              </div>
            ))}
            {(c.notes || []).length === 0 && <div style={{ fontSize:12.5, color:'var(--fg-tertiary)' }}>No notes yet.</div>}
            <div style={{ display:'flex', flexDirection:'column', gap:8, paddingTop:4 }}>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Add a clinical note…"
                style={{ ...FIELD_INPUT, resize:'vertical', lineHeight:1.5 }} />
              <div style={{ display:'flex', justifyContent:'flex-end' }}>
                <Button variant="primary" size="sm" icon="plus" disabled={!note.trim()}
                  onClick={() => { onAddNote(note.trim()); setNote(''); }}>Add note</Button>
              </div>
            </div>
          </div>
        </CliCard>
      )}

      {tab === 'forms' && (
        <CliCard title="Intake forms" icon="file-text">
          {subs.length === 0
            ? <div style={{ fontSize:12.5, color:'var(--fg-tertiary)', padding:'6px 0' }}>No intake forms submitted yet.</div>
            : <div style={{ display:'flex', flexDirection:'column' }}>
                {subs.map((s, i) => (
                  <div key={s.id} onClick={() => onOpenIntake(s)} style={{ display:'flex', alignItems:'center', gap:12, padding:'10px 0', cursor:'pointer',
                    borderBottom: i < subs.length - 1 ? '1px solid var(--border)' : 'none' }}>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:13, fontWeight:500, color:'var(--fg)' }}>{s.form}</div>
                      <div style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>Submitted {s.submitted}</div>
                    </div>
                    <Badge status={s.status === 'pending' ? 'pending' : 'completed'} label={s.status === 'pending' ? 'Pending review' : 'Reviewed'} />
                    <Icon name="chevron-right" size={15} color="var(--fg-tertiary)" />
                  </div>
                ))}
              </div>}
        </CliCard>
      )}
    </div>
  );
};

// ── Section wrapper ─────────────────────────────────────────────────────────────
const ClientsScreen = ({ route = 'overview', onNavigate }) => {
  const [data, setData] = React.useState(() => cliStore.load());
  const [modal, setModal] = React.useState(null);   // { kind, editing?, clientId? }
  const [editor, setEditor] = React.useState(null);  // full-page client create/edit: { editing? }
  const [del, setDel] = React.useState(null);        // { kind, item }
  const [profileId, setProfileId] = React.useState(null);
  const [intakeSub, setIntakeSub] = React.useState(null);

  // Global-search jump (CommandPalette): open the requested chart on arrival.
  // PHI note: the palette logs the access; production also enforces RBAC scope
  // server-side before returning the record.
  React.useEffect(() => {
    const consume = () => {
      const j = window.__recordJump;
      if (j && j.type === 'client') { window.__recordJump = null; setProfileId(j.id); }
    };
    consume();
    window.addEventListener('vh-record-jump', consume);
    return () => window.removeEventListener('vh-record-jump', consume);
  }, []);

  React.useEffect(() => { setProfileId(null); setEditor(null); }, [route]);

  // Client create/edit is a full page (pages/ClientForm.jsx), not a drawer — a chart is a
  // growing record. Saving from create mode lands on the new chart; "Save & add another"
  // keeps the form open (stay) for back-to-back intake.
  const saveClient = (client, { stay } = {}) => {
    upsert('clients', client);
    if (!stay) { setEditor(null); setProfileId(client.id); }
  };

  const persist = (next) => { setData(next); cliStore.save(next); };
  const clientById = (id) => data.clients.find(c => c.id === id);

  const upsert = (key, item) => {
    const list = data[key];
    const idx = list.findIndex(x => x.id === item.id);
    const isNew = idx < 0;
    persist({ ...data, [key]: idx >= 0 ? list.map(x => x.id === item.id ? item : x) : [item, ...list] });
    setModal(null);
    if (window.logAudit) {
      const label = key === 'clients' ? 'client' : key === 'waitlist' ? 'waitlist entry' : 'segment';
      window.logAudit({ action: isNew ? 'created' : 'changed', resourceType: 'Clients', resource: item.name || '—',
        page: `Clients › ${key === 'clients' ? 'All clients' : key === 'waitlist' ? 'Waitlist' : 'Segments'}`,
        summary: `${isNew ? 'Created' : 'Updated'} ${label} ${item.name || ''}`.trim() });
    }
  };
  const remove = () => {
    if (!del) return;
    const key = del.kind === 'client' ? 'clients' : del.kind === 'segment' ? 'segments' : 'waitlist';
    let next = { ...data, [key]: data[key].filter(x => x.id !== del.item.id) };
    if (del.kind === 'client') {
      next.waitlist = next.waitlist.filter(w => w.clientId !== del.item.id);
      next.intake = next.intake.filter(s => s.clientId !== del.item.id);
    }
    persist(next);
    if (del.kind === 'client' && profileId === del.item.id) setProfileId(null);
    if (window.logAudit) {
      const label = del.kind === 'client' ? 'client' : del.kind === 'segment' ? 'segment' : 'waitlist entry';
      window.logAudit({ action: 'deleted', resourceType: 'Clients', resource: del.item.name || '—',
        page: `Clients › ${del.kind === 'client' ? 'All clients' : del.kind === 'segment' ? 'Segments' : 'Waitlist'}`,
        summary: `Deleted ${label} ${del.item.name || ''}`.trim() });
    }
    setDel(null);
  };
  const addNote = (clientId, text) => {
    const note = { id: uid('nt'), author:'Dr. Marcus Rivera', date:'2 Jul 2026', text };
    persist({ ...data, clients: data.clients.map(c => c.id === clientId ? { ...c, notes:[note, ...(c.notes || [])] } : c) });
    const client = clientById(clientId);
    if (window.logAudit && client) window.logAudit({ action: 'changed', resourceType: 'Clients', resource: client.name,
      page: `Clients › ${client.name} › Notes`, summary: `Added a clinical note to ${client.name}`,
      diff: [{ field: 'Notes', before: '(none)', after: text }] });
  };
  // Availability lives on the client record. Every change is audit-logged with a
  // field-level diff — availability is scheduling data attached to a health record.
  const saveAvailability = (clientId, availability, meta = {}) => {
    persist({ ...data, clients: data.clients.map(c => c.id === clientId ? { ...c, availability } : c) });
    const client = clientById(clientId);
    if (window.logAudit && client) window.logAudit({ action: 'changed', resourceType: 'Clients', resource: client.name,
      page: `Clients › ${client.name} › Schedule`, summary: meta.summary || `Updated availability for ${client.name}`, diff: meta.diff });
  };
  // Whether a client is tracked for availability at all. Routed through persist so the
  // profile re-renders immediately; audit-logged identically to the settings-side roster.
  const setTracked = (clientId, tracked) => {
    persist({ ...data, clients: data.clients.map(c => c.id === clientId ? { ...c, availabilityTracked: tracked } : c) });
    if (window.cavTrackAudit) window.cavTrackAudit(clientById(clientId), tracked);
  };
  const deleteNote = (clientId, noteId) => {    persist({ ...data, clients: data.clients.map(c => c.id === clientId ? { ...c, notes:(c.notes || []).filter(n => n.id !== noteId) } : c) });
    const client = clientById(clientId);
    if (window.logAudit && client) window.logAudit({ action: 'deleted', resourceType: 'Clients', resource: client.name,
      page: `Clients › ${client.name} › Notes`, summary: `Deleted a clinical note from ${client.name}` });
  };
  const setIntakeStatus = (sub, status) => {
    persist({ ...data, intake: data.intake.map(s => s.id === sub.id ? { ...s, status } : s) });
    setIntakeSub(prev => prev && prev.id === sub.id ? { ...prev, status } : prev);
  };
  const scheduleWait = (w) => persist({ ...data, waitlist: data.waitlist.map(x => x.id === w.id ? { ...x, status:'scheduled' } : x) });

  const profile = profileId ? clientById(profileId) : null;

  let view;
  if (route === 'segments') {
    view = <CliSegmentsView data={data} onNavigate={onNavigate}
      onOpenClient={(c) => setProfileId(c.id)}
      onAdd={() => setModal({ kind:'segment' })}
      onEdit={(s) => setModal({ kind:'segment', editing:s })}
      onDelete={(s) => setDel({ kind:'segment', item:s })} />;
  } else if (route === 'intake') {
    view = <CliIntakeView data={data} clientById={clientById} onNavigate={onNavigate}
      onOpen={(s) => setIntakeSub(s)} onSetStatus={setIntakeStatus} />;
  } else if (route === 'waitlist') {
    view = <CliWaitlistView data={data} clientById={clientById} onNavigate={onNavigate}
      onOpenClient={(c) => setProfileId(c.id)}
      onAdd={() => setModal({ kind:'waitlist' })}
      onSchedule={scheduleWait}
      onDelete={(w) => setDel({ kind:'waitlist', item:{ ...w, name:'This waitlist entry' } })} />;
  } else if (editor) {
    view = <ClientFormPage editing={editor.editing} clients={data.clients}
      onCancel={() => setEditor(null)}
      onSave={saveClient}
      onOpenClient={(c) => { setEditor(null); setProfileId(c.id); }} />;
  } else if (profile) {
    view = <CliProfile c={profile} intake={data.intake}
      onBack={() => setProfileId(null)}
      onEdit={() => setEditor({ editing:profile })}
      onDelete={() => setDel({ kind:'client', item:profile })}
      onWaitlist={() => setModal({ kind:'waitlist', clientId:profile.id })}
      onAddNote={(text) => addNote(profile.id, text)}
      onSaveAvailability={(av, meta) => saveAvailability(profile.id, av, meta)}
      onSetTracked={(v) => setTracked(profile.id, v)}
      onDeleteNote={(n) => deleteNote(profile.id, n.id)}
      onOpenIntake={(s) => setIntakeSub(s)} />;
  } else {
    view = <CliDirectory data={data} onNavigate={onNavigate}
      onOpen={(c) => setProfileId(c.id)}
      onAdd={() => setEditor({})}
      onEdit={(c) => setEditor({ editing:c })}
      onDelete={(c) => setDel({ kind:'client', item:c })}
      onWaitlist={() => setModal({ kind:'waitlist' })} />;
  }

  return (
    <div style={{ height:'100%', overflowY:'auto' }}>
      <style>{`@keyframes stfFade{from{opacity:0}to{opacity:1}}@keyframes stfPop{from{transform:scale(.97);opacity:.5}to{transform:scale(1);opacity:1}}@keyframes stfSlideIn{from{transform:translateX(100%)}to{transform:translateX(0)}}@keyframes stfSlideOut{from{transform:translateX(0)}to{transform:translateX(100%)}}@media (prefers-reduced-motion: reduce){[style*="stfSlide"],[style*="stfPop"]{animation:none !important}}`}</style>
      {view}
      {modal?.kind === 'waitlist' && <WaitlistModal clients={data.clients} initialClientId={modal.clientId} onClose={() => setModal(null)} onSave={(w) => upsert('waitlist', w)} />}
      {modal?.kind === 'segment'  && <SegmentModal editing={modal.editing} clients={data.clients} onClose={() => setModal(null)} onSave={(s) => upsert('segments', s)} />}
      {intakeSub && <IntakeDrawer sub={intakeSub} client={clientById(intakeSub.clientId)} onClose={() => setIntakeSub(null)} onSetStatus={setIntakeStatus} />}
      {del && <StaffConfirmDelete label={del.kind} name={del.item.name} onClose={() => setDel(null)} onConfirm={remove} />}
    </div>
  );
};

Object.assign(window, { ClientsScreen });
