// pages/FormBuilder.jsx — drag-and-drop form designer (palette · canvas · inspector) + preview
// Globals: FIELD_TYPES, FIELD_CATEGORIES, makeField, fieldSummary, FieldPreview,
//          Switch, MiniLabel, PropField, OptionsEditor, Field, TextInput, Select, Segmented, Chip, IconBtn,
//          Icon, Button, Badge, uid, deepClone

const WIDTHS = { full:'100%', half:'calc(50% - 7px)', third:'calc(33.333% - 9.34px)' };
const LAYOUT_TYPES = new Set(['heading','paragraph','section','divider']);

// ── compute where a drop would insert, given pointer position over the list ────
function computeDropIndex(listEl, x, y, count) {
  if (!listEl) return count;
  const cards = [...listEl.querySelectorAll('[data-fid]')];
  if (!cards.length) return 0;
  // same-row hit: pointer vertically inside a card → before/after by x
  for (let i = 0; i < cards.length; i++) {
    const r = cards[i].getBoundingClientRect();
    if (y >= r.top && y <= r.bottom) {
      if (x < r.left + r.width / 2) return i;
      // continue scanning the row for a closer slot
      let j = i;
      while (j < cards.length) {
        const rr = cards[j].getBoundingClientRect();
        if (rr.top > r.bottom - 4) break;
        if (x < rr.left + rr.width / 2) return j;
        j++;
      }
      return j;
    }
  }
  // otherwise nearest vertical gap
  for (let i = 0; i < cards.length; i++) {
    const r = cards[i].getBoundingClientRect();
    if (y < r.top + r.height / 2) return i;
  }
  return cards.length;
}

