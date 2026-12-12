# Settings

Source: `ui_kits/vitalhis_app/pages/Settings.jsx` +
`ui_kits/vitalhis_app/pages/SettingsCatalog.jsx` (settings IA data). Routes:
`settings` (General — built), `settings.terminology` (Labels & terms — built),
`settings.team` (Team — built), and `settings.<catId>` for every other category
(**placeholder scaffolds**).

## v3 IA update — four top-level areas (2026-07-24)

The settings rail is now split into **four explicit top-level areas**, shown as
a vertical switch at the top of the rail (icon + label + one-line desc). This
replaced the old two-way *Organization / My account* scope toggle, which buried
Configuration and Terminology and produced too many nested sidebars. Areas
(`SETTINGS_AREAS` in `SettingsCatalog.jsx`; each group carries an `area`):

- **My Account** (`account`) — the user-scope categories (Profile, Password &
  security, My notifications, Preferences, Calendar sync).
- **Organization** (`organization`) — identity & governance: General, Locations,
  Subscription, Team, Roles & permissions, Security, Audit log, Data & privacy.
- **Configuration** (`configuration`) — product behaviour: Calendar,
  Appointments, Online booking, Availability, Client settings, Client portal,
  Intake, Forms, Invoicing, Payments, Discounts, Notifications, Integrations,
  and **Fixed field values** (group `fields`).
- **Terminology** (`terminology`) — what the practice calls things:
  **Labels & terms** only (`settings.terminology`, the client/provider/service +
  billing renames, **moved out of General**). Single-group areas render without a
  group heading, since it would just repeat the area name.

**2026-07-24 (later same day): Fixed field values re-homed to Configuration.**
The picklist editor (`settings.configuration`) was sitting in the Terminology
area, but its value lists are product *behaviour* (appointment status lifecycle,
appointment type, client status — workflow logic keys off them), not naming. It
now lives in the Configuration area under its own `fields` group; Terminology
holds Labels & terms alone.

What moved:
- **Terminology out of General.** The entity/billing rename block is now its
  own `TerminologyView` (route `settings.terminology`); General keeps identity,
  contact, address and locale only, with a pointer link to Terminology.
- **Fixed-field editor re-homed** from the Organization group → Terminology → now
  the **Configuration** area, group `fields` (route unchanged:
  `settings.configuration`, label “Fixed field values”). Its own nested master
  rail was replaced by a **horizontal field-tab strip** so the screen is a single
  column — removing the third sidebar that prompted this change.
- The rail derives the active area from the current category
  (`settingsAreaOfCat`); switching area jumps to that area's first category
  (`firstCatInArea`). `scope` is retained on categories for `SETTINGS_NAV_ITEMS`
  and the avatar-menu deep-links.
- **Area switching lives in the sidebar only (desktop).** The four area rows were
  removed from the page rail (2026-07-24) because the sidebar's Settings flyout
  already lists them — two identical switches side by side. The page rail now
  shows an eyebrow (“Settings”) + the active area's name, then search and that
  area's grouped categories. The mobile rail keeps its area chip row (no sidebar
  flyout at that width).

## v2 IA update — scopes, roles, merges (2026-07-18)

The settings IA was restructured for the product's full range (single
location/single user → multi-location/multi-user). Category tables further
down predate this; `SETTINGS_CATALOG` is the source of truth. What changed:

- **Two scopes.** Every category has `scope: 'org' | 'user'`. `org` =
  **Organization settings** (shared config, sidebar-footer entry); `user` =
  **My account** (per-user), opened from the header avatar menu
  (`Navigation.jsx` `UserMenu` → routes `settings.my-*`). The rail has a
  Organization / My account scope switcher; the active scope derives from the
  current category.
- **Roles.** `SETTINGS_ROLES` (owner > admin > manager > staff) +
  `roleAtLeast()`. Each category (and optionally a section, e.g. danger zone
  → owner) carries `minRole`. Locked categories stay visible with a lock
  badge; their panel renders a "Requires <role> — Request access" screen.
  The rail's "Preview as role" select is a prototype-only control persisted
  at `vitalhis_view_role_v1` (real app: role comes from the session).
