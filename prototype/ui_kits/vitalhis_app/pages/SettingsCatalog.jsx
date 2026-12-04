// pages/SettingsCatalog.jsx — declarative settings information architecture.
//   Pure data, no React. Loads BEFORE Settings.jsx so the SettingsScreen shell,
//   the sidebar SUBNAV builder (Navigation.jsx) and labelOf() can all read one
//   source of truth for what settings each feature group needs.
//
//   v2 IA — two scopes:
//     • scope:'org'  → Practice settings (shared config; role-gated via minRole)
//     • scope:'user' → My account (per-user; opened from the avatar menu)
//   Locations are configured as domain objects (Locations area) — the 'locations'
//   category here holds org-level *policies* (overrides, cross-location rules) so
//   a single-location practice never meets multi-location complexity.
//
//   Roles (rank order): owner > admin > manager > staff. `minRole` on a category
//   (or on a section, e.g. danger zones) gates edit access; the rail shows locked
//   categories with a lock badge instead of hiding them.
//
//   Every category is either:
//     • status:'built'   → real UI lives in Settings.jsx (General: profile/contact/address/locale/terminology, Team)
//     • status:'planned' → rendered by SettingsPlaceholder from its `sections` spec.
//
//   Route ids: 'settings' (General) and 'settings.<catId>' for everything else.
//   Control kinds: toggle · select · segmented · text · textarea · number · time ·
//                  tags · color · button · static
//
//   Exposes: SETTINGS_CATALOG, SETTINGS_GROUPS, SETTINGS_NAV_ITEMS, SETTINGS_LABELS,
//            SETTINGS_ROLES, roleAtLeast, settingsCatFromRoute, settingsRouteFromCat

// Convenience builders for terse specs.
const tog = (label, desc, on = false) => ({ label, desc, kind: 'toggle', value: on });
const sel = (label, desc, options, value) => ({ label, desc, kind: 'select', options, value: value ?? options[0] });
const seg = (label, desc, options, value) => ({ label, desc, kind: 'segmented', options, value: value ?? options[0] });
const txt = (label, desc, placeholder, value) => ({ label, desc, kind: 'text', placeholder, value });
const area = (label, desc, placeholder, value) => ({ label, desc, kind: 'textarea', placeholder, value });
const num = (label, desc, value, unit) => ({ label, desc, kind: 'number', value, unit });
const time = (label, desc, value) => ({ label, desc, kind: 'time', value });
const tags = (label, desc, items) => ({ label, desc, kind: 'tags', items });
const color = (label, desc, value) => ({ label, desc, kind: 'color', value });
const btn = (label, desc, cta, tone) => ({ label, desc, kind: 'button', cta, tone });
const stat = (label, desc, value) => ({ label, desc, kind: 'static', value });

// ── roles ───────────────────────────────────────────────────────────────────
const SETTINGS_ROLES = [
  { id: 'owner',   label: 'Owner',            desc: 'Full access incl. subscription & danger zone' },
  { id: 'admin',   label: 'Administrator',    desc: 'All practice settings except ownership & plan' },
  { id: 'manager', label: 'Practice manager', desc: 'Day-to-day operational settings' },
  { id: 'staff',   label: 'Practitioner',     desc: 'Personal settings only' },
];
const ROLE_RANK = { owner: 3, admin: 2, manager: 1, staff: 0 };
const roleAtLeast = (role, min) => (ROLE_RANK[role] ?? 0) >= (ROLE_RANK[min] ?? 0);