// ══ PALETTE ═══════════════════════════════════════════════════════════════════
const PaletteItem = ({ type, onAddClick, onDragStart }) => {
  const t = FIELD_TYPES[type];
  const [hov, hp] = useHover();
  return (
    <button {...hp}
      onPointerDown={(e) => onDragStart(e, type)}
      onClick={() => onAddClick(type)}
      style={{ display:'flex', alignItems:'center', gap:9, width:'100%', textAlign:'left', padding:'8px 9px',
        border:'1px solid var(--border)', borderRadius:'var(--radius-md)', cursor:'grab',
        background: hov ? 'var(--accent)' : 'var(--bg-surface)', fontFamily:'var(--font-ui)',
        boxShadow: hov ? 'var(--shadow-xs)' : 'none', transition:'background 120ms, box-shadow 120ms' }}>
      <span style={{ width:28, height:28, borderRadius:'var(--radius-sm)', flexShrink:0, background:'var(--primary-subtle)',
        display:'flex', alignItems:'center', justifyContent:'center' }}>
        <Icon name={t.icon} size={14} color="var(--primary)" />
      </span>
      <span style={{ minWidth:0 }}>
        <div style={{ fontSize:13, fontWeight:500, color:'var(--fg)', lineHeight:1.2 }}>{t.label}</div>
        <div style={{ fontSize:11, color:'var(--fg-tertiary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{t.blurb}</div>
      </span>
      <Icon name="plus" size={13} color={hov ? 'var(--primary)' : 'var(--fg-tertiary)'} style={{ marginLeft:'auto' }} />
    </button>
  );
};

const Palette = ({ onAddClick, onDragStart }) => {
  const [q, setQ] = React.useState('');
  const ql = q.trim().toLowerCase();
  const match = (type) => !ql || FIELD_TYPES[type].label.toLowerCase().includes(ql) || FIELD_TYPES[type].blurb.toLowerCase().includes(ql) || type.includes(ql);
  return (
    <div style={{ width:248, flexShrink:0, borderRight:'1px solid var(--border)', background:'var(--bg-surface)',
      display:'flex', flexDirection:'column', overflow:'hidden' }}>
      <div style={{ padding:'12px 12px 10px', borderBottom:'1px solid var(--border)' }}>
        <MiniLabel icon="grid" style={{ marginBottom:9 }}>Form fields</MiniLabel>
        <div style={{ display:'flex', alignItems:'center', gap:7, border:'1px solid var(--input)', borderRadius:'var(--radius-md)', padding:'6px 9px', background:'var(--bg-surface)' }}>
          <Icon name="search" size={13} color="var(--fg-tertiary)" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search fields…"
            style={{ border:'none', outline:'none', fontFamily:'var(--font-ui)', fontSize:12.5, color:'var(--fg)', background:'transparent', flex:1, minWidth:0 }} />
        </div>
      </div>
      <div style={{ flex:1, overflowY:'auto', padding:'4px 12px 16px' }}>
        {FIELD_CATEGORIES.map(cat => {
          const types = Object.keys(FIELD_TYPES).filter(ty => FIELD_TYPES[ty].cat === cat.id && match(ty));
          if (!types.length) return null;
          return (
            <div key={cat.id} style={{ marginTop:14 }}>
              <MiniLabel icon={cat.icon} style={{ marginBottom:8 }}>{cat.label}</MiniLabel>
              <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
                {types.map(ty => <PaletteItem key={ty} type={ty} onAddClick={onAddClick} onDragStart={onDragStart} />)}
              </div>
            </div>
          );
        })}
      </div>
      <div style={{ padding:'10px 12px', borderTop:'1px solid var(--border)', fontSize:11.5, color:'var(--fg-tertiary)', display:'flex', alignItems:'center', gap:7 }}>
        <Icon name="info" size={13} /> Drag onto the canvas or click to add
      </div>
    </div>
  );
};

// ══ CANVAS FIELD CARD ═════════════════════════════════════════════════════════
const CanvasField = ({ field, selected, onSelect, onDragHandle, onDup, onDel }) => {
  const [hov, hp] = useHover();
  const isLayout = LAYOUT_TYPES.has(field.type);
  const showChrome = hov || selected;

  const Chrome = () => (
    <>
      <div onPointerDown={(e) => onDragHandle(e, field.id)} title="Drag to reorder"
        style={{ position:'absolute', left:-2, top:0, bottom:0, width:22, display:'flex', alignItems:'center', justifyContent:'center',
          cursor:'grab', opacity: showChrome ? 1 : 0, transition:'opacity 120ms' }}>
        <Icon name="more-vertical" size={15} color="var(--fg-tertiary)" />
      </div>
      <div style={{ position:'absolute', top:8, right:8, display:'flex', gap:4, opacity: showChrome ? 1 : 0, transition:'opacity 120ms' }}>
        <button onClick={(e) => { e.stopPropagation(); onDup(field.id); }} title="Duplicate" style={chromeBtn}><Icon name="copy" size={13} /></button>
        <button onClick={(e) => { e.stopPropagation(); onDel(field.id); }} title="Delete" style={{ ...chromeBtn, color:'var(--status-error)' }}><Icon name="trash-2" size={13} /></button>
      </div>
    </>
  );

  // Layout blocks render their content, not a labelled field.
  let inner;
  if (field.type === 'heading') {
    const Tag = field.level === 'h2' ? 'h2' : 'h4';
    inner = <Tag style={{ margin:0, fontFamily:'var(--font-display)', fontWeight:600, color:'var(--fg)',
      fontSize: field.level === 'h2' ? 22 : 17, letterSpacing:'-0.01em' }}>{field.content || 'Heading'}</Tag>;
  } else if (field.type === 'paragraph') {
    inner = <p style={{ margin:0, fontSize:13.5, color:'var(--fg-secondary)', lineHeight:1.6 }}>{field.content || 'Text block'}</p>;
  } else if (field.type === 'divider') {
    inner = <div style={{ height:1, background:'var(--border)', margin:'2px 0' }} />;
  } else if (field.type === 'section') {
    inner = <div style={{ borderLeft:'3px solid var(--primary)', paddingLeft:12 }}>
      <div style={{ fontSize:15, fontWeight:600, color:'var(--fg)' }}>{field.content || 'Section'}</div>
      {field.desc && <div style={{ fontSize:12.5, color:'var(--fg-secondary)', marginTop:2 }}>{field.desc}</div>}
    </div>;
  } else {
    inner = <>
      <div style={{ display:'flex', alignItems:'baseline', gap:6, marginBottom:7 }}>
        <span style={{ fontSize:13, fontWeight:500, color:'var(--fg)' }}>{field.label}</span>
        {field.required && <span style={{ color:'var(--status-error)', fontSize:13 }}>*</span>}
        {field.conditional?.enabled && <Icon name="git-branch" size={12} color="var(--fg-tertiary)" />}
      </div>
      <FieldPreview field={field} mode="build" />
      {field.help && <div style={{ fontSize:11.5, color:'var(--fg-tertiary)', marginTop:6 }}>{field.help}</div>}
    </>;
  }

  return (
    <div data-fid={field.id} {...hp} onClick={(e) => { e.stopPropagation(); onSelect(field.id); }}
      style={{ position:'relative', flexBasis: WIDTHS[isLayout ? 'full' : (field.width || 'full')], flexGrow:0,
        padding:'14px 16px 14px 20px', borderRadius:'var(--radius-lg)', cursor:'pointer', background:'var(--bg-surface)',
        border:`1.5px solid ${selected ? 'var(--primary)' : (hov ? 'var(--border-strong)' : 'transparent')}`,
        boxShadow: selected ? '0 0 0 3px var(--primary-subtle)' : 'none',
        transition:'border-color 120ms, box-shadow 120ms' }}>
      <Chrome />
      {inner}
    </div>
  );
};
const chromeBtn = { display:'flex', width:24, height:24, alignItems:'center', justifyContent:'center', border:'1px solid var(--border)',
  borderRadius:'var(--radius-sm)', background:'var(--bg-surface)', cursor:'pointer', color:'var(--fg-secondary)', boxShadow:'var(--shadow-xs)' };

// ══ INSPECTOR ═════════════════════════════════════════════════════════════════
const II = { width:'100%', border:'1px solid var(--input)', borderRadius:'var(--radius-md)', padding:'8px 10px',
  fontSize:13, fontFamily:'var(--font-ui)', color:'var(--fg)', background:'var(--bg-surface)', outline:'none', boxShadow:'var(--shadow-xs)' };
const Inp = (p) => <input style={II} {...p} />;
const Area = (p) => <textarea style={{ ...II, resize:'vertical', lineHeight:1.5 }} {...p} />;

const Inspector = ({ field, allFields, form, onUpdate, onUpdateForm, onDup, onDel }) => {
  if (!field) {
    return (
      <div style={{ padding:'18px 18px 24px', display:'flex', flexDirection:'column', gap:16 }}>
        <div>
          <div style={{ fontSize:13.5, fontWeight:600, color:'var(--fg)', marginBottom:3 }}>Form settings</div>
          <p style={{ margin:0, fontSize:12, color:'var(--fg-secondary)', lineHeight:1.5 }}>Select a field to edit it, or drag a new field from the left.</p>
        </div>
        <PropField label="Form name"><Inp value={form.name} onChange={(e) => onUpdateForm({ name: e.target.value })} /></PropField>
        <PropField label="Description"><Area rows={3} value={form.desc} onChange={(e) => onUpdateForm({ desc: e.target.value })} placeholder="What is this form for?" /></PropField>
        <PropField label="Category">
          <Select value={form.category} onChange={(e) => onUpdateForm({ category: e.target.value })}
            options={['Intake','Clinical','Consent','Screening','Survey','Administrative']} />
        </PropField>
        <div style={{ height:1, background:'var(--border)' }} />
        <MiniLabel>Form summary</MiniLabel>
        <div style={{ display:'flex', gap:10 }}>
          <SumStat n={allFields.filter(x => !LAYOUT_TYPES.has(x.type)).length} label="Questions" />
          <SumStat n={allFields.filter(x => x.required).length} label="Required" />
        </div>
      </div>
    );
  }

  const t = FIELD_TYPES[field.type];
  const up = (patch) => onUpdate(field.id, patch);
  const isLayout = LAYOUT_TYPES.has(field.type);
  const condTargets = allFields.filter(x => x.id !== field.id && (FIELD_TYPES[x.type].hasOptions || ['yesno','text'].includes(x.type)));

  return (
    <div style={{ display:'flex', flexDirection:'column' }}>
      {/* header */}
      <div style={{ padding:'14px 18px', borderBottom:'1px solid var(--border)', display:'flex', alignItems:'center', gap:10 }}>
        <span style={{ width:32, height:32, borderRadius:'var(--radius-md)', flexShrink:0, background:'var(--primary-subtle)',
          display:'flex', alignItems:'center', justifyContent:'center' }}><Icon name={t.icon} size={15} color="var(--primary)" /></span>
        <div style={{ minWidth:0, flex:1 }}>
          <div style={{ fontSize:13.5, fontWeight:600, color:'var(--fg)' }}>{t.label}</div>
          <div style={{ fontSize:11, color:'var(--fg-tertiary)' }}>{t.blurb}</div>
        </div>
      </div>

      <div style={{ padding:'16px 18px', display:'flex', flexDirection:'column', gap:15 }}>
        {/* content vs label depending on type */}
        {field.type === 'heading' && <>
          <PropField label="Heading text"><Inp value={field.content} onChange={(e) => up({ content: e.target.value })} /></PropField>
          <PropField label="Size"><Segmented value={field.level} onChange={(v) => up({ level:v })} size="sm" options={[{id:'h2',label:'Large'},{id:'h3',label:'Medium'}]} /></PropField>
        </>}
        {field.type === 'paragraph' && <PropField label="Text"><Area rows={4} value={field.content} onChange={(e) => up({ content: e.target.value })} /></PropField>}
        {field.type === 'section' && <>
          <PropField label="Section title"><Inp value={field.content} onChange={(e) => up({ content: e.target.value })} /></PropField>
          <PropField label="Description"><Inp value={field.desc || ''} onChange={(e) => up({ desc: e.target.value })} placeholder="Optional" /></PropField>
        </>}
        {field.type === 'divider' && <p style={{ margin:0, fontSize:12.5, color:'var(--fg-tertiary)' }}>A horizontal divider. No settings.</p>}

        {!isLayout && <>
          <PropField label="Question label"><Inp value={field.label} onChange={(e) => up({ label: e.target.value })} /></PropField>
          <PropField label="Help text" hint="Shown under the field"><Inp value={field.help} onChange={(e) => up({ help: e.target.value })} placeholder="Optional guidance" /></PropField>

          {['text','textarea','number','email','phone','select','diagnosis'].includes(field.type) &&
            <PropField label="Placeholder"><Inp value={field.placeholder || ''} onChange={(e) => up({ placeholder: e.target.value })} /></PropField>}
          {field.type === 'textarea' && <PropField label="Rows"><Inp type="number" min="2" max="12" value={field.rows} onChange={(e) => up({ rows: +e.target.value })} /></PropField>}
          {field.type === 'number' && <PropField label="Unit" hint="e.g. kg, mmHg"><Inp value={field.unit || ''} onChange={(e) => up({ unit: e.target.value })} /></PropField>}

          {t.hasOptions && <PropField label="Options"><OptionsEditor options={field.options} onChange={(options) => up({ options })} /></PropField>}

          {field.type === 'rating' && <PropField label="Number of stars"><Segmented value={String(field.scaleMax)} onChange={(v) => up({ scaleMax:+v })} size="sm" options={[{id:'3',label:'3'},{id:'5',label:'5'},{id:'10',label:'10'}]} /></PropField>}
          {field.type === 'scale' && <>
            <div style={{ display:'flex', gap:10 }}>
              <PropField label="Min"><Inp type="number" value={field.scaleMin} onChange={(e) => up({ scaleMin:+e.target.value })} /></PropField>
              <PropField label="Max"><Inp type="number" value={field.scaleMax} onChange={(e) => up({ scaleMax:+e.target.value })} /></PropField>
            </div>
            <div style={{ display:'flex', gap:10 }}>
              <PropField label="Low label"><Inp value={field.lowLabel} onChange={(e) => up({ lowLabel: e.target.value })} /></PropField>
              <PropField label="High label"><Inp value={field.highLabel} onChange={(e) => up({ highLabel: e.target.value })} /></PropField>
            </div>
          </>}
          {field.type === 'vitals' && <PropField label="Measurements">
            <div style={{ display:'flex', flexWrap:'wrap', gap:6 }}>
              {[['bp','Blood pressure'],['hr','Heart rate'],['temp','Temperature'],['spo2','SpO₂'],['rr','Resp. rate'],['wt','Weight']].map(([k, lbl]) => {
                const on = (field.vitals || []).includes(k);
                return <Chip key={k} active={on} onClick={() => up({ vitals: on ? field.vitals.filter(x => x !== k) : [...(field.vitals||[]), k] })}>{lbl}</Chip>;
              })}
            </div></PropField>}
          {field.type === 'file' && <>
            <PropField label="Accepted types"><Inp value={field.accept || ''} onChange={(e) => up({ accept: e.target.value })} placeholder="PDF, JPG, PNG" /></PropField>
            <PropField label="Allow multiple files" row><Switch checked={!!field.multiple} onChange={(v) => up({ multiple:v })} /></PropField>
          </>}
          {field.type === 'table' && <>
            <PropField label="Columns"><OptionsEditor options={field.columns} onChange={(columns) => up({ columns })} /></PropField>
            <PropField label="Rows"><Inp type="number" min="1" max="20" value={field.tableRows} onChange={(e) => up({ tableRows:+e.target.value })} /></PropField>
          </>}

          <div style={{ height:1, background:'var(--border)' }} />
          <PropField label="Width">
            <Segmented value={field.width || 'full'} onChange={(v) => up({ width:v })} size="sm"
              options={[{id:'full',label:'Full'},{id:'half',label:'½'},{id:'third',label:'⅓'}]} />
          </PropField>
          <PropField label="Required field" hint="Must be answered before submitting" row><Switch checked={!!field.required} onChange={(v) => up({ required:v })} /></PropField>

          {/* conditional logic */}
          <div style={{ height:1, background:'var(--border)' }} />
          <PropField label="Conditional logic" row><Switch checked={!!field.conditional?.enabled} onChange={(v) => up({ conditional: { ...field.conditional, enabled:v } })} /></PropField>
          {field.conditional?.enabled && (
            condTargets.length ? <div style={{ display:'flex', flexDirection:'column', gap:8, background:'var(--bg-subtle)', border:'1px solid var(--border)', borderRadius:'var(--radius-md)', padding:11 }}>
              <span style={{ fontSize:12, color:'var(--fg-secondary)' }}>Show this field only when</span>
              <Select value={field.conditional.fieldId} placeholder="Select a field…" onChange={(e) => up({ conditional: { ...field.conditional, fieldId: e.target.value } })}
                options={condTargets.map(x => ({ value:x.id, label:x.label }))} />
              <div style={{ display:'flex', gap:8 }}>
                <Select value={field.conditional.op} onChange={(e) => up({ conditional: { ...field.conditional, op: e.target.value } })} options={[{value:'eq',label:'is'},{value:'neq',label:'is not'}]} />
                <Inp value={field.conditional.value} onChange={(e) => up({ conditional: { ...field.conditional, value: e.target.value } })} placeholder="value" />
              </div>
            </div>
            : <p style={{ margin:0, fontSize:11.5, color:'var(--fg-tertiary)' }}>Add a choice or text field above to use as a condition.</p>
          )}
        </>}
      </div>

      <div style={{ display:'flex', gap:8, padding:'4px 18px 20px' }}>
        <Button variant="secondary" size="sm" icon="copy" onClick={() => onDup(field.id)} style={{ flex:1 }}>Duplicate</Button>
        <Button variant="danger" size="sm" icon="trash-2" onClick={() => onDel(field.id)} style={{ flex:1 }}>Delete</Button>
      </div>
    </div>
  );
};

const SumStat = ({ n, label }) => (
  <div style={{ flex:1, background:'var(--bg-subtle)', border:'1px solid var(--border)', borderRadius:'var(--radius-md)', padding:'10px 12px' }}>
    <div style={{ fontSize:20, fontWeight:700, color:'var(--fg)', letterSpacing:'-0.02em', lineHeight:1 }}>{n}</div>
    <div style={{ fontSize:11, color:'var(--fg-secondary)', marginTop:3 }}>{label}</div>
  </div>
);

// ══ PREVIEW (fill-in mode) ════════════════════════════════════════════════════
const DEVICES = { desktop:720, tablet:560, mobile:380 };
const FormPreview = ({ form, device }) => {
  const [vals, setVals] = React.useState({});
  const set = (id, v) => setVals(s => ({ ...s, [id]: v }));
  const visible = (fld) => {
    const c = fld.conditional;
    if (!c?.enabled || !c.fieldId) return true;
    const target = vals[c.fieldId];
    const match = String(target ?? '').toLowerCase() === String(c.value ?? '').toLowerCase();
    return c.op === 'neq' ? !match : match;
  };
  return (
    <div style={{ flex:1, overflowY:'auto', background:'var(--bg-base)', padding:'32px 24px 60px' }}>
      <div style={{ maxWidth:DEVICES[device], margin:'0 auto', background:'var(--bg-surface)', border:'1px solid var(--border)',
        borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
        <div style={{ padding:'24px 28px 20px', borderBottom:'1px solid var(--border)' }}>
          <h2 style={{ margin:0, fontFamily:'var(--font-display)', fontSize:22, fontWeight:600, color:'var(--fg)', letterSpacing:'-0.01em' }}>{form.name || 'Untitled form'}</h2>
          {form.desc && <p style={{ margin:'6px 0 0', fontSize:13.5, color:'var(--fg-secondary)', lineHeight:1.5 }}>{form.desc}</p>}
        </div>
        <div style={{ padding:'22px 28px', display:'flex', flexWrap:'wrap', gap:14 }}>
          {form.fields.filter(visible).map(fld => {
            const isLayout = LAYOUT_TYPES.has(fld.type);
            const basis = isLayout ? '100%' : WIDTHS[fld.width || 'full'];
            if (fld.type === 'heading') { const T = fld.level === 'h2' ? 'h2' : 'h4'; return <T key={fld.id} style={{ flexBasis:'100%', margin:'4px 0 -4px', fontFamily:'var(--font-display)', fontWeight:600, color:'var(--fg)', fontSize: fld.level==='h2'?22:17 }}>{fld.content}</T>; }
            if (fld.type === 'paragraph') return <p key={fld.id} style={{ flexBasis:'100%', margin:0, fontSize:13.5, color:'var(--fg-secondary)', lineHeight:1.6 }}>{fld.content}</p>;
            if (fld.type === 'divider') return <div key={fld.id} style={{ flexBasis:'100%', height:1, background:'var(--border)' }} />;
            if (fld.type === 'section') return <div key={fld.id} style={{ flexBasis:'100%', borderLeft:'3px solid var(--primary)', paddingLeft:12, margin:'4px 0' }}>
              <div style={{ fontSize:15, fontWeight:600, color:'var(--fg)' }}>{fld.content}</div>
              {fld.desc && <div style={{ fontSize:12.5, color:'var(--fg-secondary)', marginTop:2 }}>{fld.desc}</div>}
            </div>;
            return <div key={fld.id} style={{ flexBasis:basis, flexGrow:0, minWidth:0 }}>
              <div style={{ display:'flex', alignItems:'baseline', gap:5, marginBottom:7 }}>
                <span style={{ fontSize:13, fontWeight:500, color:'var(--fg)' }}>{fld.label}</span>
                {fld.required && <span style={{ color:'var(--status-error)' }}>*</span>}
              </div>
              <FieldPreview field={fld} mode="preview" value={vals[fld.id]} onChange={(v) => set(fld.id, v)} />
              {fld.help && <div style={{ fontSize:11.5, color:'var(--fg-tertiary)', marginTop:6 }}>{fld.help}</div>}
            </div>;
          })}
        </div>
        <div style={{ padding:'18px 28px 24px', borderTop:'1px solid var(--border)', display:'flex', justifyContent:'flex-end', gap:10 }}>
          <Button variant="secondary" size="md">Save draft</Button>
          <Button variant="primary" size="md" icon="check">Submit</Button>
        </div>
      </div>
    </div>
  );
};

// ══ MAIN BUILDER ══════════════════════════════════════════════════════════════
const FormBuilder = ({ initialForm, onCommit, onClose }) => {
  const [form, setForm] = React.useState(() => deepClone(initialForm));
  const [selId, setSelId] = React.useState(null);
  const [mode, setMode] = React.useState('build');     // build | preview
  const [device, setDevice] = React.useState('desktop');
  const [saved, setSaved] = React.useState(true);
  const [drag, setDrag] = React.useState(null);        // { ghost:{type,label}, x, y, dropIndex }
  const pend = React.useRef(null);                      // pending drag (before threshold)
  const listRef = React.useRef(null);
  const dragRef = React.useRef(null);
  dragRef.current = drag;

  const fields = form.fields;
  const sel = fields.find(f => f.id === selId) || null;

  // persist
  React.useEffect(() => { onCommit(form); setSaved(true); }, [form]);

  const mutate = (fn) => { setForm(prev => ({ ...prev, fields: fn(prev.fields) })); setSaved(false); };
  const updateForm = (patch) => { setForm(prev => ({ ...prev, ...patch })); setSaved(false); };
  const updateField = (id, patch) => mutate(fs => fs.map(f => f.id === id ? { ...f, ...patch } : f));
  const insertField = (type, index) => {
    const nf = makeField(type);
    mutate(fs => { const c = [...fs]; c.splice(index == null ? c.length : index, 0, nf); return c; });
    setSelId(nf.id);
  };
  const dupField = (id) => mutate(fs => {
    const i = fs.findIndex(f => f.id === id); if (i < 0) return fs;
    const copy = { ...deepClone(fs[i]), id: uid('f') };
    const c = [...fs]; c.splice(i + 1, 0, copy); setSelId(copy.id); return c;
  });
  const delField = (id) => { mutate(fs => fs.filter(f => f.id !== id)); if (selId === id) setSelId(null); };
  const moveField = (id, index) => mutate(fs => {
    const from = fs.findIndex(f => f.id === id); if (from < 0) return fs;
    const c = [...fs]; const [it] = c.splice(from, 1);
    let to = index; if (from < index) to -= 1;
    c.splice(to, 0, it); return c;
  });

  // ── drag system ──────────────────────────────────────────────────────────────
  const startPaletteDrag = (e, type) => { pend.current = { source:'palette', type, sx:e.clientX, sy:e.clientY }; };
  const startFieldDrag = (e, id) => { e.stopPropagation(); pend.current = { source:'canvas', id, sx:e.clientX, sy:e.clientY }; };

  React.useEffect(() => {
    const move = (e) => {
      const p = pend.current;
      if (p && !dragRef.current) {
        if (Math.abs(e.clientX - p.sx) + Math.abs(e.clientY - p.sy) < 5) return;
        const label = p.source === 'palette' ? FIELD_TYPES[p.type].label : (fields.find(f => f.id === p.id)?.label || 'Field');
        setDrag({ ...p, ghost:{ label, icon: p.source === 'palette' ? FIELD_TYPES[p.type].icon : (FIELD_TYPES[fields.find(f=>f.id===p.id)?.type]?.icon || 'move') }, x:e.clientX, y:e.clientY, dropIndex:null });
      }
      if (dragRef.current) {
        const di = computeDropIndex(listRef.current, e.clientX, e.clientY, fields.length);
        setDrag(d => d && ({ ...d, x:e.clientX, y:e.clientY, dropIndex:di }));
      }
    };
    const up = () => {
      const d = dragRef.current, p = pend.current;
      if (d) {
        const idx = d.dropIndex == null ? fields.length : d.dropIndex;
        if (d.source === 'palette') insertField(d.type, idx);
        else moveField(d.id, idx);
      } else if (p && p.source === 'palette') {
        insertField(p.type, fields.length);  // click-to-append
      }
      pend.current = null; setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [fields]);

  // keyboard: delete / duplicate selected
  React.useEffect(() => {
    const onKey = (e) => {
      if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selId) { e.preventDefault(); delField(selId); }
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd' && selId) { e.preventDefault(); dupField(selId); }
      else if (e.key === 'Escape') setSelId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selId]);

  const questionCount = fields.filter(f => !LAYOUT_TYPES.has(f.type)).length;

  return (
    <div style={{ display:'flex', flexDirection:'column', height:'100%', background:'var(--bg-base)' }}>
      {/* ── toolbar ─────────────────────────────────────────────── */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:12, padding:'10px 16px',
        background:'var(--bg-surface)', borderBottom:'1px solid var(--border)', flexShrink:0 }}>
        <div style={{ display:'flex', alignItems:'center', gap:12, minWidth:0 }}>
          <Button variant="secondary" size="sm" icon="arrow-left" onClick={onClose}>Forms</Button>
          <div style={{ width:1, height:22, background:'var(--border)' }} />
          <div style={{ minWidth:0 }}>
            <input value={form.name} onChange={(e) => updateForm({ name: e.target.value })} placeholder="Untitled form"
              style={{ border:'none', outline:'none', background:'transparent', fontFamily:'var(--font-display)', fontWeight:600,
                fontSize:15.5, color:'var(--fg)', letterSpacing:'-0.01em', width:280, padding:'2px 4px', borderRadius:6 }}
              onFocus={(e) => e.target.style.background = 'var(--bg-subtle)'} onBlur={(e) => e.target.style.background = 'transparent'} />
            <div style={{ display:'flex', alignItems:'center', gap:8, padding:'0 4px' }}>
              <Badge status={form.status === 'published' ? 'active' : 'draft'} label={form.status === 'published' ? 'Published' : 'Draft'} />
              <span style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>{questionCount} questions</span>
            </div>
          </div>
        </div>
        <div style={{ display:'flex', alignItems:'center', gap:10 }}>
          {mode === 'preview' && (
            <Segmented value={device} onChange={setDevice} size="sm" options={[
              { id:'desktop', label:'', icon:'monitor', title:'Desktop' }, { id:'tablet', label:'', icon:'tablet', title:'Tablet' }, { id:'mobile', label:'', icon:'smartphone', title:'Mobile' }]} />
          )}
          <Segmented value={mode} onChange={setMode} size="sm" options={[
            { id:'build', label:'Build', icon:'edit-2' }, { id:'preview', label:'Preview', icon:'eye' }]} />
          <div style={{ display:'flex', alignItems:'center', gap:5, fontSize:12, color: saved ? 'var(--status-success)' : 'var(--fg-tertiary)' }}>
            <Icon name={saved ? 'check-circle' : 'loader'} size={13} />{saved ? 'Saved' : 'Saving…'}
          </div>
          <Button variant="primary" size="sm" icon={form.status === 'published' ? 'check' : 'send'}
            onClick={() => updateForm({ status:'published' })}>{form.status === 'published' ? 'Published' : 'Publish'}</Button>
        </div>
      </div>

      {/* ── body ────────────────────────────────────────────────── */}
      {mode === 'preview' ? (
        <FormPreview form={form} device={device} />
      ) : (
        <div style={{ flex:1, display:'flex', minHeight:0 }}>
          <Palette onAddClick={(type) => insertField(type, fields.length)} onDragStart={startPaletteDrag} />

          {/* canvas */}
          <div onClick={() => setSelId(null)} style={{ flex:1, overflowY:'auto', minWidth:0,
            background:'var(--bg-base)', backgroundImage:'radial-gradient(var(--border) 1px, transparent 1px)', backgroundSize:'20px 20px' }}>
            <div style={{ maxWidth:760, margin:'0 auto', padding:'28px 24px 80px' }}>
              {/* form header card */}
              <div onClick={(e) => { e.stopPropagation(); setSelId(null); }} style={{ background:'var(--bg-surface)', border:'1px solid var(--border)',
                borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', padding:'20px 22px', marginBottom:16 }}>
                <div style={{ fontSize:11, fontWeight:600, textTransform:'uppercase', letterSpacing:'.07em', color:'var(--primary)', marginBottom:7 }}>{form.category} form</div>
                <h2 style={{ margin:0, fontFamily:'var(--font-display)', fontSize:22, fontWeight:600, color:'var(--fg)', letterSpacing:'-0.01em' }}>{form.name || 'Untitled form'}</h2>
                {form.desc && <p style={{ margin:'6px 0 0', fontSize:13.5, color:'var(--fg-secondary)', lineHeight:1.5 }}>{form.desc}</p>}
              </div>

              {/* fields */}
              <div ref={listRef} style={{ display:'flex', flexWrap:'wrap', gap:14, position:'relative' }}>
                {fields.map((fld, i) => (
                  <React.Fragment key={fld.id}>
                    {drag && drag.dropIndex === i && <DropLine />}
                    <CanvasField field={fld} selected={selId === fld.id} onSelect={setSelId}
                      onDragHandle={startFieldDrag} onDup={dupField} onDel={delField} />
                  </React.Fragment>
                ))}
                {drag && (drag.dropIndex === fields.length || drag.dropIndex == null) && <DropLine />}

                {!fields.length && (
                  <div style={{ flexBasis:'100%', border:'1.5px dashed var(--border-strong)', borderRadius:'var(--radius-xl)',
                    padding:'48px 24px', textAlign:'center', color:'var(--fg-tertiary)', background:'var(--bg-surface)' }}>
                    <Icon name="mouse-pointer" size={26} color="var(--fg-tertiary)" />
                    <div style={{ fontSize:14, fontWeight:500, color:'var(--fg-secondary)', marginTop:10 }}>Drag a field here to begin</div>
                    <div style={{ fontSize:12.5, marginTop:4 }}>Or click any field in the left panel to add it</div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* inspector */}
          <div style={{ width:312, flexShrink:0, borderLeft:'1px solid var(--border)', background:'var(--bg-surface)', overflowY:'auto' }}>
            <Inspector field={sel} allFields={fields} form={form} onUpdate={updateField} onUpdateForm={updateForm} onDup={dupField} onDel={delField} />
          </div>
        </div>
      )}

      {/* drag ghost */}
      {drag && drag.ghost && (
        <div style={{ position:'fixed', left:drag.x + 12, top:drag.y + 12, pointerEvents:'none', zIndex:9999,
          display:'flex', alignItems:'center', gap:8, padding:'8px 12px', background:'var(--bg-surface)',
          border:'1px solid var(--primary)', borderRadius:'var(--radius-md)', boxShadow:'var(--shadow-lg)',
          fontSize:13, fontWeight:500, color:'var(--fg)' }}>
          <Icon name={drag.ghost.icon} size={14} color="var(--primary)" />{drag.ghost.label}
        </div>
      )}
    </div>
  );
};

const DropLine = () => (
  <div style={{ flexBasis:'100%', height:0, position:'relative' }}>
    <div style={{ position:'absolute', left:0, right:0, top:-7, height:3, background:'var(--primary)', borderRadius:9999 }}>
      <span style={{ position:'absolute', left:-4, top:-2.5, width:8, height:8, borderRadius:'50%', background:'var(--primary)' }} />
    </div>
  </div>
);

Object.assign(window, { FormBuilder });
