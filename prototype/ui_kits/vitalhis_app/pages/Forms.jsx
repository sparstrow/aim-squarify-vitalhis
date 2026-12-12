// pages/Forms.jsx — Forms feature: library · templates · submissions, opens the FormBuilder
// Globals: formStore, FORM_TEMPLATES, FIELD_TYPES, FormBuilder, PageHeader, Button, Tabs, Badge,
//          SearchBar, FilterBtn, StatCard, Icon, Avatar, Segmented, uid, deepClone

const FORM_CAT_C = {
  Intake:       'consultation', Clinical:'treatment', Consent:'followup',
  Screening:    'assessment',   Survey:'group',       Administrative:'draft',
};

const todayStr = () => '20 Jun 2026';

// ── sample submissions (ties forms back to patients) ──────────────────────────
const SUBMISSIONS = [
  { id:1, patient:'Sarah Mitchell', form:'New patient intake',        when:'20 Jun · 9:12 AM', status:'completed' },
  { id:2, patient:'Tom Bradley',    form:'New patient intake',        when:'20 Jun · 8:45 AM', status:'completed' },
  { id:3, patient:'Linda Chen',     form:'MSK physical assessment',   when:'19 Jun · 4:30 PM', status:'completed' },
  { id:4, patient:'Robert Zhao',    form:'Procedure consent',         when:'19 Jun · 2:05 PM', status:'completed' },
  { id:5, patient:'Maria Santos',   form:'Visit feedback',            when:'19 Jun · 11:20 AM',status:'completed' },
  { id:6, patient:'James Porter',   form:'New patient intake',        when:'18 Jun · 3:50 PM', status:'pending'   },
  { id:7, patient:'Linda Chen',     form:'PHQ-9 depression screen',   when:'18 Jun · 10:02 AM',status:'pending'   },
];

