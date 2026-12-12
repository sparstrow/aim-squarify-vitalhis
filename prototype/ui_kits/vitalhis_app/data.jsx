// data.jsx — VitalHIS shared data + constants (GLOBAL)
// Edit the demo data here once; every page reads from these window globals.
// Exports to window: TODAY_IDX, APPT_C, APPOINTMENTS, CLIENTS, STAFF_MEMBERS, INVOICES

const TODAY_IDX = 4; // index into the visible work-week (0 = Mon … 4 = Fri)

// Appointment type → tile tokens (shared by Dashboard list + Floor view + Calendar blocks).
// Theme-aware: --tile-* flips fill/text between light and dark (colors_and_type.css).
const APPT_C = {
  consultation: { bg:'var(--tile-info-bg)',    border:'var(--tile-info-line)',    text:'var(--tile-info-text)' },
  treatment:    { bg:'var(--tile-purple-bg)',  border:'var(--tile-purple-line)',  text:'var(--tile-purple-text)' },
  followup:     { bg:'var(--tile-success-bg)', border:'var(--tile-success-line)', text:'var(--tile-success-text)' },
  assessment:   { bg:'var(--tile-warning-bg)', border:'var(--tile-warning-line)', text:'var(--tile-warning-text)' },
  group:        { bg:'var(--tile-pink-bg)',    border:'var(--tile-pink-line)',    text:'var(--tile-pink-text)' },
};

const APPOINTMENTS = [
  { id:1,  day:0, start:'09:00', end:'10:00', client:'Sarah Mitchell',  service:'ABA Therapy',  staff:'Dr. Rivera', room:'Room 2', type:'treatment',    status:'confirmed' },
  { id:2,  day:0, start:'10:30', end:'11:00', client:'James Porter',    service:'Guidance Call',   staff:'Dr. Chen',   room:'Room 1', type:'consultation', status:'confirmed' },
  { id:3,  day:0, start:'14:00', end:'14:30', client:'Linda Chen',      service:'Speech Therapy',      staff:'Dr. Chen',   room:'Room 1', type:'followup',     status:'confirmed' },
  { id:4,  day:1, start:'09:00', end:'09:30', client:'Robert Zhao',     service:'Guidance Call',   staff:'Dr. Okafor', room:'Room 3', type:'consultation', status:'confirmed' },
  { id:5,  day:1, start:'11:00', end:'12:00', client:'Group Session A', service:'Occupational Therapy',  staff:'Sarah Kim',  room:'Suite A',type:'group',        status:'confirmed' },
  { id:6,  day:1, start:'15:00', end:'16:00', client:'Maria Santos',    service:'Assessment',     staff:'Dr. Chen',   room:'Room 1', type:'assessment',   status:'pending'   },
  { id:7,  day:2, start:'08:30', end:'09:30', client:'Tom Bradley',     service:'Assessment',     staff:'Dr. Chen',   room:'Room 1', type:'assessment',   status:'confirmed' },
  { id:8,  day:2, start:'13:00', end:'14:00', client:'Sarah Mitchell',  service:'Speech Therapy',      staff:'Dr. Rivera', room:'Room 2', type:'followup',     status:'confirmed' },
  { id:9,  day:3, start:'09:30', end:'10:00', client:'James Porter',    service:'Speech Therapy',      staff:'Dr. Chen',   room:'Room 1', type:'followup',     status:'confirmed' },
  { id:10, day:3, start:'13:00', end:'14:00', client:'Linda Chen',      service:'ABA Therapy',  staff:'Dr. Rivera', room:'Room 2', type:'treatment',    status:'confirmed' },
  { id:11, day:3, start:'16:00', end:'16:30', client:'Robert Zhao',     service:'Speech Therapy',      staff:'Dr. Okafor', room:'Room 3', type:'followup',     status:'confirmed' },
  { id:12, day:4, start:'08:30', end:'09:00', client:'Linda Chen',      service:'Therapy Assistance',       staff:'Sarah Kim',  room:'Room 4', type:'consultation', status:'confirmed' },
  { id:13, day:4, start:'09:00', end:'09:30', client:'James Porter',    service:'Guidance Call',   staff:'Dr. Chen',   room:'Room 1', type:'consultation', status:'confirmed' },
  { id:14, day:4, start:'10:00', end:'10:30', client:'Maria Santos',    service:'Guidance Call',   staff:'Dr. Okafor', room:'Room 3', type:'consultation', status:'confirmed' },
  { id:15, day:4, start:'11:00', end:'12:00', client:'Group Session B', service:'Occupational Therapy',  staff:'Sarah Kim',  room:'Suite A',type:'group',        status:'confirmed' },
  { id:16, day:4, start:'14:30', end:'15:30', client:'Tom Bradley',     service:'ABA Therapy',  staff:'Dr. Rivera', room:'Room 2', type:'treatment',    status:'confirmed' },
];

const CLIENTS = [
  { name:'Sarah Mitchell', email:'sarah.m@email.com',  phone:'+1 555 0101', last:'30 May 2026', next:'13 Jun 2026', status:'active' },
  { name:'James Porter',   email:'j.porter@email.com', phone:'+1 555 0142', last:'27 May 2026', next:'3 Jun 2026',  status:'active' },
  { name:'Linda Chen',     email:'linda.c@email.com',  phone:'+1 555 0188', last:'28 May 2026', next:'11 Jun 2026', status:'active' },
  { name:'Robert Zhao',    email:'r.zhao@email.com',   phone:'+1 555 0234', last:'15 May 2026', next:'—',           status:'active' },
  { name:'Maria Santos',   email:'maria.s@email.com',  phone:'+1 555 0267', last:'29 May 2026', next:'5 Jun 2026',  status:'active' },
  { name:'Tom Bradley',    email:'tom.b@email.com',    phone:'+1 555 0312', last:'27 May 2026', next:'4 Jun 2026',  status:'new'    },
];

const INVOICES = [
  { num:'INV-0042', client:'Sarah Mitchell', service:'ABA Therapy',  date:'30 May', amount:'$120.00', status:'paid',    due:'30 May 2026' },
  { num:'INV-0041', client:'James Porter',   service:'Guidance Call',   date:'27 May', amount:'$80.00',  status:'sent',    due:'10 Jun 2026' },
  { num:'INV-0040', client:'Linda Chen',     service:'Occupational Therapy',  date:'28 May', amount:'$65.00',  status:'paid',    due:'28 May 2026' },
  { num:'INV-0039', client:'Robert Zhao',    service:'Assessment',     date:'15 May', amount:'$150.00', status:'overdue', due:'15 May 2026' },
  { num:'INV-0038', client:'Maria Santos',   service:'Guidance Call',   date:'29 May', amount:'$80.00',  status:'draft',   due:'12 Jun 2026' },
  { num:'INV-0037', client:'Tom Bradley',    service:'Assessment',     date:'27 May', amount:'$150.00', status:'sent',    due:'10 Jun 2026' },
];

const LOCATIONS = [
  { id:1, name:'Mississauga Clinic', code:'MSS', type:'Main Branch', status:'active',
    street:'100 City Centre Drive, Suite 700', city:'Mississauga', region:'ON', postal:'L5B 2C9', country:'Canada',
    phone:'+1 905 555 0110', email:'mississauga@vitalhis.com', manager:'Dr. Emma Chen',
    timezone:'America/Toronto', hours:'Mon–Fri · 8:00–18:00', rooms:6, staff:12,
    services:['ABA Therapy','Guidance Call','Assessment'] },
  { id:2, name:'Brampton Clinic', code:'BRM', type:'Branch', status:'active',
    street:'10 Peel Centre Drive', city:'Brampton', region:'ON', postal:'L6T 4B9', country:'Canada',
    phone:'+1 905 555 0142', email:'brampton@vitalhis.com', manager:'Dr. Marcus Rivera',
    timezone:'America/Toronto', hours:'Mon–Sat · 9:00–17:00', rooms:4, staff:8,
    services:['ABA Therapy','Speech Therapy'] },
];

// ───────────────────────────────────────────────────────────────────────────
// LOCATION HIERARCHY  —  Branch → Building → Floor → Room (with floor-plan geometry)
// Room geometry (x,y,w,h) is in canvas units; the floor canvas is gw × gh, grid = 24.
// ───────────────────────────────────────────────────────────────────────────
const GRID = 24;

// compact room factory
const R = (number, name, type, x, y, w, h, extra = {}) => ({
  id: 'rm-' + Math.random().toString(36).slice(2, 8),
  number, name, type, x, y, w, h, rotation: extra.rotation || 0, shape: extra.shape || 'rect',
  capacity: extra.capacity ?? 1,
  status: extra.status || 'available',
  services: extra.services || [],
  equipment: extra.equipment || [],
});

const FLOOR = (id, name, level, gw, gh, rooms) => ({ id, name, level, gw, gh, rooms });

// weekly hours helpers — 7 entries, Mon → Sun (also used by STAFF_MEMBERS availByLocation below)
const WD  = (start = '09:00', end = '17:00') => ({ on:true, start, end });
const OFF = () => ({ on:false, start:'09:00', end:'17:00' });

// ── current branch (session/location context) ────────────────────────────────
// The branch a user is currently working in — drives which branch's hours,
// rooms and providers Scheduling/Calendar operate against. Persisted so it
// survives reload; defaults to the first branch in LOCATION_TREE until a real
// login/location-switcher sets it explicitly. Backend should populate this
// from the logged-in staff member's assigned/home branch (or their active
// selection if they cover more than one location).
const CURRENT_BRANCH_KEY = 'vitalhis.currentBranchId';
window.getCurrentBranchId = () => {
  const stored = localStorage.getItem(CURRENT_BRANCH_KEY);
  const tree = window.locStore ? window.locStore.load() : LOCATION_TREE;
  if (stored && tree.some((b) => b.id === stored)) return stored;
  return tree[0]?.id || null;
};
window.setCurrentBranchId = (id) => { localStorage.setItem(CURRENT_BRANCH_KEY, id); };

