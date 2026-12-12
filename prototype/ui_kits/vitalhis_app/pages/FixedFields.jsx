// pages/FixedFields.jsx — SINGLE SOURCE OF TRUTH for the app's fixed-field value lists
//   (edited in Settings → Configuration → "Fixed field values", pages/Configuration.jsx).
//   Owns: the field definitions + locked system defaults, the persistent custom-value
//   store, and the resolvers every screen uses to render / filter by those values.
//   Loaded EARLY (before CalendarKit / Appointments / Clients) so consumers can read it
//   at module-evaluation time as well as at render time.
//   No PHI here — these are org-level picklists (safe to keep in localStorage).
// Exports to window: CFG_TONES, toneOf, TONE_BADGE, CONFIG_FIELDS, fieldById, CONFIG_KEY,
//   FIXED_FIELDS_EVENT, configStore, configValues, fixedValues, fixedActive, fixedMeta,
//   fixedLabel, fixedBadge, fixedColor, fixedOptions, useFixedFields

// ── tone palette — the semantic colours a value badge can take ───────────────────
const CFG_TONES = [
  { id: 'info',    label: 'Blue',   fg: 'var(--status-info)',    bg: 'var(--status-info-subtle)' },
  { id: 'success', label: 'Green',  fg: 'var(--status-success)', bg: 'var(--status-success-subtle)' },
  { id: 'warning', label: 'Amber',  fg: 'var(--status-warning)', bg: 'var(--status-warning-subtle)' },
  { id: 'error',   label: 'Red',    fg: 'var(--status-error)',   bg: 'var(--status-error-subtle)' },
  { id: 'teal',    label: 'Teal',   fg: 'var(--status-teal)',    bg: 'var(--status-teal-subtle)' },
  { id: 'purple',  label: 'Purple', fg: 'var(--status-purple)',  bg: 'var(--status-purple-subtle)' },
  { id: 'pink',    label: 'Pink',   fg: 'var(--status-pink)',    bg: 'var(--status-pink-subtle)' },
  { id: 'orange',  label: 'Orange', fg: 'var(--status-orange)',  bg: 'var(--status-orange-subtle)' },
  { id: 'neutral', label: 'Gray',   fg: 'var(--status-neutral)', bg: 'var(--status-neutral-subtle)' },
];
const toneOf = (id) => CFG_TONES.find((t) => t.id === id) || CFG_TONES[CFG_TONES.length - 1];
// tone → shared.jsx Badge status, so a value's pill reads the same everywhere it appears
const TONE_BADGE = { info: 'confirmed', success: 'active', warning: 'pending', error: 'cancelled', neutral: 'draft', teal: 'teal', purple: 'purple', pink: 'pink', orange: 'orange' };
// tone → tile triplet for appointment blocks/chips. Theme-aware via the --tile-*
// tokens in colors_and_type.css (pastel + dark text in light, deep fill + light text in dark).
const TONE_PASTEL = {
  info:    { bg: 'var(--tile-info-bg)',    border: 'var(--tile-info-line)',    text: 'var(--tile-info-text)' },
  success: { bg: 'var(--tile-success-bg)', border: 'var(--tile-success-line)', text: 'var(--tile-success-text)' },
  warning: { bg: 'var(--tile-warning-bg)', border: 'var(--tile-warning-line)', text: 'var(--tile-warning-text)' },
  error:   { bg: 'var(--tile-error-bg)',   border: 'var(--tile-error-line)',   text: 'var(--tile-error-text)' },
  teal:    { bg: 'var(--tile-teal-bg)',    border: 'var(--tile-teal-line)',    text: 'var(--tile-teal-text)' },
  purple:  { bg: 'var(--tile-purple-bg)',  border: 'var(--tile-purple-line)',  text: 'var(--tile-purple-text)' },
  pink:    { bg: 'var(--tile-pink-bg)',    border: 'var(--tile-pink-line)',    text: 'var(--tile-pink-text)' },
  orange:  { bg: 'var(--tile-orange-bg)',  border: 'var(--tile-orange-line)',  text: 'var(--tile-orange-text)' },
  neutral: { bg: 'var(--tile-neutral-bg)', border: 'var(--tile-neutral-line)', text: 'var(--tile-neutral-text)' },
};

