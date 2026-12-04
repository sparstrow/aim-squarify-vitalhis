// pages/AuditLogKit.jsx — central audit-trail data layer (HIPAA §164.312(b) audit
// controls). Every feature that touches PHI or practice config should call
// window.logAudit(...) at its point of create/change/delete/view; this file owns
// the store, the one-time seed history, retention setting and CSV export.
// Exports to window: AUDIT_RESOURCE_TYPES, AUDIT_ACTION_META, AUDIT_CURRENT_USER,
//   auditStore, auditRetentionStore, logAudit, useAuditLog, auditToCSV,
//   auditFmtDate, auditFmtTime

const AUDIT_KEY = 'vitalhis_audit_log_v2';
const AUDIT_RETENTION_KEY = 'vitalhis_audit_retention_v1';
// Prototype has one signed-in user; a real backend derives this from the session
// and stamps it server-side so the client can never spoof the actor field.
const AUDIT_CURRENT_USER = { name: 'Alex Morgan', role: 'Administrator' };

const AUDIT_RESOURCE_TYPES = ['Clients', 'Staff', 'Appointments', 'Forms', 'Locations', 'Services', 'Rates', 'Discounts', 'Invoices', 'Settings'];
const AUDIT_ACTION_META = {
  created:  { label: 'Created',  icon: 'plus-circle', color: 'var(--status-success)' },
  changed:  { label: 'Changed',  icon: 'edit-2',       color: 'var(--status-info)' },
  deleted:  { label: 'Deleted',  icon: 'trash-2',      color: 'var(--status-error)' },
  viewed:   { label: 'Viewed',   icon: 'eye',          color: 'var(--fg-tertiary)' },
  exported: { label: 'Exported', icon: 'download',     color: 'var(--status-info)' },
  security: { label: 'Security', icon: 'shield',       color: 'var(--status-warning)' },
};

const auditFmtDate = (d) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const auditFmtTime = (d) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

let auditSeq = 0;
const auditUid = (p = 'al') => `${p}-${Date.now()}-${auditSeq++}`;

const A_ALEX = AUDIT_CURRENT_USER;
const A_EMMA = { name: 'Dr. Emma Chen', role: 'Practitioner' };
const A_MARCUS = { name: 'Dr. Marcus Rivera', role: 'Practitioner' };
const A_JORDAN = { name: 'Jordan Lee', role: 'Front desk' };
const A_PRIYA = { name: 'Priya Nair', role: 'Practice manager' };
const A_SYSTEM = { name: 'System', role: 'Automated' };

