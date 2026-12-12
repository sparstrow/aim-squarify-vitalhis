# Configuration — Fixed field values (picklist lists)

**Status: BUILT** — `pages/Configuration.jsx`, reached at **Settings → Terminology → Fixed field values** (route `settings.configuration`).

> IA note (2026-07-24): this screen was relabeled from “Configuration” to
> **“Fixed field values”** and moved from the Organization group into the new
> **Terminology** top-level area (see `docs/settings/README.md` §v3). The route
> id is unchanged (`settings.configuration`). Its former nested master rail is
> gone — the field picker is now a **horizontal tab strip** above the detail so
> the screen is a single column (was contributing a third sidebar).

## Overview

A single place to manage the picklist values behind the app's *fixed fields* —
the enumerated dropdown/badge values that records key off. Every field ships
with **system defaults** that are locked (view-only), and practices add their
own **custom values** with full create / edit / delete / activate control.

The pattern exists because core workflow logic keys off the default values
(e.g. the Appointments screen's Requests/Cancelled tabs, completion, calendar
colouring). Letting a user rename or delete those would break that logic, so
defaults are immutable; anything a practice adds is fully theirs.

Fields covered at launch (all managed by the same generic UI):

| Field | Locked defaults | Used on |
| --- | --- | --- |
| Appointment status | Confirmed, Requested, Completed, Cancelled | Appointments, Calendar |
| Appointment type | Consultation, Treatment, Follow-up, Assessment, Group therapy | Appointments, Booking |
| Client status | Active, New, Inactive | Clients directory |

## Screens & states

- **Single column, tabbed.** A horizontal **field-tab strip** (icon + name +
  value count) sits above the detail; selecting a tab swaps the values pane
  below. (Replaced the old two-pane master/detail nested rail.)
- **Values list** — locked defaults first (lock + "Default" pill, no actions),
  then custom values ("Custom" pill, edit + delete on hover, muted when
  inactive). Header shows `N total · M custom` and an **Add** button.
- **Add / Edit modal** — name field, colour (tone) picker of 5 semantic
  swatches, live badge preview; Edit additionally exposes an **Active** toggle.
  Inline validation (required, ≤40 chars, no duplicate name within the field).
  Enter submits, Esc closes.
- **Delete confirm** — custom values only; explains records keep the label but
  the value can no longer be assigned.
- **Empty state** — a field with no custom values yet shows a hint below the
  defaults.
- **Read-only** — below-Manager roles never reach this page (category
  `minRole: 'manager'` → the settings shell shows the locked panel). Inside,
  `canManage = roleAtLeast(role,'manager')` still gates every mutating control
  so field-level tightening is a one-line change.

## Data model

Code-owned (never persisted): `CONFIG_FIELDS[]` — each `{ id, label, icon,
usedOn, valueNoun, valueNounPlural, desc, defaults[], seed[] }`.
`defaults[]` entries are `{ id, label, tone }` and always render as
`system:true, active:true`.

Persisted custom values (per field): `{ id, label, tone, active }`.
- `id` — slug of the label, de-duplicated with a numeric suffix.
- `tone` — one of `info | success | warning | error | neutral` (maps to the
  shared `--status-*` badge tokens).
- `active` — inactive values are hidden from *new* records but retained on
  existing ones.

Exposed on `window`: `CONFIG_FIELDS`, `configStore`, `configValues(fieldId)`
(returns the merged, ordered defaults-then-custom list a consuming screen would
read).

## Interactions & business rules

- Defaults: **no edit, no delete, no deactivate** — enforced by rendering them
  without any action controls and never writing them to the store.
- Custom: full CRUD + active toggle.
- Uniqueness is checked case-insensitively against **all** values in the field
  (including defaults), so a custom value can't shadow a default.
- Every create / edit / delete calls `window.logAudit(...)` with
  `resourceType:'Settings'`, `resource:'Configuration'`,
  `page:'Settings › Terminology'`, a human summary, and a field-level diff on
  edits.

## Persistence

`localStorage` key **`vitalhis_configuration_v1`** — an object keyed by field id
holding **only** the custom values array for each field. Defaults live in code
and are merged in at read time by `configValues()`. Seeded on first load with
two example custom appointment statuses (Client cancelled, Therapist cancelled)
to demonstrate the CRUD affordances.

## Backend / build notes

- **Real persistence & scoping** — replace the localStorage store with an API.
  Values are org-scoped config (per practice); at multi-location scale decide
  whether any field's values can be overridden per location.
- **RBAC (server-side)** — the prototype gates the UI by preview-role; a real
  backend must enforce that only Manager+ can mutate configuration, on every
  write. Reads are broadly allowed (values appear in every record form).
- **Consuming screens** — Appointments/Calendar/Clients currently read a fixed
  status set from `data.jsx`. Wiring them to read `configValues(...)` (so custom
  values become selectable and render with their tone) is a follow-up; the
  shared `Badge` component would need a tone lookup for non-default ids, or the
  value's tone stored alongside the record.