const LOCATION_TREE = [
  {
    id: 'br-dtc', name: 'Mississauga Clinic', code: 'MSS', type: 'Main Branch', status: 'active',
    street: '100 City Centre Drive, Suite 700', city: 'Mississauga', region: 'ON', postal: 'L5B 2C9', country: 'Canada',
    phone: '+1 905 555 0110', email: 'mississauga@vitalhis.com', manager: 'Dr. Emma Chen',
    timezone: 'America/Toronto',
    // Weekly operating hours — Mon→Sun, same {on,start,end} shape as staff availByLocation.
    // This is the branch DEFAULT; a building may override it (see bd.hoursOverride below).
    hours: [WD('08:00','18:00'), WD('08:00','18:00'), WD('08:00','18:00'), WD('08:00','18:00'), WD('08:00','18:00'), OFF(), OFF()],
    // Full-day closures on top of the weekly hours — statutory/festive holidays (recurring
    // annually by month+day) or one-off closures the clinic adds itself (recurring:false).
    holidays: [
      { id:'hol-dtc-1', name:"New Year's Day", date:'2026-01-01', recurring:true },
      { id:'hol-dtc-2', name:'Canada Day',      date:'2026-07-01', recurring:true },
      { id:'hol-dtc-3', name:'Christmas Day',    date:'2026-12-25', recurring:true },
      { id:'hol-dtc-4', name:'Office Renovation',date:'2026-08-14', recurring:false },
    ],
    buildings: [
      {
        id: 'bd-dtc-main', name: 'Main Pavilion', code: 'A', desc: 'Primary clinical building', hoursOverride: null,
        floors: [
          FLOOR('fl-dtc-a-g', 'Ground Floor', 0, 984, 600, [
            R('G-01', 'Reception', 'reception', 24, 24, 240, 144, { capacity: 4, status: 'in-use', equipment: ['Front desk', 'POS terminal'] }),
            R('G-02', 'Main Waiting', 'waiting', 24, 192, 240, 240, { capacity: 24, status: 'in-use', equipment: ['Seating ×24', 'Water station'] }),
            R('101', 'Consult 101', 'consultation', 288, 24, 192, 168, { capacity: 2, status: 'available', services: ['Guidance Call', 'Speech Therapy'], equipment: ['Exam table', 'Desk'] }),
            R('102', 'Consult 102', 'consultation', 504, 24, 192, 168, { capacity: 2, status: 'in-use', services: ['Guidance Call'], equipment: ['Exam table', 'Desk'] }),
            R('103', 'Exam 103', 'exam', 720, 24, 240, 168, { capacity: 2, status: 'available', services: ['Assessment'], equipment: ['Exam table', 'Diagnostic cart'] }),
            R('104', 'Treatment 104', 'treatment', 288, 216, 240, 216, { capacity: 3, status: 'maintenance', services: ['ABA Therapy'], equipment: ['Treatment bed', 'Ultrasound'] }),
            R('105', 'Lab 105', 'lab', 552, 216, 192, 144, { capacity: 2, status: 'available', services: ['Assessment'], equipment: ['Centrifuge', 'Fridge', 'Microscope'] }),
            R('106', 'Office', 'office', 768, 216, 192, 144, { capacity: 3, status: 'available', equipment: ['Desks ×3'] }),
            R('G-03', 'Restroom', 'restroom', 552, 384, 120, 120, { capacity: 1, status: 'available' }),
            R('G-04', 'Storage', 'storage', 696, 384, 120, 120, { capacity: 0, status: 'available' }),
          ]),
          FLOOR('fl-dtc-a-1', 'Level 1', 1, 984, 600, [
            R('201', 'Consult 201', 'consultation', 24, 24, 216, 192, { capacity: 2, status: 'available', services: ['Guidance Call'] }),
            R('202', 'Consult 202', 'consultation', 264, 24, 216, 192, { capacity: 2, status: 'in-use', services: ['Guidance Call'] }),
            R('203', 'Treatment 203', 'treatment', 504, 24, 264, 240, { capacity: 4, status: 'available', services: ['ABA Therapy', 'Occupational Therapy'] }),
            R('204', 'Staff Office', 'office', 792, 24, 168, 192, { capacity: 4, status: 'available' }),
            R('L1-W', 'Waiting', 'waiting', 24, 240, 216, 168, { capacity: 12, status: 'available' }),
          ]),
          FLOOR('fl-dtc-a-2', 'Level 2', 2, 984, 600, [
            R('301', 'OT Suite', 'treatment', 24, 24, 360, 264, { capacity: 12, status: 'available', services: ['Occupational Therapy'] }),
            R('302', 'Consult 301', 'consultation', 408, 24, 216, 168, { capacity: 2, status: 'available' }),
            R('303', 'Admin Office', 'office', 648, 24, 312, 168, { capacity: 6, status: 'in-use' }),
            R('L2-S', 'Storage', 'storage', 408, 216, 168, 120, { capacity: 0, status: 'available' }),
          ]),
        ],
      },
      {
        id: 'bd-dtc-annex', name: 'Wellness Annex', code: 'B', desc: 'Rehab & group programs',
        // Demo of a building-level override: the annex runs evening rehab/group programs,
        // so it opens later and stays open later than the branch default — closed weekends.
        hoursOverride: [WD('09:00','20:00'), WD('09:00','20:00'), WD('09:00','20:00'), WD('09:00','20:00'), WD('09:00','20:00'), OFF(), OFF()],
        floors: [
          FLOOR('fl-dtc-b-g', 'Ground Floor', 0, 720, 480, [
            R('B-01', 'Reception', 'reception', 24, 24, 192, 120, { capacity: 2, status: 'available' }),
            R('B-02', 'Rehab Gym', 'treatment', 240, 24, 360, 264, { capacity: 10, status: 'in-use', services: ['ABA Therapy'], equipment: ['Parallel bars', 'Mats', 'Weights'] }),
            R('B-03', 'Waiting', 'waiting', 24, 168, 192, 168, { capacity: 8, status: 'available' }),
          ]),
        ],
      },
    ],
  },
  {
    id: 'br-rvs', name: 'Brampton Clinic', code: 'BRM', type: 'Branch', status: 'active',
    street: '10 Peel Centre Drive', city: 'Brampton', region: 'ON', postal: 'L6T 4B9', country: 'Canada',
    phone: '+1 905 555 0142', email: 'brampton@vitalhis.com', manager: 'Dr. Marcus Rivera',
    timezone: 'America/Toronto',
    hours: [WD('09:00','17:00'), WD('09:00','17:00'), WD('09:00','17:00'), WD('09:00','17:00'), WD('09:00','17:00'), WD('09:00','17:00'), OFF()],
    holidays: [
      { id:'hol-rvs-1', name:"New Year's Day", date:'2026-01-01', recurring:true },
      { id:'hol-rvs-2', name:'Christmas Day',    date:'2026-12-25', recurring:true },
    ],
    buildings: [
      {
        id: 'bd-rvs-main', name: 'Clinic Building', code: 'A', desc: 'Single-building branch', hoursOverride: null,
        floors: [
          FLOOR('fl-rvs-a-g', 'Ground Floor', 0, 840, 540, [
            R('R-01', 'Reception', 'reception', 24, 24, 216, 120, { capacity: 3, status: 'in-use' }),
            R('R-02', 'Waiting', 'waiting', 24, 168, 216, 192, { capacity: 14, status: 'available' }),
            R('101', 'Consult 101', 'consultation', 264, 24, 216, 168, { capacity: 2, status: 'available' }),
            R('102', 'Physio 102', 'treatment', 504, 24, 288, 216, { capacity: 3, status: 'available', services: ['ABA Therapy'] }),
            R('103', 'Exam 103', 'exam', 264, 216, 216, 144, { capacity: 2, status: 'maintenance' }),
          ]),
          FLOOR('fl-rvs-a-1', 'Level 1', 1, 840, 540, [
            R('201', 'Consult 201', 'consultation', 24, 24, 240, 192, { capacity: 2, status: 'available' }),
            R('202', 'Office', 'office', 288, 24, 240, 192, { capacity: 4, status: 'available' }),
          ]),
        ],
      },
    ],
  },
];

// ───────────────────────────────────────────────────────────────────────────
// SERVICES  —  the bookable service catalog (drives Calendar scheduling)
// Each service: id, name, code, category, type (→ APPT_C colour), duration (min),
// price, taxable, providers (staff names), status, description.
// ───────────────────────────────────────────────────────────────────────────
const SERVICE_CATEGORIES = [
  { id:'consult',   name:'Consultations',       color:'var(--appt-consultation)', desc:'Introductory calls and intake consultations' },
  { id:'treatment', name:'Therapy & Treatment', color:'var(--appt-treatment)',    desc:'ABA, occupational, speech and assistant-led therapy sessions' },
  { id:'diagnostic',name:'Assessments',         color:'var(--appt-assessment)',   desc:'Diagnostic and eligibility assessments' },
];

const SERVICES = [
  { id:'sv-1', name:'Free Guidance Call - 15 mins',        code:'GUID-01', category:'consult',    type:'consultation', duration:15, price:0,   taxable:false, status:'active', providers:['Dr. Emma Chen','Dr. James Okafor','Dr. Fatima Siddiqui','Dr. Carlos Mendoza','Dr. Ines Fischer','Dr. Ravi Nair'], description:'Free 15-minute intro call to discuss goals and fit before booking services.' },
  { id:'sv-2', name:'ABA Therapy',                          code:'ABA-01',  category:'treatment',  type:'treatment',     duration:60, price:120, taxable:true,  status:'active', providers:['Dr. Emma Chen','Dr. Marcus Rivera','Dr. Carlos Mendoza','Dr. Ravi Nair'], description:'One-on-one Applied Behavior Analysis therapy session.' },
  { id:'sv-3', name:'Occupational Therapy',                 code:'OT-01',   category:'treatment',  type:'treatment',     duration:45, price:110, taxable:true,  status:'active', providers:['Dr. Emma Chen','Sarah Kim','Dr. Fatima Siddiqui','Dr. Carlos Mendoza','Hannah Whitfield','Dr. Ravi Nair','Chloe Martins'], description:'Individual occupational therapy session building daily-living and motor skills.' },
  { id:'sv-4', name:'Speech Therapy',                       code:'SPT-01',  category:'treatment',  type:'treatment',     duration:45, price:110, taxable:true,  status:'active', providers:['Dr. Marcus Rivera','Liam Chevalier','Dr. Grace Osei','Dr. Simone Laurent'], description:'Individual speech-language therapy session.' },
  { id:'sv-5', name:'Supervision',                          code:'SUP-01',  category:'treatment',  type:'treatment',     duration:30, price:90,  taxable:true,  status:'active', providers:['Dr. Emma Chen','Dr. James Okafor','Dr. Ines Fischer'], description:"BCBA supervision of RBTs and therapy assistants delivering a client's program." },
  { id:'sv-6', name:'ABA Assessment',                       code:'ABA-A01', category:'diagnostic', type:'assessment',    duration:90, price:250, taxable:false, status:'active', providers:['Sarah Kim','Hannah Whitfield','Chloe Martins'], description:'Comprehensive ABA diagnostic assessment and treatment-plan development.', allowLineDiscount:false, allowInvoiceDiscount:false },
  { id:'sv-7', name:'Speech Assessment',                    code:'SPT-A01', category:'diagnostic', type:'assessment',    duration:60, price:180, taxable:false, status:'active', providers:['Dr. Marcus Rivera','Liam Chevalier','Dr. Grace Osei','Dr. Simone Laurent'], description:'Speech-language evaluation to determine therapy needs and goals.' },
  { id:'sv-8', name:'Occupational Therapy Assessment',      code:'OT-A01',  category:'diagnostic', type:'assessment',    duration:60, price:180, taxable:false, status:'active', providers:['Sarah Kim','Hannah Whitfield','Chloe Martins'], description:'Occupational therapy evaluation of motor, sensory and daily-living skills.' },
  { id:'sv-9', name:'Therapy Assistance',                   code:'ASST-01', category:'treatment',  type:'treatment',     duration:60, price:70,  taxable:true,  status:'active', providers:['Sarah Kim','Dr. Marcus Rivera','Hannah Whitfield','Chloe Martins'], description:"Supervised session led by a therapy assistant/RBT under a clinician's plan." },
];

