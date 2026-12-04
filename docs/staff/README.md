# Staff

Source: `ui_kits/vitalhis_app/pages/Staff.jsx`, `StaffKit.jsx` · Routes:
`staff` (directory/profile), `staff.roles`, `staff.schedules`, `staff.timeoff`.

## Overview

Staff directory + HR-ish record: roster, per-person profile (schedule,
services, location access, time off, security/access), role-based
permissions, a practice-wide weekly schedule grid, and time-off requests.

## Screens & states

### Directory (`DirectoryView`)

Stat row: Team members, Available today, Appointments today, Pending time
off. Tabs: All / Practitioners / Support. Search box. Layout toggle:
Cards ↔ List. Each staff card/row: avatar, name, title, location + employment
type, today's appointment count, role badge(s) — one per assigned role, status badge
(Available/On break/Off today), a "Custom access" badge if their location
access isn't "all locations" — shown only while the org's staff-level
location access setting is enabled (see `settings/README.md`). Row actions:
edit/delete.

### Profile (`ProfileView`)

Identity header: an icon-only **back** button (`IconBtn`, `arrow-left`, tooltip
"Back to all staff") inside the header card immediately left of the avatar — no
separate back-button row above the card (Aug 2026 change, matched with the
client profile). Then avatar, name, status badge, role badge(s) (a staff member can
hold more than one role at once), title · employment,
fact grid (email, phone, assigned location(s) with primary flagged, start
date), Edit/Delete actions. Location is also editable on the Schedule tab —
the header fact stays read-only and just reflects whatever's assigned there.

Tabs (`SectionTabs`):

- **Overview** — stat cards (appointments today, this week, services
  provided, scheduled hours/week) + "This week" appointment list.
- **Schedule** — an "Edit locations" toggle above the location cards opens an
  inline editor in place (no side panel): a chip per practice location toggles
  this person's assignment directly, and — once assigned to 2+ locations — a
  segmented control sets which one is primary. Below that, one card per
  assigned location, each an independent `ScheduleTimeline` (one 06:00–21:00
  track per weekday) with its own weekly total. A single-location member sees
  one plain "Weekly availability" card; a multi-location member sees a card
  per location (labelled with the location name, primary flagged) plus a
  combined total. Click a track (on or off) to open the `ShiftModal` and
  set/clear that location's working hours for that day.
- **Services** — chip list of services this person provides (from the
  Services catalog — see `services/README.md`). An "Edit" toggle in the card
  header switches the same card into an inline multi-select: every catalog
  service renders as a toggleable chip, click to add/remove, "Done" switches
  back to the compact read view. No side panel.
- **Time off** — this person's requests (type, date range, days, status
  badge), "Request" button opens `TimeoffModal`.
- **Documents** — Documents & Forms, see **Documents & Forms tab** below.
- **Access** — see **Access & security** below. When the organization's
  "Staff-level location access" setting is enabled (`settings/README.md`),
  this tab also surfaces the **Location access** card described there — the
  same tri-state Branch → Floor → Room grant tree previously shown on its own
  tab. When that org setting is disabled, the card is hidden entirely (every
  staff member has all-location access and there's nothing to scope).

### Roles & access (`RolesView`)

Card grid of roles (icon, name, member count + "N full-access" summary,
description, member avatar stack). Add/Edit via `StaffRoleModal`
(name/icon/description + a permission row per resource with a segmented
None/View/Edit/Manage control). Below the cards: a full **permission matrix**
table (roles × resources) for at-a-glance comparison.

**Role icon.** Each role stores an `icon` (feather icon name, e.g. `phone` for
Front Desk, `credit-card` for Billing) shown in its card badge and the
permission matrix header. In the create/edit drawer, a 14-icon curated
palette (`ROLE_ICONS` in `StaffKit.jsx`) sits under the role name field: while
creating a new role, typing a name auto-suggests an icon via keyword matching
(`suggestRoleIcon`/`ROLE_ICON_KEYWORDS` — e.g. "front desk"/"reception" →
phone, "billing" → credit-card, "practitioner"/"clinician"/"nurse" →
activity). Clicking any palette icon overrides the suggestion and pins it
("custom") — further name edits no longer change it. Editing an existing role
always starts pinned to its current icon so retyping the name never silently
swaps the icon.

Resources (`PERM_RESOURCES`): Calendar & scheduling, Clients & records,
Invoices & payments, Service catalog, Staff management, Practice settings.
Levels (`PERM_LEVELS`): None / View / Edit / Manage.

### Schedules (`SchedulesView`)

Practice-wide grid: one row per **staff × assigned location** (a staff member
working two locations gets two rows, one per branch, each with its own
independent week) × 7 day columns, each cell either "Off" or
"`start`–`end`"; click any cell to edit that person/location/day's shift via
`ShiftModal`. Header shows total scheduled hours across the team (summed
across every assigned location).

### Documents & Forms tab (`StaffDocumentsTab`, `pages/StaffDocuments.jsx`)

Two lanes over **one file store**: files can enter the system by a direct
upload OR as a file/image answer on a submitted form (the shared client/staff
form builder), but they are stored, verified and expiry-tracked once. A
completeness meter drives the tab's warn dot.

- **Completeness meter** (`CompletenessBar`, `staffDocProgress`): "N of M
  required items complete" (required documents that are Verified & not expired
  + required forms that are completed), a progress bar, and pills for expired /
  pending-review counts. Also feeds the tab's badge count (documents on file)
  and warn dot (`N expired documents` › `Onboarding incomplete`).
