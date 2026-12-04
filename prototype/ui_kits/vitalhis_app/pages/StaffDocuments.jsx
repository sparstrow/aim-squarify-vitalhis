// pages/StaffDocuments.jsx — Staff profile "Documents" tab (Documents & Forms).
// Two lanes over one file store: Documents (uploaded evidence: IDs, licenses,
// clearances) and Forms & policies (things pushed to staff to complete/sign).
// A form's file-answer that maps to a document type spawns a Documents row with
// source:'form' — files are stored/verified/expiry-tracked once but reachable
// from either lane. See docs/staff/README.md.
// Globals in: Icon, Button, Badge, Avatar, useHover (shared) · IconBtn, Chip, Field,
//   TextInput, Select, SectionLabel, uid, deepClone (LocationKit) · StaffDialog,
//   STAFF_DOC_CATS, STAFF_DOC_TYPES, docType, docRequiredFor, isClinical, DOC_STATUS,
//   docExpiryState, docSatisfied, STAFF_FORM_LIBRARY, formLib, FORM_KIND, FORMTASK_STATUS,
//   fmtISO, TODAY_ISO (StaffKit) · DatePicker (DS bundle)
// Exports to window: StaffDocumentsTab, staffDocProgress

const { DatePicker: DocDatePicker } = window.VitalHISDesignSystem_865c6e || {};
const DOC_TODAY_LABEL = fmtISO(TODAY_ISO);

// ── shared status / expiry chips ──────────────────────────────────────────────
const ExpiryChip = ({ iso }) => {
  const st = docExpiryState(iso);
  if (!st) return null;
  if (st === 'expired')  return <span style={{ display:'inline-flex', alignItems:'center', gap:4, fontSize:11, fontWeight:600, padding:'2px 8px', borderRadius:9999, background:'var(--status-error-subtle)', color:'var(--status-error)' }}><Icon name="alert-circle" size={11} />Expired {fmtISO(iso)}</span>;
  if (st === 'expiring') return <span style={{ display:'inline-flex', alignItems:'center', gap:4, fontSize:11, fontWeight:600, padding:'2px 8px', borderRadius:9999, background:'var(--status-warning-subtle)', color:'var(--status-warning)' }}><Icon name="clock" size={11} />Expires {fmtISO(iso)}</span>;
  return <span style={{ fontSize:11, color:'var(--fg-tertiary)' }}>Valid to {fmtISO(iso)}</span>;
};

// ── completeness progress (also read by the tab count / warn) ─────────────────
const staffDocProgress = (m) => {
  const docs = m.documents || [];
  const reqDocs = docRequiredFor(m);
  const docDone = reqDocs.filter(t => docSatisfied(docs.find(d => d.typeId === t.id))).length;
  const reqTasks = (m.formTasks || []).filter(t => t.req);
  const taskDone = reqTasks.filter(t => t.status === 'completed').length;
  const total = reqDocs.length + reqTasks.length;
  const done = docDone + taskDone;
  const expired = docs.filter(d => docExpiryState(d.expiry) === 'expired').length;
  const pendingReview = docs.filter(d => d.status === 'pending').length;
  const openTasks = (m.formTasks || []).filter(t => t.status !== 'completed').length;
  return { done, total, docDone, reqDocsN: reqDocs.length, taskDone, reqTasksN: reqTasks.length, expired, pendingReview, openTasks };
};

const CompletenessBar = ({ p }) => {
  const pct = p.total ? Math.round(p.done / p.total * 100) : 100;
  const complete = p.done >= p.total;
  return (
    <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', padding:'16px 18px', marginBottom:14 }}>
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:12, marginBottom:11, flexWrap:'wrap' }}>
        <div style={{ display:'flex', alignItems:'center', gap:9 }}>
          <span style={{ width:30, height:30, borderRadius:'var(--radius-md)', display:'flex', alignItems:'center', justifyContent:'center',
            background: complete ? 'var(--status-success-subtle)' : 'var(--primary-subtle)' }}>
            <Icon name={complete ? 'check-circle' : 'clipboard'} size={16} color={complete ? 'var(--status-success)' : 'var(--primary)'} />
          </span>
          <div>
            <div style={{ fontSize:13.5, fontWeight:600, color:'var(--fg)' }}>{complete ? 'Onboarding complete' : `${p.done} of ${p.total} required items complete`}</div>
            <div style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>{p.docDone}/{p.reqDocsN} documents · {p.taskDone}/{p.reqTasksN} forms &amp; policies</div>
          </div>
        </div>
        <div style={{ display:'flex', gap:7, flexWrap:'wrap' }}>
          {p.expired > 0 && <span style={{ display:'inline-flex', alignItems:'center', gap:5, fontSize:11.5, fontWeight:600, padding:'4px 10px', borderRadius:9999, background:'var(--status-error-subtle)', color:'var(--status-error)' }}><Icon name="alert-circle" size={12} />{p.expired} expired</span>}
          {p.pendingReview > 0 && <span style={{ display:'inline-flex', alignItems:'center', gap:5, fontSize:11.5, fontWeight:600, padding:'4px 10px', borderRadius:9999, background:'var(--status-warning-subtle)', color:'var(--status-warning)' }}><Icon name="clock" size={12} />{p.pendingReview} to review</span>}
        </div>
      </div>
      <div style={{ height:7, borderRadius:9999, background:'var(--muted)', overflow:'hidden' }}>
        <div style={{ height:'100%', width:pct + '%', borderRadius:9999, background: complete ? 'var(--status-success)' : 'var(--primary)', transition:'width 300ms ease' }} />
      </div>
    </div>
  );
};