- **Rail search** — filters categories across both scopes by label, blurb,
  section titles and row labels.
- **Merged categories:** Taxes → *Invoicing & taxes*; API & webhooks →
  *Integrations & API*; Notifications + Email & SMS → *Notifications &
  messaging* (`comms`). Legacy route ids redirect via `LEGACY_CAT_ALIASES`.
- **New: Locations** (`settings.locations`, org/admin) — multi-location
  *policies*: default location, per-location overrides (hours/services/
  booking rules), location-scoped online booking, cross-location booking &
  staff, record sharing, report scope, consolidated invoice numbering.
  Location records themselves (addresses, floors, rooms) stay in the
  Locations area. Single-location practices see these marked as inert.
- **New: 5 user-scope categories** — Profile (`my-profile`), Password &
  security (`my-security`), My notifications (`my-notifications`),
  Preferences (`my-prefs` — theme, density, language/timezone overrides,
  start page), Calendar sync (`my-calendar` — personal Google/Outlook,
  sync privacy, working-hours pointer to the staff profile).
- **Moved/dedup'd:** per-user language & timezone → My account → Preferences
  (practice keeps org defaults); calendar "first day of week" removed
  (lives in Practice profile locale); personal 2FA → My account (Security
  keeps only org *policy*, e.g. enforce-2FA); danger zone gains Transfer
  ownership and is owner-only.
- **Sidebar:** `SETTINGS_NAV_ITEMS` (flyout / sidebar sub-list) lists the **four
  areas only** — My Account, Organization, Configuration, Terminology — not the
  23 categories. Mirroring every category made the sidebar a duplicate of the
  page's own rail and forced a scrolling 20+ row flyout. Each item routes to its
  area's first category (`firstCatInArea`) and carries `area`, so
  `Navigation.jsx`'s `subItemActive()` highlights it for *any* category inside
  that area. `labelOf()` ignores area rows when resolving a route label so
  breadcrumbs still read the category name (e.g. “General”, not “Organization”).
  `SETTINGS_LABELS` covers both scopes for breadcrumbs.

Backend implications: settings API needs `scope` + `minRole` metadata per
key, per-user settings storage keyed by user id, per-location override
storage keyed by location id (inherit-unless-overridden semantics), and a
role check on every org-scope write.

## Overview

Organization-wide settings, presented as a **two-pane screen**: a
grouped **category rail** on the left (8 groups) and the selected category's
panel on the right. The active category is derived from the app route, so
sidebar deep-links (`settings.billing`, `settings.calendar`, …) land correctly;
rail clicks push the route back up via `onNavigate` to keep the breadcrumb,
sidebar highlight and persistence in sync. Below 720px the rail collapses to a
horizontal chip scroller (width measured with a `ResizeObserver`, so it works
inside the simulated phone frame too).

Two categories are **built**:

- **General** (`settings`) — **Terminology**: relabel what the app calls
  *clients / providers / services*. Display-layer only.
- **Team** (`settings.team`) — the one org-level toggle the Staff feature
  needs: whether staff-level location access is available at all.

Every other category is a **placeholder scaffold** — a real, credible settings
layout (section cards + read-only stub controls) rendered data-first from
`SettingsCatalog.jsx`, topped by a “Placeholder — not yet functional” banner.
Controls are non-interactive (`pointer-events:none`); they exist to show
stakeholders exactly what each feature group will get before the backend is
wired. **This is the to-do list for the settings backend build.**

## Settings catalog (placeholder scaffolds — to build)

All categories, their route id, and the settings each will expose. Source of
truth is the `SETTINGS_CATALOG` array in `SettingsCatalog.jsx`; keep this table
and that array in sync.

### Account
- **General** (`settings`) — built (terminology).
- **Organization profile** (`settings.profile`) — identity (name, legal name, logo,
  organization type), contact, address, locale & formats (time zone, currency,
  date/time format, first day of week, language).