- **Sub-tabs**: **Documents** ↔ **Forms & policies** (`DocSubTab`).
- **Documents lane** (`DocumentsLane`): a "Missing required" group (dashed
  rows with an Upload CTA for each required type not yet on file), then rows
  grouped by category (Identity & right to work / Professional credentials /
  Safety & compliance / Employment & payroll). Each row: type icon + label,
  status badge (Verified / Pending review / Rejected), a **source badge**
  (`DIRECT` vs `VIA FORM` — the latter is clickable, jumps to the source
  form), filename · size · uploaded date, an `ExpiryChip` (Valid to / Expires
  <60d amber / Expired red), issuing authority + reference, and a rejection
  reason banner when rejected. Row actions: Verify / Reject (while pending),
  View, Replace, Delete. Upload/Replace opens `DocUploadModal` (type, faux
  file drop, issue+expiry dates for expiring types, authority, reference);
  Reject opens `DocRejectModal` (reason, required).
- **Forms & policies lane** (`FormsLane`): Outstanding vs Completed groups.
  Each `FormTaskRow`: form/policy name, kind badge (Form / Policy / E-sign),
  REQUIRED flag, status (Awaiting staff / Not started / Completed·verb),
  assigned/due dates (overdue in red), and — for completed forms — chips for
  each **file answer** that deep-link into the Documents lane. Actions:
  Complete/Acknowledge/Sign (opens `FormCompleteModal`), reminder, remove;
  completed items show View (`FormViewModal`). Assign opens `AssignFormModal`
  (pick from `STAFF_FORM_LIBRARY`, set due date).
- **Form → document spawning**: completing a form with mapped file answers
  creates `documents[]` rows with `source:'form'` + `formTaskId` back-link
  (status `pending`), replacing any prior form-sourced docs for that task. A
  form file field maps to a document type via the answer's `typeId` — the
  hook a real form builder needs so a captured license lands as *Professional
  License* (expiry-tracked) rather than a generic attachment.

### Time off (`TimeoffView`)

Stat row: Pending requests, On leave today, Upcoming approved, Days approved
(current year). Tabs: All / Pending / Approved / Declined. Table: team
member, type badge (Vacation/Sick leave/Personal/Conference), date range,
days, status, row actions (Approve/Decline while pending; Delete always).

### Access & security tab (`ProfileAccessView`)

Per-staff account security, layered on top of their role's default
permissions:

- Warning banners if access is suspended, or if MFA isn't enabled.
- **Account security** card: two-factor toggle (Enable/Disable), password
  ("Last changed …", "Force reset" button), account access (Suspend/Restore).
- **Access role** card: a searchable multi-select combobox (`RoleCombo`,
  `pages/LocationKit.jsx`) over every defined role — a staff member can hold
  more than one at once (e.g. Administrator + Billing). Selected roles render
  as removable pills; typing filters the dropdown list. Replaces an earlier
  wall-of-toggle-chips layout, which didn't scale once a practice defines many
  roles. Picking/removing a role immediately saves and logs an audit entry.
  The same combobox lives on the Edit-staff drawer's "Access role" field.
- **Permissions** card: per-resource effective level = combined role default
  (highest level across every role the member holds) unless overridden; each
  row shows a segmented control to set an override and a "CUSTOM" vs "ROLE
  DEFAULT" tag; a reset-to-default icon button appears when overridden.