const CATS = [
  // ════ PRACTICE (org scope) ════════════════════════════════════════════════
  // ── Organization ────────────────────────────────────────────────────────────
  { id: 'general', label: 'General', icon: 'sliders', group: 'org', scope: 'org', minRole: 'admin', status: 'built',
    blurb: 'Organization identity, contact & address, and regional formats.' },

  { id: 'locations', label: 'Locations', icon: 'map-pin', group: 'org', scope: 'org', minRole: 'admin', status: 'planned',
    blurb: 'Multi-location policies — overrides, cross-location booking and reporting.',
    sections: [
      { title: 'Your locations', desc: 'Addresses, floors and rooms are managed in the Locations area. These policies govern how locations behave.', rows: [
        stat('Active locations', null, '1 location'),
        btn('Manage locations', 'Add sites, edit floor plans and rooms.', 'Open Locations'),
        sel('Default location', 'Pre-selected when booking and in reports.', ['Main clinic']),
      ]},
      { title: 'Per-location overrides', desc: 'With one location these have no effect — they activate as you add sites.', rows: [
        tog('Allow per-location overrides', 'Each location can override practice defaults — hours, services offered, booking rules.', true),
        tog('Location-scoped online booking', 'Clients pick a location before choosing a provider.', true),
        tog('Per-location notification routing', 'Route staff alerts to each location\u2019s front desk.'),
      ]},
      { title: 'Cross-location', rows: [
        tog('Clients can book any location', null, true),
        tog('Staff can work across locations', 'Providers can hold schedules at more than one site.'),
        tog('Share client records across locations', 'Off keeps each location\u2019s client list separate.', true),
      ]},
      { title: 'Reporting', rows: [
        seg('Default report scope', null, ['All locations', 'Per location']),
        tog('Consolidated invoice numbering', 'One invoice sequence across all locations.', true),
      ]},
    ]},

  { id: 'subscription', label: 'Subscription & plan', icon: 'credit-card', group: 'org', scope: 'org', minRole: 'owner', status: 'planned',
    blurb: 'Your VitalHIS plan, seats and billing for the software itself.',
    sections: [
      { title: 'Current plan', rows: [
        stat('Plan', 'Your active VitalHIS subscription tier.', 'Professional'),
        num('Licensed seats', 'Active staff logins included.', 12, 'seats'),
        num('Locations included', null, 3, 'sites'),
        seg('Billing cycle', null, ['Monthly', 'Yearly']),
        btn('Change plan', 'Upgrade, downgrade or compare tiers.', 'Compare plans'),
      ]},
      { title: 'Payment method', rows: [
        stat('Card on file', null, 'Visa ···· 4242'),
        txt('Billing email', 'Where subscription receipts are sent.', 'billing@practice.com'),
        btn('Update payment method', null, 'Update card'),
      ]},
      { title: 'Usage & history', rows: [
        stat('SMS credits', null, '— / month'),
        stat('File storage', null, '— of plan limit'),
        btn('Billing history', 'Download past subscription invoices.', 'View invoices'),
      ]},
    ]},

  // ── People & access ─────────────────────────────────────────────────────────
  { id: 'team', label: 'Team', icon: 'users', group: 'people', scope: 'org', minRole: 'admin', status: 'built',
    blurb: 'Org-level defaults for staff access across the practice.' },

  { id: 'roles', label: 'Roles & permissions', icon: 'shield', group: 'people', scope: 'org', minRole: 'admin', status: 'planned',
    blurb: 'Define roles and what each can see and do.',
    sections: [
      { title: 'Roles', desc: 'Assign one role per staff member. Manage per-member access in Staff → Roles & access.', rows: [
        stat('Owner', 'Full access, billing and account ownership.', 'System role'),
        stat('Administrator', 'Everything except account ownership & subscription.', 'System role'),
        stat('Practice manager', 'Operational settings, scheduling, clients, invoices.', 'Editable'),
        stat('Practitioner', 'Own calendar, clients and notes.', 'Editable'),
        stat('Front desk', 'Scheduling, clients, invoices — no clinical notes.', 'Editable'),
        stat('Read-only', 'View-only across the practice.', 'Editable'),
        btn('Custom roles', 'Create additional roles with a tailored permission set.', 'Add role'),
      ]},
      { title: 'Permission defaults', rows: [
        tog('Practitioners see all clients', 'Off scopes each practitioner to their own clients.', true),
        tog('Front desk can edit invoices', null, true),
        tog('Hide financial totals from practitioners', null),
        tog('Require approval for refunds', null, true),
      ]},
      { title: 'Settings visibility', rows: [
        tog('Show locked settings to staff', 'Staff see role-gated settings pages with a lock instead of them disappearing.', true),
        tog('Allow access requests', 'A locked page shows “Request access”, notifying admins.', true),
      ]},
    ]},

  // ── Scheduling ───────────────────────────────────────────────────────────────
  { id: 'calendar', label: 'Calendar', icon: 'calendar', group: 'scheduling', scope: 'org', minRole: 'manager', status: 'planned',
    blurb: 'Practice-wide calendar display and scheduling behavior.',
    sections: [
      { title: 'Display', rows: [
        seg('Default view', 'Users can pick their own in My account → Preferences.', ['Day', 'Week', 'Month']),
        sel('Time increment', 'Granularity of calendar slots.', ['5 min', '10 min', '15 min', '30 min'], '15 min'),
        time('Day start', 'Earliest visible time on the calendar.', '07:00'),
        time('Day end', 'Latest visible time on the calendar.', '20:00'),
        sel('Slot height', null, ['Compact', 'Comfortable', 'Spacious']),
        tog('Show weekends', null, true),
      ]},
      { title: 'Color coding', rows: [
        seg('Color events by', null, ['Service', 'Provider', 'Status', 'Location']),
        tog('Dim past appointments', null, true),
      ]},
      { title: 'Behavior', rows: [
        tog('Allow drag to reschedule', null, true),
        tog('Snap to time increment', null, true),
        tog('Show cancelled appointments', null),
      ]},
    ]},

  { id: 'appointments', label: 'Appointments', icon: 'clock', group: 'scheduling', scope: 'org', minRole: 'manager', status: 'planned',
    blurb: 'Booking rules, defaults, and cancellation / no-show handling.',
    sections: [
      { title: 'Defaults', rows: [
        sel('Default duration', null, ['30 min', '45 min', '60 min', '90 min'], '60 min'),
        num('Buffer before', 'Prep time blocked before each appointment.', 0, 'min'),
        num('Buffer after', 'Cleanup / notes time blocked after.', 0, 'min'),
        sel('Default status on booking', null, ['Pending', 'Confirmed'], 'Confirmed'),
      ]},
      { title: 'Booking rules', rows: [
        tog('Allow double-booking', 'Let a provider hold two appointments at once.', false),
        num('Max appointments per provider per day', null, 12),
        sel('Minimum lead time', 'How soon before start a booking is allowed.', ['None', '1 hour', '2 hours', '24 hours']),
        sel('Booking window', 'How far ahead appointments can be scheduled.', ['30 days', '60 days', '90 days', '1 year']),
      ]},
      { title: 'Cancellation & no-show', rows: [
        sel('Cancellation window', 'Free-cancel cutoff before start time.', ['12 hours', '24 hours', '48 hours']),
        tog('Charge late-cancellation fee', null),
        tog('Charge no-show fee', null),
        sel('Auto-mark no-show after', null, ['Off', '10 min', '15 min', '30 min']),
      ]},
      { title: 'Statuses', rows: [
        tags('Appointment statuses', 'The lifecycle stages an appointment can move through.',
          ['Pending', 'Confirmed', 'Arrived', 'Completed', 'Cancelled', 'No-show']),
        btn('Manage statuses', null, 'Edit statuses'),
      ]},
    ]},

  { id: 'booking', label: 'Online booking', icon: 'globe', group: 'scheduling', scope: 'org', minRole: 'manager', status: 'planned',
    blurb: 'Let clients self-schedule from a public booking page.',
    sections: [
      { title: 'Availability', rows: [
        tog('Enable online booking', null),
        stat('Booking page URL', 'Where clients go to self-schedule.', 'book.practice.com/vitalhis'),
        seg('Who can book', null, ['Anyone', 'Existing clients only']),
      ]},
      { title: 'Rules', rows: [
        tog('Require deposit to book', null),
        tog('Require staff approval', 'Bookings arrive as requests until approved.', true),
        sel('Minimum lead time', null, ['1 hour', '2 hours', '24 hours']),
        sel('Maximum advance', null, ['30 days', '60 days', '90 days']),
        num('Buffer between online bookings', null, 15, 'min'),
      ]},
      { title: 'Client experience', rows: [
        tog('Let clients choose their provider', null, true),
        tog('Show service prices', null, true),
        tog('Collect intake forms at booking', null, true),
      ]},
    ]},

  { id: 'availability', label: 'Availability', icon: 'sunrise', group: 'scheduling', scope: 'org', minRole: 'manager', status: 'planned',
    blurb: 'Default working hours, breaks and holiday handling.',
    sections: [
      { title: 'Default working hours', desc: 'The template new staff inherit. Individuals edit theirs in their staff profile.', rows: [
        btn('Standard week', 'The default weekly hours new staff inherit.', 'Edit weekly hours'),
        time('Default day start', null, '09:00'),
        time('Default day end', null, '17:00'),
        sel('Default break', null, ['None', '30 min', '60 min']),
        sel('Minimum shift length', null, ['None', '2 hours', '4 hours']),
      ]},
      { title: 'Time off & holidays', rows: [
        tog('Observe public holidays', null, true),
        sel('Holiday region', null, ['United States', 'Canada', 'United Kingdom']),
        tog('Allow overlapping time-off requests', null),
        sel('Time-off approval', null, ['Automatic', 'Requires approval']),
      ]},
    ]},

  { id: 'client-availability', label: 'Client availability', icon: 'clock', group: 'scheduling', scope: 'org', minRole: 'manager', status: 'built',
    blurb: 'Track when each client can attend, how granular that gets, and how strictly booking follows it.' },

  // ── Clients ───────────────────────────────────────────────────────────────
  { id: 'clients', label: 'Client settings', icon: 'user', group: 'clients', scope: 'org', minRole: 'manager', status: 'planned',
    blurb: 'Directory fields, tags, data hygiene and communication defaults.',
    sections: [
      { title: 'Directory & fields', rows: [
        tags('Required fields', 'Fields that must be filled to save a client.', ['Full name', 'Email', 'Phone']),
        btn('Custom fields', 'Add practice-specific fields to the client record.', 'Add field'),
        sel('Default record view', null, ['Cards', 'Table']),
      ]},
      { title: 'Data hygiene', rows: [
        tog('Duplicate detection', 'Warn when a new client matches an existing one.', true),
        btn('Merge duplicates', null, 'Review duplicates'),
        sel('Auto-archive inactive after', null, ['Never', '12 months', '24 months']),
      ]},
      { title: 'Tags & communication', rows: [
        btn('Manage tags', null, 'Edit tags'),
        seg('Default contact method', null, ['Email', 'SMS', 'Phone']),
        tog('Require marketing opt-in', null, true),
      ]},
    ]},

  { id: 'portal', label: 'Client portal', icon: 'monitor', group: 'clients', scope: 'org', minRole: 'admin', status: 'planned',
    blurb: 'The self-service area clients sign into.',
    sections: [
      { title: 'Access', rows: [
        tog('Enable client portal', null),
        stat('Portal URL', null, 'portal.practice.com/vitalhis'),
        tog('Allow self-scheduling', null, true),
        tog('Allow rescheduling', null, true),
        tog('Allow cancellations', null),
      ]},
      { title: 'What clients can see', rows: [
        tog('Invoices & receipts', null, true),
        tog('Documents & forms', null, true),
        tog('Secure messaging', null),
      ]},
      { title: 'Sign-in', rows: [
        tog('Require email verification', null, true),
        sel('Session length', null, ['1 hour', '24 hours', '7 days']),
      ]},
    ]},

  { id: 'intake', label: 'Intake & consent', icon: 'clipboard', group: 'clients', scope: 'org', minRole: 'manager', status: 'planned',
    blurb: 'What new clients complete before their first visit.',
    sections: [
      { title: 'Intake', rows: [
        btn('Default intake forms', 'Sent automatically to new clients.', 'Choose forms'),
        tog('Send intake on booking', null, true),
        tog('Remind if incomplete', null, true),
      ]},
      { title: 'Consent', rows: [
        tog('Capture consent at intake', null, true),
        sel('Re-consent interval', null, ['Never', 'Annually', 'Every 2 years']),
        btn('Consent document', null, 'Upload document'),
      ]},
    ]},

  { id: 'forms', label: 'Forms & documents', icon: 'file-text', group: 'clients', scope: 'org', minRole: 'manager', status: 'planned',
    blurb: 'Defaults for forms, e-signatures and generated PDFs.',
    sections: [
      { title: 'Defaults', rows: [
        seg('Default form status', null, ['Draft', 'Published']),
        tog('Auto-send on booking', null),
        tog('Completion reminders', null, true),
      ]},
      { title: 'E-signature', rows: [
        tog('Require e-signature', null, true),
        seg('Signature type', null, ['Typed', 'Drawn']),
        area('Legal disclaimer', 'Shown above the signature field.', 'By signing you agree that the information provided is accurate…'),
      ]},
      { title: 'PDF & retention', rows: [
        tog('Brand PDFs with practice logo', null, true),
        tog('Include practice contact details', null, true),
        sel('Retention period', null, ['1 year', '3 years', '7 years', 'Indefinite']),
      ]},
    ]},

  // ── Billing ───────────────────────────────────────────────────────────────
  { id: 'invoicing', label: 'Invoicing & taxes', icon: 'file-text', group: 'billing', scope: 'org', minRole: 'manager', status: 'planned',
    blurb: 'Invoice numbering, terms, branding, automation and tax rates.',
    sections: [
      { title: 'Numbering', rows: [
        txt('Invoice prefix', null, 'INV-'),
        num('Next invoice number', null, 1042),
        seg('Reset numbering', null, ['Never', 'Yearly', 'Monthly']),
      ]},
      { title: 'Defaults', rows: [
        sel('Payment terms', null, ['Due on receipt', 'Net 15', 'Net 30']),
        area('Default notes', 'Appears on every invoice.', 'Thank you for your business.'),
        area('Footer text', null, 'Payment due within terms. Late fees may apply.'),
      ]},
      { title: 'Taxes', rows: [
        stat('Standard rate', null, '0%'),
        btn('Tax rates', 'Add the rates that apply in your region.', 'Add tax rate'),
        tog('Prices include tax', null),
        txt('Tax registration number', null, 'e.g. VAT / GST / EIN'),
        seg('Apply tax to', null, ['Services', 'Products', 'Both']),
      ]},
      { title: 'Automation', rows: [
        tog('Auto-create invoice on completion', null),
        tog('Auto-send invoice to client', null),
        tog('Payment reminders', null, true),
      ]},
      { title: 'Branding', rows: [
        tog('Show logo on invoice', null, true),
        color('Accent color', null, '#0287c5'),
      ]},
    ]},

  { id: 'payments', label: 'Payments', icon: 'credit-card', group: 'billing', scope: 'org', minRole: 'admin', status: 'planned',
    blurb: 'Processors, accepted methods, deposits and refunds.',
    sections: [
      { title: 'Processors', rows: [
        stat('Payment processor', 'Connect to accept card payments.', 'Not connected'),
        btn('Connect processor', null, 'Connect Stripe'),
        tags('Accepted methods', null, ['Card', 'Cash', 'Bank transfer']),
      ]},
      { title: 'Deposits & fees', rows: [
        tog('Require deposit for booking', null),
        num('Default deposit', null, 20, '%'),
        tog('Add surcharge for card payments', null),
        num('Surcharge rate', null, 0, '%'),
      ]},
      { title: 'Refunds', rows: [
        tog('Allow partial refunds', null, true),
        tog('Refunds require approval', null, true),
      ]},
    ]},

  { id: 'discounts', label: 'Discounts & packages', icon: 'tag', group: 'billing', scope: 'org', minRole: 'manager', status: 'planned',
    blurb: 'Rules for discounts, coupons and prepaid packages.',
    sections: [
      { title: 'Discounts', rows: [
        tog('Allow discount stacking', null),
        num('Maximum discount', null, 50, '%'),
        tog('Require reason for discount', null, true),
      ]},
      { title: 'Coupons', rows: [
        sel('Default coupon expiry', null, ['30 days', '90 days', '1 year', 'No expiry']),
        num('Redemption limit per coupon', null, 100),
      ]},
      { title: 'Packages', rows: [
        sel('Default package validity', null, ['3 months', '6 months', '1 year']),
        tog('Allow sharing across clients', null),
      ]},
    ]},

  // ── Communications ───────────────────────────────────────────────────────────
  { id: 'comms', label: 'Notifications & messaging', icon: 'bell', group: 'comms', scope: 'org', minRole: 'manager', status: 'planned',
    blurb: 'Client reminders, sender identity and delivery rules.',
    sections: [
      { title: 'Appointment reminders', rows: [
        tog('Send reminders', null, true),
        sel('First reminder', null, ['1 hour before', '2 hours before', '24 hours before', '48 hours before'], '24 hours before'),
        sel('Second reminder', null, ['Off', '1 hour before', '2 hours before'], '2 hours before'),
        seg('Channel', null, ['Email', 'SMS', 'Both']),
      ]},
      { title: 'Confirmations', rows: [
        tog('Booking confirmation', null, true),
        tog('Reschedule notice', null, true),
        tog('Cancellation notice', null, true),
      ]},
      { title: 'Staff alerts', desc: 'Practice-wide defaults — each person tunes their own in My account → My notifications.', rows: [
        tog('New booking alert', null, true),
        tog('Daily schedule digest', null),
        tog('No-show alert', null),
      ]},
      { title: 'Sender identity', rows: [
        txt('From name', null, 'VitalHIS Wellness'),
        txt('Reply-to email', null, 'frontdesk@practice.com'),
        area('Email footer / signature', null, 'VitalHIS Wellness · 123 Wellness Ave · Unsubscribe'),
        stat('SMS sender number', null, 'Not provisioned'),
        btn('Provision number', null, 'Get a number'),
      ]},
      { title: 'Delivery', rows: [
        time('Quiet hours start', 'No messages sent after this time.', '21:00'),
        time('Quiet hours end', null, '08:00'),
        tog('Respect client opt-out', null, true),
        btn('Message templates', 'Customize the copy of each notification.', 'Manage templates'),
      ]},
    ]},

  // ── Integrations ───────────────────────────────────────────────────────────
  { id: 'integrations', label: 'Integrations & API', icon: 'grid', group: 'integrations', scope: 'org', minRole: 'admin', status: 'planned',
    blurb: 'Connected tools, developer API keys and webhooks.',
    sections: [
      { title: 'Calendar sync', desc: 'Practice-wide connections. Personal calendar sync lives in My account → Calendar sync.', rows: [
        btn('Google Workspace', 'Org-wide two-way sync of appointments.', 'Connect'),
        btn('Outlook / Microsoft 365', null, 'Connect'),
      ]},
      { title: 'Telehealth', rows: [
        btn('Zoom', null, 'Connect'),
        tog('Auto-create meeting links', null),
      ]},
      { title: 'Payments & accounting', rows: [
        btn('Stripe', null, 'Connect'),
        btn('Square', null, 'Connect'),
        btn('Xero', null, 'Connect'),
        btn('QuickBooks', null, 'Connect'),
      ]},
      { title: 'Automation', rows: [
        btn('Zapier', 'Automate workflows across 5,000+ apps.', 'Connect'),
      ]},
      { title: 'API keys & webhooks', rows: [
        stat('Active keys', null, 'None'),
        btn('Create API key', null, 'Create key'),
        btn('Webhook endpoints', 'Receive real-time events at your URL.', 'Add endpoint'),
        tags('Subscribed events', null, ['appointment.created', 'invoice.paid', 'client.created']),
        tog('Sandbox mode', null),
        btn('API documentation', null, 'View docs'),
      ]},
    ]},

  // ── Security & data ───────────────────────────────────────────────────────────
  { id: 'security', label: 'Security', icon: 'lock', group: 'security', scope: 'org', minRole: 'admin', status: 'planned',
    blurb: 'Authentication policy, sessions and audit.',
    sections: [
      { title: 'Authentication policy', desc: 'Each person sets up their own 2FA in My account → Password & security.', rows: [
        tog('Enforce 2FA for all staff', null),
        btn('Single sign-on (SSO)', 'SAML / OIDC for enterprise identity.', 'Configure'),
        sel('Password policy', null, ['Standard', 'Strong', 'Custom']),
      ]},
      { title: 'Sessions', rows: [
        sel('Session timeout', null, ['30 min', '1 hour', '8 hours', '30 days']),
        tog('Sign out inactive users', null, true),
        area('IP allowlist', 'Restrict sign-in to these addresses (one per line).', '203.0.113.0/24'),
      ]},
      { title: 'Audit', rows: [
        tog('Alert on new-device sign-in', null, true),
      ]},
    ]},

  { id: 'audit-log', label: 'Audit log', icon: 'activity', group: 'security', scope: 'org', minRole: 'admin', status: 'built',
    blurb: 'Every access and change to PHI and practice data, timestamped and exportable.' },

  { id: 'data', label: 'Data & privacy', icon: 'database', group: 'security', scope: 'org', minRole: 'admin', status: 'planned',
    blurb: 'Compliance, backups, retention and account deletion.',
    sections: [
      { title: 'Compliance', rows: [
        tog('HIPAA mode', 'Enforce PHI safeguards across the practice.', true),
        btn('Business Associate Agreement', null, 'View BAA'),
        sel('Data residency', null, ['United States', 'Canada', 'European Union']),
      ]},
      { title: 'Backups & export', rows: [
        tog('Automatic backups', null, true),
        btn('Export all data', 'Download a full copy of your practice data.', 'Request export'),
        sel('Data retention policy', null, ['3 years', '7 years', '10 years', 'Indefinite']),
      ]},
      { title: 'Danger zone', danger: true, minRole: 'owner', rows: [
        btn('Transfer ownership', 'Hand the Owner role to another administrator.', 'Transfer', 'danger'),
        btn('Anonymize client data', 'Irreversibly strip personally identifiable info.', 'Anonymize', 'danger'),
        btn('Delete practice', 'Permanently delete this practice and all its data.', 'Delete practice', 'danger'),
      ]},
    ]},

  // ════ TERMINOLOGY (org scope) ═══════════════════════════════════════════════
  // What the practice CALLS things. Entity labels (client/provider/service +
  // billing) moved here out of General. Fixed-field VALUE lists are not naming —
  // they're product behavior, so they live in the Configuration area (group
  // 'fields') instead.
  { id: 'terminology', label: 'Labels & terms', icon: 'type', group: 'terms', scope: 'org', minRole: 'admin', status: 'built',
    blurb: 'Rename what VitalHIS calls your clients, providers, services and pricing so the app matches how your practice talks.' },

  { id: 'configuration', label: 'Fixed field values', icon: 'list', group: 'fields', scope: 'org', minRole: 'manager', status: 'built',
    blurb: 'Manage the picklist values behind fixed fields — appointment status, appointment type, client status. Defaults are locked; add and manage your own.' },

  // ════ MY ACCOUNT (user scope) ═══════════════════════════════════════════════
  { id: 'my-profile', label: 'Profile', icon: 'user', group: 'uaccount', scope: 'user', minRole: 'staff', status: 'planned',
    blurb: 'Your name, photo and contact details.',
    sections: [
      { title: 'Identity', rows: [
        btn('Photo', 'Shown on your calendar, notes and messages.', 'Upload photo'),
        txt('Full name', null, 'Alex Morgan', 'Alex Morgan'),
        txt('Title / credentials', 'Shown to clients wherever provider names appear.', 'e.g. LMT, RN, PhD'),
        txt('Email', 'Your sign-in email.', 'alex@practice.com'),
        txt('Phone', null, '+1 (555) 010-2000'),
      ]},
      { title: 'Signature', rows: [
        area('Message signature', 'Appended to messages and emails you send.', 'Alex Morgan · VitalHIS Wellness'),
      ]},
    ]},

  { id: 'my-security', label: 'Password & security', icon: 'lock', group: 'uaccount', scope: 'user', minRole: 'staff', status: 'planned',
    blurb: 'Your password, two-factor authentication and active sessions.',
    sections: [
      { title: 'Password', rows: [
        btn('Change password', null, 'Change password'),
        stat('Last changed', null, '3 months ago'),
      ]},
      { title: 'Two-factor authentication', rows: [
        tog('Two-factor authentication', 'Sign in with an extra code from your phone.', true),
        btn('Recovery codes', null, 'View codes'),
      ]},
      { title: 'Sessions', rows: [
        stat('Active sessions', null, '2 devices'),
        btn('Sign out everywhere', 'Ends every session except this one.', 'Sign out all', 'danger'),
      ]},
    ]},

  { id: 'my-notifications', label: 'My notifications', icon: 'bell', group: 'uprefs', scope: 'user', minRole: 'staff', status: 'planned',
    blurb: 'What you get notified about, and where.',
    sections: [
      { title: 'Notify me about', rows: [
        tog('New booking in my schedule', null, true),
        tog('Cancellation or reschedule', null, true),
        tog('Form submitted by my client', null, true),
        tog('Mentions & assignments', null, true),
      ]},
      { title: 'Channels & digest', rows: [
        seg('Channel', null, ['In-app', 'Email', 'Both'], 'Both'),
        tog('Daily schedule digest', 'A morning summary of your day.', true),
        time('Digest time', null, '07:30'),
      ]},
    ]},

  { id: 'my-prefs', label: 'Preferences', icon: 'monitor', group: 'uprefs', scope: 'user', minRole: 'staff', status: 'planned',
    blurb: 'Appearance, language, time zone and workspace defaults.',
    sections: [
      { title: 'Appearance', rows: [
        seg('Theme', null, ['Light', 'Dark', 'System'], 'System'),
        sel('Density', null, ['Comfortable', 'Compact']),
      ]},
      { title: 'Locale', rows: [
        sel('Language', 'Overrides the practice default, just for you.', ['Practice default', 'English (US)', 'Spanish', 'French']),
        sel('Time zone', 'Your calendar displays in this time zone.', ['Same as practice', '(GMT-06:00) Central', '(GMT-05:00) Eastern', '(GMT-08:00) Pacific']),
      ]},
      { title: 'Workspace', rows: [
        sel('Start page', 'Where VitalHIS opens after sign-in.', ['Dashboard', 'Calendar', 'Appointments']),
        seg('Default calendar view', null, ['Day', 'Week', 'Month'], 'Week'),
      ]},
    ]},

  { id: 'my-calendar', label: 'Calendar sync', icon: 'calendar', group: 'uprefs', scope: 'user', minRole: 'staff', status: 'planned',
    blurb: 'Connect your personal calendar and manage your availability.',
    sections: [
      { title: 'Connected calendars', rows: [
        btn('Google Calendar', 'Two-way sync with your personal calendar.', 'Connect'),
        btn('Outlook / Microsoft 365', null, 'Connect'),
      ]},
      { title: 'Sync rules', rows: [
        tog('Block busy time from personal events', 'External events hide those slots from booking.', true),
        tog('Show client names in synced events', 'Off syncs appointments as “Busy” for privacy.'),
      ]},
      { title: 'My availability', rows: [
        stat('Working hours', 'Managed in your staff profile.', 'Mon–Fri · 9:00–17:00'),
        btn('Edit working hours', 'Opens the Availability tab of your staff profile.', 'Open my profile'),
      ]},
    ]},
];

