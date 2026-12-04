// pages/FormsKit.jsx — shared building blocks for the Forms / Form Builder feature
// Exports: FIELD_TYPES, FIELD_CATEGORIES, makeField, formStore, FORM_TEMPLATES, SAMPLE_FORMS,
//          Switch, OptionsEditor, MiniLabel, PropField, fieldSummary
// Reuses from LocationKit: Field, TextInput, NumberInput, Select, Segmented, Chip, IconBtn, uid, deepClone

// ── Field-type registry ───────────────────────────────────────────────────────
// Each entry: { cat, icon, label, blurb, hasOptions, defaults() }
// cat keys map to FIELD_CATEGORIES below.
const FIELD_TYPES = {
  // Basic inputs
  text:      { cat:'basic',   icon:'type',          label:'Short text',   blurb:'Single-line input', defaults:()=>({ placeholder:'Type your answer' }) },
  textarea:  { cat:'basic',   icon:'align-left',    label:'Paragraph',    blurb:'Multi-line text',   defaults:()=>({ placeholder:'Type your answer', rows:3 }) },
  number:    { cat:'basic',   icon:'hash',          label:'Number',       blurb:'Numeric input',     defaults:()=>({ placeholder:'0', unit:'' }) },
  email:     { cat:'basic',   icon:'mail',          label:'Email',        blurb:'Email address',     defaults:()=>({ placeholder:'name@email.com' }) },
  phone:     { cat:'basic',   icon:'phone',         label:'Phone',        blurb:'Telephone number',  defaults:()=>({ placeholder:'+1 555 0100' }) },
  address:   { cat:'basic',   icon:'map-pin',       label:'Address',      blurb:'Street, city, postal', defaults:()=>({}) },

  // Choice
  select:    { cat:'choice',  icon:'chevron-down',  label:'Dropdown',     blurb:'Pick one from a list', hasOptions:true, defaults:()=>({ placeholder:'Select an option', options:optSeed(3) }) },
  radio:     { cat:'choice',  icon:'disc',          label:'Single choice',blurb:'Radio buttons',     hasOptions:true, defaults:()=>({ options:optSeed(3) }) },
  checkbox:  { cat:'choice',  icon:'check-square',  label:'Checkboxes',   blurb:'Choose many',       hasOptions:true, defaults:()=>({ options:optSeed(3) }) },
  yesno:     { cat:'choice',  icon:'toggle-left',   label:'Yes / No',     blurb:'Boolean toggle',    defaults:()=>({}) },
  rating:    { cat:'choice',  icon:'star',          label:'Rating',       blurb:'Star rating',       defaults:()=>({ scaleMax:5 }) },
  scale:     { cat:'choice',  icon:'sliders',       label:'Linear scale', blurb:'1–10 numeric scale',defaults:()=>({ scaleMin:1, scaleMax:10, lowLabel:'Low', highLabel:'High' }) },

  // Date & time
  date:      { cat:'datetime',icon:'calendar',      label:'Date',         blurb:'Date picker',       defaults:()=>({}) },
  time:      { cat:'datetime',icon:'clock',         label:'Time',         blurb:'Time picker',       defaults:()=>({}) },
  datetime:  { cat:'datetime',icon:'calendar',      label:'Date & time',  blurb:'Combined picker',   defaults:()=>({}) },

  // Clinical
  vitals:    { cat:'clinical',icon:'activity',      label:'Vital signs',  blurb:'BP · HR · Temp · SpO₂', defaults:()=>({ vitals:['bp','hr','temp','spo2'] }) },
  pain:      { cat:'clinical',icon:'thermometer',   label:'Pain scale',   blurb:'0–10 with faces',   defaults:()=>({}) },
  bodymap:   { cat:'clinical',icon:'user',          label:'Body diagram', blurb:'Mark areas on a body', defaults:()=>({}) },
  diagnosis: { cat:'clinical',icon:'clipboard',     label:'Diagnosis',    blurb:'ICD-10 code lookup',defaults:()=>({ placeholder:'Search ICD-10 / SNOMED' }) },
  medication:{ cat:'clinical',icon:'plus-square',   label:'Medications',  blurb:'Drug · dose · frequency', defaults:()=>({}) },
  allergy:   { cat:'clinical',icon:'alert-triangle',label:'Allergies',    blurb:'Allergen + reaction',defaults:()=>({}) },

  // Upload & sign
  file:      { cat:'upload',  icon:'upload-cloud',  label:'File upload',  blurb:'Attach documents',  defaults:()=>({ accept:'PDF, JPG, PNG', multiple:true }) },
  image:     { cat:'upload',  icon:'image',         label:'Image',        blurb:'Photo / scan upload',defaults:()=>({}) },
  signature: { cat:'upload',  icon:'edit-2',        label:'Signature',    blurb:'Draw to sign',      defaults:()=>({}) },

  // Layout
  heading:   { cat:'layout',  icon:'bold',          label:'Heading',      blurb:'Section title',     noField:true, defaults:()=>({ content:'Section heading', level:'h3' }) },
  paragraph: { cat:'layout',  icon:'file-text',     label:'Text block',   blurb:'Static instructions',noField:true, defaults:()=>({ content:'Add guidance or instructions for this part of the form.' }) },
  section:   { cat:'layout',  icon:'layout',        label:'Section',      blurb:'Grouped block + title', noField:true, defaults:()=>({ content:'New section', desc:'Optional description' }) },
  divider:   { cat:'layout',  icon:'minus',         label:'Divider',      blurb:'Horizontal rule',   noField:true, defaults:()=>({}) },
  table:     { cat:'layout',  icon:'grid',          label:'Table',        blurb:'Rows × columns grid', defaults:()=>({ columns:[{id:uid('c'),label:'Item'},{id:uid('c'),label:'Value'}], tableRows:3 }) },
};