// ── source badge (Direct vs via a form) ───────────────────────────────────────
const SourceBadge = ({ doc, onJump }) => {
  if (doc.source !== 'form') return <span style={{ fontSize:10.5, fontWeight:600, letterSpacing:'.03em', padding:'2px 7px', borderRadius:9999, background:'var(--muted)', color:'var(--fg-tertiary)' }}>DIRECT</span>;
  const task = onJump;
  return <span onClick={task ? (e) => { e.stopPropagation(); task(); } : undefined} title={doc.fieldLabel || 'Captured by a form'}
    style={{ display:'inline-flex', alignItems:'center', gap:4, fontSize:10.5, fontWeight:600, letterSpacing:'.03em', padding:'2px 7px', borderRadius:9999,
      background:'var(--primary-subtle)', color:'var(--primary)', cursor: task ? 'pointer' : 'default' }}><Icon name="file-text" size={10} />VIA FORM</span>;
};

// ── one uploaded document ─────────────────────────────────────────────────────
const DocRow = ({ doc, highlight, onView, onVerify, onReject, onReplace, onDelete, onJumpForm }) => {
  const [hov, hp] = useHover();
  const t = docType(doc.typeId);
  const st = DOC_STATUS[doc.status] || DOC_STATUS.pending;
  const rejected = doc.status === 'rejected';
  return (
    <div {...hp} style={{ display:'flex', alignItems:'flex-start', gap:12, padding:'12px 14px', borderRadius:'var(--radius-lg)',
      border:`1px solid ${highlight ? 'var(--primary)' : 'var(--border)'}`, background: highlight ? 'var(--primary-subtle)' : hov ? 'var(--accent)' : 'var(--bg-surface)',
      transition:'background 120ms, border-color 200ms', boxShadow: highlight ? '0 0 0 3px rgba(2,135,197,.12)' : 'none' }}>
      <span style={{ width:38, height:38, borderRadius:'var(--radius-md)', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center',
        background: rejected ? 'var(--status-error-subtle)' : 'var(--muted)' }}>
        <Icon name={t.icon} size={17} color={rejected ? 'var(--status-error)' : 'var(--fg-secondary)'} />
      </span>
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap', marginBottom:3 }}>
          <span style={{ fontSize:13.5, fontWeight:600, color:'var(--fg)' }}>{t.label}</span>
          <Badge status={st.badge} label={st.label} />
          <SourceBadge doc={doc} onJump={doc.source === 'form' && onJumpForm ? onJumpForm : null} />
        </div>
        <div style={{ display:'flex', alignItems:'center', gap:8, fontSize:12, color:'var(--fg-secondary)', minWidth:0, marginBottom: (doc.expiry || doc.authority || rejected) ? 4 : 0 }}>
          <Icon name="paperclip" size={12} color="var(--fg-tertiary)" style={{ flexShrink:0 }} />
          <span style={{ whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{doc.file}</span>
          {doc.size && <span style={{ color:'var(--fg-tertiary)', flexShrink:0 }}>· {doc.size}</span>}
          {doc.uploaded && <span style={{ color:'var(--fg-tertiary)', flexShrink:0 }}>· {doc.uploaded}</span>}
        </div>
        <div style={{ display:'flex', alignItems:'center', gap:10, flexWrap:'wrap' }}>
          {doc.expiry && <ExpiryChip iso={doc.expiry} />}
          {doc.authority && <span style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>{doc.authority}{doc.ref ? ` · ${doc.ref}` : ''}</span>}
        </div>
        {rejected && doc.rejectReason && (
          <div style={{ marginTop:7, fontSize:12, color:'var(--status-error)', background:'var(--status-error-subtle)', padding:'7px 10px', borderRadius:'var(--radius-sm)', lineHeight:1.45 }}>
            <strong>Rejected:</strong> {doc.rejectReason}
          </div>
        )}
      </div>
      <div style={{ display:'flex', gap:5, flexShrink:0 }}>
        {doc.status === 'pending' && <>
          <IconBtn icon="check" size={28} title="Verify" onClick={() => onVerify(doc.id)} />
          <IconBtn icon="x" size={28} title="Reject" danger onClick={() => onReject(doc)} />
        </>}
        <IconBtn icon="eye" size={28} title="View" onClick={() => onView(doc)} />
        <IconBtn icon="upload" size={28} title="Replace" onClick={() => onReplace(doc)} />
        <IconBtn icon="trash-2" size={28} title="Delete" danger onClick={() => onDelete(doc)} />
      </div>
    </div>
  );
};

// ── a required type with nothing uploaded yet ─────────────────────────────────
const MissingRow = ({ t, onUpload }) => (
  <div style={{ display:'flex', alignItems:'center', gap:12, padding:'12px 14px', borderRadius:'var(--radius-lg)', border:'1px dashed var(--border-strong)', background:'var(--bg-subtle)' }}>
    <span style={{ width:38, height:38, borderRadius:'var(--radius-md)', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center', background:'var(--muted)' }}>
      <Icon name={t.icon} size={17} color="var(--fg-tertiary)" />
    </span>
    <div style={{ flex:1, minWidth:0 }}>
      <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:2 }}>
        <span style={{ fontSize:13.5, fontWeight:600, color:'var(--fg)' }}>{t.label}</span>
        <span style={{ fontSize:10, fontWeight:700, letterSpacing:'.04em', padding:'2px 7px', borderRadius:9999, background:'var(--status-error-subtle)', color:'var(--status-error)' }}>REQUIRED</span>
      </div>
      <div style={{ fontSize:12, color:'var(--fg-tertiary)' }}>Not uploaded yet</div>
    </div>
    <Button variant="secondary" size="sm" icon="upload" onClick={() => onUpload(t.id)}>Upload</Button>
  </div>
);

// ── Documents lane ────────────────────────────────────────────────────────────
const DocumentsLane = ({ m, highlight, onUpload, onView, onVerify, onReject, onReplace, onDelete, onJumpForm }) => {
  const docs = m.documents || [];
  const reqIds = docRequiredFor(m).map(t => t.id);
  const missing = reqIds.filter(id => !docs.some(d => d.typeId === id)).map(docType);
  const byCat = STAFF_DOC_CATS.map(c => ({ c, docs: docs.filter(d => docType(d.typeId).cat === c.id) })).filter(g => g.docs.length);
  const empty = docs.length === 0 && missing.length === 0;
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
      {missing.length > 0 && (
        <div>
          <div style={{ fontSize:11, fontWeight:600, textTransform:'uppercase', letterSpacing:'.06em', color:'var(--status-error)', marginBottom:9 }}>Missing required</div>
          <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
            {missing.map(t => <MissingRow key={t.id} t={t} onUpload={onUpload} />)}
          </div>
        </div>
      )}
      {byCat.map(({ c, docs }) => (
        <div key={c.id}>
          <div style={{ fontSize:11, fontWeight:600, textTransform:'uppercase', letterSpacing:'.06em', color:'var(--fg-tertiary)', marginBottom:9 }}>{c.label}</div>
          <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
            {docs.map(d => <DocRow key={d.id} doc={d} highlight={highlight === d.id}
              onView={onView} onVerify={onVerify} onReject={onReject} onReplace={onReplace} onDelete={onDelete}
              onJumpForm={() => onJumpForm(d.formTaskId)} />)}
          </div>
        </div>
      ))}
      {empty && (
        <div style={{ padding:'44px 16px', textAlign:'center', color:'var(--fg-tertiary)', fontSize:13, background:'var(--bg-surface)', border:'1px dashed var(--border)', borderRadius:'var(--radius-xl)' }}>
          No documents on file yet.
        </div>
      )}
    </div>
  );
};

// ── Forms & policies lane ─────────────────────────────────────────────────────
const FormTaskRow = ({ task, docs, onComplete, onView, onRemind, onDelete, onJumpDoc }) => {
  const [hov, hp] = useHover();
  const k = FORM_KIND[task.kind] || FORM_KIND.form;
  const st = FORMTASK_STATUS[task.status] || FORMTASK_STATUS.pending;
  const done = task.status === 'completed';
  const overdue = !done && task.due && task.due < TODAY_ISO;
  const atts = (task.attachments || []).map(typeId => docs.find(d => d.typeId === typeId && d.formTaskId === task.id) || docs.find(d => d.typeId === typeId)).filter(Boolean);
  return (
    <div {...hp} style={{ display:'flex', alignItems:'flex-start', gap:12, padding:'12px 14px', borderRadius:'var(--radius-lg)', border:'1px solid var(--border)',
      background: hov ? 'var(--accent)' : 'var(--bg-surface)', transition:'background 120ms' }}>
      <span style={{ width:38, height:38, borderRadius:'var(--radius-md)', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center',
        background: done ? 'var(--status-success-subtle)' : 'var(--muted)' }}>
        <Icon name={done ? 'check' : k.icon} size={17} color={done ? 'var(--status-success)' : 'var(--fg-secondary)'} />
      </span>
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap', marginBottom:3 }}>
          <span style={{ fontSize:13.5, fontWeight:600, color:'var(--fg)' }}>{task.name}</span>
          <span style={{ display:'inline-flex', alignItems:'center', gap:4, fontSize:10.5, fontWeight:600, letterSpacing:'.03em', padding:'2px 7px', borderRadius:9999, background:'var(--muted)', color:'var(--fg-tertiary)' }}><Icon name={k.icon} size={10} />{k.label.toUpperCase()}</span>
          {task.req && <span style={{ fontSize:10, fontWeight:700, letterSpacing:'.04em', padding:'2px 7px', borderRadius:9999, background:'var(--primary-subtle)', color:'var(--primary)' }}>REQUIRED</span>}
          <Badge status={st.badge} label={done ? k.doneVerb : st.label} />
        </div>
        <div style={{ fontSize:12, color:'var(--fg-tertiary)' }}>
          {done
            ? <>{k.doneVerb} {fmtISO(task.completedOn)}{task.version ? ` · ${task.version}` : ''}</>
            : <span style={{ color: overdue ? 'var(--status-error)' : 'var(--fg-tertiary)' }}>
                {task.assigned ? `Assigned ${task.assigned}` : ''}{task.due ? `${task.assigned ? ' · ' : ''}${overdue ? 'Overdue — due' : 'Due'} ${fmtISO(task.due)}` : ''}
              </span>}
        </div>
        {atts.length > 0 && (
          <div style={{ display:'flex', flexWrap:'wrap', gap:6, marginTop:8 }}>
            {atts.map(d => (
              <button key={d.id} onClick={() => onJumpDoc(d.id)} title="Open in Documents"
                style={{ display:'inline-flex', alignItems:'center', gap:6, fontSize:11.5, fontWeight:500, padding:'4px 9px', borderRadius:9999,
                  background:'var(--primary-subtle)', color:'var(--primary)', border:'none', cursor:'pointer', fontFamily:'var(--font-ui)' }}>
                <Icon name="paperclip" size={11} />{d.file}<Icon name="arrow-up-right" size={11} />
              </button>
            ))}
          </div>
        )}
      </div>
      <div style={{ display:'flex', gap:5, flexShrink:0 }}>
        {done
          ? <IconBtn icon="eye" size={28} title="View response" onClick={() => onView(task)} />
          : <>
              <Button variant="primary" size="sm" icon="edit-3" onClick={() => onComplete(task)}>{k.verb}</Button>
              <IconBtn icon="bell" size={28} title="Send reminder" onClick={() => onRemind(task)} />
            </>}
        <IconBtn icon="trash-2" size={28} title="Remove" danger onClick={() => onDelete(task)} />
      </div>
    </div>
  );
};

const FormsLane = ({ m, onAssign, onComplete, onView, onRemind, onDelete, onJumpDoc }) => {
  const tasks = m.formTasks || [];
  const open = tasks.filter(t => t.status !== 'completed');
  const done = tasks.filter(t => t.status === 'completed');
  const docs = m.documents || [];
  const group = (title, list) => list.length > 0 && (
    <div>
      <div style={{ fontSize:11, fontWeight:600, textTransform:'uppercase', letterSpacing:'.06em', color:'var(--fg-tertiary)', marginBottom:9 }}>{title}</div>
      <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
        {list.map(t => <FormTaskRow key={t.id} task={t} docs={docs} onComplete={onComplete} onView={onView} onRemind={onRemind} onDelete={onDelete} onJumpDoc={onJumpDoc} />)}
      </div>
    </div>
  );
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
      {group('Outstanding', open)}
      {group('Completed', done)}
      {tasks.length === 0 && (
        <div style={{ padding:'44px 16px', textAlign:'center', color:'var(--fg-tertiary)', fontSize:13, background:'var(--bg-surface)', border:'1px dashed var(--border)', borderRadius:'var(--radius-xl)' }}>
          No forms or policies assigned yet.
        </div>
      )}
    </div>
  );
};