- **Team** (`settings.team`) — built.
- **Roles & permissions** (`settings.roles`) — system + custom roles, permission
  defaults (client visibility, invoice edit, hide financials, refund approval).
- **Subscription & plan** (`settings.subscription`) — VitalHIS plan, seats,
  billing cycle, payment method, usage, billing history.

### Scheduling
- **Calendar** (`settings.calendar`) — default view, first day, time increment,
  day start/end, slot height, weekends, color coding, drag/snap behavior.
- **Appointments** (`settings.appointments`) — default duration, buffers,
  booking rules (double-booking, max/day, lead time, window), cancellation &
  no-show fees, status lifecycle.
- **Online booking** (`settings.booking`) — enable, booking page URL, who can
  book, deposit/approval rules, client experience toggles.
- **Availability** (`settings.availability`) — default working hours, breaks,
  min shift, public holidays, time-off approval.

### Clients
- **Client settings** (`settings.clients`) — required/custom fields, duplicate
  detection & merge, auto-archive, tags, default contact method, marketing
  opt-in.
- **Client portal** (`settings.portal`) — enable, self-scheduling/reschedule/
  cancel, visible content, sign-in.
- **Intake & consent** (`settings.intake`) — default intake forms, send-on-
  booking, consent capture & re-consent interval.

### Forms
- **Forms & documents** (`settings.forms`) — default status, auto-send,
  reminders, e-signature, PDF branding & retention.

### Billing
- **Invoicing** (`settings.invoicing`) — numbering, terms, notes/footer,
  automation, branding.
- **Payments** (`settings.payments`) — processor, accepted methods, deposits,
  surcharges, refunds.
- **Taxes** (`settings.taxes`) — tax rates, tax-inclusive pricing, registration
  number, what tax applies to.
- **Discounts & packages** (`settings.discounts`) — stacking, max discount,
  coupon expiry/limits, package validity.

### Communications
- **Notifications** (`settings.notifications`) — reminders, confirmations, staff
  alerts, templates.
- **Email & SMS** (`settings.messaging`) — sender identity, SMS provisioning,
  quiet hours, opt-out.

### Integrations
- **Integrations** (`settings.integrations`) — calendar sync, telehealth,
  payments & accounting, Zapier.
- **API & webhooks** (`settings.api`) — API keys, webhook endpoints/events,
  sandbox mode.

### Security & data
- **Security** (`settings.security`) — 2FA/SSO, password policy, session
  timeout, IP allowlist.
- **Audit log** (`settings.audit-log`) — **built, not a placeholder.** Central
  HIPAA audit trail; see [`audit-log/`](../audit-log/README.md). General/Team
  and Terminology-preset changes here call `window.logAudit(...)` (resourceType
  `Settings`) so they appear in it.
- **Data & privacy** (`settings.data`) — HIPAA mode, BAA, data residency,
  backups, export, retention, and a destructive danger zone (anonymize / delete
  practice).

## Screens & states

### General → Terminology (`GeneralSettingsView`)

One card. A **preset picker** (2×2 radio cards) fills all four terms at once:

- **Wellness / therapy** (default) — Client · Practitioner · Service · Appointment
- **Medical clinic** — Patient · Doctor · Service · Appointment
- **Mental health** — Client · Therapist · Session · Appointment
- **Fitness / coaching** — Member · Coach · Program · Session

Below the presets, four **term rows** — Client/patient, Provider, Service,
**Appointment** (2026-08-02: new — the scheduled booking itself, distinct from
the service being booked) — each with **Singular** + **Plural** text inputs
and a **“Starts with a vowel sound”** checkbox (drives *a* vs *an* in generated
copy). Editing any field
switches the selection to **Custom** (shown as a small badge). A **Live
preview** strip at the bottom of the card shows the plural terms as nav chips
plus three sample sentences that re-render as you type. A footer note states
where the labels do and don't apply (see business rules).

### Team (`TeamSettingsView`)