const FIELD_CATEGORIES = [
  { id:'basic',    label:'Basic',          icon:'edit-3' },
  { id:'choice',   label:'Choice',         icon:'list' },
  { id:'datetime', label:'Date & time',    icon:'calendar' },
  { id:'clinical', label:'Clinical',       icon:'activity' },
  { id:'upload',   label:'Upload & sign',  icon:'paperclip' },
  { id:'layout',   label:'Layout',         icon:'layout' },
];

function optSeed(n) {
  return Array.from({ length:n }, (_, i) => ({ id: uid('o'), label: 'Option ' + (i + 1) }));
}

// Factory — build a fresh field of a given type with sensible defaults.
const DEFAULT_LABELS = {
  text:'Short answer', textarea:'Long answer', number:'Number', email:'Email address', phone:'Phone number',
  address:'Address', select:'Select an option', radio:'Choose one', checkbox:'Select all that apply',
  yesno:'Yes or no', rating:'Your rating', scale:'Rate from 1 to 10', date:'Date', time:'Time',
  datetime:'Date & time', vitals:'Vital signs', pain:'Pain level', bodymap:'Affected areas',
  diagnosis:'Diagnosis', medication:'Current medications', allergy:'Known allergies', file:'Upload files',
  image:'Upload image', signature:'Signature', table:'Table',
};

const makeField = (type) => {
  const def = FIELD_TYPES[type];
  const base = {
    id: uid('f'), type,
    label: DEFAULT_LABELS[type] || def.label,
    help: '',
    required: false,
    width: 'full',
    conditional: { enabled:false, fieldId:'', op:'eq', value:'' },
    ...def.defaults(),
  };
  return base;
};

// One-line description of a field for list rows / summaries.
const fieldSummary = (f) => {
  const t = FIELD_TYPES[f.type];
  if (t.hasOptions) return `${t.label} · ${(f.options||[]).length} options`;
  if (f.type === 'table') return `Table · ${(f.columns||[]).length} cols`;
  return t.label;
};