- **Active sessions** card: device/browser/location/IP/last-active per
  session; revoke one or "Revoke all".
- **Access log** card: append-only audit trail (icon, action, detail,
  timestamp) — every security action taken on this profile logs an entry
  here (see Business rules below).

## Data model (`StaffKit.jsx` + `data.jsx` seed)

**Staff member** (`STAFF_MEMBERS`):
```
{
  id, name, title, roleIds: string[],   // one or more access roles — permissions combine
  email, phone,
  status: 'available' | 'on-break' | 'off',
  employment: 'Full-time' | 'Part-time' | 'Contract',
  location, hired, services: serviceId[],
  locations: string[],           // every branch this person is assigned to work at;
                                  // locations[]/location[0] convention — `location` is
                                  // always a member and is the "primary" shown in the
                                  // header/directory
  availByLocation: { [locationName]: [{on, start, end} × 7] },  // Mon → Sun, one
                                  // independent weekly schedule per assigned location
  access: {
    mfaEnabled, suspended, passwordChanged,
    sessions: [{ id, device, icon, detail, location, ip, lastActive }],
    auditLog: [{ id, ts, icon, action, detail }],
    overrides: { [resourceId]: level },
  },
  locationAccess: { mode: 'all' | 'custom', branches: id[], floors: id[], rooms: id[] },
  documents: Document[],   // system of record for uploaded files (see below)
  formTasks: FormTask[],   // forms & policies pushed to this person
}
```

**Document** (`documents[]`, seed `STAFF_DOC_SEED`; catalog `STAFF_DOC_TYPES`,
categories `STAFF_DOC_CATS`):
```
{
  id, typeId,                         // typeId ∈ STAFF_DOC_TYPES (gov-id, license,
                                      //   bls, police, contract, bank, …)
  source: 'direct' | 'form',          // how the file entered the system
  formTaskId, fieldLabel,             // back-link when source === 'form'
  file, size, uploaded,               // the file itself + upload date
  status: 'pending' | 'verified' | 'rejected',
  rejectReason,                       // set when rejected
  issue, expiry (ISO),                // expiry drives the expiry engine
  authority, ref,                     // issuing body + reference/ID number
}
```
A doc type carries `req` (part of the onboarding checklist), `expires` (joins
the expiry engine) and `clinicalOnly` (only required for `rl-pract` holders).
`docExpiryState(iso)` → `expired` / `expiring` (≤60d) / `valid`;
`docSatisfied(d)` = verified AND not expired (what the completeness meter
counts). `docRequiredFor(member)` filters the required set by clinical role.

**FormTask** (`formTasks[]`, seed `STAFF_FORMTASK_SEED`; library
`STAFF_FORM_LIBRARY`):
```
{
  id, formId, name,
  kind: 'form' | 'policy' | 'esign',  // FORM_KIND drives verb + icon
  req,                                // counts toward completeness
  status: 'not_started' | 'pending' | 'completed',
  assigned, due (ISO), completedOn (ISO),
  version,                            // policy version acknowledged
  attachments: typeId[],              // file answers → spawned documents
}
```
`access`/`locationAccess`/`locations`/`availByLocation` are all backfilled with
sane defaults (`withAccessDefaults`) if missing, so older saved records and
brand-new members always render consistently — this also migrates the legacy
single flat `avail` array into `availByLocation` keyed by the primary
`location`, and reconciles `availByLocation`'s keys against `locations`
whenever a location is added or removed (new location → blank week, i.e. every
day off; removed location → its schedule is dropped, not kept around unused).

**Role** (`STAFF_ROLES`): `{ id, name, icon, desc, perms: { [resourceId]: level } }`.

**Time-off request** (`STAFF_TIMEOFF`): `{ id, staffId, type: vacation|sick|personal|conference, from, to (ISO dates), days, status: pending|approved|declined, note }`.

## Interactions & business rules

- **Assigning locations**: done inline on the profile's Schedule tab ("Edit
  locations") — chip-toggle any practice location on/off for this person, plus
  a segmented "Primary location" control once 2+ are assigned. Unassigning a
  location removes it from `locations`, reassigns primary to the first
  remaining location if it was the primary, and leaves that location's
  `availByLocation` entry alone (so re-adding it later restores the old
  schedule); assigning a new one seeds a blank week. Can't unassign the only
  remaining location. The Edit-staff drawer's "Primary location" + "Also works
  at" fields do the same thing and stay in sync — this is one data change
  exposed two ways, not two separate mechanisms.