- **Referential integrity** — deleting/deactivating a value must not orphan
  records. The prototype notes records keep the label; a backend should decide
  between soft-delete (recommended) and reassignment on delete.
- **Audit** — configuration changes are logged (no PHI involved), satisfying the
  HIPAA audit-trail requirement for changes to system configuration.
- **New tab vs. same tab** — Configuration is a primary in-flow settings
  destination; it navigates **in place** (same tab), consistent with the rest of
  the settings shell.


## Wired into the app (2026-07-24)

The value lists are no longer editor-only: they are the **live source of truth** for
every screen that renders or filters by those fields.

**Where the lists live.** Fields, locked defaults, the store and the resolvers moved
out of `Configuration.jsx` into **`pages/FixedFields.jsx`**, which loads *early*
(before CalendarKit / Appointments / Clients) so consumers can read it at module
evaluation time. `Configuration.jsx` is now only the editor UI.

Resolvers on `window` (all read the merged locked-defaults + custom list):

| helper | returns |
| --- | --- |
| `fixedValues(field)` | every value (defaults first, then custom) |
| `fixedActive(field)` | only values assignable to NEW records |
| `fixedMeta(field, id)` | `{ label, tone, badge, color, fg, bg, active, system, known }` — always resolves, so a legacy/deleted id on an existing record still renders |
| `fixedLabel` / `fixedBadge` / `fixedColor` / `fixedOptions` | shorthands (badge = shared `Badge` status; color = always-light pastel triplet for appointment blocks) |
| `useFixedFields()` | re-render hook — bumps on an in-app edit and on an edit made in another tab (`storage`) |

### Colour palette (2026-07-25)

`CFG_TONES` (`pages/FixedFields.jsx`) expanded from 5 to 9 swatches: Blue, Green,
Amber, Red, Teal, Purple, Pink, Orange, Gray. New tones map through `TONE_BADGE` /
`TONE_PASTEL` to matching `--status-teal/-purple/-pink/-orange` tokens
(`colors_and_type.css`, light + dark) and new `shared.jsx` `BADGE_MAP` entries, so
any consumer of `fixedBadge()`/`fixedColor()`/`Badge` picks up the new colours with
no per-screen change. The picker (`TonePicker`, `pages/Configuration.jsx`) now also
flags a colour already used by another value on the same field (subtle dot +
inline warning) so custom statuses stay visually distinguishable — advisory only,
duplicate colours are still allowed. No backend implication: purely a rendering
enum extension.

Saving in the editor calls `configStore.save()`, which persists and dispatches
**`vh-fixed-fields-change`**; live arrays/maps that other files hold
(`CAL_TYPES` in CalendarKit, `CLIENT_STATUS` in ClientsKit) are **mutated in place**
on that event, so every holder stays in sync without a reload.

**Consumers wired**

| Field | Where it now drives the UI |
| --- | --- |
| Appointment status | Appointments status filter facet + advanced-filter enum, status column badge (label + colour), CSV export cell, series-occurrence badges, New/Edit drawer **Status** select, detail-drawer status dot + label |
| Appointment type | `CAL_TYPES` → calendar legends (Staff/Client views), calendars panel, Schedule + Appointments + Recurring type facets and chips, type column chip, New-appointment type chips (custom types get a generic tag icon and their configured colour), `colorFor()` fallback |
| Client status | Clients directory tabs (one tab per active status, with counts), directory + profile badges, mobile list badge, Add/Edit client **Status** field (Segmented ≤3 values, auto-switches to a Select above that, so 1,000-value-scale lists don't blow up the form) |

**Id alignment.** The appointment-status default formerly ided `requested` is now
`pending` (label still "Requested") so it matches the id records actually store and
the Requests tab keys off. Never rename a default's **id** — the label is the
configurable part.

**Deactivated vs deleted.** `fixedActive` hides deactivated values from new records
while `fixedMeta` still resolves them, so historical records keep their badge.
Deleted values fall back to a title-cased id with a neutral pill (`known: false`).

### HIPAA notes

- These are **org-level picklists, not PHI** — safe in localStorage in the prototype.
- Editing them is already **audit-logged** (created / changed / deleted with a diff)
  and gated at **manager+**; wiring them in did not widen who can edit them.
- Renaming/recolouring a value does **not** change any patient record — only its
  presentation — so no PHI mutation and no consent implication.

### Backend-build notes (added by this change)

- The value lists must become an **org-scoped API resource** (`GET/PUT /fixed-fields`),
  cached per session; every consumer above reads it. Enforce manager+ write access
  server-side and keep writing the audit entries server-side too.
- **Referential integrity:** deleting a value that records still reference must be
  rejected (or soft-deleted) server-side; the frontend already tolerates orphan ids.
- **Default ids are contract.** Workflow logic (requests → confirmed, cancellation,
  completion) keys off the default status ids; the API must forbid editing/removing
  them, exactly as the UI does.
- Custom appointment types have **no default duration/service mapping** yet — the
  drawer falls back to the type's own label as the service name. A real backend
  should let a custom type carry a default service + duration.