// ── Persistent store (localStorage) ───────────────────────────────────────────
const FORMS_KEY = 'vitalhis_forms_v1';
const formStore = {
  load() {
    try { const raw = localStorage.getItem(FORMS_KEY); if (raw) return JSON.parse(raw); } catch (e) {}
    return deepClone(SAMPLE_FORMS);
  },
  save(forms) { try { localStorage.setItem(FORMS_KEY, JSON.stringify(forms)); } catch (e) {} },
  reset() { try { localStorage.removeItem(FORMS_KEY); } catch (e) {} return deepClone(SAMPLE_FORMS); },
};

// ── Sample form data ──────────────────────────────────────────────────────────
const f = (type, over = {}) => ({ ...makeField(type), ...over });

const INTAKE_FIELDS = [
  f('section',  { content:'Patient details', desc:'Basic demographics and contact information' }),
  f('text',     { label:'Full legal name', required:true, width:'half' }),
  f('date',     { label:'Date of birth', required:true, width:'half' }),
  f('radio',    { label:'Sex assigned at birth', width:'half', options:[{id:uid('o'),label:'Female'},{id:uid('o'),label:'Male'},{id:uid('o'),label:'Intersex'}] }),
  f('phone',    { label:'Mobile phone', required:true, width:'half' }),
  f('email',    { label:'Email address', width:'half' }),
  f('address',  { label:'Home address' }),
  f('section',  { content:'Medical history', desc:'Help us understand your background' }),
  f('allergy',  { label:'Known allergies' }),
  f('medication',{ label:'Current medications' }),
  f('textarea', { label:'Reason for today’s visit', required:true, placeholder:'Briefly describe your symptoms or concern', rows:4 }),
  f('checkbox', { label:'Do any of these apply to you?', options:[{id:uid('o'),label:'Diabetes'},{id:uid('o'),label:'High blood pressure'},{id:uid('o'),label:'Heart condition'},{id:uid('o'),label:'Asthma'}] }),
  f('section',  { content:'Consent', desc:'' }),
  f('yesno',    { label:'I consent to treatment and to the clinic’s privacy policy', required:true }),
  f('signature',{ label:'Patient signature', required:true }),
];

const ASSESSMENT_FIELDS = [
  f('section',  { content:'Presenting complaint' }),
  f('diagnosis',{ label:'Working diagnosis', width:'half' }),
  f('date',     { label:'Onset date', width:'half' }),
  f('pain',     { label:'Current pain level' }),
  f('bodymap',  { label:'Mark affected areas' }),
  f('section',  { content:'Objective findings' }),
  f('vitals',   { label:'Vital signs' }),
  f('table',    { label:'Range of motion', columns:[{id:uid('c'),label:'Joint'},{id:uid('c'),label:'Active'},{id:uid('c'),label:'Passive'}], tableRows:4 }),
  f('textarea', { label:'Clinical notes', rows:5 }),
  f('signature',{ label:'Clinician signature', required:true }),
];

const SAMPLE_FORMS = [
  { id:'frm-intake', name:'New patient intake', desc:'Standard demographics, history & consent for new patients',
    category:'Intake', status:'published', updated:'18 Jun 2026', submissions:1284, fields:INTAKE_FIELDS },
  { id:'frm-msk', name:'MSK physical assessment', desc:'Musculoskeletal evaluation with body map and ROM',
    category:'Clinical', status:'published', updated:'12 Jun 2026', submissions:342, fields:ASSESSMENT_FIELDS },
  { id:'frm-consent', name:'Procedure consent', desc:'Informed consent for in-clinic procedures',
    category:'Consent', status:'published', updated:'2 Jun 2026', submissions:876,
    fields:[ f('heading',{ content:'Informed consent', level:'h2' }),
             f('paragraph',{ content:'Please read the following carefully before signing.' }),
             f('text',{ label:'Procedure name', required:true }),
             f('yesno',{ label:'I understand the risks explained to me', required:true }),
             f('signature',{ label:'Signature', required:true }),
             f('date',{ label:'Date', width:'half' }) ] },
  { id:'frm-phq9', name:'PHQ-9 depression screen', desc:'Validated 9-item mood questionnaire',
    category:'Screening', status:'draft', updated:'19 Jun 2026', submissions:0,
    fields:[ f('section',{ content:'Over the last 2 weeks, how often have you been bothered by…' }),
             f('radio',{ label:'Little interest or pleasure in doing things', options:phqOpts() }),
             f('radio',{ label:'Feeling down, depressed, or hopeless', options:phqOpts() }),
             f('radio',{ label:'Trouble falling or staying asleep', options:phqOpts() }) ] },
  { id:'frm-feedback', name:'Visit feedback', desc:'Post-appointment patient satisfaction survey',
    category:'Survey', status:'published', updated:'28 May 2026', submissions:512,
    fields:[ f('rating',{ label:'How would you rate your visit?', scaleMax:5 }),
             f('scale',{ label:'How likely are you to recommend us?', scaleMin:0, scaleMax:10, lowLabel:'Not likely', highLabel:'Very likely' }),
             f('textarea',{ label:'Anything we could improve?', rows:3 }) ] },
];