const SERVICE_PACKAGES = [
  { id:'pk-1', name:'New Client Starter',       services:['sv-1','sv-6'], sessions:2, price:220, status:'active',   description:'Free guidance call plus a full ABA diagnostic assessment.' },
  { id:'pk-2', name:'ABA Therapy Block (×5)',   services:['sv-2'],        sessions:5, price:560, status:'active',   description:'Five ABA therapy sessions at a bundled rate.' },
  { id:'pk-3', name:'Speech & OT Combo',        services:['sv-3','sv-4'], sessions:4, price:420, status:'inactive', description:'Quarterly occupational and speech therapy check-ins.' },
];

// ───────────────────────────────────────────────────────────────────────────
// STAFF SECTION — directory, roles & access, weekly schedules, time off
// STAFF (above) stays as the light summary other pages read; STAFF_MEMBERS is
// the full HR record the Staff section works with.
// ───────────────────────────────────────────────────────────────────────────
const STAFF_ROLES = [
  { id:'rl-admin',   name:'Administrator', icon:'shield',      desc:'Full access to every module, including billing, staff and practice settings.',
    perms:{ calendar:'manage', clients:'manage', invoices:'manage', services:'manage', staff:'manage', settings:'manage' } },
  { id:'rl-pract',   name:'Practitioner',  icon:'activity',    desc:'Manages their own schedule and clinical records; read-only billing.',
    perms:{ calendar:'manage', clients:'edit', invoices:'view', services:'view', staff:'view', settings:'none' } },
  { id:'rl-front',   name:'Front Desk',    icon:'phone',       desc:'Runs front-of-house — booking, check-in, client records and day-to-day invoicing.',
    perms:{ calendar:'edit', clients:'edit', invoices:'edit', services:'view', staff:'view', settings:'none' } },
  { id:'rl-billing', name:'Billing',       icon:'credit-card', desc:'Owns invoicing, payments and the price list; read-only scheduling.',
    perms:{ calendar:'view', clients:'view', invoices:'manage', services:'edit', staff:'none', settings:'none' } },
];

// `location` = primary/home branch (shown in header + directory). `locations` = every
// branch this person is assigned to work at — staff covering more than one location get
// one independent weekly schedule per branch in `availByLocation` (keyed by location name).
const STAFF_MEMBERS = [
  { id:'st-1', name:'Alex Morgan',      title:'Practice Manager',     roleIds:['rl-admin','rl-billing'],
    email:'alex.morgan@vitalhis.com',  phone:'+1 416 555 0100', status:'available', employment:'Full-time',
    location:'Mississauga Clinic', locations:['Mississauga Clinic', 'Brampton Clinic'],
    hired:'4 Jan 2019', services:[],
    availByLocation:{
      'Mississauga Clinic':[WD('08:00','16:00'), WD('08:00','16:00'), WD('08:00','16:00'), OFF(), OFF(), OFF(), OFF()],
      'Brampton Clinic':[OFF(), OFF(), OFF(), WD('08:00','16:00'), WD('08:00','15:00'), OFF(), OFF()],
    } },
  { id:'st-2', name:'Dr. Emma Chen',    title:'General Practitioner', roleIds:['rl-pract'],
    email:'emma.chen@vitalhis.com',    phone:'+1 416 555 0117', status:'available', employment:'Full-time',
    location:'Mississauga Clinic', locations:['Mississauga Clinic'],
    hired:'12 Mar 2021', services:['sv-1','sv-2','sv-3','sv-5'],
    availByLocation:{ 'Mississauga Clinic':[WD('08:30','16:30'), WD('08:30','16:30'), WD('08:30','12:30'), WD('08:30','16:30'), WD('08:30','16:30'), OFF(), OFF()] } },
  { id:'st-3', name:'Dr. Marcus Rivera',title:'Physiotherapist',      roleIds:['rl-pract'],
    email:'marcus.rivera@vitalhis.com',phone:'+1 905 555 0143', status:'available', employment:'Full-time',
    location:'Brampton Clinic', locations:['Brampton Clinic', 'Mississauga Clinic'],
    hired:'2 Aug 2022', services:['sv-2','sv-4','sv-7','sv-9'],
    availByLocation:{
      'Brampton Clinic':[OFF(), WD('09:00','17:00'), WD('09:00','17:00'), WD('09:00','17:00'), OFF(), OFF(), OFF()],
      'Mississauga Clinic':[OFF(), OFF(), OFF(), OFF(), WD('09:00','17:00'), WD('09:00','14:00'), OFF()],
    } },
  { id:'st-4', name:'Sarah Kim',        title:'Registered Nurse',     roleIds:['rl-pract'],
    email:'sarah.kim@vitalhis.com',    phone:'+1 905 555 0189', status:'available', employment:'Full-time',
    location:'Brampton Clinic', locations:['Brampton Clinic'],
    hired:'23 May 2023', services:['sv-3','sv-6','sv-8','sv-9'],
    availByLocation:{ 'Brampton Clinic':[WD('08:30','16:30'), WD('08:30','16:30'), WD('08:30','16:30'), WD('08:30','16:30'), WD('08:30','16:30'), OFF(), OFF()] } },
  { id:'st-5', name:'Dr. James Okafor', title:'Specialist',           roleIds:['rl-pract'],
    email:'james.okafor@vitalhis.com', phone:'+1 416 555 0126', status:'on-break', employment:'Part-time',
    location:'Mississauga Clinic', locations:['Mississauga Clinic'],
    hired:'9 Oct 2020', services:['sv-1','sv-5'],
    availByLocation:{ 'Mississauga Clinic':[WD('10:00','15:00'), WD('10:00','15:00'), OFF(), WD('10:00','15:00'), WD('10:00','13:00'), OFF(), OFF()] } },
  { id:'st-6', name:'Priya Patel',      title:'Front Desk Coordinator', roleIds:['rl-front'],
    email:'priya.patel@vitalhis.com',  phone:'+1 416 555 0158', status:'available', employment:'Full-time',
    location:'Mississauga Clinic', locations:['Mississauga Clinic'],
    hired:'15 Feb 2024', services:[],
    availByLocation:{ 'Mississauga Clinic':[WD('08:00','16:00'), WD('08:00','16:00'), WD('08:00','16:00'), WD('08:00','16:00'), WD('08:00','16:00'), OFF(), OFF()] } },
  { id:'st-7', name:'Daniel Moore',     title:'Billing Specialist',   roleIds:['rl-billing'],
    email:'daniel.moore@vitalhis.com', phone:'+1 905 555 0171', status:'off', employment:'Part-time',
    location:'Brampton Clinic', locations:['Brampton Clinic'],
    hired:'30 Jun 2023', services:[],
    availByLocation:{ 'Brampton Clinic':[OFF(), WD('09:00','15:00'), WD('09:00','15:00'), WD('09:00','15:00'), OFF(), OFF(), OFF()] } },
  { id:'st-8', name:'Dr. Fatima Siddiqui', title:'Pediatrician',      roleIds:['rl-pract'],
    email:'fatima.siddiqui@vitalhis.com', phone:'+1 416 555 0193', status:'available', employment:'Full-time',
    location:'Mississauga Clinic', locations:['Mississauga Clinic'],
    hired:'6 Sep 2021', services:['sv-1','sv-3'],
    availByLocation:{ 'Mississauga Clinic':[WD('09:00','17:00'), WD('09:00','17:00'), WD('09:00','17:00'), WD('09:00','17:00'), OFF(), OFF(), OFF()] } },
  { id:'st-9', name:'Liam Chevalier',   title:'Speech-Language Pathologist',    roleIds:['rl-pract'],
    email:'liam.chevalier@vitalhis.com', phone:'+1 905 555 0207', status:'available', employment:'Part-time',
    location:'Brampton Clinic', locations:['Brampton Clinic'],
    hired:'11 Apr 2023', services:['sv-7','sv-4'],
    availByLocation:{ 'Brampton Clinic':[OFF(), WD('12:00','19:00'), OFF(), WD('12:00','19:00'), WD('10:00','16:00'), OFF(), OFF()] } },
  { id:'st-10', name:'Nadia Kowalczyk', title:'Front Desk Coordinator', roleIds:['rl-front'],
    email:'nadia.kowalczyk@vitalhis.com', phone:'+1 905 555 0219', status:'available', employment:'Full-time',
    location:'Brampton Clinic', locations:['Brampton Clinic'],
    hired:'2 Jan 2024', services:[],
    availByLocation:{ 'Brampton Clinic':[WD('08:30','16:30'), WD('08:30','16:30'), WD('08:30','16:30'), WD('08:30','16:30'), WD('08:30','16:30'), OFF(), OFF()] } },
  { id:'st-11', name:'Dr. Carlos Mendoza', title:'General Practitioner', roleIds:['rl-pract'],
    email:'carlos.mendoza@vitalhis.com', phone:'+1 905 555 0231', status:'available', employment:'Full-time',
    location:'Brampton Clinic', locations:['Brampton Clinic'],
    hired:'19 Jul 2022', services:['sv-1','sv-2','sv-3'],
    availByLocation:{ 'Brampton Clinic':[WD('08:00','16:00'), WD('08:00','16:00'), OFF(), WD('08:00','16:00'), WD('08:00','16:00'), OFF(), OFF()] } },
  { id:'st-12', name:'Hannah Whitfield', title:'Registered Nurse',    roleIds:['rl-pract'],
    email:'hannah.whitfield@vitalhis.com', phone:'+1 905 555 0244', status:'available', employment:'Full-time',
    location:'Brampton Clinic', locations:['Brampton Clinic'],
    hired:'8 Nov 2023', services:['sv-3','sv-6','sv-8','sv-9'],
    availByLocation:{ 'Brampton Clinic':[WD('09:00','17:00'), WD('09:00','17:00'), WD('09:00','17:00'), OFF(), WD('09:00','17:00'), OFF(), OFF()] } },
  { id:'st-13', name:'Oliver Bennett',  title:'Front Desk Coordinator', roleIds:['rl-front'],
    email:'oliver.bennett@vitalhis.com', phone:'+1 905 555 0256', status:'available', employment:'Part-time',
    location:'Brampton Clinic', locations:['Brampton Clinic'],
    hired:'27 Feb 2025', services:[],
    availByLocation:{ 'Brampton Clinic':[OFF(), WD('12:00','17:00'), WD('12:00','17:00'), WD('12:00','17:00'), WD('12:00','17:00'), OFF(), OFF()] } },
  { id:'st-14', name:'Dr. Grace Osei',  title:'Physiotherapist',      roleIds:['rl-pract'],
    email:'grace.osei@vitalhis.com',   phone:'+1 416 555 0268', status:'available', employment:'Full-time',
    location:'Mississauga Clinic', locations:['Mississauga Clinic'],
    hired:'14 Jan 2020', services:['sv-4','sv-7'],
    availByLocation:{
      'Mississauga Clinic':[WD('08:00','16:00'), WD('08:00','16:00'), WD('08:00','16:00'), WD('10:00','15:00'), WD('10:00','15:00'), OFF(), OFF()],
    } },
  { id:'st-15', name:'Ethan Brooks',    title:'Billing Specialist',   roleIds:['rl-billing'],
    email:'ethan.brooks@vitalhis.com', phone:'+1 416 555 0271', status:'available', employment:'Full-time',
    location:'Mississauga Clinic', locations:['Mississauga Clinic'],
    hired:'5 May 2022', services:[],
    availByLocation:{ 'Mississauga Clinic':[WD('09:00','17:00'), WD('09:00','17:00'), WD('09:00','17:00'), WD('09:00','17:00'), WD('09:00','17:00'), OFF(), OFF()] } },
  { id:'st-16', name:'Dr. Ines Fischer', title:'Specialist',          roleIds:['rl-pract'],
    email:'ines.fischer@vitalhis.com', phone:'+1 416 555 0283', status:'on-break', employment:'Part-time',
    location:'Mississauga Clinic', locations:['Mississauga Clinic'],
    hired:'21 Sep 2021', services:['sv-1','sv-5'],
    availByLocation:{ 'Mississauga Clinic':[OFF(), WD('11:00','16:00'), OFF(), WD('11:00','16:00'), OFF(), OFF(), OFF()] } },
  { id:'st-17', name:'Marcus Webb',     title:'Front Desk Coordinator', roleIds:['rl-front'],
    email:'marcus.webb@vitalhis.com',  phone:'+1 905 555 0295', status:'off', employment:'Part-time',
    location:'Mississauga Clinic', locations:['Mississauga Clinic'],
    hired:'3 Mar 2025', services:[],
    availByLocation:{ 'Mississauga Clinic':[OFF(), OFF(), WD('10:00','15:00'), WD('10:00','15:00'), OFF(), OFF(), OFF()] } },
  { id:'st-18', name:'Dr. Ravi Nair',   title:'General Practitioner', roleIds:['rl-pract'],
    email:'ravi.nair@vitalhis.com',    phone:'+1 905 555 0308', status:'available', employment:'Full-time',
    location:'Brampton Clinic', locations:['Brampton Clinic'],
    hired:'16 Aug 2021', services:['sv-1','sv-2','sv-3'],
    availByLocation:{ 'Brampton Clinic':[WD('08:30','16:30'), WD('08:30','16:30'), WD('08:30','16:30'), WD('08:30','16:30'), OFF(), OFF(), OFF()] } },
  { id:'st-19', name:'Chloe Martins',   title:'Registered Nurse',     roleIds:['rl-pract'],
    email:'chloe.martins@vitalhis.com', phone:'+1 416 555 0319', status:'available', employment:'Full-time',
    location:'Mississauga Clinic', locations:['Mississauga Clinic'],
    hired:'30 Apr 2024', services:['sv-3','sv-6','sv-8','sv-9'],
    availByLocation:{ 'Mississauga Clinic':[WD('09:00','17:00'), OFF(), WD('09:00','17:00'), OFF(), WD('09:00','17:00'), OFF(), OFF()] } },
  { id:'st-20', name:'Dr. Simone Laurent', title:'Physiotherapist',   roleIds:['rl-pract'],
    email:'simone.laurent@vitalhis.com', phone:'+1 905 555 0326', status:'available', employment:'Full-time',
    location:'Brampton Clinic', locations:['Brampton Clinic'],
    hired:'12 Dec 2022', services:['sv-4','sv-7'],
    availByLocation:{ 'Brampton Clinic':[WD('08:00','16:00'), WD('08:00','16:00'), WD('08:00','16:00'), WD('08:00','16:00'), OFF(), OFF(), OFF()] } },
];

