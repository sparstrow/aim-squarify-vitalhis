# Clients

Source: `ui_kits/vitalhis_app/pages/Clients.jsx`, `ClientsKit.jsx`,
`ClientsViews.jsx` · Routes: `clients` (directory/profile), `clients.segments`,
`clients.intake`, `clients.waitlist`.

## Overview

The full client-record system: a searchable directory, a tabbed client
profile (per `CLAUDE.md`'s profile-page convention), saved rule-based
segments, an intake-submission review queue, and a waitlist.

## Screens & states

### All clients (directory)

- Stat row: Total clients, Active, New, With a balance.
- Tabs: All / Active / New / Inactive (counts shown).
- Search box (name/email/phone).
- Table (desktop) or card list (mobile): avatar+name (+ New/Inactive badge),
  contact, practitioner, last visit, next appointment, row actions
  (edit/delete). A dedicated sortable **Client No.** column (MRN, monospace)
  follows the name.
- Header actions: **Waitlist** (secondary), **Add Client** (primary) — the
  latter replaces the directory with the full-page client editor below.

### Client create / edit (`ClientFormPage`, `pages/ClientForm.jsx`)

**Aug 2026 change: this replaces the old right-side `ClientModal` drawer.** A
client chart is a growing record (identity, contact, address, care, pricing,
insurance, emergency contact, tags) and outgrew a 560px drawer column, so
create *and* edit now take over the Clients page in place (same tab — it is a
within-flow step, not a reference view; see New tab vs. same tab below).

Layout (desktop, 3 columns, centred):

- **Sticky action bar** — back arrow, `Clients / New client` breadcrumb, title,
  an amber dot while there are unsaved changes, "Draft saved" hint, and
  Cancel / **Save & add another** (create only) / **Add client · Save changes**.
  Sticky so save is reachable from any section.
- **Section rail** (left, sticky) — Identity, Contact, Address, Care,
  Pricing\*, Insurance, Emergency, Tags & alerts. Scroll-spy highlights the
  section in view; a green tick marks sections that have data; clicking
  scrolls the form container (never `scrollIntoView`), honouring
  `prefers-reduced-motion`.
- **Form column** — one card per section, two-column field grid.
- **Preview rail** (right, sticky) — live chart preview (avatar, name, status
  badge, age/DOB, email, phone, city, practitioner) so typos in name/DOB are
  caught before saving, plus the duplicate warning.

States: empty (create, name field auto-focused), editing (prefilled from the
record), draft-recovery banner, per-field error, possible-duplicate warning,
"saved — form cleared" flash after Save & add another, discard-changes confirm.
Mobile (`useIsMobile`): single column, rails hidden, actions repeat at the
bottom of the form.

\* Pricing section only renders for **manager and above** (`roleStore` +
`roleAtLeast`) — assigning a pricing plan changes what the clinic bills, which
sits above the front-desk role that creates charts.

### Client profile (`CliProfile`)

Identity header (always visible): an icon-only **back** button (`IconBtn`,
`arrow-left`, tooltip/accessible name "Back to all clients") sitting inside the
header card immediately left of the avatar — there is no separate back-button
row above the card (Aug 2026 change: the standalone row cost ~35px of vertical
space for one control). Then avatar, name, status badge, tag badges,
age/gender/client-since line, a fact grid (email, phone, address,
practitioner, home location, referral source), action buttons (Waitlist,
Edit, Delete), and any medical **alerts** as red banners.

Tabs (`SectionTabs`, per the profile-page convention in `CLAUDE.md`):

- **Overview** — 4 stat cards (next appointment, total visits, outstanding
  balance, last visit) + two side-by-side cards: **Insurance** (provider,
  policy number, expiry — or "Self-pay" empty state) and **Emergency
  contact** (name, relation, phone — or empty state).
- **Appointments** — full visit history list (date, service, staff, status
  badge: completed/no-show/cancelled/upcoming).
- **Notes** — clinical notes feed (author, date, delete), plus an add-note
  textarea. New notes are stamped with a hardcoded author ("Dr. Marcus
  Rivera") and date ("2 Jul 2026") — not the real current user/date.
- **Forms** — intake submissions tied to this client (form name, submitted
  date, pending/reviewed badge); clicking opens the `IntakeDrawer`.

### Segments (`CliSegmentsView`)

Card grid of saved rule-based groups (name, description, member count,
avatar stack of first 5 matches). Clicking a card opens a drawer listing
every matching client (click one to jump to their profile). Add/Edit via
`SegmentModal`; Delete via confirm dialog.

**Rules are evaluated live against current client data** (`SEGMENT_RULES` in
`ClientsKit.jsx`) — a segment is not a stored list, it's a filter:

| Rule id | Matches |
| --- | --- |
| `new` | `status === 'new'` |
| `active` | `status === 'active'` |
| `inactive` | `status === 'inactive'` |
| `balance` | `balance > 0` |
| `physio` | tagged "Physiotherapy" |
| `noupcoming` | no `next` appointment and not inactive |

### Intake forms (`CliIntakeView`)

Tabs: Pending / Reviewed / All. Table: client, a dedicated **Submission No.**
column (`SUB-…`, monospace), form name, submitted date,
status, row actions (Review / Mark reviewed). Opens `IntakeDrawer` showing
every Q&A pair from the submission, with a "Mark as reviewed" / "Reopen
review" footer action.

### Waitlist (`CliWaitlistView`)

Table: client, a dedicated **Waitlist No.** column (`WL-…`, monospace),
service, preferred practitioner ("Any practitioner" if unset),
preferred times (free text), priority badge (High/Medium/Low), added date,
status (Waiting/Scheduled), row actions (Schedule → marks `scheduled`;
Remove). "Add to Waitlist" opens `WaitlistModal` (can be pre-targeted to a
specific client from their profile).

## Data model (`ClientsKit.jsx` + `data.jsx` seed: `CLIENT_RECORDS` etc.)

**Client** (`CLIENT_RECORDS`):
```
{
  id, name, email, phone, dob, gender,
  street, city, region, postal, country,
  status: 'active' | 'new' | 'inactive',
  tags: string[] (Physiotherapy, Insurance, Self-pay, Pediatric, Senior, Chronic care, Post-op),
  joined, referral, practitioner, location,
  insurance: { provider, policy, expires },
  emergency: { name, relation, phone },
  alerts: string[] (free-text banners, e.g. allergy / consent-required flags),
  balance (number), last, next (display strings),
  history: [{ date, service, staff, status: completed|no-show|cancelled|upcoming }],
  notes: [{ id, author, date, text }],
}
```

**Waitlist entry** (`CLIENT_WAITLIST`):
```
{ id, clientId, serviceId, staffId, priority: high|medium|low, window, added (ISO date), status: waiting|scheduled, note }
```

**Intake submission** (`CLIENT_INTAKE`):
```
{ id, clientId, form (name string), submitted (display date), status: pending|reviewed, answers: [{ q, a }] }
```

> This is a **separate submissions model** from the Forms feature's own
> `SAMPLE_FORMS`/submission list (see `forms/README.md`) — the two aren't
> unified in the prototype. A real backend should likely have one
> submissions table, linked by client and by form.

**Segment** (`CLIENT_SEGMENTS`): `{ id, name, icon, rule (→ SEGMENT_RULES key), desc }`.

**Pricing plan** is *not* a field stored on the client record. It's read/written
as membership in a Rate Group's `clients: [id, ...]` array (`RATE_GROUPS` /
`ratesStore`, see `rates/README.md`) — that array is the single source of
truth `resolveRate`/`clientGroup` (the pricing engine) reads. The card's %
adjustments now apply **on top of the resolved location price** (branch ▸ tier
▸ base — see `rates/README.md`), not instead of it. `ClientFormPage`
surfaces this as a "Pricing plan" select (Standard rate + each active rate
group); `rateGroupId` only exists in the form's local state, prefilled via
`clientGroup(client.id)` when editing.

## Interactions & business rules

- **Date of birth field (Aug 2026)** — uses the DS `DatePicker` with
  `maxDate` = today, so future dates are unreachable in the UI (the existing
  "DOB not in the future" validation stays as the backstop). The picker's
  caption is now a month button + year button: clicking the year opens a
  scrollable list of every allowed year (today −120y → `maxDate`), so a 1980 or
  2000 birth year is two clicks instead of ~550 month steps. No PHI or RBAC
  change — same field, same audit path.

- Deleting a client also cascades: removes their waitlist entries and intake
  submissions. It does **not** currently remove them from a rate group's
  `clients` list — a stale membership would linger; the delete flow should be
  extended to call the same rate-group cleanup `ClientFormPage` uses.
- `cliAge(dob)` computes age from `dob` against a fixed "today" constant
  (`TODAY_ISO`, imported from `StaffKit.jsx` — another spot where "now" is
  duplicated across files; see `dashboard/README.md`).
- Client create/edit is a full page (`ClientFormPage`) grouped into Identity /
  Contact / Address / Care / Pricing / Insurance / Emergency contact /
  Tags & alerts sections.
- Saving a client whose pricing-plan selection changed also writes to the
  Rates store (`ratesStore.save`) — moves the client id out of any prior
  group's `clients` array and into the newly-selected one (or leaves them on
  none, for "Standard rate") — and logs a separate `Rates` audit entry
  (`resourceType:'Rates'`) alongside the normal `Clients` entry `upsert()`
  already logs, since it's a change to a different resource (the rate group),
  not the client record itself.