function phqOpts() {
  return [
    { id:uid('o'), label:'Not at all' }, { id:uid('o'), label:'Several days' },
    { id:uid('o'), label:'More than half the days' }, { id:uid('o'), label:'Nearly every day' },
  ];
}

// ── Template gallery (starting points in the builder) ─────────────────────────
const FORM_TEMPLATES = [
  { id:'tpl-blank',    name:'Blank form',          desc:'Start from an empty canvas',                icon:'file',         color:'var(--neutral-500)', cat:'General',   fields:[] },
  { id:'tpl-intake',   name:'New patient intake',  desc:'Demographics, history & consent',           icon:'user-plus',    color:'var(--ds-blue-700)', cat:'Intake',    fields:INTAKE_FIELDS },
  { id:'tpl-assess',   name:'Clinical assessment', desc:'Vitals, pain, body map & findings',         icon:'activity',     color:'var(--ds-purple-700)', cat:'Clinical', fields:ASSESSMENT_FIELDS },
  { id:'tpl-consent',  name:'Consent form',        desc:'Informed consent with signature',           icon:'edit-2',       color:'var(--ds-teal-700)', cat:'Consent',   fields:[ f('heading',{ content:'Informed consent', level:'h2' }), f('paragraph',{ content:'Please read carefully before signing.' }), f('text',{ label:'Procedure name', required:true }), f('yesno',{ label:'I understand the risks', required:true }), f('signature',{ label:'Signature', required:true }) ] },
  { id:'tpl-screen',   name:'Screening questionnaire', desc:'Scored multi-question screen',          icon:'check-circle', color:'var(--ds-green-700)', cat:'Screening',fields:[ f('section',{ content:'Screening questions' }), f('radio',{ label:'Question 1', options:phqOpts() }), f('radio',{ label:'Question 2', options:phqOpts() }) ] },
  { id:'tpl-survey',   name:'Feedback survey',     desc:'Ratings and open feedback',                 icon:'star',         color:'var(--ds-amber-900)', cat:'Survey',   fields:[ f('rating',{ label:'Overall rating', scaleMax:5 }), f('scale',{ label:'Recommend us?', scaleMin:0, scaleMax:10, lowLabel:'No', highLabel:'Yes' }), f('textarea',{ label:'Comments', rows:3 }) ] },
];

// ── Switch / toggle (not in LocationKit) ──────────────────────────────────────
const Switch = ({ checked, onChange, size = 'md' }) => {
  const w = size === 'sm' ? 32 : 38, h = size === 'sm' ? 18 : 22, k = h - 6;
  return (
    <button onClick={() => onChange(!checked)} role="switch" aria-checked={checked} style={{
      width:w, height:h, borderRadius:9999, border:'none', cursor:'pointer', padding:0, flexShrink:0,
      position:'relative', background: checked ? 'var(--primary)' : 'var(--neutral-300)',
      transition:'background 140ms ease' }}>
      <span style={{ position:'absolute', top:3, left: checked ? w - k - 3 : 3, width:k, height:k, borderRadius:'50%',
        background:'#fff', boxShadow:'var(--shadow-sm)', transition:'left 160ms cubic-bezier(0.4,0,0.2,1)' }} />
    </button>
  );
};