// ── top-level areas ────────────────────────────────────────────────────────────
// The four buckets Settings is split into. The rail shows one at a time; the
// avatar menu deep-links My account (user) vs the org areas.
const SETTINGS_AREAS = [
  { id: 'account',       label: 'My Account',    icon: 'user',     scope: 'user', desc: 'Your personal settings' },
  { id: 'organization',  label: 'Organization',  icon: 'home',     scope: 'org',  desc: 'Identity, team, plan & security' },
  { id: 'configuration', label: 'Configuration', icon: 'sliders',  scope: 'org',  desc: 'How the product behaves' },
  { id: 'terminology',   label: 'Terminology',   icon: 'type',     scope: 'org',  desc: 'What things are called' },
];

// Each group belongs to exactly one area. Rail = active area → its groups → their categories.
const SETTINGS_GROUPS = [
  // Organization area
  { id: 'org',          label: 'Organization',    scope: 'org',  area: 'organization' },
  { id: 'people',       label: 'People & access', scope: 'org',  area: 'organization' },
  { id: 'security',     label: 'Security & data', scope: 'org',  area: 'organization' },
  // Configuration area
  { id: 'scheduling',   label: 'Scheduling',      scope: 'org',  area: 'configuration' },
  { id: 'clients',      label: 'Clients',         scope: 'org',  area: 'configuration' },
  { id: 'billing',      label: 'Billing',         scope: 'org',  area: 'configuration' },
  { id: 'comms',        label: 'Communications',  scope: 'org',  area: 'configuration' },
  { id: 'integrations', label: 'Integrations',    scope: 'org',  area: 'configuration' },
  { id: 'fields',       label: 'Fixed fields',    scope: 'org',  area: 'configuration' },
  // Terminology area
  { id: 'terms',        label: 'Terminology',     scope: 'org',  area: 'terminology' },
  // My account area
  { id: 'uaccount',     label: 'Account',         scope: 'user', area: 'account' },
  { id: 'uprefs',       label: 'Preferences',     scope: 'user', area: 'account' },
];
const GROUP_AREA = SETTINGS_GROUPS.reduce((m, g) => { m[g.id] = g.area; return m; }, {});
const settingsAreaOfCat = (cat) => (cat && GROUP_AREA[cat.group]) || 'organization';
const firstCatInArea = (areaId) => (CATS.find((c) => GROUP_AREA[c.group] === areaId) || CATS[0]).id;