Unchanged. A single card: **Staff-level location access**, an
Enabled/Disabled segmented control, copy that changes based on state:

- **Disabled** (default): every staff member has access to every location,
  floor and room, and no per-staff location control is shown anywhere.
- **Enabled**: existing staff behavior doesn't change — everyone still
  defaults to all-location access. What changes is that each staff profile's
  **Access** tab now shows a **Location access** card so an admin can scope
  specific staff. See `staff/README.md`'s Access & security section.

A footer note points to Staff → Roles & access for per-role permissions.

### Placeholder categories (all others)

Rendered by `SettingsPlaceholder` from a category's `sections` spec in
`SettingsCatalog.jsx`. Each is a `PageHeader` (label + blurb), a
“Placeholder — not yet functional” banner, then one card per section with rows
of label + description + a **read-only stub control**. Stub kinds:
`toggle · select · segmented · text · textarea · number · time · tags · color ·
button · static`. The whole panel is `pointer-events:none` — nothing mutates
state or persists yet. A `danger:true` section (Data & privacy) renders with the
destructive border/tint. These panels are intentionally credible mockups so the
settings backlog is reviewable in-product, not a spec doc only.

## Data model

```
// vitalhis_org_settings_v1
{ staffLocationAccess: boolean }          // default false

// vitalhis_terminology_v1
{
  preset: 'wellness'|'medical'|'mental_health'|'fitness'|'custom',
  terms: {
    client:      { singular, plural, vowel },   // e.g. "Client" / "Clients" / false
    provider:    { singular, plural, vowel },
    service:     { singular, plural, vowel },
    appointment: { singular, plural, vowel },   // 2026-08-02: new — the calendar booking itself
  }
}
```

Internal keys (`client` / `provider` / `service` / `appointment`) never change — terminology
maps **only** user-visible strings on top of the fixed internal model.

**Placeholder categories have no data model yet** — their controls are display
stubs. `SettingsCatalog.jsx` holds only the *spec* (labels, control kinds,
sample values), not a persisted schema. When each is built, it gets its own
org-level store (suggested: one `vitalhis_settings_<catId>_v1` blob per
category, or a single `vitalhis_settings_v1` document keyed by category) —
mirror the `orgStore`/`termStore` load/save pattern already in `Settings.jsx`.

## Interactions & business rules

### Terminology

- **Display-layer only.** Renaming changes labels, never field names, data
  keys, API contracts, or record identity. Designed as a central string
  lookup (`term(key, form)` / `termArticle(key)`), not per-page hardcoded
  copy, so a real backend stores one small map per tenant.
- **Where it applies:** in-app UI **and** client-facing documents the clinic
  sends to its own customers — invoices/receipts, appointment
  confirmations/reminders, and the client portal. The same `term()` lookup
  must be wired into the document/notification templating layer, not just
  screens.
- **Where it must NOT apply:** payer/regulator-facing output — insurance
  claims (CMS-1500), superbills, and any government/audit export — always use
  the standard clinical term (“Patient”) regardless of this setting, because
  billing systems (CPT/ICD-10/claims) enforce that term. This is the
  *customer-facing vs. payer-facing* split, not *UI vs. everything else*.
- **Presets vs. custom:** picking a preset overwrites all three terms;
  editing any input flips `preset` to `custom`. Presets cover most clinics
  and sidestep most grammar edge cases.
- **Grammar:** singular + plural stored separately; a vowel flag handles
  a/an. (No automatic pluralization — the admin types the plural, so
  irregulars like “Child/Children” just work.)
- **Live propagation:** saving fires a `vitalhis-terms-changed` window event;
  `useTerms()` subscribes so any consuming screen re-renders live. Persists
  immediately on every change (no explicit Save button).

### Team

- Toggling the staff-location setting **never changes any staff member's
  actual `locationAccess` grant** — it only shows or hides the UI to
  customize it. Gates the **Location access** card on a staff profile's
  Access tab and the **“Custom access”** badge on directory cards. Distinct
  from **assigned locations** (which is unrelated and always available). See
  `staff/README.md`.