// ═══ MODALS ═══════════════════════════════════════════════════════════════════
const FauxDrop = ({ file, onPick }) => (
  <button onClick={onPick} style={{ width:'100%', border:'1.5px dashed var(--border-strong)', borderRadius:'var(--radius-md)', background:'var(--bg-subtle)',
    padding:'20px 16px', display:'flex', flexDirection:'column', alignItems:'center', gap:7, cursor:'pointer', fontFamily:'var(--font-ui)' }}>
    <Icon name={file ? 'file-text' : 'upload-cloud'} size={22} color={file ? 'var(--primary)' : 'var(--fg-tertiary)'} />
    {file
      ? <div style={{ fontSize:13, fontWeight:500, color:'var(--fg)' }}>{file}</div>
      : <div style={{ fontSize:13, color:'var(--fg-secondary)' }}><span style={{ color:'var(--primary)', fontWeight:500 }}>Click to upload</span> or drag and drop</div>}
    <div style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>{file ? 'Click to choose a different file' : 'PDF, JPG, PNG · up to 10 MB'}</div>
  </button>
);

const DocUploadModal = ({ member, presetType, replacing, onClose, onSave }) => {
  const [f, setF] = React.useState(() => ({
    typeId: replacing ? replacing.typeId : (presetType || docRequiredFor(member).map(t => t.id).find(id => !(member.documents || []).some(d => d.typeId === id)) || 'gov-id'),
    file: replacing ? '' : '', issue:'', expiry:'', authority: replacing?.authority || '', ref: replacing?.ref || '',
  }));
  const set = (k) => (v) => setF(s => ({ ...s, [k]: v?.target ? v.target.value : v }));
  const t = docType(f.typeId);
  const pickFile = () => setF(s => ({ ...s, file: t.label.toLowerCase().replace(/[^a-z]+/g, '-') + '.pdf' }));
  const save = () => onSave({
    id: replacing ? replacing.id : uid('doc'),
    typeId: f.typeId, source: replacing ? replacing.source : 'direct',
    file: f.file || (t.label.toLowerCase().replace(/[^a-z]+/g, '-') + '.pdf'), size:'1.1 MB',
    status:'pending', uploaded: DOC_TODAY_LABEL, issue:f.issue, expiry:f.expiry, authority:f.authority, ref:f.ref,
    ...(replacing && replacing.source === 'form' ? { formTaskId: replacing.formTaskId, fieldLabel: replacing.fieldLabel } : {}),
  });
  const opts = STAFF_DOC_TYPES.filter(x => !x.clinicalOnly || isClinical(member));
  return (
    <StaffDialog title={replacing ? `Replace ${t.label}` : 'Upload document'} width={480}
      subtitle={replacing ? 'The new file replaces the old one and returns to pending review.' : `Add a document to ${member.name.split(' ')[0]}'s file`}
      onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="upload" onClick={save}>{replacing ? 'Replace file' : 'Upload'}</Button>
      </>}>
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:14 }}>
        <Field label="Document type" required span={2}>
          {replacing
            ? <div style={{ ...FIELD_INPUT, display:'flex', alignItems:'center', gap:8, color:'var(--fg)', background:'var(--muted)' }}><Icon name={t.icon} size={14} color="var(--fg-tertiary)" />{t.label}</div>
            : <Select value={f.typeId} onChange={set('typeId')} options={opts.map(x => ({ value:x.id, label:x.label }))} />}
        </Field>
        <div style={{ gridColumn:'span 2' }}><FauxDrop file={f.file} onPick={pickFile} /></div>
        {t.expires && <>
          <Field label="Issue date" span={1}><DocDatePicker value={f.issue} onChange={set('issue')} /></Field>
          <Field label="Expiry date" span={1}><DocDatePicker value={f.expiry} onChange={set('expiry')} /></Field>
        </>}
        <Field label="Issuing authority" span={1}><TextInput value={f.authority} onChange={set('authority')} placeholder="e.g. CPSO" /></Field>
        <Field label="Reference / ID no." span={1}><TextInput value={f.ref} onChange={set('ref')} placeholder="Optional" /></Field>
      </div>
    </StaffDialog>
  );
};