// ══ LIBRARY TABLE ═════════════════════════════════════════════════════════════
const FormRow = ({ form, onOpen, onDup, onDel }) => {
  const [hov, hp] = useHover();
  const isMobile = useIsMobile();
  const cols = '1fr 130px 120px 110px 120px 30px';
  if (isMobile) return (
    <div {...hp} onClick={() => onOpen(form.id)} style={{ display:'flex', alignItems:'center', gap:11, padding:'11px 14px',
      borderBottom:'1px solid var(--border)', cursor:'pointer', background: hov ? 'var(--accent)' : 'transparent', transition:'background 120ms' }}>
      <span style={{ width:34, height:34, borderRadius:'var(--radius-md)', flexShrink:0, background:'var(--primary-subtle)',
        display:'flex', alignItems:'center', justifyContent:'center' }}><Icon name="file-text" size={16} color="var(--primary)" /></span>
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:13.5, fontWeight:500, color:'var(--fg)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{form.name}</div>
        <div style={{ fontSize:12, color:'var(--fg-tertiary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{form.category} · {form.submissions.toLocaleString()} submissions</div>
      </div>
      <Badge status={form.status === 'published' ? 'active' : 'draft'} label={form.status === 'published' ? 'Published' : 'Draft'} />
      <RowMenu onOpen={() => onOpen(form.id)} onDup={() => onDup(form.id)} onDel={() => onDel(form.id)} />
    </div>
  );
  return (
    <div {...hp} onClick={() => onOpen(form.id)} style={{ display:'grid', gridTemplateColumns:cols, gap:'0 12px', padding:'0 18px',
      minHeight:62, alignItems:'center', borderBottom:'1px solid var(--border)', cursor:'pointer',
      background: hov ? 'var(--accent)' : 'transparent', transition:'background 120ms' }}>
      <div style={{ display:'flex', alignItems:'center', gap:11, minWidth:0, padding:'10px 0' }}>
        <span style={{ width:34, height:34, borderRadius:'var(--radius-md)', flexShrink:0, background:'var(--primary-subtle)',
          display:'flex', alignItems:'center', justifyContent:'center' }}><Icon name="file-text" size={16} color="var(--primary)" /></span>
        <div style={{ minWidth:0 }}>
          <div style={{ fontSize:13.5, fontWeight:500, color:'var(--fg)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{form.name}</div>
          <div style={{ fontSize:12, color:'var(--fg-tertiary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{form.desc}</div>
        </div>
      </div>
      <div><Badge status={FORM_CAT_C[form.category] || 'draft'} label={form.category} /></div>
      <div><Badge status={form.status === 'published' ? 'active' : 'draft'} label={form.status === 'published' ? 'Published' : 'Draft'} /></div>
      <div style={{ fontSize:13, color:'var(--fg-secondary)', fontFamily:'var(--font-mono)' }}>{form.submissions.toLocaleString()}</div>
      <div style={{ fontSize:12.5, color:'var(--fg-secondary)' }}>{form.updated}</div>
      <RowMenu onOpen={() => onOpen(form.id)} onDup={() => onDup(form.id)} onDel={() => onDel(form.id)} />
    </div>
  );
};

const RowMenu = ({ onOpen, onDup, onDel }) => {
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [open]);
  return (
    <div style={{ position:'relative', display:'flex', justifyContent:'flex-end' }}>
      <button onClick={(e) => { e.stopPropagation(); setOpen(o => !o); }} style={{ width:28, height:28, borderRadius:'var(--radius-sm)',
        border:'none', background:'transparent', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', color:'var(--fg-tertiary)' }}>
        <Icon name="more-horizontal" size={16} />
      </button>
      {open && (
        <div onClick={(e) => e.stopPropagation()} style={{ position:'absolute', top:30, right:0, zIndex:50, width:150,
          background:'var(--popover)', border:'1px solid var(--border)', borderRadius:'var(--radius-md)', boxShadow:'var(--shadow-lg)', padding:5 }}>
          {[['edit-2','Edit',onOpen],['copy','Duplicate',onDup]].map(([ic, lbl, fn]) => (
            <button key={lbl} onClick={() => { setOpen(false); fn(); }} style={menuItem}><Icon name={ic} size={13} />{lbl}</button>
          ))}
          <div style={{ height:1, background:'var(--border)', margin:'4px 0' }} />
          <button onClick={() => { setOpen(false); onDel(); }} style={{ ...menuItem, color:'var(--status-error)' }}><Icon name="trash-2" size={13} />Delete</button>
        </div>
      )}
    </div>
  );
};
const menuItem = { display:'flex', alignItems:'center', gap:9, width:'100%', padding:'7px 9px', border:'none', background:'transparent',
  cursor:'pointer', fontFamily:'var(--font-ui)', fontSize:13, color:'var(--fg)', borderRadius:'var(--radius-sm)', textAlign:'left' };

const Library = ({ forms, onOpen, onDup, onDel, onNew, onNavigate }) => {
  const [tab, setTab] = React.useState('all');
  const [q, setQ] = React.useState('');
  const isMobile = useIsMobile();
  const filtered = forms.filter(f =>
    (tab === 'all' || (tab === 'published' && f.status === 'published') || (tab === 'draft' && f.status === 'draft')) &&
    (!q.trim() || f.name.toLowerCase().includes(q.toLowerCase()) || f.desc.toLowerCase().includes(q.toLowerCase())));
  const [sort, onSort] = useSort();
  const sorted = sort ? applySort(filtered, sort, {
    form: (f) => f.name || '',
    category: (f) => f.category || '',
    status: (f) => f.status || '',
    submissions: (f) => f.submissions || 0,
    updated: (f) => f.updated || '',
  }) : filtered;
  const totalSub = forms.reduce((a, f) => a + f.submissions, 0);
  return (
    <div style={{ padding:'28px 28px 48px' }}>
      <PageHeader title="Forms" subtitle="Build and manage custom forms for intake, clinical workflows and surveys" settingsCat="forms" onNavigate={onNavigate}>
        <Button variant="primary" icon="plus" size="sm" onClick={() => onNew()}>Create form</Button>
      </PageHeader>

      <div style={{ display:'flex', gap:14, marginBottom:22 }}>
        <StatCard icon="file-text" value={forms.length} label="Total forms" />
        <StatCard icon="check-circle" value={forms.filter(f => f.status === 'published').length} label="Published" />
        <StatCard icon="edit-3" value={forms.filter(f => f.status === 'draft').length} label="Drafts" />
        <StatCard icon="inbox" value={totalSub.toLocaleString()} label="Total submissions" />
      </div>

      <div style={{ display:'flex', gap:10, marginBottom:16, alignItems:'center', flexWrap:'wrap' }}>
        <Tabs items={[{id:'all',label:'All',count:forms.length},{id:'published',label:'Published',count:forms.filter(f=>f.status==='published').length},{id:'draft',label:'Drafts',count:forms.filter(f=>f.status==='draft').length}]} active={tab} onChange={setTab} />
        <div style={{ flex:1 }} />
        <div style={{ display:'flex', alignItems:'center', gap:7, background:'var(--bg-surface)', border:'1px solid var(--input)', borderRadius:'var(--radius-md)', padding:'7px 11px', width: isMobile ? undefined : 230, flex: isMobile ? '1 1 150px' : undefined }}>
          <Icon name="search" size={14} color="var(--fg-tertiary)" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search forms…" style={{ border:'none', outline:'none', fontFamily:'var(--font-ui)', fontSize:13, color:'var(--fg)', background:'transparent', flex:1, minWidth:0 }} />
        </div>
        <FilterBtn>Filter</FilterBtn>
      </div>

      <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'visible' }}>
        {!isMobile && <div style={{ display:'grid', gridTemplateColumns:'1fr 130px 120px 110px 120px 30px', gap:'0 12px', padding:'0 18px', height:40, alignItems:'center', borderBottom:'1px solid var(--border)' }}>
          <SortTH label="Form" sortKey="form" sort={sort} onSort={onSort} />
          <SortTH label="Category" sortKey="category" sort={sort} onSort={onSort} />
          <SortTH label="Status" sortKey="status" sort={sort} onSort={onSort} />
          <SortTH label="Submissions" sortKey="submissions" sort={sort} onSort={onSort} />
          <SortTH label="Updated" sortKey="updated" sort={sort} onSort={onSort} />
          <div />
        </div>}
        {sorted.map(form => <FormRow key={form.id} form={form} onOpen={onOpen} onDup={onDup} onDel={onDel} />)}
        {!filtered.length && <div style={{ padding:'40px', textAlign:'center', color:'var(--fg-tertiary)', fontSize:13.5 }}>No forms match your search.</div>}
      </div>
    </div>
  );
};

// ══ TEMPLATE GALLERY ══════════════════════════════════════════════════════════
const TemplateCard = ({ tpl, onPick }) => {
  const [hov, hp] = useHover();
  const fieldCount = tpl.fields.filter(f => !['heading','paragraph','section','divider'].includes(f.type)).length;
  return (
    <button {...hp} onClick={() => onPick(tpl)} style={{ textAlign:'left', display:'flex', flexDirection:'column', gap:12, padding:'18px',
      background:'var(--bg-surface)', border:`1px solid ${hov ? 'var(--border-strong)' : 'var(--border)'}`, borderRadius:'var(--radius-xl)',
      cursor:'pointer', boxShadow: hov ? 'var(--shadow-md)' : 'var(--shadow-sm)', transform: hov ? 'translateY(-2px)' : 'none',
      transition:'transform 140ms ease, box-shadow 140ms ease, border-color 140ms ease', fontFamily:'var(--font-ui)' }}>
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between' }}>
        <span style={{ width:40, height:40, borderRadius:'var(--radius-lg)', background:'var(--primary-subtle)', display:'flex', alignItems:'center', justifyContent:'center' }}>
          <Icon name={tpl.icon} size={19} color={tpl.color} />
        </span>
        <span style={{ fontSize:11, fontWeight:600, padding:'3px 9px', borderRadius:9999, background:'var(--muted)', color:'var(--fg-secondary)' }}>{tpl.cat}</span>
      </div>
      <div>
        <div style={{ fontSize:14.5, fontWeight:600, color:'var(--fg)', marginBottom:3 }}>{tpl.name}</div>
        <div style={{ fontSize:12.5, color:'var(--fg-secondary)', lineHeight:1.5 }}>{tpl.desc}</div>
      </div>
      <div style={{ display:'flex', alignItems:'center', gap:6, fontSize:12, color:'var(--fg-tertiary)', marginTop:'auto' }}>
        <Icon name={tpl.id === 'tpl-blank' ? 'plus' : 'list'} size={13} />
        {tpl.id === 'tpl-blank' ? 'Empty canvas' : `${fieldCount} fields`}
        <span style={{ marginLeft:'auto', display:'inline-flex', alignItems:'center', gap:4, color: hov ? 'var(--primary)' : 'var(--fg-tertiary)', fontWeight:500 }}>Use <Icon name="arrow-right" size={13} /></span>
      </div>
    </button>
  );
};

const Templates = ({ onPick, onNavigate }) => (
  <div style={{ padding:'28px 28px 48px' }}>
    <PageHeader title="Templates" subtitle="Start from a ready-made form and customise it to your clinic" settingsCat="forms" onNavigate={onNavigate} />
    <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(264px, 1fr))', gap:16 }}>
      {FORM_TEMPLATES.map(tpl => <TemplateCard key={tpl.id} tpl={tpl} onPick={onPick} />)}
    </div>
  </div>
);

// ══ SUBMISSIONS ═══════════════════════════════════════════════════════════════
const Submissions = ({ onNavigate }) => {
  const cols = '1fr 1fr 160px 120px 30px';
  const [sort, onSort] = useSort();
  const rows = sort ? applySort(SUBMISSIONS, sort, {
    patient: (s) => s.patient || '',
    form: (s) => s.form || '',
    when: (s) => s.when || '',
    status: (s) => s.status || '',
  }) : SUBMISSIONS;
  return (
    <div style={{ padding:'28px 28px 48px' }}>
      <PageHeader title="Submissions" subtitle="Responses collected from published forms, linked to patient records" settingsCat="forms" onNavigate={onNavigate}>
        <Button variant="secondary" icon="download" size="sm">Export</Button>
      </PageHeader>
      <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
        <div style={{ display:'grid', gridTemplateColumns:cols, gap:'0 12px', padding:'0 18px', height:40, alignItems:'center', borderBottom:'1px solid var(--border)' }}>
          <SortTH label="Patient" sortKey="patient" sort={sort} onSort={onSort} />
          <SortTH label="Form" sortKey="form" sort={sort} onSort={onSort} />
          <SortTH label="Submitted" sortKey="when" sort={sort} onSort={onSort} />
          <SortTH label="Status" sortKey="status" sort={sort} onSort={onSort} />
          <div />
        </div>
        {rows.map((s, i) => (
          <div key={s.id} style={{ display:'grid', gridTemplateColumns:cols, gap:'0 12px', padding:'0 18px', height:56, alignItems:'center',
            borderBottom: i < rows.length - 1 ? '1px solid var(--border)' : 'none', cursor:'pointer' }}>
            <div style={{ display:'flex', alignItems:'center', gap:9 }}><Avatar name={s.patient} size={28} /><span style={{ fontSize:13.5, fontWeight:500, color:'var(--fg)' }}>{s.patient}</span></div>
            <div style={{ fontSize:13, color:'var(--fg-secondary)' }}>{s.form}</div>
            <div style={{ fontSize:12.5, color:'var(--fg-secondary)' }}>{s.when}</div>
            <div><Badge status={s.status} label={s.status === 'completed' ? 'Completed' : 'Pending'} /></div>
            <div style={{ display:'flex', justifyContent:'flex-end' }}><Icon name="chevron-right" size={15} color="var(--fg-tertiary)" /></div>
          </div>
        ))}
      </div>
    </div>
  );
};

// ══ TEMPLATE PICKER MODAL ═════════════════════════════════════════════════════
const TemplatePicker = ({ onPick, onClose }) => (
  <div onClick={onClose} style={{ position:'fixed', inset:0, zIndex:300, background:'var(--bg-overlay)', backdropFilter:'blur(2px)',
    display:'flex', alignItems:'center', justifyContent:'center', padding:24 }}>
    <div onClick={(e) => e.stopPropagation()} style={{ width:'min(820px, 100%)', maxHeight:'86vh', display:'flex', flexDirection:'column',
      background:'var(--popover)', border:'1px solid var(--border)', borderRadius:'var(--radius-2xl)', boxShadow:'var(--shadow-2xl)', overflow:'hidden' }}>
      <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', padding:'20px 24px 16px', borderBottom:'1px solid var(--border)' }}>
        <div>
          <h3 style={{ margin:0, fontFamily:'var(--font-display)', fontSize:19, fontWeight:600, color:'var(--fg)', letterSpacing:'-0.01em' }}>Create a form</h3>
          <p style={{ margin:'4px 0 0', fontSize:13, color:'var(--fg-secondary)' }}>Start from a template or a blank canvas</p>
        </div>
        <button onClick={onClose} style={{ width:30, height:30, borderRadius:'var(--radius-md)', border:'1px solid var(--border)', background:'var(--bg-surface)', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', color:'var(--fg-secondary)' }}><Icon name="x" size={15} /></button>
      </div>
      <div style={{ flex:1, overflowY:'auto', padding:'20px 24px 24px' }}>
        <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(232px, 1fr))', gap:14 }}>
          {FORM_TEMPLATES.map(tpl => <TemplateCard key={tpl.id} tpl={tpl} onPick={onPick} />)}
        </div>
      </div>
    </div>
  </div>
);

// ══ MAIN SCREEN ═══════════════════════════════════════════════════════════════
const FormsScreen = ({ route = 'overview', onNavigate }) => {
  const [forms, setForms] = React.useState(() => formStore.load());
  const [editingId, setEditingId] = React.useState(null);
  const [picking, setPicking] = React.useState(false);

  const persist = (next) => { setForms(next); formStore.save(next); };
  const open = (id) => setEditingId(id);

  const createFrom = (tpl) => {
    setPicking(false);
    const isBlank = !tpl || tpl.id === 'tpl-blank';
    const nf = {
      id: uid('frm'),
      name: isBlank ? 'Untitled form' : tpl.name,
      desc: isBlank ? '' : tpl.desc,
      category: isBlank ? 'Intake' : (tpl.cat === 'General' ? 'Intake' : tpl.cat),
      status: 'draft', updated: todayStr(), submissions: 0,
      fields: tpl ? deepClone(tpl.fields) : [],
    };
    persist([nf, ...forms]);
    setEditingId(nf.id);
    if (window.logAudit) window.logAudit({ action: 'created', resourceType: 'Forms', resource: nf.name, page: 'Forms › Templates', summary: `Created form "${nf.name}"` });
  };

  const dup = (id) => {
    const src = forms.find(f => f.id === id); if (!src) return;
    const copy = { ...deepClone(src), id: uid('frm'), name: src.name + ' (copy)', status:'draft', submissions:0, updated: todayStr() };
    persist([copy, ...forms]);
    if (window.logAudit) window.logAudit({ action: 'created', resourceType: 'Forms', resource: copy.name, page: 'Forms › Templates', summary: `Duplicated form "${src.name}"` });
  };
  const del = (id) => {
    const f = forms.find(x => x.id === id);
    persist(forms.filter(x => x.id !== id));
    if (window.logAudit && f) window.logAudit({ action: 'deleted', resourceType: 'Forms', resource: f.name, page: 'Forms › Templates', summary: `Deleted form "${f.name}"` });
  };
  const commit = (updated) => {
    persist(forms.map(f => f.id === updated.id ? { ...updated, updated: todayStr() } : f));
    if (window.logAudit) window.logAudit({ action: 'changed', resourceType: 'Forms', resource: updated.name, page: `Forms › ${updated.name}`, summary: `Edited form "${updated.name}"` });
  };

  // Builder open → full-area takeover
  const editing = forms.find(f => f.id === editingId);
  if (editing) {
    return <FormBuilder initialForm={editing} onCommit={commit} onClose={() => setEditingId(null)} />;
  }

  const body = route === 'templates' ? <Templates onPick={createFrom} onNavigate={onNavigate} />
    : route === 'submissions' ? <Submissions onNavigate={onNavigate} />
    : <Library forms={forms} onOpen={open} onDup={dup} onDel={del} onNew={() => setPicking(true)} onNavigate={onNavigate} />;

  return <>{body}{picking && <TemplatePicker onPick={createFrom} onClose={() => setPicking(false)} />}</>;
};

Object.assign(window, { FormsScreen });