// Time-off requests — dates are ISO (YYYY-MM-DD); "today" in the demo is 2026-07-02
const STAFF_TIMEOFF = [
  { id:'to-1', staffId:'st-6', type:'vacation',   from:'2026-07-06', to:'2026-07-10', days:5,  status:'pending',  note:'Cottage week with family.' },
  { id:'to-2', staffId:'st-5', type:'conference', from:'2026-07-13', to:'2026-07-15', days:3,  status:'approved', note:'Specialist summit, Ottawa.' },
  { id:'to-3', staffId:'st-7', type:'personal',   from:'2026-07-02', to:'2026-07-02', days:1,  status:'approved', note:'Out for the day.' },
  { id:'to-4', staffId:'st-2', type:'vacation',   from:'2026-08-03', to:'2026-08-14', days:10, status:'pending',  note:'Summer leave.' },
  { id:'to-5', staffId:'st-3', type:'sick',       from:'2026-06-24', to:'2026-06-25', days:2,  status:'approved', note:'' },
  { id:'to-6', staffId:'st-4', type:'personal',   from:'2026-06-19', to:'2026-06-19', days:1,  status:'declined', note:'Requested same day as team training.' },
];

// ───────────────────────────────────────────────────────────────────────────
// CLIENTS SECTION — full client records, waitlist, intake submissions, segments
// CLIENTS (above) stays as the light summary other pages read; CLIENT_RECORDS
// is the full chart the Clients section works with. Dates ISO where computed.
// ───────────────────────────────────────────────────────────────────────────
const CLIENT_RECORDS = [
  { id:'cl-1', name:'Sarah Mitchell', email:'sarah.m@email.com', phone:'+1 555 0101', dob:'1988-03-14', gender:'Female',
    street:'44 Maple Grove', city:'Toronto', region:'ON', postal:'M4E 2V9', country:'Canada',
    status:'active', tags:['ABA Therapy','Insurance'], joined:'12 Feb 2024', referral:'Physician referral',
    practitioner:'Dr. Marcus Rivera', location:'Mississauga Clinic',
    insurance:{ provider:'Sun Life', policy:'SL-448210', expires:'2027-01-31' },
    emergency:{ name:'Daniel Mitchell', relation:'Spouse', phone:'+1 555 0199' },
    alerts:[], balance:0, last:'30 May 2026', next:'13 Jun 2026',
    history:[
      { date:'30 May 2026', service:'ABA Therapy', staff:'Dr. Rivera', status:'completed' },
      { date:'16 May 2026', service:'ABA Therapy', staff:'Dr. Rivera', status:'completed' },
      { date:'2 May 2026',  service:'Assessment',    staff:'Dr. Chen',   status:'completed' },
    ],
    notes:[{ id:'nt-1', author:'Dr. Marcus Rivera', date:'30 May 2026', text:'Shoulder mobility improving steadily — continue home exercise program, review in two weeks.' }] },
  { id:'cl-2', name:'James Porter', email:'j.porter@email.com', phone:'+1 555 0142', dob:'1975-09-02', gender:'Male',
    street:'910 Queen St E, Apt 12', city:'Toronto', region:'ON', postal:'M4M 1J6', country:'Canada',
    status:'active', tags:['Insurance'], joined:'3 Nov 2023', referral:'Online booking',
    practitioner:'Dr. Emma Chen', location:'Mississauga Clinic',
    insurance:{ provider:'Manulife', policy:'ML-220945', expires:'2026-12-31' },
    emergency:{ name:'Claire Porter', relation:'Spouse', phone:'+1 555 0177' },
    alerts:[], balance:80, last:'27 May 2026', next:'3 Jun 2026',
    history:[
      { date:'27 May 2026', service:'Guidance Call', staff:'Dr. Chen', status:'completed' },
      { date:'29 Apr 2026', service:'Speech Therapy',    staff:'Dr. Chen', status:'completed' },
    ],
    notes:[] },
  { id:'cl-3', name:'Linda Chen', email:'linda.c@email.com', phone:'+1 555 0188', dob:'1992-06-21', gender:'Female',
    street:'25 Elm Ridge Dr', city:'Markham', region:'ON', postal:'L3R 4B2', country:'Canada',
    status:'active', tags:['Self-pay','ABA Therapy'], joined:'18 Jan 2025', referral:'Word of mouth',
    practitioner:'Dr. Marcus Rivera', location:'Brampton Clinic',
    insurance:{ provider:'', policy:'', expires:'' },
    emergency:{ name:'Wei Chen', relation:'Father', phone:'+1 555 0233' },
    alerts:[], balance:0, last:'28 May 2026', next:'11 Jun 2026',
    history:[
      { date:'28 May 2026', service:'Occupational Therapy',  staff:'Sarah Kim',  status:'completed' },
      { date:'14 May 2026', service:'ABA Therapy',  staff:'Dr. Rivera', status:'completed' },
    ],
    notes:[{ id:'nt-2', author:'Sarah Kim', date:'28 May 2026', text:'Engaged well in group session. Interested in moving to a weekly slot.' }] },
  { id:'cl-4', name:'Robert Zhao', email:'r.zhao@email.com', phone:'+1 555 0234', dob:'1958-12-05', gender:'Male',
    street:'7 Birchmount Rd', city:'Toronto', region:'ON', postal:'M1N 3J9', country:'Canada',
    status:'active', tags:['Senior','Chronic care','Insurance'], joined:'22 Jun 2022', referral:'Physician referral',
    practitioner:'Dr. James Okafor', location:'Mississauga Clinic',
    insurance:{ provider:'Canada Life', policy:'CL-771034', expires:'2026-09-30' },
    emergency:{ name:'Ming Zhao', relation:'Daughter', phone:'+1 555 0288' },
    alerts:['Allergy — penicillin'], balance:150, last:'15 May 2026', next:'—',
    history:[
      { date:'15 May 2026', service:'Assessment', staff:'Dr. Okafor', status:'completed' },
      { date:'17 Apr 2026', service:'Speech Therapy',  staff:'Dr. Okafor', status:'completed' },
      { date:'20 Mar 2026', service:'Speech Therapy',  staff:'Dr. Okafor', status:'no-show' },
    ],
    notes:[{ id:'nt-3', author:'Dr. James Okafor', date:'15 May 2026', text:'Blood pressure trending down. Flagged unpaid assessment invoice with front desk.' }] },
  { id:'cl-5', name:'Maria Santos', email:'maria.s@email.com', phone:'+1 555 0267', dob:'1996-02-11', gender:'Female',
    street:'188 Lakeshore Rd W', city:'Mississauga', region:'ON', postal:'L5H 1G3', country:'Canada',
    status:'active', tags:['Insurance'], joined:'9 Sep 2024', referral:'Online booking',
    practitioner:'Dr. James Okafor', location:'Brampton Clinic',
    insurance:{ provider:'Green Shield', policy:'GS-090441', expires:'2027-03-31' },
    emergency:{ name:'Luis Santos', relation:'Brother', phone:'+1 555 0290' },
    alerts:[], balance:80, last:'29 May 2026', next:'5 Jun 2026',
    history:[
      { date:'29 May 2026', service:'Guidance Call', staff:'Dr. Okafor', status:'completed' },
    ],
    notes:[] },
  { id:'cl-6', name:'Tom Bradley', email:'tom.b@email.com', phone:'+1 555 0312', dob:'1983-07-30', gender:'Male',
    street:'52 Northgate Ave', city:'Markham', region:'ON', postal:'L3R 0B8', country:'Canada',
    status:'new', tags:['Post-op','ABA Therapy'], joined:'27 May 2026', referral:'Hospital discharge',
    practitioner:'Dr. Marcus Rivera', location:'Brampton Clinic',
    insurance:{ provider:'Sun Life', policy:'SL-519920', expires:'2027-05-31' },
    emergency:{ name:'Kate Bradley', relation:'Spouse', phone:'+1 555 0344' },
    alerts:['Post-surgical — left knee (ACL, 12 May 2026)'], balance:150, last:'27 May 2026', next:'4 Jun 2026',
    history:[
      { date:'27 May 2026', service:'Assessment', staff:'Dr. Chen', status:'completed' },
    ],
    notes:[{ id:'nt-4', author:'Dr. Emma Chen', date:'27 May 2026', text:'Initial post-op assessment done. Referred to Marcus for a rehab program, 2× weekly to start.' }] },
  { id:'cl-7', name:'Ava Thompson', email:'ava.t.parent@email.com', phone:'+1 555 0355', dob:'2018-04-09', gender:'Female',
    street:'31 Rosedale Heights Dr', city:'Toronto', region:'ON', postal:'M4T 1C4', country:'Canada',
    status:'new', tags:['Pediatric'], joined:'22 Jun 2026', referral:'Word of mouth',
    practitioner:'Dr. Emma Chen', location:'Mississauga Clinic',
    insurance:{ provider:'Manulife', policy:'ML-334019', expires:'2027-08-31' },
    emergency:{ name:'Rachel Thompson', relation:'Mother', phone:'+1 555 0355' },
    alerts:['Guardian consent on file — all bookings via parent'], balance:0, last:'—', next:'—',
    history:[], notes:[] },
  { id:'cl-8', name:'Omar Haddad', email:'omar.h@email.com', phone:'+1 555 0402', dob:'1990-11-17', gender:'Male',
    street:'14 Riverside Dr', city:'Mississauga', region:'ON', postal:'L5A 3K2', country:'Canada',
    status:'active', tags:['Post-op','ABA Therapy','Self-pay'], joined:'2 Apr 2026', referral:'Hospital discharge',
    practitioner:'Dr. Marcus Rivera', location:'Brampton Clinic',
    insurance:{ provider:'', policy:'', expires:'' },
    emergency:{ name:'Nadia Haddad', relation:'Sister', phone:'+1 555 0433' },
    alerts:[], balance:0, last:'22 May 2026', next:'—',
    history:[
      { date:'22 May 2026', service:'ABA Therapy', staff:'Dr. Rivera', status:'completed' },
      { date:'8 May 2026',  service:'ABA Therapy', staff:'Dr. Rivera', status:'completed' },
    ],
    notes:[] },
  { id:'cl-9', name:'Grace Lee', email:'grace.lee@email.com', phone:'+1 555 0428', dob:'1969-01-26', gender:'Female',
    street:'201 King St W', city:'Toronto', region:'ON', postal:'M5H 3T9', country:'Canada',
    status:'active', tags:['Self-pay'], joined:'14 Jul 2023', referral:'Online booking',
    practitioner:'Dr. Emma Chen', location:'Mississauga Clinic',
    insurance:{ provider:'', policy:'', expires:'' },
    emergency:{ name:'Brian Lee', relation:'Spouse', phone:'+1 555 0461' },
    alerts:[], balance:0, last:'6 May 2026', next:'—',
    history:[
      { date:'6 May 2026', service:'Therapy Assistance', staff:'Sarah Kim', status:'completed' },
      { date:'3 Feb 2026', service:'Therapy Assistance', staff:'Sarah Kim', status:'completed' },
    ],
    notes:[] },
  { id:'cl-10', name:'Emily Novak', email:'e.novak@email.com', phone:'+1 555 0489', dob:'2001-05-08', gender:'Female',
    street:'77 Bay St, Unit 2204', city:'Toronto', region:'ON', postal:'M5J 2R8', country:'Canada',
    status:'new', tags:['Insurance'], joined:'29 Jun 2026', referral:'Instagram',
    practitioner:'', location:'Mississauga Clinic',
    insurance:{ provider:'Blue Cross', policy:'BC-118276', expires:'2027-06-30' },
    emergency:{ name:'Petra Novak', relation:'Mother', phone:'+1 555 0512' },
    alerts:[], balance:0, last:'—', next:'—', history:[], notes:[] },
  { id:'cl-11', name:'Peter Kowalski', email:'p.kowalski@email.com', phone:'+1 555 0533', dob:'1951-08-19', gender:'Male',
    street:'9 Oakville Lane', city:'Oakville', region:'ON', postal:'L6J 1H4', country:'Canada',
    status:'inactive', tags:['Senior'], joined:'2 Mar 2021', referral:'Physician referral',
    practitioner:'Dr. James Okafor', location:'Mississauga Clinic',
    insurance:{ provider:'Canada Life', policy:'CL-402188', expires:'2026-02-28' },
    emergency:{ name:'Anna Kowalski', relation:'Daughter', phone:'+1 555 0578' },
    alerts:[], balance:0, last:'12 Dec 2025', next:'—',
    history:[
      { date:'12 Dec 2025', service:'Speech Therapy', staff:'Dr. Okafor', status:'completed' },
    ],
    notes:[{ id:'nt-5', author:'Priya Patel', date:'20 Mar 2026', text:'Two recall attempts, no response. Moved to inactive per practice policy.' }] },
  { id:'cl-12', name:'Yuki Tanaka', email:'yuki.t@email.com', phone:'+1 555 0561', dob:'1986-10-03', gender:'Non-binary',
    street:'340 Front St W', city:'Toronto', region:'ON', postal:'M5V 3B5', country:'Canada',
    status:'inactive', tags:['Self-pay'], joined:'8 Aug 2024', referral:'Word of mouth',
    practitioner:'Dr. Marcus Rivera', location:'Mississauga Clinic',
    insurance:{ provider:'', policy:'', expires:'' },
    emergency:{ name:'Ken Tanaka', relation:'Partner', phone:'+1 555 0590' },
    alerts:[], balance:0, last:'30 Jan 2026', next:'—',
    history:[
      { date:'30 Jan 2026', service:'ABA Therapy', staff:'Dr. Rivera', status:'completed' },
    ],
    notes:[] },
  { id:'cl-13', name:'Isabella Cruz', email:'isabella.cruz@email.com', phone:'+1 555 0602', dob:'1994-03-27', gender:'Female',
    street:'112 Danforth Ave', city:'Toronto', region:'ON', postal:'M4K 1N2', country:'Canada',
    status:'active', tags:['Insurance'], joined:'11 Sep 2024', referral:'Online booking',
    practitioner:'Dr. Fatima Siddiqui', location:'Mississauga Clinic',
    insurance:{ provider:'Sun Life', policy:'SL-663214', expires:'2027-02-28' },
    emergency:{ name:'Marco Cruz', relation:'Brother', phone:'+1 555 0644' },
    alerts:[], balance:0, last:'2 Jun 2026', next:'16 Jun 2026',
    history:[{ date:'2 Jun 2026', service:'Guidance Call', staff:'Dr. Siddiqui', status:'completed' }],
    notes:[] },
  { id:'cl-14', name:'Noah Bergström', email:'noah.b@email.com', phone:'+1 555 0619', dob:'1980-01-15', gender:'Male',
    street:'63 Dundas St W', city:'Mississauga', region:'ON', postal:'L5B 1H2', country:'Canada',
    status:'active', tags:['ABA Therapy','Self-pay'], joined:'4 Feb 2025', referral:'Word of mouth',
    practitioner:'Liam Chevalier', location:'Brampton Clinic',
    insurance:{ provider:'', policy:'', expires:'' },
    emergency:{ name:'Elin Bergström', relation:'Spouse', phone:'+1 555 0655' },
    alerts:[], balance:95, last:'20 May 2026', next:'—',
    history:[{ date:'20 May 2026', service:'Occupational Therapy', staff:'Liam Chevalier', status:'completed' }],
    notes:[] },
  { id:'cl-15', name:'Aisha Rahman', email:'aisha.rahman@email.com', phone:'+1 555 0627', dob:'2015-08-22', gender:'Female',
    street:'88 Steeles Ave E', city:'Markham', region:'ON', postal:'L3R 9Z2', country:'Canada',
    status:'active', tags:['Pediatric','Insurance'], joined:'19 Oct 2024', referral:'Physician referral',
    practitioner:'Dr. Fatima Siddiqui', location:'Mississauga Clinic',
    insurance:{ provider:'Manulife', policy:'ML-508821', expires:'2027-04-30' },
    emergency:{ name:'Zainab Rahman', relation:'Mother', phone:'+1 555 0671' },
    alerts:['Guardian consent on file — all bookings via parent'], balance:0, last:'11 May 2026', next:'25 Jun 2026',
    history:[{ date:'11 May 2026', service:'Therapy Assistance', staff:'Dr. Siddiqui', status:'completed' }],
    notes:[] },
  { id:'cl-16', name:'William Foster', email:'will.foster@email.com', phone:'+1 555 0633', dob:'1965-05-19', gender:'Male',
    street:'21 Yonge Blvd', city:'Toronto', region:'ON', postal:'M5M 2Z3', country:'Canada',
    status:'active', tags:['Senior','Chronic care'], joined:'8 Jan 2021', referral:'Physician referral',
    practitioner:'Dr. Carlos Mendoza', location:'Brampton Clinic',
    insurance:{ provider:'Canada Life', policy:'CL-227719', expires:'2026-11-30' },
    emergency:{ name:'Diane Foster', relation:'Spouse', phone:'+1 555 0688' },
    alerts:[], balance:70, last:'25 May 2026', next:'9 Jun 2026',
    history:[
      { date:'25 May 2026', service:'Guidance Call', staff:'Dr. Mendoza', status:'completed' },
      { date:'27 Apr 2026', service:'Speech Therapy',    staff:'Dr. Mendoza', status:'completed' },
    ],
    notes:[] },
  { id:'cl-17', name:'Sofia Ricci', email:'sofia.ricci@email.com', phone:'+1 555 0641', dob:'1999-09-30', gender:'Female',
    street:'155 Bloor St W', city:'Toronto', region:'ON', postal:'M5S 2W1', country:'Canada',
    status:'new', tags:['Insurance'], joined:'3 Jul 2026', referral:'Instagram',
    practitioner:'', location:'Mississauga Clinic',
    insurance:{ provider:'Blue Cross', policy:'BC-773310', expires:'2027-07-31' },
    emergency:{ name:'Anna Ricci', relation:'Mother', phone:'+1 555 0699' },
    alerts:[], balance:0, last:'—', next:'—', history:[], notes:[] },
  { id:'cl-18', name:'Ethan Cho', email:'ethan.cho@email.com', phone:'+1 555 0652', dob:'1991-12-08', gender:'Male',
    street:'400 Rathburn Rd', city:'Mississauga', region:'ON', postal:'L5B 3N9', country:'Canada',
    status:'active', tags:['ABA Therapy','Insurance'], joined:'26 May 2025', referral:'Hospital discharge',
    practitioner:'Dr. Ravi Nair', location:'Brampton Clinic',
    insurance:{ provider:'Green Shield', policy:'GS-334512', expires:'2027-01-31' },
    emergency:{ name:'Grace Cho', relation:'Spouse', phone:'+1 555 0715' },
    alerts:[], balance:0, last:'18 May 2026', next:'1 Jun 2026',
    history:[{ date:'18 May 2026', service:'ABA Therapy', staff:'Liam Chevalier', status:'completed' }],
    notes:[] },
  { id:'cl-19', name:'Priya Desai', email:'priya.desai@email.com', phone:'+1 555 0663', dob:'1987-04-02', gender:'Female',
    street:'12 Enterprise Blvd', city:'Markham', region:'ON', postal:'L3R 5J8', country:'Canada',
    status:'active', tags:['Self-pay'], joined:'2 Dec 2023', referral:'Word of mouth',
    practitioner:'Hannah Whitfield', location:'Brampton Clinic',
    insurance:{ provider:'', policy:'', expires:'' },
    emergency:{ name:'Rohan Desai', relation:'Spouse', phone:'+1 555 0728' },
    alerts:[], balance:0, last:'9 May 2026', next:'—',
    history:[{ date:'9 May 2026', service:'Occupational Therapy', staff:'Hannah Whitfield', status:'completed' }],
    notes:[] },
  { id:'cl-20', name:'George Papadakis', email:'george.p@email.com', phone:'+1 555 0674', dob:'1954-06-14', gender:'Male',
    street:'8 Lakeshore Blvd E', city:'Oakville', region:'ON', postal:'L6J 1H4', country:'Canada',
    status:'active', tags:['Senior','Insurance'], joined:'17 Mar 2022', referral:'Physician referral',
    practitioner:'Dr. Grace Osei', location:'Mississauga Clinic',
    insurance:{ provider:'Sun Life', policy:'SL-118824', expires:'2026-10-31' },
    emergency:{ name:'Helena Papadakis', relation:'Daughter', phone:'+1 555 0740' },
    alerts:['Allergy — latex'], balance:0, last:'26 May 2026', next:'23 Jun 2026',
    history:[{ date:'26 May 2026', service:'ABA Therapy', staff:'Dr. Osei', status:'completed' }],
    notes:[] },
  { id:'cl-21', name:'Zoe Whitman', email:'zoe.whitman@email.com', phone:'+1 555 0685', dob:'2003-02-17', gender:'Female',
    street:'44 College St', city:'Toronto', region:'ON', postal:'M5G 1K2', country:'Canada',
    status:'new', tags:['Insurance'], joined:'28 Jun 2026', referral:'Online booking',
    practitioner:'', location:'Mississauga Clinic',
    insurance:{ provider:'Manulife', policy:'ML-991028', expires:'2027-09-30' },
    emergency:{ name:'Carol Whitman', relation:'Mother', phone:'+1 555 0752' },
    alerts:[], balance:0, last:'—', next:'—', history:[], notes:[] },
  { id:'cl-22', name:'Miguel Torres', email:'miguel.torres@email.com', phone:'+1 555 0696', dob:'1978-10-25', gender:'Male',
    street:'9 Riverside Dr', city:'Mississauga', region:'ON', postal:'L5A 3K4', country:'Canada',
    status:'active', tags:['ABA Therapy','Self-pay'], joined:'15 Aug 2024', referral:'Word of mouth',
    practitioner:'Dr. Ravi Nair', location:'Brampton Clinic',
    insurance:{ provider:'', policy:'', expires:'' },
    emergency:{ name:'Lucia Torres', relation:'Spouse', phone:'+1 555 0767' },
    alerts:[], balance:60, last:'21 May 2026', next:'4 Jun 2026',
    history:[{ date:'21 May 2026', service:'Speech Therapy', staff:'Dr. Nair', status:'completed' }],
    notes:[] },
  { id:'cl-23', name:'Charlotte Reid', email:'charlotte.reid@email.com', phone:'+1 555 0703', dob:'1996-07-11', gender:'Female',
    street:'250 Front St W', city:'Toronto', region:'ON', postal:'M5V 3G7', country:'Canada',
    status:'active', tags:['Insurance'], joined:'5 May 2025', referral:'Instagram',
    practitioner:'Dr. Ines Fischer', location:'Mississauga Clinic',
    insurance:{ provider:'Green Shield', policy:'GS-445290', expires:'2027-05-31' },
    emergency:{ name:'James Reid', relation:'Father', phone:'+1 555 0781' },
    alerts:[], balance:150, last:'13 May 2026', next:'—',
    history:[{ date:'13 May 2026', service:'Assessment', staff:'Dr. Fischer', status:'completed' }],
    notes:[] },
  { id:'cl-24', name:'Benjamin Clarke', email:'ben.clarke@email.com', phone:'+1 555 0714', dob:'1972-03-05', gender:'Male',
    street:'19 Northgate Ave', city:'Markham', region:'ON', postal:'L3R 0B9', country:'Canada',
    status:'inactive', tags:['Self-pay'], joined:'22 Nov 2021', referral:'Word of mouth',
    practitioner:'Dr. Simone Laurent', location:'Brampton Clinic',
    insurance:{ provider:'', policy:'', expires:'' },
    emergency:{ name:'Susan Clarke', relation:'Spouse', phone:'+1 555 0796' },
    alerts:[], balance:0, last:'8 Jan 2026', next:'—',
    history:[{ date:'8 Jan 2026', service:'ABA Therapy', staff:'Dr. Laurent', status:'completed' }],
    notes:[] },
  { id:'cl-25', name:'Layla Hassan', email:'layla.hassan@email.com', phone:'+1 555 0725', dob:'1993-11-29', gender:'Female',
    street:'305 Bay St', city:'Toronto', region:'ON', postal:'M5H 2R2', country:'Canada',
    status:'active', tags:['Insurance'], joined:'30 Jan 2025', referral:'Physician referral',
    practitioner:'Dr. Emma Chen', location:'Mississauga Clinic',
    insurance:{ provider:'Sun Life', policy:'SL-227741', expires:'2027-01-31' },
    emergency:{ name:'Omar Hassan', relation:'Spouse', phone:'+1 555 0810' },
    alerts:[], balance:0, last:'4 Jun 2026', next:'18 Jun 2026',
    history:[{ date:'4 Jun 2026', service:'Guidance Call', staff:'Dr. Chen', status:'completed' }],
    notes:[] },
  { id:'cl-26', name:'Henry Adeyemi', email:'henry.adeyemi@email.com', phone:'+1 555 0736', dob:'1985-06-08', gender:'Male',
    street:'71 Elm Ridge Dr', city:'Markham', region:'ON', postal:'L3R 4B3', country:'Canada',
    status:'active', tags:['ABA Therapy','Insurance'], joined:'13 Apr 2024', referral:'Hospital discharge',
    practitioner:'Dr. Simone Laurent', location:'Brampton Clinic',
    insurance:{ provider:'Canada Life', policy:'CL-663082', expires:'2026-12-31' },
    emergency:{ name:'Amara Adeyemi', relation:'Spouse', phone:'+1 555 0823' },
    alerts:[], balance:0, last:'29 May 2026', next:'12 Jun 2026',
    history:[{ date:'29 May 2026', service:'ABA Therapy', staff:'Dr. Laurent', status:'completed' }],
    notes:[] },
  { id:'cl-27', name:'Ruby Simmons', email:'ruby.simmons@email.com', phone:'+1 555 0747', dob:'2010-09-16', gender:'Female',
    street:'506 Danforth Ave', city:'Toronto', region:'ON', postal:'M4K 1P4', country:'Canada',
    status:'new', tags:['Pediatric','Insurance'], joined:'1 Jul 2026', referral:'Physician referral',
    practitioner:'', location:'Mississauga Clinic',
    insurance:{ provider:'Blue Cross', policy:'BC-556190', expires:'2027-08-31' },
    emergency:{ name:'Karen Simmons', relation:'Mother', phone:'+1 555 0838' },
    alerts:['Guardian consent on file — all bookings via parent'], balance:0, last:'—', next:'—',
    history:[], notes:[] },
  { id:'cl-28', name:'Victor Alonso', email:'victor.alonso@email.com', phone:'+1 555 0758', dob:'1963-02-23', gender:'Male',
    street:'14 Oakville Lane', city:'Oakville', region:'ON', postal:'L6J 1H5', country:'Canada',
    status:'inactive', tags:['Senior','Self-pay'], joined:'19 Jun 2020', referral:'Word of mouth',
    practitioner:'Dr. Grace Osei', location:'Mississauga Clinic',
    insurance:{ provider:'', policy:'', expires:'' },
    emergency:{ name:'Elena Alonso', relation:'Daughter', phone:'+1 555 0852' },
    alerts:[], balance:0, last:'2 Nov 2025', next:'—',
    history:[{ date:'2 Nov 2025', service:'Guidance Call', staff:'Dr. Osei', status:'completed' }],
    notes:[{ id:'nt-6', author:'Marcus Webb', date:'20 Feb 2026', text:'No response to two recall calls. Moved to inactive per practice policy.' }] },
  { id:'cl-29', name:'Amelia Brandt', email:'amelia.brandt@email.com', phone:'+1 555 0769', dob:'1990-08-04', gender:'Female',
    street:'980 Queen St E', city:'Toronto', region:'ON', postal:'M4M 1J7', country:'Canada',
    status:'active', tags:['Insurance'], joined:'11 Oct 2023', referral:'Online booking',
    practitioner:'Dr. Ines Fischer', location:'Mississauga Clinic',
    insurance:{ provider:'Manulife', policy:'ML-772046', expires:'2026-09-30' },
    emergency:{ name:'Peter Brandt', relation:'Father', phone:'+1 555 0865' },
    alerts:[], balance:80, last:'7 May 2026', next:'21 Jun 2026',
    history:[{ date:'7 May 2026', service:'Guidance Call', staff:'Dr. Fischer', status:'completed' }],
    notes:[] },
  { id:'cl-30', name:'Jacob Turner', email:'jacob.turner@email.com', phone:'+1 555 0780', dob:'1982-01-30', gender:'Male',
    street:'33 Riverside Dr', city:'Mississauga', region:'ON', postal:'L5A 3K5', country:'Canada',
    status:'active', tags:['ABA Therapy','Insurance'], joined:'6 Jun 2025', referral:'Physician referral',
    practitioner:'Liam Chevalier', location:'Brampton Clinic',
    insurance:{ provider:'Green Shield', policy:'GS-889021', expires:'2027-03-31' },
    emergency:{ name:'Megan Turner', relation:'Spouse', phone:'+1 555 0879' },
    alerts:[], balance:0, last:'23 May 2026', next:'6 Jun 2026',
    history:[{ date:'23 May 2026', service:'Occupational Therapy', staff:'Liam Chevalier', status:'completed' }],
    notes:[] },
];