const MiniLabel = ({ children, icon, style: sx = {} }) => (
  <div style={{ display:'flex', alignItems:'center', gap:6, fontSize:10.5, fontWeight:600, textTransform:'uppercase',
    letterSpacing:'.07em', color:'var(--fg-tertiary)', ...sx }}>
    {icon && <Icon name={icon} size={12} />}{children}
  </div>
);

// Labelled inspector row (tighter than LocationKit's Field — single column)
const PropField = ({ label, hint, children, row }) => (
  <div style={{ display:'flex', flexDirection: row ? 'row' : 'column', alignItems: row ? 'center' : 'stretch',
    justifyContent: row ? 'space-between' : 'flex-start', gap: row ? 10 : 6 }}>
    {label && <label style={{ fontSize:12.5, fontWeight:500, color:'var(--fg)', whiteSpace: row ? 'nowrap' : 'normal' }}>{label}</label>}
    {children}
    {hint && <span style={{ fontSize:11.5, color:'var(--fg-tertiary)', lineHeight:1.4 }}>{hint}</span>}
  </div>
);

// ── Options editor (for select / radio / checkbox) ────────────────────────────
const OptionsEditor = ({ options, onChange }) => {
  const set = (id, label) => onChange(options.map(o => o.id === id ? { ...o, label } : o));
  const add = () => onChange([...options, { id: uid('o'), label: 'Option ' + (options.length + 1) }]);
  const del = (id) => onChange(options.filter(o => o.id !== id));
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
      {options.map((o, i) => (
        <div key={o.id} style={{ display:'flex', alignItems:'center', gap:7 }}>
          <Icon name="circle" size={13} color="var(--fg-tertiary)" />
          <input value={o.label} onChange={(e) => set(o.id, e.target.value)} placeholder={'Option ' + (i + 1)}
            style={{ flex:1, minWidth:0, border:'1px solid var(--input)', borderRadius:'var(--radius-md)', padding:'6px 9px',
              fontSize:13, fontFamily:'var(--font-ui)', color:'var(--fg)', background:'var(--bg-surface)', outline:'none' }} />
          <button onClick={() => del(o.id)} disabled={options.length <= 1} title="Remove option" style={{ display:'flex', flexShrink:0,
            width:26, height:26, alignItems:'center', justifyContent:'center', border:'1px solid var(--border)', borderRadius:'var(--radius-sm)',
            background:'var(--bg-surface)', cursor: options.length <= 1 ? 'not-allowed' : 'pointer', color:'var(--fg-tertiary)', opacity: options.length <= 1 ? 0.4 : 1 }}>
            <Icon name="x" size={13} />
          </button>
        </div>
      ))}
      <button onClick={add} style={{ display:'inline-flex', alignItems:'center', gap:6, alignSelf:'flex-start', marginTop:2,
        padding:'5px 10px', border:'1px dashed var(--border-strong)', borderRadius:'var(--radius-md)', background:'transparent',
        cursor:'pointer', fontSize:12.5, fontWeight:500, color:'var(--fg-secondary)', fontFamily:'var(--font-ui)' }}>
        <Icon name="plus" size={13} /> Add option
      </button>
    </div>
  );
};

// FRM display numbers (docs/record-numbering/README.md) — editor reference only.
SAMPLE_FORMS.forEach((f, i) => { f.displayNo = f.displayNo || ('FRM-' + String(i + 1).padStart(3, '0')); });

Object.assign(window, {
  FIELD_TYPES, FIELD_CATEGORIES, makeField, fieldSummary, formStore,
  FORM_TEMPLATES, SAMPLE_FORMS, Switch, MiniLabel, PropField, OptionsEditor,
});