const DocRejectModal = ({ doc, onClose, onConfirm }) => {
  const [reason, setReason] = React.useState('');
  const t = docType(doc.typeId);
  return (
    <StaffDialog title={`Reject ${t.label}?`} onClose={onClose}
      subtitle="The staff member is notified and asked to re-upload."
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="danger" icon="x" onClick={() => onConfirm(doc.id, reason || 'Document did not meet requirements.')}>Reject</Button>
      </>}>
      <Field label="Reason for rejection" required span={2}>
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="e.g. Image is blurry — please upload a clear scan of both sides."
          style={{ width:'100%', border:'1px solid var(--input)', borderRadius:'var(--radius-md)', padding:'9px 11px', fontSize:13.5, fontFamily:'var(--font-ui)',
            color:'var(--fg)', background:'var(--bg-surface)', outline:'none', resize:'vertical', lineHeight:1.5 }} />
      </Field>
    </StaffDialog>
  );
};

const AssignFormModal = ({ member, onClose, onSave }) => {
  const assignedIds = new Set((member.formTasks || []).map(t => t.formId));
  const avail = STAFF_FORM_LIBRARY.filter(f => !assignedIds.has(f.id));
  const [f, setF] = React.useState(() => ({ formId: (avail[0] || {}).id || '', due:'' }));
  const lib = formLib(f.formId);
  const k = FORM_KIND[lib.kind] || FORM_KIND.form;
  const save = () => onSave({ id: uid('ft'), formId: f.formId, name: lib.name, kind: lib.kind, req: lib.req,
    status:'not_started', assigned: DOC_TODAY_LABEL, due: f.due, completedOn:'' });
  return (
    <StaffDialog title="Assign form or policy" width={460}
      subtitle={`Push a form or policy to ${member.name.split(' ')[0]} to complete`}
      onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="send" disabled={!f.formId} onClick={save}>Assign</Button>
      </>}>
      {avail.length === 0
        ? <div style={{ fontSize:13, color:'var(--fg-tertiary)', padding:'8px 0' }}>Every form and policy in the library is already assigned.</div>
        : <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:14 }}>
            <Field label="Form / policy" required span={2}>
              <Select value={f.formId} onChange={(e) => setF(s => ({ ...s, formId:e.target.value }))}
                options={avail.map(x => ({ value:x.id, label:`${x.name} · ${(FORM_KIND[x.kind] || {}).label}` }))} />
            </Field>
            <Field label="Due date" span={2}><DocDatePicker value={f.due} onChange={(v) => setF(s => ({ ...s, due:v }))} /></Field>
            <div style={{ gridColumn:'span 2', display:'flex', alignItems:'center', gap:8, padding:'10px 12px', background:'var(--muted)', borderRadius:'var(--radius-md)', fontSize:12.5, color:'var(--fg-secondary)' }}>
              <Icon name={k.icon} size={14} color="var(--fg-tertiary)" />
              {lib.kind === 'policy' ? 'Staff reads and acknowledges — no upload.' : lib.kind === 'esign' ? 'Staff reviews and signs electronically.' : 'Staff fills out the form; any file fields feed the Documents lane.'}
            </div>
          </div>}
    </StaffDialog>
  );
};