## Persistence

- `localStorage` **`vitalhis_org_settings_v1`** — `{ staffLocationAccess }`.
- `localStorage` **`vitalhis_terminology_v1`** — `{ preset, terms }`.
- **Placeholder categories: none.** Stub controls do not read or write storage.
  Active category is derived from the app route (`settings.<catId>`), which the
  app already persists via `vitalhis_screen`.

Helpers exposed on `window`: `termStore` (load/save), `term(key, form, cfg?)`,
`termArticle(key, cfg?)`, `useTerms()` (live hook), `TERM_PRESETS`.
Catalog helpers: `SETTINGS_CATALOG`, `SETTINGS_GROUPS`, `SETTINGS_NAV_ITEMS`
(sidebar SUBNAV source), `SETTINGS_LABELS` (breadcrumb fallback for `labelOf`),
`settingsCatFromRoute` / `settingsRouteFromCat`.

## Backend / build notes

- Both are organization-level; a real backend stores them per practice/tenant,
  not per browser.
- **Terminology — done now:** the Settings UI, the persisted term map, the
  `term()`/`useTerms()` lookup layer (client / provider / service / appointment;
  singular, plural, vowel; 4 presets + custom) — **and it is now wired through
  the nav shell and every primary screen**: Sidebar/SubNav/AppHeader/MobileShell
  (nav labels, section titles, breadcrumbs, mobile tabs — `Navigation.jsx`'s
  `buildNavSections`/`buildSubnav`/`buildScreenLabels` rebuild on
  `vitalhis-terms-changed`), Dashboard, Clients (directory, profile, segments,
  intake, waitlist — titles, buttons, column headers, empty states), Staff
  (Practitioners tab, “Services provided”), Services (catalog, categories,
  packages), Invoices (title/subtitle, columns), Appointments (column headers,
  Columns picker, Filters facets, saved-view summaries, Group-by-client),
  Calendar (Filters facets, saved-view summaries), Calendar → Client view, and
  the New/Edit Appointment drawer (client combobox, Service/Provider fields).
  `Settings.jsx` now loads before `Navigation.jsx`/`MobileShell.jsx` (see
  `index.html`) so `term()`/`termStore` exist when nav labels first compute.
  Internal keys, route ids, and data field names are untouched throughout —
  display strings only, per the rule below.
  **2026-08-02: Appointment term added** (4th entity — the scheduled calendar
  booking, distinct from Service, the catalog item). Wired into: the
  Appointments/Calendar/Dashboard nav labels and screen title (`buildNavSections`
  /`buildSubnav`/`buildScreenLabels`), the Appointments list page (tab titles,
  subtitles, empty states, “Appointment No.” column, “Appointment type” facet
  in Group-by/Filters/Advanced-filter, search placeholder, Export dialog title,
  “New Appointment” button, FilterDrawer title, Pagination `itemLabel`,
  duplicate-rows tooltip), Calendar (Filters facet, saved-view summary,
  reschedule/resize confirm dialog, month-agenda empty state, “New Appointment”
  button, search placeholder), the New/Edit/Detail appointment drawers
  (`AppointmentForm.jsx` — drawer title, aria-labels, type-chip label, “Keep
  same appointment time”, “Recurring appointment” toggle, Create button,
  detail-panel title, duplicate tooltip), and the Dashboard stat card +
  today's-schedule count. Audit-log `resourceType`/`page`/`summary` strings
  keep the fixed English word “appointment” (internal identifiers, same as
  `resourceType:'Clients'` never renaming) — only the `TAB_META(cfg)[tab].title`
  used to build the audit `page` breadcrumb is now term-aware, matching how
  breadcrumbs elsewhere already use `term()`. CommandPalette's “Appointments”
  result-group label and the `?` Shortcuts reference sheet were **not** wired
  (they weren't wired for client/provider/service either — out of scope for
  both passes).