// Waitlist — clients waiting for an opening. status: waiting | scheduled
// serviceIds / staffIds are arrays; an empty array means "any service" / "any provider"
const CLIENT_WAITLIST = [
  { id:'wl-1', clientId:'cl-8',  serviceIds:['sv-4'], staffIds:['st-3'], priority:'high',   window:'Weekday mornings',  added:'2026-06-24', status:'waiting',  note:'Post-op knee — wants the earliest opening with Marcus.' },
  { id:'wl-2', clientId:'cl-9',  serviceIds:['sv-5','sv-1'], staffIds:[],     priority:'medium', window:'Tue or Thu, after 3 PM', added:'2026-06-26', status:'waiting', note:'' },
  { id:'wl-3', clientId:'cl-7',  serviceIds:['sv-1'], staffIds:['st-2','st-5'], priority:'low',    window:'Weekends preferred', added:'2026-06-29', status:'waiting',  note:'Parent asks for first-visit slot with extra time.' },
  { id:'wl-4', clientId:'cl-4',  serviceIds:['sv-2'], staffIds:['st-5'], priority:'medium', window:'Any weekday',        added:'2026-06-18', status:'scheduled', note:'Booked for 8 Jul with Dr. Okafor.' },
];

// Intake form submissions — status: pending | reviewed
const CLIENT_INTAKE = [
  { id:'in-1', clientId:'cl-6',  form:'New patient intake',      submitted:'27 May 2026', status:'reviewed',
    answers:[
      { q:'Reason for visit', a:'Post-surgical rehabilitation after ACL reconstruction (left knee, 12 May 2026).' },
      { q:'Current medications', a:'Naproxen 500 mg twice daily.' },
      { q:'Allergies', a:'None known.' },
      { q:'Previous injuries or surgeries', a:'ACL reconstruction — left knee. Arthroscopy 2019 (same knee).' },
      { q:'Pain level today (0–10)', a:'4' },
      { q:'Consent to treatment', a:'Yes — signed electronically.' },
    ] },
  { id:'in-2', clientId:'cl-7',  form:'Pediatric intake',        submitted:'28 Jun 2026', status:'pending',
    answers:[
      { q:'Reason for visit', a:'Speech and motor-skill assessment recommended by family doctor.' },
      { q:'Guardian name & relationship', a:'Rachel Thompson — mother.' },
      { q:'Allergies', a:'Peanuts (mild).' },
      { q:'Immunizations up to date', a:'Yes.' },
      { q:'Consent to treatment (guardian)', a:'Yes — signed electronically.' },
    ] },
  { id:'in-3', clientId:'cl-10', form:'New patient intake',      submitted:'29 Jun 2026', status:'pending',
    answers:[
      { q:'Reason for visit', a:'Recurring lower-back pain from desk work; wants an assessment and a plan.' },
      { q:'Current medications', a:'None.' },
      { q:'Allergies', a:'None known.' },
      { q:'Previous injuries or surgeries', a:'None.' },
      { q:'Pain level today (0–10)', a:'6' },
      { q:'Consent to treatment', a:'Yes — signed electronically.' },
    ] },
  { id:'in-4', clientId:'cl-1',  form:'Insurance & billing update', submitted:'2 May 2026', status:'reviewed',
    answers:[
      { q:'Insurance provider', a:'Sun Life.' },
      { q:'Policy number', a:'SL-448210.' },
      { q:'Direct billing consent', a:'Yes.' },
    ] },
];

