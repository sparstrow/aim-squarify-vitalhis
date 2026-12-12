// pages/FormFieldRender.jsx — renders the live preview of a single form field.
// Used by the builder canvas (mode="build", non-interactive) and preview mode (mode="preview", interactive).
// Globals: FIELD_TYPES, Icon, Switch

const INP = {
  width:'100%', border:'1px solid var(--input)', borderRadius:'var(--radius-md)',
  padding:'9px 11px', fontSize:13.5, fontFamily:'var(--font-ui)', color:'var(--fg)',
  background:'var(--bg-surface)', outline:'none', boxShadow:'var(--shadow-xs)',
};
const PLACE = { color:'var(--fg-tertiary)' };

// A faux input box used to show non-text fields (date, signature, etc.) in the canvas.
const Faux = ({ icon, text, h = 'auto', children, dashed }) => (
  <div style={{ ...INP, minHeight: h, display:'flex', alignItems:'center', gap:8, color:'var(--fg-tertiary)',
    borderStyle: dashed ? 'dashed' : 'solid', cursor:'default' }}>
    {icon && <Icon name={icon} size={15} color="var(--fg-tertiary)" />}
    {text && <span>{text}</span>}
    {children}
  </div>
);

const RadioRow = ({ label, dot, square, onClick, mode }) => (
  <label onClick={mode === 'preview' ? onClick : undefined} style={{ display:'flex', alignItems:'center', gap:9, padding:'2px 0',
    cursor: mode === 'preview' ? 'pointer' : 'default' }}>
    <span style={{ width:17, height:17, flexShrink:0, borderRadius: square ? 4 : '50%',
      border:`1.5px solid ${dot ? 'var(--primary)' : 'var(--border-strong)'}`,
      background: dot && square ? 'var(--primary)' : 'transparent',
      display:'flex', alignItems:'center', justifyContent:'center' }}>
      {dot && !square && <span style={{ width:8, height:8, borderRadius:'50%', background:'var(--primary)' }} />}
      {dot && square && <Icon name="check" size={11} color="#fff" />}
    </span>
    <span style={{ fontSize:13.5, color:'var(--fg)' }}>{label}</span>
  </label>
);

const Stepper = ({ children, n }) => (
  <div style={{ display:'grid', gridTemplateColumns:`repeat(${n}, 1fr)`, gap:8 }}>{children}</div>
);

const VitalBox = ({ label, unit, ph }) => (
  <div>
    <div style={{ fontSize:11, fontWeight:500, color:'var(--fg-secondary)', marginBottom:4 }}>{label}</div>
    <div style={{ ...INP, padding:'7px 10px', display:'flex', alignItems:'baseline', justifyContent:'space-between' }}>
      <span style={PLACE}>{ph}</span>
      <span style={{ fontSize:11, color:'var(--fg-tertiary)', fontFamily:'var(--font-mono)' }}>{unit}</span>
    </div>
  </div>
);

const VITALS_MAP = {
  bp:   { label:'Blood pressure', unit:'mmHg', ph:'120/80' },
  hr:   { label:'Heart rate',     unit:'bpm',  ph:'72' },
  temp: { label:'Temperature',    unit:'°C',   ph:'36.8' },
  spo2: { label:'SpO₂',           unit:'%',    ph:'98' },
  rr:   { label:'Resp. rate',     unit:'/min', ph:'16' },
  wt:   { label:'Weight',         unit:'kg',   ph:'70' },
};