// Mock "staff completes the form" — for forms, lets the admin simulate the file
// answers the staff would attach; each mapped answer spawns a Documents row.
const FormCompleteModal = ({ member, task, onClose, onSubmit }) => {
  const k = FORM_KIND[task.kind] || FORM_KIND.form;
  const isForm = task.kind === 'form';
  // Offer a couple of illustrative file-answer slots for the onboarding/deposit forms.
  const fileSlots = task.formId === 'onboarding'
    ? [{ label:'Attach government ID', typeId:'gov-id' }, { label:'Attach BLS certificate', typeId:'bls' }]
    : task.formId === 'deposit' ? [{ label:'Upload void cheque', typeId:'bank' }] : [];
  const [picked, setPicked] = React.useState({});
  const toggle = (slot) => setPicked(p => ({ ...p, [slot.typeId]: p[slot.typeId] ? undefined : `${slot.typeId}-upload.pdf` }));
  const submit = () => {
    const attachments = Object.keys(picked).filter(id => picked[id]);
    onSubmit(task, attachments.map(typeId => ({ typeId, file: picked[typeId], label: (fileSlots.find(s => s.typeId === typeId) || {}).label })));
  };
  return (
    <StaffDialog title={`${k.verb}: ${task.name}`} width={480}
      subtitle={isForm ? 'Simulates the staff member completing the form.' : task.kind === 'policy' ? 'Record that the staff member has read and acknowledged this policy.' : 'Record the electronic signature.'}
      onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon={task.kind === 'policy' ? 'check' : task.kind === 'esign' ? 'edit-3' : 'check'} onClick={submit}>{k.doneVerb}</Button>
      </>}>
      {task.kind === 'policy'
        ? <label style={{ display:'flex', alignItems:'flex-start', gap:10, fontSize:13, color:'var(--fg)', cursor:'pointer', lineHeight:1.5 }}>
            <span style={{ width:18, height:18, borderRadius:5, marginTop:1, flexShrink:0, border:'1.5px solid var(--primary)', background:'var(--primary)', display:'flex', alignItems:'center', justifyContent:'center' }}><Icon name="check" size={12} color="#fff" /></span>
            <span>I confirm {member.name.split(' ')[0]} has read and agrees to the <strong>{task.name}</strong>. The current version and timestamp are recorded on their file.</span>
          </label>
        : task.kind === 'esign'
        ? <div style={{ border:'1px solid var(--border)', borderRadius:'var(--radius-md)', padding:'20px 16px', textAlign:'center', background:'var(--bg-subtle)' }}>
            <div style={{ fontFamily:'var(--font-display)', fontSize:24, color:'var(--fg)', fontStyle:'italic', marginBottom:6 }}>{member.name}</div>
            <div style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>Signed electronically · {DOC_TODAY_LABEL}</div>
          </div>
        : <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
            <div style={{ fontSize:12.5, color:'var(--fg-secondary)', lineHeight:1.5 }}>Text answers are captured in the form response. Any <strong>file fields</strong> below feed straight into the Documents lane:</div>
            {fileSlots.length === 0 && <div style={{ fontSize:12.5, color:'var(--fg-tertiary)' }}>This form has no file fields.</div>}
            {fileSlots.map(slot => {
              const on = !!picked[slot.typeId];
              return (
                <div key={slot.typeId} style={{ border:`1px solid ${on ? 'var(--primary)' : 'var(--border)'}`, borderRadius:'var(--radius-md)', padding:'11px 13px', display:'flex', alignItems:'center', gap:11, background: on ? 'var(--primary-subtle)' : 'var(--bg-surface)' }}>
                  <Icon name={on ? 'file-text' : 'upload-cloud'} size={17} color={on ? 'var(--primary)' : 'var(--fg-tertiary)'} />
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:13, fontWeight:500, color:'var(--fg)' }}>{slot.label}</div>
                    <div style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>{on ? picked[slot.typeId] : `Maps to: ${docType(slot.typeId).label}`}</div>
                  </div>
                  <Button variant={on ? 'secondary' : 'primary'} size="sm" icon={on ? 'x' : 'upload'} onClick={() => toggle(slot)}>{on ? 'Remove' : 'Attach'}</Button>
                </div>
              );
            })}
          </div>}
    </StaffDialog>
  );
};