// Saved segments — rule ids resolve in ClientsKit.SEGMENT_RULES
const CLIENT_SEGMENTS = [
  { id:'sg-1', name:'New this month',      icon:'user-plus',   rule:'new',       desc:'Clients who joined in the last 30 days and may need intake follow-up.' },
  { id:'sg-2', name:'ABA Therapy',       icon:'activity',    rule:'physio',    desc:'Everyone tagged for ABA therapy care programs.' },
  { id:'sg-3', name:'Outstanding balance', icon:'dollar-sign', rule:'balance',   desc:'Clients with an unpaid balance on file.' },
  { id:'sg-4', name:'No upcoming visit',   icon:'calendar',    rule:'noupcoming',desc:'Active records with nothing booked — recall candidates.' },
];

// ═══════════════════════════════════════════════════════════════════
// RATES & DISCOUNTS  (Business → Rates, Discounts)
// ---------------------------------------------------------------------
// Pricing model (see docs/rates + docs/discounts):
//   Layer 0  Service base price (SERVICES[].price)  — always exists
//   Layer 1  Rate Group (rate card) — a named set of % ADJUSTMENTS off base,
//            assigned to clients and/or locations.  +adjust = premium, -adjust = cheaper.
// Resolution (first match wins, most specific first): a client's group beats a
// location's group; within a group, a service line beats a category line beats
// an all-services line.  Effective price = base * (1 + adjust/100).
// Rate lines are % ONLY (product decision) — no fixed-price lines, no quantity.
// ═══════════════════════════════════════════════════════════════════