// Body diagram — two simple silhouettes (front / back) drawn with basic shapes only.
const BodyMap = () => {
  const Body = ({ label }) => (
    <div style={{ textAlign:'center' }}>
      <svg width="74" height="150" viewBox="0 0 74 150" style={{ display:'block', margin:'0 auto' }}>
        <g fill="var(--muted)" stroke="var(--border-strong)" strokeWidth="1.5">
          <circle cx="37" cy="15" r="11" />
          <rect x="26" y="28" width="22" height="40" rx="9" />
          <rect x="10" y="32" width="13" height="34" rx="6" />
          <rect x="51" y="32" width="13" height="34" rx="6" />
          <rect x="27" y="70" width="9" height="46" rx="4" />
          <rect x="38" y="70" width="9" height="46" rx="4" />
        </g>
      </svg>
      <div style={{ fontSize:11, color:'var(--fg-tertiary)', marginTop:4 }}>{label}</div>
    </div>
  );
  return (
    <div style={{ ...INP, padding:14, display:'flex', gap:24, justifyContent:'center', background:'var(--bg-subtle)' }}>
      <Body label="Front" /><Body label="Back" />
    </div>
  );
};

const FieldPreview = ({ field, mode = 'build', value, onChange }) => {
  const t = FIELD_TYPES[field.type];
  const set = (v) => onChange && onChange(v);
  const ph = field.placeholder || '';

  switch (field.type) {
    case 'text': case 'email': case 'phone':
      return mode === 'preview'
        ? <input style={INP} placeholder={ph} value={value || ''} onChange={(e) => set(e.target.value)} />
        : <Faux text={ph || t.label} icon={t.icon} />;

    case 'number':
      return <div style={{ display:'flex', gap:8 }}>
        {mode === 'preview'
          ? <input type="number" style={INP} placeholder={ph} value={value || ''} onChange={(e) => set(e.target.value)} />
          : <Faux text={ph || '0'} icon="hash" />}
        {field.unit && <div style={{ ...INP, width:'auto', minWidth:54, display:'flex', alignItems:'center', justifyContent:'center', color:'var(--fg-secondary)', fontWeight:500 }}>{field.unit}</div>}
      </div>;

    case 'textarea':
      return mode === 'preview'
        ? <textarea style={{ ...INP, minHeight: (field.rows || 3) * 22, resize:'vertical', lineHeight:1.5 }} placeholder={ph} value={value || ''} onChange={(e) => set(e.target.value)} />
        : <div style={{ ...INP, minHeight:(field.rows || 3) * 22, alignItems:'flex-start' }}><span style={PLACE}>{ph}</span></div>;

    case 'address':
      return <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8 }}>
        <div style={{ gridColumn:'span 2' }}><Faux text="Street address" /></div>
        <Faux text="City" /><Faux text="State / Province" />
        <Faux text="Postal code" /><Faux text="Country" />
      </div>;

    case 'select':
      return <div style={{ ...INP, display:'flex', alignItems:'center', justifyContent:'space-between', cursor:'pointer' }}>
        <span style={PLACE}>{ph || 'Select an option'}</span><Icon name="chevron-down" size={15} color="var(--fg-tertiary)" />
      </div>;

    case 'radio': case 'checkbox': {
      const sq = field.type === 'checkbox';
      const sel = value || (sq ? [] : null);
      return <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
        {(field.options || []).map((o) => {
          const on = sq ? sel.includes(o.id) : sel === o.id;
          const toggle = () => sq ? set(on ? sel.filter(x => x !== o.id) : [...sel, o.id]) : set(o.id);
          return <RadioRow key={o.id} label={o.label} dot={on} square={sq} mode={mode} onClick={toggle} />;
        })}
      </div>;
    }

    case 'yesno': {
      const opts = [{ id:'yes', label:'Yes' }, { id:'no', label:'No' }];
      return <div style={{ display:'flex', gap:8 }}>
        {opts.map(o => {
          const on = value === o.id;
          return <button key={o.id} onClick={() => mode === 'preview' && set(o.id)} style={{ flex:1, padding:'9px 0', borderRadius:'var(--radius-md)',
            border:`1.5px solid ${on ? 'var(--primary)' : 'var(--border-strong)'}`, background: on ? 'var(--primary-subtle)' : 'var(--bg-surface)',
            color: on ? 'var(--primary)' : 'var(--fg)', fontSize:13.5, fontWeight:500, cursor: mode === 'preview' ? 'pointer' : 'default',
            fontFamily:'var(--font-ui)' }}>{o.label}</button>;
        })}
      </div>;
    }

    case 'rating': {
      const max = field.scaleMax || 5;
      const v = value || 0;
      return <div style={{ display:'flex', gap:6 }}>
        {Array.from({ length:max }).map((_, i) => (
          <button key={i} onClick={() => mode === 'preview' && set(i + 1)} style={{ border:'none', background:'none', padding:0, cursor: mode === 'preview' ? 'pointer' : 'default', display:'flex' }}>
            <Icon name="star" size={26} strokeWidth={1.5} color={i < v ? 'var(--ds-amber-700)' : 'var(--border-strong)'} />
          </button>
        ))}
      </div>;
    }

    case 'scale': {
      const lo = field.scaleMin ?? 1, hi = field.scaleMax ?? 10;
      const nums = []; for (let i = lo; i <= hi; i++) nums.push(i);
      return <div>
        <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
          {nums.map(n => {
            const on = value === n;
            return <button key={n} onClick={() => mode === 'preview' && set(n)} style={{ width:34, height:34, borderRadius:'var(--radius-md)',
              border:`1.5px solid ${on ? 'var(--primary)' : 'var(--border-strong)'}`, background: on ? 'var(--primary-subtle)' : 'var(--bg-surface)',
              color: on ? 'var(--primary)' : 'var(--fg-secondary)', fontSize:13, fontWeight:600, cursor: mode === 'preview' ? 'pointer' : 'default',
              fontFamily:'var(--font-mono)' }}>{n}</button>;
          })}
        </div>
        <div style={{ display:'flex', justifyContent:'space-between', marginTop:7, fontSize:11.5, color:'var(--fg-tertiary)' }}>
          <span>{field.lowLabel || ''}</span><span>{field.highLabel || ''}</span>
        </div>
      </div>;
    }

    case 'date':     return mode === 'preview' ? <input type="date" style={INP} value={value || ''} onChange={e => set(e.target.value)} /> : <Faux icon="calendar" text="dd / mm / yyyy" />;
    case 'time':     return mode === 'preview' ? <input type="time" style={INP} value={value || ''} onChange={e => set(e.target.value)} /> : <Faux icon="clock" text="-- : --" />;
    case 'datetime': return <div style={{ display:'flex', gap:8 }}><Faux icon="calendar" text="dd / mm / yyyy" /><Faux icon="clock" text="-- : --" /></div>;

    case 'diagnosis':
      return <Faux icon="search" text={ph || 'Search ICD-10 / SNOMED'} />;

    case 'vitals':
      return <Stepper n={2}>{(field.vitals || ['bp','hr','temp','spo2']).map(k => {
        const v = VITALS_MAP[k]; return v ? <VitalBox key={k} {...v} /> : null;
      })}</Stepper>;

    case 'pain': {
      const v = value ?? -1;
      const col = (n) => n <= 3 ? 'var(--ds-green-700)' : n <= 6 ? 'var(--ds-amber-700)' : 'var(--ds-red-700)';
      return <div>
        <div style={{ display:'flex', gap:5 }}>
          {Array.from({ length:11 }).map((_, n) => (
            <button key={n} onClick={() => mode === 'preview' && set(n)} style={{ flex:1, height:34, borderRadius:'var(--radius-sm)', border:'none',
              cursor: mode === 'preview' ? 'pointer' : 'default', fontSize:12.5, fontWeight:600, fontFamily:'var(--font-mono)',
              color: v === n ? '#fff' : 'var(--fg-secondary)', background: v === n ? col(n) : 'var(--muted)' }}>{n}</button>
          ))}
        </div>
        <div style={{ display:'flex', justifyContent:'space-between', marginTop:7, fontSize:11.5, color:'var(--fg-tertiary)' }}>
          <span>No pain</span><span>Worst possible</span>
        </div>
      </div>;
    }

    case 'bodymap': return <BodyMap />;

    case 'medication':
      return <div style={{ border:'1px solid var(--border)', borderRadius:'var(--radius-md)', overflow:'hidden' }}>
        <div style={{ display:'grid', gridTemplateColumns:'1.4fr 1fr 1fr', gap:1, background:'var(--border)' }}>
          {['Medication','Dose','Frequency'].map(h => <div key={h} style={{ background:'var(--bg-subtle)', padding:'7px 10px', fontSize:11, fontWeight:600, color:'var(--fg-secondary)' }}>{h}</div>)}
          {[0,1].map(r => ['e.g. Lisinopril','10 mg','Once daily'].map((c, ci) => (
            <div key={r + '-' + ci} style={{ background:'var(--bg-surface)', padding:'8px 10px', fontSize:12.5, color: r === 0 && ci === 0 ? 'var(--fg-tertiary)' : 'var(--fg-tertiary)' }}>{r === 0 ? c : '\u00A0'}</div>
          )))}
        </div>
        <div style={{ padding:'7px 10px', fontSize:12.5, color:'var(--primary)', display:'flex', alignItems:'center', gap:6, background:'var(--bg-surface)' }}><Icon name="plus" size={13} />Add medication</div>
      </div>;

    case 'allergy':
      return <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
        <div style={{ display:'flex', gap:8 }}><Faux text="Allergen (e.g. Penicillin)" /><Faux text="Reaction" /></div>
        <div style={{ fontSize:12.5, color:'var(--primary)', display:'flex', alignItems:'center', gap:6 }}><Icon name="plus" size={13} />Add allergy</div>
      </div>;

    case 'file':
      return <div style={{ ...INP, borderStyle:'dashed', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:7, padding:'22px 16px', textAlign:'center', cursor:'pointer' }}>
        <Icon name="upload-cloud" size={22} color="var(--fg-tertiary)" />
        <div style={{ fontSize:13, color:'var(--fg-secondary)' }}><span style={{ color:'var(--primary)', fontWeight:500 }}>Click to upload</span> or drag and drop</div>
        <div style={{ fontSize:11.5, color:'var(--fg-tertiary)' }}>{field.accept || 'PDF, JPG, PNG'} · up to 10 MB</div>
      </div>;

    case 'image':
      return <div style={{ ...INP, borderStyle:'dashed', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:7, padding:'22px 16px', textAlign:'center', cursor:'pointer' }}>
        <Icon name="image" size={22} color="var(--fg-tertiary)" />
        <div style={{ fontSize:13, color:'var(--fg-secondary)' }}>Upload a photo or scan</div>
      </div>;

    case 'signature':
      return <div style={{ ...INP, height:96, borderStyle:'dashed', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:6, background:'var(--bg-subtle)', cursor: mode === 'preview' ? 'crosshair' : 'default' }}>
        <Icon name="edit-2" size={18} color="var(--fg-tertiary)" />
        <span style={{ fontSize:12.5, color:'var(--fg-tertiary)' }}>Sign here</span>
      </div>;

    case 'table':
      return <div style={{ border:'1px solid var(--border)', borderRadius:'var(--radius-md)', overflow:'hidden' }}>
        <div style={{ display:'grid', gridTemplateColumns:`repeat(${(field.columns||[]).length}, 1fr)`, gap:1, background:'var(--border)' }}>
          {(field.columns || []).map(c => <div key={c.id} style={{ background:'var(--bg-subtle)', padding:'8px 10px', fontSize:11.5, fontWeight:600, color:'var(--fg-secondary)' }}>{c.label}</div>)}
          {Array.from({ length: field.tableRows || 3 }).map((_, r) => (field.columns || []).map(c => (
            <div key={r + '-' + c.id} style={{ background:'var(--bg-surface)', padding:'9px 10px', fontSize:12.5, color:'var(--fg-tertiary)' }}>&nbsp;</div>
          )))}
        </div>
      </div>;

    default:
      return <Faux text={t.label} icon={t.icon} dashed />;
  }
};

Object.assign(window, { FieldPreview });