// ═══ TAB SHELL ════════════════════════════════════════════════════════════════
const DocSubTab = ({ active, onChange, docCount, formCount }) => {
  const items = [{ id:'documents', label:'Documents', icon:'folder', count: docCount }, { id:'forms', label:'Forms & policies', icon:'clipboard', count: formCount }];
  return (
    <div style={{ display:'inline-flex', gap:4, padding:4, background:'var(--muted)', borderRadius:'var(--radius-lg)' }}>
      {items.map(it => {
        const on = active === it.id;
        return (
          <button key={it.id} onClick={() => onChange(it.id)} style={{ display:'inline-flex', alignItems:'center', gap:7, padding:'7px 14px', borderRadius:'var(--radius-md)',
            border:'none', cursor:'pointer', fontFamily:'var(--font-ui)', fontSize:13, fontWeight:500,
            background: on ? 'var(--bg-surface)' : 'transparent', color: on ? 'var(--fg)' : 'var(--fg-secondary)', boxShadow: on ? 'var(--shadow-xs)' : 'none' }}>
            <Icon name={it.icon} size={14} color={on ? 'var(--primary)' : 'var(--fg-tertiary)'} />
            {it.label}
            <span style={{ fontSize:11.5, fontWeight:600, padding:'1px 7px', borderRadius:9999, background: on ? 'var(--muted)' : 'var(--bg-surface)', color:'var(--fg-tertiary)' }}>{it.count}</span>
          </button>
        );
      })}
    </div>
  );
};