// ── the fields practices can configure, with their locked system defaults ────────
// `defaults` are code-owned (never persisted or edited) because core workflow logic
// keys off their ids. Ids match the ids records already store — e.g. appointment
// status `pending` is labelled "Requested" in the UI (Appointments → Requests tab).
const CONFIG_FIELDS = [
  {
    id: 'appointment_status', label: 'Appointment status', icon: 'circle',
    usedOn: 'Appointments, Calendar, New appointment',
    valueNoun: 'status', valueNounPlural: 'statuses',
    desc: 'The lifecycle stages an appointment can move through. Defaults drive built-in scheduling logic (requests, cancellations, completion) and can’t be changed.',
    defaults: [
      { id: 'confirmed', label: 'Confirmed', tone: 'info' },
      { id: 'pending', label: 'Requested', tone: 'warning' },
      { id: 'completed', label: 'Completed', tone: 'success' },
      { id: 'cancelled', label: 'Cancelled', tone: 'error' },
    ],
    seed: [
      { id: 'client_cancelled', label: 'Client cancelled', tone: 'error', active: true },
      { id: 'therapist_cancelled', label: 'Therapist cancelled', tone: 'warning', active: true },
    ],
  },
  {
    id: 'appointment_type', label: 'Appointment type', icon: 'tag',
    usedOn: 'Appointments, Calendar, New appointment',
    valueNoun: 'type', valueNounPlural: 'types',
    desc: 'The kinds of appointment that can be booked. Defaults cover the common visit types; add your own for services unique to your practice.',
    defaults: [
      { id: 'consultation', label: 'Guidance Call', tone: 'info' },
      { id: 'treatment', label: 'ABA Therapy', tone: 'success' },
      { id: 'followup', label: 'Speech Therapy', tone: 'warning' },
      { id: 'assessment', label: 'Assessment', tone: 'neutral' },
      { id: 'group', label: 'Occupational Therapy', tone: 'error' },
    ],
    seed: [],
  },
  {
    id: 'client_status', label: 'Client status', icon: 'user',
    usedOn: 'Clients directory, Client record',
    valueNoun: 'status', valueNounPlural: 'statuses',
    desc: 'How a client record is classified in the directory. Defaults are used by filters and reporting.',
    defaults: [
      { id: 'active', label: 'Active', tone: 'success' },
      { id: 'new', label: 'New', tone: 'info' },
      { id: 'inactive', label: 'Inactive', tone: 'neutral' },
    ],
    seed: [],
  },
];
const fieldById = (id) => CONFIG_FIELDS.find((f) => f.id === id) || CONFIG_FIELDS[0];

// ── persistent store — CUSTOM values only, keyed by field id ─────────────────────
const CONFIG_KEY = 'vitalhis_configuration_v1';
// Broadcast so every open screen re-reads the lists the moment they change.
const FIXED_FIELDS_EVENT = 'vh-fixed-fields-change';
const seededDefault = () => CONFIG_FIELDS.reduce((m, f) => { m[f.id] = f.seed.map((v) => ({ ...v })); return m; }, {});
const configStore = {
  load() {
    try {
      const raw = localStorage.getItem(CONFIG_KEY);
      if (raw) { const p = JSON.parse(raw); return { ...seededDefault(), ...p }; }
    } catch (e) {}
    return seededDefault();
  },
  save(d) {
    try { localStorage.setItem(CONFIG_KEY, JSON.stringify(d)); } catch (e) {}
    try { window.dispatchEvent(new CustomEvent(FIXED_FIELDS_EVENT, { detail: d })); } catch (e) {}
  },
};

// Merged, ordered view for a field: locked system defaults first, then custom values.
const configValues = (fieldId, store) => {
  const f = fieldById(fieldId);
  const custom = (store || configStore.load())[fieldId] || [];
  return [
    ...f.defaults.map((d) => ({ ...d, active: true, system: true })),
    ...custom.map((c) => ({ ...c, active: c.active !== false, system: false })),
  ];
};

// ── resolvers used by the rest of the app ────────────────────────────────────────
const fixedValues = (fieldId) => configValues(fieldId);
// Values assignable to NEW records (deactivated ones stay resolvable on old records).
const fixedActive = (fieldId) => configValues(fieldId).filter((v) => v.active);
const titleize = (s) => String(s || '').replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
// Full render meta for one value id — always returns something, so a legacy or
// deleted id on an existing record still renders a sensible pill.
const fixedMeta = (fieldId, id) => {
  const v = configValues(fieldId).find((x) => x.id === id);
  const tone = v ? v.tone : 'neutral';
  return {
    id, label: v ? v.label : titleize(id), tone,
    badge: TONE_BADGE[tone] || 'draft',
    color: TONE_PASTEL[tone] || TONE_PASTEL.neutral,
    fg: toneOf(tone).fg, bg: toneOf(tone).bg,
    active: v ? v.active : false, system: v ? v.system : false, known: !!v,
  };
};
const fixedLabel = (fieldId, id) => fixedMeta(fieldId, id).label;
const fixedBadge = (fieldId, id) => fixedMeta(fieldId, id).badge;
const fixedColor = (fieldId, id) => fixedMeta(fieldId, id).color;
// Ready-made <Select options> shape.
const fixedOptions = (fieldId) => fixedActive(fieldId).map((v) => ({ value: v.id, label: v.label }));

// Re-render hook: bumps on an in-app edit and on a change made in another tab.
const useFixedFields = () => {
  const [v, setV] = React.useState(0);
  React.useEffect(() => {
    const bump = () => setV((x) => x + 1);
    const onStorage = (e) => { if (!e || !e.key || e.key === CONFIG_KEY) bump(); };
    window.addEventListener(FIXED_FIELDS_EVENT, bump);
    window.addEventListener('storage', onStorage);
    return () => { window.removeEventListener(FIXED_FIELDS_EVENT, bump); window.removeEventListener('storage', onStorage); };
  }, []);
  return v;
};

Object.assign(window, {
  CFG_TONES, toneOf, TONE_BADGE, TONE_PASTEL, CONFIG_FIELDS, fieldById, CONFIG_KEY,
  FIXED_FIELDS_EVENT, configStore, configValues,
  fixedValues, fixedActive, fixedMeta, fixedLabel, fixedBadge, fixedColor, fixedOptions, useFixedFields,
});