- **Terminology — still to do (out of this pass):**
  - Notification/email/SMS templates, invoice/receipt **PDF** output, and the
    client portal don't exist yet as real surfaces in this prototype — wire
    `term()` into them when they're built.
  - The Dashboard “Reports” sub-page and CSV/PDF **Export** buttons (Services,
    Invoices, Appointments) are placeholders/non-functional, so there's no
    generated document to reconcile yet — revisit once they produce real
    output.
  - Optional **per-service-line / per-workflow** terminology (medical term in
    one workflow, aesthetic in another) — deferred; adds real complexity and
    most clinics only need one global vocabulary.
  - Broader i18n (multi-language), and “rename other objects” (locations,
    rooms, invoices) if demand appears — Location/Room terms were scoped out
    of the 2026-08-02 pass (score 5/10 in review: low value for solo clinics,
    meaningless until a 2nd location/room exists) in favor of Appointment
    (9/10: closes the exact gap named in CLAUDE.md, touches the most screens).
- **Terminology — explicitly avoiding (by design, not a gap):**
  - Terminology bleeding into **billing/claims/superbills or any
    payer/regulator document** — those stay on the fixed clinical term for
    compliance.
  - Terminology touching **internal field names, data keys, or API
    payloads** — display strings only, so it's never a data migration.
  - Free-form renaming of every label in the product — scope is fixed to the
    four core entities (client / provider / service / appointment) for this pass.
- General / Billing / Notifications / Integrations sub-pages beyond
  Terminology are unscoped — worth a dedicated pass before backend work.

### Placeholder settings — to build

- **This pass shipped the scaffold, not the behavior.** 20 placeholder
  categories across 8 groups now exist as reviewable UI (see the catalog table
  above). Each still needs: (1) real, wired controls; (2) an org-level store +
  API; (3) the *consuming feature* to actually read the setting.
- **Wiring direction:** a setting is only useful when its owning feature reads
  it — e.g. `settings.calendar` → Calendar default view/increment;
  `settings.appointments` → AppointmentForm defaults + cancellation logic;
  `settings.invoicing` → Invoices numbering/terms; `settings.notifications` →
  the (not-yet-built) reminder engine. Build the setting and its consumer
  together, category by category.
- **All org-level / per-tenant.** None are per-user preferences; store per
  practice, not per browser.
- **Danger zone** (`settings.data`) needs real confirm flows (type-to-confirm,
  re-auth) before anonymize / delete-practice do anything.
- **Keep in sync:** any category added/removed or promoted from placeholder →
  built must update `SETTINGS_CATALOG` (`SettingsCatalog.jsx`), this doc's
  catalog table, and `Features Page.html`'s Settings group in the same turn.

## Location visibility (Jul 2026 — record-numbering Phase 5)

- Settings → Team gains a **Location visibility** control: "All locations" vs
  "Assigned only" (`orgStore.locationVisibility`, default `all`,
  localStorage `vitalhis_org_settings_v1`). Changes are audit-logged with a
  before/after diff.
- This implements the **centralized data + per-location RBAC scope filter**
  decision (docs/record-numbering §4): one patient/staff record org-wide, one
  central audit trail, config once with per-location overrides — branch
  "isolation" is a visibility scope, never a separate data store (avoids
  duplicate-chart / care-continuity HIPAA problems).
- Prototype is view-only (no list filtering yet); backend must enforce the
  scope server-side on every query (minimum-necessary access), not in the UI.


## Client availability (Aug 2026) — built

New **Scheduling → Client availability** category (`status:'built'`, minRole
`manager`), rendered by `ClientAvailabilitySettings` in
`pages/ClientAvailability.jsx` and persisted to
`localStorage['vitalhis_client_availability_v1']`. Controls: master switch,
multi-window days, away periods, booking preferences, granularity
(location / service / provider), booking enforcement (allow / warn / block) with
an override role, who can edit availability, client-submitted capture with staff
approval, re-confirm window, and the booking-drawer overlay. Every toggle is
audit-logged with a before/after diff.

Details: [`../client-availability/README.md`](../client-availability/README.md).