const StaffDocumentsTab = ({ m, onChange }) => {
  const [sub, setSub] = React.useState('documents');
  const [modal, setModal] = React.useState(null);
  const [highlight, setHighlight] = React.useState(null);
  const p = staffDocProgress(m);
  const docs = m.documents || [];
  const tasks = m.formTasks || [];

  const setDocs = (next) => onChange({ documents: next });
  const setTasks = (next) => onChange({ formTasks: next });

  const saveDoc = (rec) => { // upload or replace (matched by id)
    const exists = docs.some(d => d.id === rec.id);
    setDocs(exists ? docs.map(d => d.id === rec.id ? rec : d) : [rec, ...docs]);
    setModal(null);
  };
  const verifyDoc = (id) => setDocs(docs.map(d => d.id === id ? { ...d, status:'verified' } : d));
  const rejectDoc = (id, reason) => { setDocs(docs.map(d => d.id === id ? { ...d, status:'rejected', rejectReason:reason } : d)); setModal(null); };
  const deleteDoc = (doc) => { setDocs(docs.filter(d => d.id !== doc.id)); setModal(null); };

  const assignForm = (task) => { setTasks([task, ...tasks]); setModal(null); };
  const deleteTask = (task) => setTasks(tasks.filter(t => t.id !== task.id));
  const submitTask = (task, attachments) => {
    // Completing a form spawns Documents rows for each mapped file-answer.
    const spawned = attachments.map(a => ({ id: uid('doc'), typeId: a.typeId, source:'form', formTaskId: task.id, fieldLabel: a.label,
      file: a.file, size:'0.9 MB', status:'pending', uploaded: DOC_TODAY_LABEL, issue:'', expiry:'', authority:'', ref:'' }));
    // drop any prior form-sourced docs for this task (re-submit) then add fresh ones
    const keptDocs = docs.filter(d => d.formTaskId !== task.id);
    if (spawned.length) setDocs([...spawned, ...keptDocs]);
    setTasks(tasks.map(t => t.id === task.id ? { ...t, status:'completed', completedOn: TODAY_ISO, attachments: attachments.map(a => a.typeId),
      version: t.kind === 'policy' ? 'v3 · 2026' : t.version } : t));
    setModal(null);
  };

  const jumpToDoc = (docId) => { setSub('documents'); setHighlight(docId); setTimeout(() => setHighlight(null), 2400); };
  const jumpToForm = (taskId) => { if (!taskId) return; setSub('forms'); };

  return (
    <div>
      <CompletenessBar p={p} />
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:12, marginBottom:16, flexWrap:'wrap' }}>
        <DocSubTab active={sub} onChange={setSub} docCount={docs.length} formCount={tasks.length} />
        {sub === 'documents'
          ? <Button variant="primary" size="sm" icon="upload" onClick={() => setModal({ kind:'upload' })}>Upload document</Button>
          : <Button variant="primary" size="sm" icon="plus" onClick={() => setModal({ kind:'assign' })}>Assign form</Button>}
      </div>

      {sub === 'documents'
        ? <DocumentsLane m={m} highlight={highlight}
            onUpload={(typeId) => setModal({ kind:'upload', presetType: typeId })}
            onView={(doc) => setModal({ kind:'view', doc })}
            onVerify={verifyDoc}
            onReject={(doc) => setModal({ kind:'reject', doc })}
            onReplace={(doc) => setModal({ kind:'upload', replacing: doc })}
            onDelete={(doc) => setModal({ kind:'deleteDoc', doc })}
            onJumpForm={jumpToForm} />
        : <FormsLane m={m}
            onComplete={(task) => setModal({ kind:'complete', task })}
            onView={(task) => setModal({ kind:'viewForm', task })}
            onRemind={() => {}}
            onDelete={(task) => setModal({ kind:'deleteTask', task })}
            onJumpDoc={jumpToDoc} />}

      {modal?.kind === 'upload' && <DocUploadModal member={m} presetType={modal.presetType} replacing={modal.replacing} onClose={() => setModal(null)} onSave={saveDoc} />}
      {modal?.kind === 'reject' && <DocRejectModal doc={modal.doc} onClose={() => setModal(null)} onConfirm={rejectDoc} />}
      {modal?.kind === 'assign' && <AssignFormModal member={m} onClose={() => setModal(null)} onSave={assignForm} />}
      {modal?.kind === 'complete' && <FormCompleteModal member={m} task={modal.task} onClose={() => setModal(null)} onSubmit={submitTask} />}
      {modal?.kind === 'view' && <DocViewModal doc={modal.doc} onClose={() => setModal(null)} />}
      {modal?.kind === 'viewForm' && <FormViewModal member={m} task={modal.task} onClose={() => setModal(null)} onJumpDoc={(id) => { setModal(null); jumpToDoc(id); }} />}
      {modal?.kind === 'deleteDoc' && (
        <StaffDialog title="Delete document?" onClose={() => setModal(null)}
          footer={<><Button variant="secondary" onClick={() => setModal(null)}>Cancel</Button><Button variant="danger" icon="trash-2" onClick={() => deleteDoc(modal.doc)}>Delete</Button></>}>
          <p style={{ margin:0, fontSize:13.5, color:'var(--fg-secondary)', lineHeight:1.55 }}><strong style={{ color:'var(--fg)' }}>{modal.doc.file}</strong> will be permanently removed from this file.</p>
        </StaffDialog>
      )}
      {modal?.kind === 'deleteTask' && (
        <StaffDialog title="Remove assignment?" onClose={() => setModal(null)}
          footer={<><Button variant="secondary" onClick={() => setModal(null)}>Cancel</Button><Button variant="danger" icon="trash-2" onClick={() => { deleteTask(modal.task); setModal(null); }}>Remove</Button></>}>
          <p style={{ margin:0, fontSize:13.5, color:'var(--fg-secondary)', lineHeight:1.55 }}><strong style={{ color:'var(--fg)' }}>{modal.task.name}</strong> will be removed from {m.name.split(' ')[0]}'s outstanding items.</p>
        </StaffDialog>
      )}
    </div>
  );
};