## Persistence

`localStorage` key **`vitalhis_client_draft_v1`** — the in-progress *create*
draft (create mode only, debounced ~700ms, cleared on save, on discard, and
when the recovery banner is dismissed). **PHI caveat:** the prototype mirrors
the existing client store; production must keep drafts server-side, encrypted,
scoped to the authoring user, and purge them on sign-out/session end.

`localStorage` key **`vitalhis_clients_v1`** — stores `{ clients, waitlist,
intake, segments }` as one JSON blob, seeded from `data.jsx` on first load.

## Backend / build notes

- Needs a real Clients API (CRUD + cascade rules above enforced server-side).
- Clinical notes need real authorship (current signed-in user) and real
  timestamps — currently hardcoded.
- Intake submissions here and Forms' submissions (see `forms/README.md`)
  should be reconciled into a single model if patient-facing forms are meant
  to populate this tab.
- Segments are computed client-side on every render; fine for a prototype,
  but at scale this should be a saved-search/query executed server-side.
- **Client form (`ClientFormPage`)** — validation is client-side only
  (name required; email/phone format; DOB not in the future; a policy number
  without a provider). The backend must re-validate all of it, and enforce the
  manager-and-above gate on `rateGroupId` rather than trusting the hidden
  section. Duplicate detection is a normalised name (+DOB when both records
  have one) scan over the loaded client list — at scale this must become a
  server-side fuzzy-match endpoint (name + DOB + phone/email), ideally
  returning a match score. Create/edit is audit-logged through the existing
  `upsert` → `logAudit` path; a real implementation should also log the *field
  diff* on edit, as the profile-level edits already do. Navigation: the form
  opens and closes **in the same tab**; "Open existing record" from the
  duplicate warning also navigates in place (it replaces the half-typed chart
  rather than sitting beside it). Keyboard: ⌘/Ctrl+S saves, Esc leaves
  (guarded when dirty); both are registered in `window.SHORTCUTS` under the
  "Client form" scope and are suppressed while any `[role="dialog"]` is open.