// Rate Group = a "rate card": % adjustments applied on top of the resolved location
// price (see LOCATION_PRICING below), assigned to clients. Location-based pricing is
// NOT done with cards anymore — it lives in LOCATION_PRICING as absolute prices.
// line.scope: 'all' | 'category' | 'service' | 'package'  ·  line.adjust: signed %
const RATE_GROUPS = [
  { id:'rg-corp', name:'Corporate Wellness', desc:'Negotiated rate for corporate wellness accounts and their employees.',
    status:'active', from:'2026-01-01', to:'', allowLineDiscount:true, allowInvoiceDiscount:true,
    lines:[ { id:'rl-c1', scope:'all', targetId:'', adjust:-15 } ],
    clients:['cl-2','cl-5','cl-29'], locations:[] },
  { id:'rg-senior', name:'Senior Care Rate', desc:'Reduced rate for senior clients on consultations and hands-on treatment.',
    status:'active', from:'2026-01-01', to:'', allowLineDiscount:true, allowInvoiceDiscount:true,
    lines:[ { id:'rl-s1', scope:'category', targetId:'consult', adjust:-10 },
            { id:'rl-s2', scope:'category', targetId:'treatment', adjust:-15 } ],
    clients:['cl-4','cl-11','cl-16','cl-20','cl-28'], locations:[] },
  { id:'rg-ins', name:'Insurer Contract — Meridian', desc:'Contracted schedule with Meridian Health: fixed reductions on assessment & physio.',
    status:'active', from:'2026-04-01', to:'2027-03-31', allowLineDiscount:false, allowInvoiceDiscount:false,
    lines:[ { id:'rl-i1', scope:'service', targetId:'sv-5', adjust:-20 },
            { id:'rl-i2', scope:'service', targetId:'sv-4', adjust:-12 } ],
    clients:['cl-18','cl-26'], locations:[] },
];

// Location pricing (Layer 1) — ABSOLUTE per-location prices that replace the base
// price at a branch. mode 'uniform' = base price everywhere; 'per-location' = tier
// and branch overrides apply. Tiers group branches so a price is set once for many
// branches; an individual branch override beats its tier. Client rate cards (% off)
// apply ON TOP of whichever price resolves here. Replaces the old "Downtown
// Premium" location-assigned rate card (+10% hack) with real location prices.
const LOCATION_PRICING = {
  mode: 'per-location',
  tiers: [
    { id:'lt-metro', name:'Metro', desc:'Downtown & high-overhead urban branches.', branches:['br-dtc'] },
    { id:'lt-community', name:'Community', desc:'Suburban community branches.', branches:['br-rvs'] },
  ],
  overrides: {
    'sv-1': { tiers:{ 'lt-metro':90 },  branches:{} },
    'sv-4': { tiers:{ 'lt-metro':135 }, branches:{} },
    'sv-6': { tiers:{}, branches:{ 'br-rvs':55 } },
  },
};