// simple viewers -----------------------------------------------------------------
const DocViewModal = ({ doc, onClose }) => {
  const t = docType(doc.typeId);
  const st = DOC_STATUS[doc.status] || DOC_STATUS.pending;
  const Line = ({ label, value }) => value ? (
    <div style={{ display:'flex', justifyContent:'space-between', gap:12, padding:'8px 0', borderBottom:'1px solid var(--border)', fontSize:13 }}>
      <span style={{ color:'var(--fg-tertiary)' }}>{label}</span><span style={{ color:'var(--fg)', fontWeight:500, textAlign:'right' }}>{value}</span>
    </div>
  ) : null;
  return (
    <StaffDialog title={t.label} width={460} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button variant="primary" icon="download">Download</Button></>}>
      <div style={{ border:'1px solid var(--border)', borderRadius:'var(--radius-md)', height:170, background:'var(--bg-subtle)', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:9, marginBottom:14 }}>
        <Icon name="file-text" size={34} color="var(--fg-tertiary)" />
        <div style={{ fontSize:12.5, color:'var(--fg-secondary)' }}>{doc.file}{doc.size ? ` · ${doc.size}` : ''}</div>
        <div style={{ fontSize:11, color:'var(--fg-tertiary)' }}>Preview not available in prototype</div>
      </div>
      <Line label="Status" value={st.label} />
      <Line label="Source" value={doc.source === 'form' ? `Form field${doc.fieldLabel ? ` · ${doc.fieldLabel}` : ''}` : 'Direct upload'} />
      <Line label="Uploaded" value={doc.uploaded} />
      <Line label="Issued" value={doc.issue ? fmtISO(doc.issue) : ''} />
      <Line label="Expires" value={doc.expiry ? fmtISO(doc.expiry) : ''} />
      <Line label="Authority" value={doc.authority} />
      <Line label="Reference" value={doc.ref} />
    </StaffDialog>
  );
};

const FormViewModal = ({ member, task, onClose, onJumpDoc }) => {
  const k = FORM_KIND[task.kind] || FORM_KIND.form;
  const docs = member.documents || [];
  const atts = (task.attachments || []).map(id => docs.find(d => d.typeId === id && d.formTaskId === task.id) || docs.find(d => d.typeId === id)).filter(Boolean);
  return (
    <StaffDialog title={task.name} width={460} onClose={onClose}
      subtitle={`${k.doneVerb} ${fmtISO(task.completedOn)}${task.version ? ` · ${task.version}` : ''}`}
      footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <div style={{ display:'flex', alignItems:'center', gap:10, padding:'11px 13px', background:'var(--status-success-subtle)', borderRadius:'var(--radius-md)', marginBottom: atts.length ? 14 : 0 }}>
        <Icon name="check-circle" size={16} color="var(--status-success)" />
        <span style={{ fontSize:12.5, color:'var(--fg)' }}>{k.doneVerb} by {member.name} on {fmtISO(task.completedOn)}.</span>
      </div>
      {atts.length > 0 && <>
        <div style={{ fontSize:11, fontWeight:600, textTransform:'uppercase', letterSpacing:'.06em', color:'var(--fg-tertiary)', marginBottom:9 }}>File answers</div>
        <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
          {atts.map(d => (
            <button key={d.id} onClick={() => onJumpDoc(d.id)} style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 12px', borderRadius:'var(--radius-md)', border:'1px solid var(--border)', background:'var(--bg-surface)', cursor:'pointer', textAlign:'left', fontFamily:'var(--font-ui)' }}>
              <Icon name="paperclip" size={14} color="var(--primary)" />
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ fontSize:12.5, fontWeight:500, color:'var(--fg)' }}>{d.file}</div>
                <div style={{ fontSize:11, color:'var(--fg-tertiary)' }}>{d.fieldLabel || docType(d.typeId).label} · open in Documents</div>
              </div>
              <Icon name="arrow-up-right" size={14} color="var(--fg-tertiary)" />
            </button>
          ))}
        </div>
      </>}
    </StaffDialog>
  );
};

Object.assign(window, { StaffDocumentsTab, staffDocProgress });