- "Waitlist → Schedule" only flips status to `scheduled` — it doesn't open
  the Appointment drawer or actually create a booking. Wire it to
  `appointments/README.md`'s creation flow.
- Pricing-plan assignment (client ↔ rate group) needs to be transactional
  server-side (one write moving a client between groups), not two independent
  saves like the prototype's client-side approximation. Assigning a plan is a
  billing/PHI-adjacent change (affects what a client is charged) and should be
  scoped to roles permitted to manage billing, and captured in the audit trail
  exactly like other pricing changes — see `rates/README.md`.

## Record numbering (Jul 2026 — docs/record-numbering)

- New field `displayNo` on every client record: `MRN-<opaque>` (e.g.
  `MRN-K4TQ2ZX`) — **opaque/non-sequential** because the MRN is also the API
  path key for patient records (sequential MRNs are enumerable → HIPAA risk).
  `mrnSeq` is a separate internal running number for display sort only.
  Internal `id` (`cl-1`) stays the immutable FK — never shown.
- Surfaced: dedicated sortable **Client No.** column in the directory table
  (`clientNo` sort key sorts by `mrnSeq`, monospace, em-dash if absent) +
  profile identity-header chip; included
  in the Clients search matcher and the global ⌘K record search (which also
  deep-links into the profile via `window.__recordJump`).
- **HIPAA**: the MRN is PHI. Opening a client from global search is logged via
  `window.logAudit`. Backend: MRN lookups auth-gated, role/branch-scoped
  (minimum necessary), every view/search-by-MRN an audit event; MRN assigned
  on create, immutable, never reused; unique index.


## Client status now comes from Fixed field values (2026-07-24)

`CLIENT_STATUS` (ClientsKit) is built from the **Client status** fixed field
(`pages/FixedFields.jsx`, edited at Settings → Fixed field values) and rebuilt in
place on `vh-fixed-fields-change`:

- **Directory tabs** are generated from the active statuses (All + one tab per
  status, each with its count) instead of the hardcoded Active/New/Inactive trio.
- **Badges** (directory row, mobile row, profile header) resolve through
  `fixedMeta('client_status', id)`, so a custom status renders with its configured
  label + colour and a removed one degrades to a neutral pill rather than vanishing.
- **Add/Edit client → Status** offers only *active* values; it stays a `Segmented`
  control for ≤3 values and switches to a `Select` above that (scale guard).
- Segment rules and the StatCards still reference the built-in ids
  (`active`/`new`/`inactive`), which are locked defaults and can't be removed.

No PHI implication (the picklist is org config, not patient data); status changes on
a client record continue to be audit-logged by the existing client-edit path.
Backend: the status list must come from the org-scoped fixed-field API, and
referential integrity for in-use values must be enforced server-side.


## Schedule tab — client availability (Aug 2026)

The client profile gained a **Schedule** tab between Appointments and Notes,
rendered by `ClientScheduleTab` (`pages/ClientAvailability.jsx`). It holds the
client's weekly availability windows, location/service/provider-scoped rules,
away periods and booking preferences, and the appointment drawer checks bookings
against it.

- New client-record field: `availability` (shape and rules in
  [`../client-availability/README.md`](../client-availability/README.md)).
  Persisted inside the same `vitalhis_clients_v2` blob; `ClientsScreen.saveAvailability`
  writes it and audit-logs the change with a diff.
- The tab is hidden unless **Settings → Scheduling → Client availability** is
  enabled; the tab shows a warn dot when a client-submitted change is awaiting approval.
- Opening the tab writes a `viewed` audit entry (PHI access), and edit rights follow
  the `editMinRole` setting rather than plain chart access.