// [minutesAgo, actor, action, resourceType, resource, page, summary, diff]
const AUDIT_SEED_RAW = [
  [4, A_ALEX, 'security', 'Staff', 'Jordan Lee', 'Staff \u203a Jordan Lee \u203a Security', 'Forced a password reset for Jordan Lee', null],
  [12, A_JORDAN, 'created', 'Appointments', 'Marcus Diaz', 'Appointments \u203a All', 'Booked a new appointment for Marcus Diaz', null],
  [18, A_EMMA, 'viewed', 'Clients', 'Sarah Whitfield', 'Clients \u203a Sarah Whitfield \u203a Overview', "Opened Sarah Whitfield's client record", null],
  [26, A_EMMA, 'changed', 'Clients', 'Sarah Whitfield', 'Clients \u203a Sarah Whitfield \u203a Notes', 'Added a clinical note to Sarah Whitfield', [{ field: 'Notes', before: '(none)', after: 'Follow-up re: shoulder mobility, see plan.' }]],
  [33, A_JORDAN, 'changed', 'Appointments', 'Priya Anand', 'Appointments \u203a Requests', 'Approved appointment request for Priya Anand', [{ field: 'Status', before: 'Pending', after: 'Confirmed' }]],
  [41, A_ALEX, 'security', 'Settings', 'Organization', 'Settings \u203a Security', 'Enforced two-factor authentication for all staff', [{ field: 'Enforce 2FA', before: 'Off', after: 'On' }]],
  [55, A_MARCUS, 'viewed', 'Forms', 'Intake \u2014 Marcus Diaz', 'Forms \u203a Submissions', "Opened Marcus Diaz's intake submission", null],
  [70, A_PRIYA, 'created', 'Locations', 'Room 4', 'Locations \u203a Rooms', 'Added Room 4 to Mississauga Clinic', null],
  [95, A_JORDAN, 'deleted', 'Appointments', 'Tyler Osei', 'Appointments \u203a Cancelled', 'Cancelled appointment for Tyler Osei', [{ field: 'Status', before: 'Confirmed', after: 'Cancelled' }]],
  [130, A_ALEX, 'changed', 'Rates', 'Standard Plan', 'Rates \u203a Pricing Plans', 'Updated Standard Plan pricing', [{ field: 'Massage \u2014 60 min', before: '$95.00', after: '$105.00' }]],
  [160, A_EMMA, 'changed', 'Clients', 'Wei Zhang', 'Clients \u203a Wei Zhang \u203a Overview', "Updated Wei Zhang's emergency contact", [{ field: 'Emergency contact', before: 'Lin Zhang \u00b7 (416) 555-0113', after: 'Lin Zhang \u00b7 (416) 555-0199' }]],
  [200, A_JORDAN, 'viewed', 'Clients', 'Wei Zhang', 'Clients \u203a Wei Zhang \u203a Billing', "Opened Wei Zhang's billing history", null],
  [240, A_PRIYA, 'created', 'Services', 'Deep Tissue Massage', 'Services \u203a Catalog', 'Added Deep Tissue Massage to the service catalog', null],
  [280, A_ALEX, 'security', 'Staff', 'Oliver Bennett', 'Staff \u203a Oliver Bennett \u203a Security', 'Enabled two-factor authentication for Oliver Bennett', null],
  [320, A_JORDAN, 'changed', 'Discounts', 'Referral \u2014 10%', 'Discounts \u203a Referrals', 'Edited the Referral discount', [{ field: 'Rate', before: '5%', after: '10%' }]],
  [360, A_MARCUS, 'viewed', 'Clients', 'Priya Anand', 'Clients \u203a Priya Anand \u203a Notes', "Opened Priya Anand's clinical notes", null],
  [400, A_ALEX, 'deleted', 'Discounts', 'Spring Promo', 'Discounts \u203a Coupons', 'Deleted the Spring Promo coupon', null],
  [1440, A_EMMA, 'changed', 'Forms', 'Intake form', 'Forms \u203a Templates', 'Published a new version of the Intake form', [{ field: 'Version', before: 'v2', after: 'v3' }]],
  [1500, A_JORDAN, 'created', 'Clients', 'Marcus Diaz', 'Clients \u203a All clients', 'Created a new client record for Marcus Diaz', null],
  [1560, A_ALEX, 'changed', 'Staff', 'Priya Nair', 'Staff \u203a Priya Nair \u203a Roles & access', "Updated Priya Nair's role", [{ field: 'Role', before: 'Front desk', after: 'Practice manager' }]],
  [1620, A_PRIYA, 'viewed', 'Staff', 'Dr. Emma Chen', 'Staff \u203a Dr. Emma Chen \u203a Documents', "Opened Dr. Emma Chen's document folder", null],
  [1700, A_MARCUS, 'deleted', 'Appointments', 'Recurring \u2014 Wei Zhang', 'Appointments \u203a Recurring', "Cancelled Wei Zhang's recurring series", null],
  [1800, A_JORDAN, 'changed', 'Invoices', 'INV-1042', 'Invoices \u203a All invoices', 'Marked invoice INV-1042 as paid', [{ field: 'Status', before: 'Sent', after: 'Paid' }]],
  [2000, A_ALEX, 'security', 'Staff', 'Jordan Lee', 'Staff \u203a Jordan Lee \u203a Security', 'Revoked all active sessions for Jordan Lee', null],
  [2200, A_EMMA, 'viewed', 'Forms', 'Consent \u2014 Priya Anand', 'Forms \u203a Submissions', "Opened Priya Anand's signed consent form", null],
  [2880, A_JORDAN, 'created', 'Appointments', 'Wei Zhang', 'Appointments \u203a All', 'Booked a recurring series for Wei Zhang', null],
  [3000, A_PRIYA, 'changed', 'Locations', 'Mississauga Clinic', 'Locations \u203a Hours & Holidays', 'Updated holiday hours for Mississauga Clinic', [{ field: 'Dec 25 hours', before: '9:00\u201317:00', after: 'Closed' }]],
  [3200, A_ALEX, 'deleted', 'Staff', 'Riley Thompson', 'Staff \u203a Directory', 'Removed Riley Thompson from the staff directory', null],
  [3400, A_MARCUS, 'changed', 'Clients', 'Tyler Osei', 'Clients \u203a Tyler Osei \u203a Overview', "Updated Tyler Osei's allergy alert", [{ field: 'Allergies', before: 'None recorded', after: 'Latex sensitivity' }]],
  [4320, A_JORDAN, 'viewed', 'Clients', 'Tyler Osei', 'Clients \u203a Tyler Osei \u203a Overview', "Opened Tyler Osei's client record", null],
  [4500, A_ALEX, 'created', 'Staff', 'Oliver Bennett', 'Staff \u203a Directory', 'Added Oliver Bennett to the staff directory', null],
  [4700, A_EMMA, 'changed', 'Forms', 'Submission \u2014 Sarah Whitfield', 'Forms \u203a Submissions', "Updated Sarah Whitfield's intake submission", [{ field: 'Phone', before: '(647) 555-0142', after: '(647) 555-0188' }]],
  [5000, A_PRIYA, 'deleted', 'Services', 'Hot Stone Therapy', 'Services \u203a Catalog', 'Retired Hot Stone Therapy from the catalog', null],
  [5760, A_JORDAN, 'changed', 'Appointments', 'Marcus Diaz', 'Appointments \u203a Upcoming', "Rescheduled Marcus Diaz's appointment", [{ field: 'Date', before: 'Jul 10, 2:00 PM', after: 'Jul 11, 10:00 AM' }]],
  [6000, A_ALEX, 'security', 'Settings', 'Organization', 'Settings \u203a Security', 'Added an IP allowlist entry', [{ field: 'IP allowlist', before: '(none)', after: '203.0.113.0/24' }]],
  [6200, A_MARCUS, 'viewed', 'Staff', 'Dr. Emma Chen', 'Staff \u203a Dr. Emma Chen \u203a Schedule', "Opened Dr. Emma Chen's weekly schedule", null],
  [7200, A_JORDAN, 'created', 'Clients', 'Priya Anand', 'Clients \u203a All clients', 'Created a new client record for Priya Anand', null],
  [7400, A_ALEX, 'changed', 'Rates', 'Tax rules', 'Rates \u203a Tax rules', 'Updated the standard tax rate', [{ field: 'Standard rate', before: '0%', after: '13%' }]],
  [7600, A_EMMA, 'deleted', 'Forms', 'Draft \u2014 Post-visit survey', 'Forms \u203a Templates', 'Deleted an unpublished Post-visit survey draft', null],
  [8640, A_PRIYA, 'changed', 'Locations', 'Room 2', 'Locations \u203a Rooms', 'Reassigned Room 2 to ABA Therapy', [{ field: 'Assigned service', before: 'Assessment', after: 'ABA Therapy' }]],
  [8800, A_JORDAN, 'viewed', 'Clients', 'Sarah Whitfield', 'Clients \u203a Sarah Whitfield \u203a Insurance', "Opened Sarah Whitfield's insurance details", null],
  [9000, A_ALEX, 'security', 'Staff', 'Dr. Marcus Rivera', 'Staff \u203a Dr. Marcus Rivera \u203a Security', 'Suspended access for Dr. Marcus Rivera pending review', null],
  [10080, A_SYSTEM, 'deleted', 'Appointments', '\u2014', 'Appointments \u203a Cancelled', 'Auto-purged 6 cancelled appointments older than 90 days', null],
  [10500, A_MARCUS, 'changed', 'Clients', 'Wei Zhang', 'Clients \u203a Wei Zhang \u203a Notes', "Updated Wei Zhang's treatment plan", [{ field: 'Treatment plan', before: 'Weekly sessions', after: 'Bi-weekly sessions' }]],
  [20160, A_ALEX, 'changed', 'Settings', 'Organization', 'Settings \u203a General', 'Updated organization contact details', [{ field: 'Public email', before: 'hello@practice.com', after: 'frontdesk@practice.com' }]],
  [20500, A_PRIYA, 'created', 'Discounts', 'Loyalty \u2014 5 visits', 'Discounts \u203a Coupons', 'Created the Loyalty \u2014 5 visits coupon', null],
  [21000, A_JORDAN, 'viewed', 'Forms', 'Consent \u2014 Tyler Osei', 'Forms \u203a Submissions', "Opened Tyler Osei's signed consent form", null],
  [30240, A_ALEX, 'deleted', 'Clients', 'Anonymous test record', 'Clients \u203a All clients', 'Removed a duplicate client record', null],
  [30500, A_EMMA, 'changed', 'Clients', 'Priya Anand', 'Clients \u203a Priya Anand \u203a Overview', "Updated Priya Anand's diagnosis code", [{ field: 'Diagnosis code', before: 'M54.5', after: 'M54.16' }]],
  [43200, A_ALEX, 'security', 'Settings', 'Organization', 'Settings \u203a Data & privacy', 'Enabled HIPAA mode for the organization', [{ field: 'HIPAA mode', before: 'Off', after: 'On' }]],
  [43500, A_SYSTEM, 'security', 'Settings', 'Organization', 'Settings \u203a Security', 'Completed a scheduled security review \u2014 no issues found', null],
  [86400, A_JORDAN, 'created', 'Invoices', 'INV-0988', 'Invoices \u203a All invoices', 'Generated invoice INV-0988 for Wei Zhang', null],
  [129600, A_ALEX, 'changed', 'Staff', 'Priya Nair', 'Staff \u203a Priya Nair \u203a Roles & access', "Overrode Priya Nair's invoice access", [{ field: 'Invoices access', before: 'Edit', after: 'View' }]],
  [144000, A_SYSTEM, 'deleted', 'Forms', '\u2014', 'Forms \u203a Submissions', 'Auto-archived 3 form submissions past the retention period', null],
  [172800, A_ALEX, 'created', 'Locations', 'Mississauga Clinic', 'Locations \u203a All locations', 'Added Mississauga Clinic as the first location', null],
];