const SETTINGS_CATALOG = CATS;
// Route <-> category helpers. General lives at the bare `settings` route.
// Legacy ids from the v1 catalog redirect to their merged category.
const LEGACY_CAT_ALIASES = { taxes: 'invoicing', api: 'integrations', messaging: 'comms', notifications: 'comms', profile: 'general' };
const settingsRouteFromCat = (id) => (id === 'general' ? 'settings' : `settings.${id}`);
const settingsCatFromRoute = (route) => {
  const id = (route === 'settings' || !route) ? 'general' : route.replace(/^settings\./, '');
  return LEGACY_CAT_ALIASES[id] || id;
};

// Sidebar SUBNAV items = the four AREAS, not every category. The full grouped
// category list lives in the Settings page's own rail, so the sidebar flyout stays
// scannable (four entries) instead of mirroring 23 rows. Each item routes to its
// area's first category and carries `area` so nav can mark it active for ANY
// category inside that area. Plus a flat label map for labelOf().
const SETTINGS_NAV_ITEMS = SETTINGS_AREAS.map((a) => ({
  id: settingsRouteFromCat(firstCatInArea(a.id)), icon: a.icon, label: a.label, area: a.id,
}));
const SETTINGS_LABELS = CATS.reduce((m, c) => { m[settingsRouteFromCat(c.id)] = c.label; return m; }, {});

Object.assign(window, {
  SETTINGS_CATALOG, SETTINGS_GROUPS, SETTINGS_AREAS, SETTINGS_NAV_ITEMS, SETTINGS_LABELS,
  SETTINGS_ROLES, roleAtLeast,
  settingsCatFromRoute, settingsRouteFromCat, settingsAreaOfCat, firstCatInArea,
});