- **Effective permission** for a resource = `overrides[resourceId] ??
  combinedRoleDefaults(memberRoles)[resourceId] ?? 'none'`, where
  `combinedRoleDefaults` takes the highest permission level across all of a
  member's assigned roles for that resource.
- Every security-relevant action (MFA toggle, suspend/restore, force reset,
  permission override/reset, session revoke) **appends an audit-log entry** —
  this pattern (log every access change) should be preserved 1:1 in a real
  backend for compliance.
- **Location access** uses a tri-state grant model shared with Locations —
  granting/revoking at one level (branch/floor/room) "splits" a parent grant
  down to unaffected siblings rather than silently losing access (see
  `locations/README.md` for the toggle algorithm).
- A staff member can hold **more than one access role at once** (e.g.
  Administrator + Billing) — assigned via a multi-select chip list on both the
  Edit-staff drawer and the profile's Access tab. Effective role-default
  permission for a resource = the most permissive level across every role
  they hold (`combinedRoleDefaults`); a per-user override still wins over that
  combined default (see Effective permission below).
- Deleting a role un-assigns it from members (removes it from their
  `roleIds`, leaving any other roles they hold intact) rather than blocking
  the delete.
- Deleting a staff member cascades: removes their time-off requests too.
- **Documents & Forms** — one **file store** underlies both lanes: a document
  is created by a direct upload or spawned by a form file-answer, but verified
  and expiry-tracked once. Completing a form re-spawns its form-sourced docs
  (drops prior ones for that `formTaskId`, adds fresh `pending` rows). A
  document counts toward onboarding completeness only when **verified AND not
  expired**; clinical-only required types (license, indemnity) apply only to
  `rl-pract` holders. Verify/Reject/Replace and form Complete/Acknowledge/Sign
  all mutate the member's `documents`/`formTasks` via a single `onDocChange`
  patch persisted through `stfStore`.
- `apptsFor(member)` matches appointments to staff by **last-name match**
  against the `staff` free-text field on `APPOINTMENTS` — a fragile join that
  a real backend should replace with a real foreign key.

## Persistence

`localStorage` key **`vitalhis_staff_v2`** — `{ staff, roles, timeoff }`,
seeded from `data.jsx` + `ACCESS_SEED` demo security data. Each staff record's
`documents`/`formTasks` are backfilled by `withAccessDefaults` from
`STAFF_DOC_SEED` / `STAFF_FORMTASK_SEED` when missing.

## Backend / build notes

- Real MFA/session data needs to come from an actual identity provider, not
  demo fixtures (`ACCESS_SEED`).
- The permission model (role defaults + per-user overrides + audit log) is
  fully specified in the UI and is a good basis for a real RBAC + audit
  service.
- **Central audit log integration.** Staff access/security changes
  (`patchAccess`) and role updates (`setRoles`) now also write to the app-wide
  audit log via `window.logAudit(...)` (resourceType `Staff`), on top of the
  per-profile `access.auditLog`. See [`audit-log/`](../audit-log/README.md).
- **Documents & Forms**: a real build needs actual file storage/virus-scan,
  an admin review queue across all staff (not just per-profile), an expiry
  notification job (email staff when a tracked doc nears/passes expiry), and
  the form builder's file fields must carry a "maps to document type" setting
  so form-captured files become categorised, expiry-tracked compliance items
  rather than generic attachments. Role-based **required-document sets** (a
  Nurse vs an Admin vs a Contractor need different checklists) should replace
  the single generic required set + `clinicalOnly` flag used here.
- Time-off approval should probably notify the requester and block/flag
  conflicting Calendar bookings, neither of which happens today.
- The staff↔appointment join by last-name (see above) must become a real
  `staffId` foreign key.

## Record numbering (Jul 2026 — docs/record-numbering)

- `displayNo` = `STF-000001`… (global, no branch segment) on every staff
  member. Surfaced on the directory card meta row, a dedicated sortable **Staff
  No.** column in the list-layout table (`staffNo` sort key, monospace), and the
  profile header chip; included in the Staff search matcher and global ⌘K search
  (deep-links to the profile). Time-off requests carry `TO-000001`… surfaced as a
  dedicated **Request No.** column in the time-off table (and reachable via ⌘K).
  Internal `st-*` ids unchanged (FK).