// Tax rules — replace the placeholder `taxable` boolean with real, dated rules.
// applies: 'all' (taxable services) | 'category' | 'service'
const TAX_RULES = [
  { id:'tx-hst', name:'HST (Ontario)', rate:13, applies:'all', targetId:'', status:'active', from:'2026-01-01', to:'',
    note:'Harmonized Sales Tax applied to every taxable service.' },
  { id:'tx-grp', name:'Group programs — reduced', rate:5, applies:'category', targetId:'group', status:'active', from:'2026-01-01', to:'',
    note:'Community group programs taxed at the reduced rate.' },
  { id:'tx-gst', name:'GST only (out-of-province)', rate:5, applies:'all', targetId:'', status:'inactive', from:'', to:'',
    note:'Fallback for clients billed outside Ontario. Enable per-engagement.' },
];

// Discount groups — the customer-side grouping invoice discounts attach to.
const DISCOUNT_GROUPS = [
  { id:'dg-corp', name:'Corporate accounts', desc:'Employer-sponsored and corporate wellness clients.', clients:['cl-2','cl-5','cl-29'] },
  { id:'dg-vip',  name:'VIP / long-standing', desc:'High-lifetime-value clients on preferential terms.', clients:['cl-9','cl-16'] },
];

// ── Discounts ────────────────────────────────────────────────────────
// A. Line discount — auto % or $ off a specific service/category when present.
const LINE_DISCOUNTS = [
  { id:'ld-1', name:'ABA assessment intro', scope:'service', targetId:'sv-6', kind:'percent', value:20,
    status:'active', from:'2026-06-01', to:'2026-09-30', note:'Encourage first-time ABA assessment bookings.' },
  { id:'ld-2', name:'ABA winter offer', scope:'service', targetId:'sv-2', kind:'amount', value:15,
    status:'active', from:'2026-01-15', to:'2026-12-31', note:'$15 off each ABA therapy session.' },
  { id:'ld-3', name:'New-patient consult', scope:'category', targetId:'consult', kind:'percent', value:10,
    status:'active', from:'2026-01-01', to:'', note:'Standing 10% off consultations for acquisition.' },
  { id:'ld-4', name:'Spring assessment promo', scope:'service', targetId:'sv-5', kind:'percent', value:15,
    status:'active', from:'2026-03-01', to:'2026-05-31', note:'Expired seasonal promotion (kept for history).' },
];

// B. Invoice discount — auto % off the subtotal by amount band ("multiple" tiers).
const INVOICE_DISCOUNTS = [
  { id:'iv-std', name:'Standard volume', group:'all', status:'active', from:'2026-01-01', to:'',
    tiers:[ { id:'t1', min:500, max:1000, pct:5 }, { id:'t2', min:1000, max:null, pct:10 } ],
    note:'Applies to every invoice once the subtotal crosses each band.' },
  { id:'iv-corp', name:'Corporate volume', group:'dg-corp', status:'active', from:'2026-01-01', to:'',
    tiers:[ { id:'t1', min:1000, max:2500, pct:8 }, { id:'t2', min:2500, max:null, pct:12 } ],
    note:'Preferential bands for corporate accounts.' },
  { id:'iv-eoy', name:'Year-end clearance', group:'all', status:'active', from:'2025-11-01', to:'2025-12-31',
    tiers:[ { id:'t1', min:300, max:null, pct:7 } ], note:'Expired end-of-year push.' },
];

// C. Coupon — manual code, one per invoice. scope narrows what it applies to.
const COUPONS = [
  { id:'cp-1', code:'WELCOME25', name:'New client welcome', kind:'percent', value:25, scope:'all', targetId:'',
    from:'2026-01-01', to:'2026-12-31', usageLimit:200, used:63, status:'active', note:'Share on booking confirmation emails.' },
  { id:'cp-2', code:'FRIEND50', name:'Friends & family', kind:'amount', value:50, scope:'package', targetId:'pk-1',
    from:'2026-01-01', to:'', usageLimit:0, used:12, status:'active', note:'$50 off the New Patient Starter package.' },
  { id:'cp-3', code:'ABA10', name:'ABA referral card', kind:'percent', value:10, scope:'service', targetId:'sv-2',
    from:'2026-05-01', to:'', usageLimit:100, used:41, status:'active', note:'Printed on ABA therapy referral cards.' },
  { id:'cp-4', code:'SUMMER20', name:'Summer campaign', kind:'percent', value:20, scope:'all', targetId:'',
    from:'2025-06-01', to:'2025-08-31', usageLimit:150, used:150, status:'inactive', note:'Expired & fully redeemed.' },
];

// D. Referral reward — credit for referrer and/or a welcome discount for the referee.
const REFERRAL_REWARDS = [
  { id:'rf-1', name:'Refer a friend', status:'active', from:'2026-01-01', to:'',
    referrer:{ kind:'amount', value:25 }, referee:{ kind:'percent', value:15 },
    note:'Referrer earns $25 account credit; new client gets 15% off their first visit.' },
  { id:'rf-2', name:'Corporate introduction', status:'inactive', from:'2026-01-01', to:'',
    referrer:{ kind:'amount', value:100 }, referee:{ kind:'percent', value:0 },
    note:'Credit for introducing a corporate account (manager approval required).' },
];

// Small referral ledger — who referred whom and whether the reward was issued.
const REFERRAL_EVENTS = [
  { id:'re-1', rewardId:'rf-1', referrer:'cl-3',  referee:'cl-6',  date:'2026-05-27', status:'issued'  },
  { id:'re-2', rewardId:'rf-1', referrer:'cl-9',  referee:'cl-10', date:'2026-06-29', status:'pending' },
  { id:'re-3', rewardId:'rf-1', referrer:'cl-16', referee:'cl-21', date:'2026-06-28', status:'issued'  },
];

// ── Record numbering (displayNo) — see docs/record-numbering/README.md ──────
// PROTOTYPE: sequential numbers derive from array creation order. In production
// the backend owns an atomic, gap-tolerant per-entity sequence: displayNo is
// assigned on create, immutable, never reused (kept after delete for audit),
// unique-indexed, and never the internal FK (`id` stays the join/PK key).
// Patient MRNs are OPAQUE (non-sequential) because the MRN doubles as the API
// path key — a sequential MRN would let anyone enumerate the roster by
// incrementing URLs (HIPAA enumeration risk). `mrnSeq` is a separate internal
// running number for staff-facing display/sort ONLY, never an API key.
const rnPad = (n, w) => String(n).padStart(w, '0');
const RN_YEAR = '2026'; // year segment on transactional numbers — resets yearly
const mrnSuffix = (id) => { // deterministic stand-in for a server-generated opaque key
  const s = 'vitalhis-mrn:' + id; let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let out = '';
  for (let i = 0; i < 7; i++) { out += A[h % 31]; h = (Math.imul(h, 0x01000193) ^ (h >>> 7)) >>> 0; }
  return out;
};
CLIENT_RECORDS.forEach((c, i) => { c.mrnSeq = i + 1; c.displayNo = 'MRN-' + mrnSuffix(c.id); });
STAFF_MEMBERS.forEach((m, i) => { m.displayNo = 'STF-' + rnPad(i + 1, 6); });
SERVICES.forEach((s, i) => { s.displayNo = 'SVC-' + rnPad(i + 1, 3); });
SERVICE_PACKAGES.forEach((p, i) => { p.displayNo = 'PKG-' + rnPad(i + 1, 3); });
CLIENT_WAITLIST.forEach((w, i) => { w.displayNo = 'WL-' + rnPad(i + 1, 6); });
STAFF_TIMEOFF.forEach((t, i) => { t.displayNo = 'TO-' + rnPad(i + 1, 6); });
CLIENT_INTAKE.forEach((s, i) => { s.displayNo = 'SUB-' + RN_YEAR + '-' + rnPad(i + 1, 6); });
REFERRAL_EVENTS.forEach((r, i) => { r.displayNo = 'REF-' + rnPad(i + 1, 6); });
// Transactional numbers carry a readable branch-code segment (origin at a
// glance); the sequence itself is ORG-WIDE, not per-branch. All demo
// appointments/invoices originate at Downtown (DTC).
APPOINTMENTS.forEach((a, i) => { a.displayNo = 'APT-MSS-' + RN_YEAR + '-' + rnPad(i + 1, 6); });
INVOICES.forEach((inv) => { inv.num = 'INV-MSS-' + RN_YEAR + '-' + inv.num.slice(4); inv.displayNo = inv.num; });
// Locations: branches BR-001… by tree order; rooms RM-0001… by walk order.
// Idempotent so trees loaded from locStore (localStorage) can be renumbered.
const assignLocationNos = (tree) => {
  let rm = 0;
  (tree || []).forEach((br, i) => {
    if (!br.displayNo) br.displayNo = 'BR-' + rnPad(i + 1, 3);
    (br.buildings || []).forEach((bd) => (bd.floors || []).forEach((fl) => (fl.rooms || []).forEach((r) => {
      rm += 1; if (!r.displayNo) r.displayNo = 'RM-' + rnPad(rm, 4);
    })));
  });
  return tree;
};
assignLocationNos(LOCATION_TREE);
LOCATIONS.forEach((l, i) => { l.displayNo = 'BR-' + rnPad(i + 1, 3); });
window.RecordNo = { pad: rnPad, year: RN_YEAR, mrnSuffix, assignLocationNos };

Object.assign(window, { TODAY_IDX, APPT_C, APPOINTMENTS, CLIENTS, INVOICES, LOCATIONS, LOCATION_TREE, GRID, SERVICE_CATEGORIES, SERVICES, SERVICE_PACKAGES, STAFF_ROLES, STAFF_MEMBERS, STAFF_TIMEOFF, CLIENT_RECORDS, CLIENT_WAITLIST, CLIENT_INTAKE, CLIENT_SEGMENTS, RATE_GROUPS, TAX_RULES, LOCATION_PRICING, DISCOUNT_GROUPS, LINE_DISCOUNTS, INVOICE_DISCOUNTS, COUPONS, REFERRAL_REWARDS, REFERRAL_EVENTS });