const auditBuildSeed = () => {
  const now = Date.now();
  return AUDIT_SEED_RAW.map(([minAgo, actor, action, resourceType, resource, page, summary, diff]) => ({
    id: auditUid('al'), ts: new Date(now - minAgo * 60000).toISOString(),
    actor, action, resourceType, resource, page, summary, diff,
  }));
};

const auditStore = {
  load() {
    try {
      const raw = localStorage.getItem(AUDIT_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    const seeded = auditBuildSeed();
    auditStore.save(seeded);
    return seeded;
  },
  save(entries) { try { localStorage.setItem(AUDIT_KEY, JSON.stringify(entries)); } catch (e) {} },
};

const auditRetentionStore = {
  load() {
    try { const raw = localStorage.getItem(AUDIT_RETENTION_KEY); if (raw) return JSON.parse(raw); } catch (e) {}
    return { period: '7 years' };
  },
  save(d) { try { localStorage.setItem(AUDIT_RETENTION_KEY, JSON.stringify(d)); } catch (e) {} },
};

// Every feature screen should call this at its point of create/change/delete/
// view. actor defaults to the signed-in user (a real backend stamps this
// server-side from the session, never trusting the client).
const logAudit = ({ actor, action, resourceType, resource, page, summary, diff }) => {
  const entry = {
    id: auditUid('al'), ts: new Date().toISOString(), actor: actor || AUDIT_CURRENT_USER,
    action, resourceType, resource: resource || '\u2014', page: page || resourceType,
    summary, diff: diff || null,
  };
  const next = [entry, ...auditStore.load()];
  auditStore.save(next);
  window.dispatchEvent(new Event('vitalhis-audit-log-changed'));
  return entry;
};

const useAuditLog = () => {
  const [entries, setEntries] = React.useState(() => auditStore.load());
  React.useEffect(() => {
    const h = () => setEntries(auditStore.load());
    window.addEventListener('vitalhis-audit-log-changed', h);
    return () => window.removeEventListener('vitalhis-audit-log-changed', h);
  }, []);
  return entries;
};

const auditToCSV = (entries) => {
  const header = ['Timestamp', 'User', 'Role', 'Action', 'Resource type', 'Resource', 'Page', 'Summary', 'Changes'];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = entries.map((e) => {
    const d = new Date(e.ts);
    const changes = (e.diff || []).map((c) => `${c.field}: ${c.before} \u2192 ${c.after}`).join('; ');
    return [`${auditFmtDate(d)} ${auditFmtTime(d)}`, e.actor.name, e.actor.role, (AUDIT_ACTION_META[e.action] || {}).label || e.action, e.resourceType, e.resource, e.page, e.summary, changes].map(esc).join(',');
  });
  return [header.map(esc).join(','), ...rows].join('\n');
};

Object.assign(window, {
  AUDIT_RESOURCE_TYPES, AUDIT_ACTION_META, AUDIT_CURRENT_USER,
  auditStore, auditRetentionStore, logAudit, useAuditLog, auditToCSV, auditFmtDate, auditFmtTime,
});
