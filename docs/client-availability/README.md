# Client availability

Source: `ui_kits/vitalhis_app/pages/ClientAvailability.jsx`
(+ `pages/Clients.jsx` — profile Schedule tab host, `pages/AppointmentForm.jsx` —
booking check, `pages/SettingsCatalog.jsx` / `pages/Settings.jsx` — settings entry).
Routes: `clients` → client profile → **Schedule** tab · `settings.client-availability`.

## Overview

Captures **when a client can attend**, so booking stops offering slots that get
declined. Three layers:

1. **General weekly availability** — per weekday, zero or more time windows
   (08:00–11:00 and again 16:00–19:00). Applies everywhere.
2. **Scoped rules** — extra windows that only count for particular
   **locations**, **services** and/or **providers**, with optional effective
   dates. An empty scope list means "any".
3. **Away periods (exceptions)** — dated ranges when the client cannot attend
   at all; they win over everything else.

Plus per-client **booking preferences** (max visits/week, minimum notice,
preferred time of day, per-client enforcement override, scheduling note) and a
**freshness** signal (last confirmed date → re-confirm prompt).

Everything above is switchable in **Settings → Scheduling → Client
availability** — a solo single-location practice can run with just the weekly
grid; a multi-site network turns on location/service/provider granularity.

Tier: **Core** (every clinic). Granularity and client-portal submission are the
parts a specialty/paid tier would gate; with them off, the weekly grid still works.

## Screens & states

### Client profile → Schedule tab

Hidden entirely when `enabled` is off in settings. When `enabled` is on the tab is
present for **every** client, tracked or not — the tab is where the per-client
include/exclude control lives, so hiding it for an untracked client would make the way
back in unreachable.

- **Not-tracked state** (`!cavTracked(c, settings)`) — dashed panel: "Availability
  isn't tracked for {First}", a reason line that varies by `scopeMode` (excluded
  manually / record predates the rollout / clinic tracks selected clients only), and
  *Start tracking availability* for roles at or above `trackMinRole`. Lower roles get
  "Ask a manager to include {First}". If availability is already on file it is
  summarised below ("3.5h of weekly availability and 1 away period is still on file…")
  so an untracked client with a history never looks like an empty record. No stale
  prompt, no portal request, no windows are rendered in this state.
- **Tracking strip** — on a tracked client, a slim dashed row above the content reads
  "Availability is tracked for {First} — booking screens check against what's below"
  with a *Stop tracking* action. Only rendered for `trackMinRole`+ roles. Stopping
  opens `CavStopTrackingDialog`, which lists the three consequences (no warning/block,
  windows leave the booking drawer and the re-confirm prompt stops, no availability
  requested at intake or in the portal) and states that nothing is deleted.
- **Empty state** — "No availability on record" with *Add availability* and
  *Request from client* (the latter only when `clientSubmitted` is on; it flips
  to "Request sent" and writes an audit entry). Read-only roles see a note
  instead of the buttons.
- **Pending review banner** — when the client submitted availability and
  `requireApproval` is on: summary + Approve / Decline.
- **Stat row** — Available per week (general + rule hours), Next window
  (scans the next 14 days, skipping away periods), Scoped rules, Away periods.
- **Stale banner** — shown when `confirmedAt` is older than `freshnessDays`,
  with a *Still accurate* button that re-stamps `confirmedAt`.
- **Weekly availability card** — Mon-first 06:00–22:00 timeline, one solid bar
  per general window and a dashed bar per scoped rule that lands on that day.
  Clicking a day row opens the day editor (Available / Unavailable + one or more
  From/To windows; "Add another window" only when `multiWindow` is on;
  validation blocks inverted and overlapping windows).
  Header shows source badge (Staff-recorded / Client-provided) and confirmed date;
  footer has the legend and "Updated by … , date".
- **Location & service rules card** — shown when any granularity flag is on.
  Row = day chips · time · scope label · note/effective range, with edit/delete.
  The add/edit drawer only renders the scope pickers that are enabled; location,
  service and provider pickers are **searchable multi-selects** (they must survive
  hundreds of services at a network practice).
- **Away periods card** (`exceptions` on) — DS `DateRangePicker` + reason.
- **Booking preferences card** (`prefs` on) — max per week, minimum notice,
  preferred time of day, per-client enforcement override, scheduling note.
  Whole card is inert for roles that cannot edit.
- **PHI footnote** — states that views and changes are audit-logged.

### Settings → Scheduling → Client availability

**Master switch.** `enabled` is rendered as a dedicated strip directly under the
page header — not as a row inside a card — with a state badge and copy that names
the impact ("the Schedule tab is hidden on all 1,240 client records…"). It is
gated to **admin and above** (`cavCanConfigure`) even though the page itself is
`minRole: 'manager'`: a manager can tune enforcement day to day, but switching a
PHI-visible feature off across the org is an admin/owner act. For lower roles the
control renders disabled with an explanatory `title`, not hidden.

- **Turning off** opens `CavDisableDialog`, which enumerates the three
  consequences (tab hidden everywhere, booking stops checking, intake/portal step
  removed) and states explicitly that **nothing is deleted** — every window, away
  period and preference is retained and restored on re-enable. No settings values
  are reset on disable, so re-enabling restores the exact prior configuration.
- **Turning on** opens `CavEnableDialog`, which asks **which clients tracking applies
  to** before anything is switched on — `all` / `new` / `selected` as radio cards with
  live counts, pre-selected to the previous answer. The dialog states that a per-client
  choice always overrides the scope, and warns when applying the scope will clear
  existing per-client flags. In `selected` mode it also offers *Turn on & choose*,
  which enables tracking and opens the roster — a shortcut, never a required step
  (picking clients before using the feature is backwards). Enabling never rewrites the
  feature configuration. It never rewrites settings, because the
  untouched state already *is* the simple state — `CAV_DEFAULTS` spreads
  `CAV_SIMPLE`, so a clinic that has never configured anything is running one
  window per day, away periods on, enforcement = warn, and every scoping dimension
  plus client-submitted capture off. Complexity is opt-in, per CLAUDE.md §3.
- **"Running the simple setup" note** — shown whenever `enabled && !configured`,
  i.e. for any org that has not yet changed a row. It states what is on, what is
  off, and that it disappears once they change anything. It is a *state-derived*
  note, not a one-shot banner, so it is always truthful and always reachable.
- There is deliberately **no preset picker**: presets would sit permanently on a
  page users configure once, and a mis-click would silently overwrite tuned
  settings. The simple/rich choice is expressed as the default state instead.
- **Off state** — the four settings cards below stay visible but are dimmed
  (`opacity .42`, grayscale) and made non-interactive via `pointer-events: none`
  + `inert` + `aria-disabled`, with a dashed note reading "Turn availability
  tracking on to configure the settings below. Your previous choices are saved."
  They are dimmed rather than removed so an admin evaluating the feature can see
  what it offers before switching it on.

**Who it applies to** (first settings card).

- **Applies to** — current `scopeMode` on a button that opens `CavScopeDialog` (same
  radio cards, same reset warning, confirm-to-apply). Changing scope is not applied
  straight from the row because it clears per-client flags.
- **Tracked clients** — "34 of 1,240" plus *Manage*, opening `CavRosterDialog`: search
  (name / record number / email), All / Tracked / Not tracked filter chips, 8 rows per
  page with prev/next, an *Individual* badge on records carrying an explicit flag, and
  a per-row on/off toggle. When a search or filter is active a bulk bar offers *Track
  all matching* / *Exclude all matching* — bulk applies to every match, not just the
  visible page, so it scales past a thousand records. The dialog is the roster view of
  the *same* `availabilityTracked` flag the profile toggle writes; there is no separate
  exclusions list (that is this dialog filtered to *Not tracked*). Below
  `trackMinRole` the toggles render disabled with an explanatory `title` and the
  subtitle says the role can view but not change.
  In `selected` mode with nobody picked, the row's copy becomes a nudge and *Manage*
  turns primary.
- **Who can include or exclude a client** — `trackMinRole` (default **manager**).
  Deliberately stricter than `editMinRole` (default staff): editing someone's hours is
  clerical, but excluding them silently switches off their booking guard.

Below that, four groups of real, persisted controls: *What staff can
record* (multi-window, away periods, preferences), *Granularity* (location / service /
provider), *Booking enforcement* (allow / warn / block, override role, booking
overlay), *Who provides it* (edit role, collect from clients, approval required,
re-confirm window). Every change is audit-logged with a before/after diff.

### New/Edit appointment drawer

- Under **Start time**, a hint lists the client's windows for the selected day
  (when `overlayCalendar` is on).
- A banner under Room/Status resolves the fit:
  - green *Within <first name>'s stated availability* + the day's windows;
  - amber *Outside stated availability* + the windows they do have;
  - red *<first name> is away on this date* + reason and dates.
- With enforcement `block`, **Create Appointment** is disabled; roles at or above
  `overrideMinRole` get an *Override & book anyway* button that unlocks it and
  writes an audit entry. Lower roles see "A manager can override this block."

## Data model

### `client.availability` (on the client record, `vitalhis_clients_v2`)

| Field | Type | Notes |
| --- | --- | --- |
| `week` | `[{ on, blocks:[{start,end}] }]` × 7 | Mon-first, `HH:MM` 24h strings |
| `rules` | `[{ id, days:[0-6], start, end, locations[], services[], providers[], effFrom, effTo, note }]` | empty scope array = any; `effFrom/effTo` ISO or `''` |
| `exceptions` | `[{ id, from, to, reason }]` | ISO dates, inclusive; reason must stay non-clinical |
| `prefs` | `{ maxPerWeek, minNoticeHours, timeOfDay, enforcement, note }` | `enforcement`: `inherit` \| `warn` \| `block` |
| `source` | `'staff' \| 'client'` | drives the source badge |
| `confirmedAt` | ISO date | freshness anchor |
| `updatedBy` / `updatedAt` | string | shown in the card footer |
| `pending` | `{ submittedAt, by, summary }` \| `null` | client-submitted change awaiting approval |

`CAV_SEED` in `ClientAvailability.jsx` supplies demo availability for records
created before this feature shipped (localStorage caches predate the field);
the first edit writes a real `availability` object onto the client record.

### Per-client tracking (`client.availabilityTracked`)

| Field | Type | Notes |
|---|---|---|
| `availabilityTracked` | `true` \| `false` \| *absent* | Explicit per-client override. Absent means "follow the org scope default". Written by the profile toggle and the settings roster; both audit-log an identical entry via `cavTrackAudit`. |

Resolution (`cavTracked(client, settings)`), in order:

1. `!settings.enabled` → not tracked (org master switch wins over everything).
2. `typeof client.availabilityTracked === 'boolean'` → that value.
3. otherwise `settings.scopeMode !== 'selected'` — i.e. `all` and `new` default on,
   `selected` defaults off.

`scopeMode: 'new'` works by **stamping every client that exists at enable time with
`availabilityTracked: false`** (`cavApplyScope`) rather than comparing dates: client
records carry `joined` as a display string ("2 Jul 2026"), not a comparable timestamp.
Clients created afterwards have no flag and so inherit the `true` default.

Choosing or changing a scope mode **resets** the per-client flags to match that mode's
intent (`new` stamps all false, `all` and `selected` clear all flags). Without the
reset, a clinic that ran "new clients only" (everyone stamped false) would switch to
"all clients" and still track nobody. Both dialogs warn before doing it, and the reset
never touches recorded availability. Flags survive untouched while the mode is
unchanged, which is the normal case.

### Organization settings (`vitalhis_client_availability_v1`)

`enabled` (**default `false`** — off until an administrator turns it on),
`scopeMode` (`all` | `new` | `selected`, default `all`), `trackMinRole`,, `byLocation`, `byService`, `byProvider`, `multiWindow`, `exceptions`,
`prefs`, `enforcement` (`allow|warn|block`), `overrideMinRole`, `editMinRole`,
`clientSubmitted`, `requireApproval`, `freshnessDays`, `overlayCalendar`,
`configured`.

`configured` answers "has a human ever tuned this feature?" and is **derived, not
just stored**: `cavStore.load()` sets it true if the saved blob explicitly says so
*or* if any key in `CAV_TUNABLE` (= every key of `CAV_SIMPLE`) differs from the
simple baseline. Deriving it means no migration is needed and the value cannot
drift out of sync with reality.

Only an individual settings-row change sets `configured`. Switching tracking on or
off deliberately does **not** — toggling a feature flag is not configuring it, so
an org that turns tracking off and back on still reads as un-tuned and still sees
the "Running the simple setup" note.

Backend equivalent: persist `configured` explicitly on the settings record and set
it on first write of any tunable field; the derivation exists here because the
prototype has no server-side first-run state.

### Quick-fill starting patterns (`CAV_QUICKFILL`)

Four one-click week templates offered on the empty Schedule tab — *Weekdays 9–5*,
*Weekday evenings*, *Mornings only*, *Weekends only* — each `{ id, label, days[],
start, end }`, expanded by `cavQuickWeek()` into a full 7-day week. They write
normal staff-recorded availability (fully editable, audit-logged with the pattern
name in the diff), shown only when the viewer has edit rights.

**Deferred:** an org-level *default weekly template for new clients*. Rejected for
now because pre-seeding availability breaks the "no record = unrestricted" rule —
enforcement would start warning on data no human confirmed. If added later it must
carry `source: 'default'` and be treated as unconfirmed (never enforcing) until a
human confirms it.

## Interactions & business rules

- **No record means unrestricted, not unavailable.** A client with no availability
  returns `state: 'none'` and never warns or blocks. This is what makes it safe to
  switch tracking on for an existing clinic of 1,000+ clients.
- **Resolution order**: away period → no availability at all. Otherwise the
  day's windows = general blocks ∪ scoped rules matching the booking's location,
  service, provider and date. A booking fits when
  `start ≥ window.start && end ≤ window.end` for some window.
- Scope matching ignores dimensions whose settings flag is off, so turning
  granularity off degrades a scoped rule to general availability rather than
  silently hiding time.
- **An untracked client is invisible to every guard.** `clientAvailCheck` returns
  `state: 'off'` for a client whose `cavTracked` is false, *before* it reads their
  availability — so a clinic on "new clients only" never gets warnings or blocks from
  windows an existing client recorded under an earlier arrangement, the booking-drawer
  overlay stays quiet, and the freshness prompt and portal request are never raised.
  Untracked availability is retained, never used, and restored intact on re-inclusion.
- **The two tracking controls can never disagree**: the org scope sets the default, the
  per-client flag is an explicit override that always wins. Any client can be flipped
  from their own record regardless of mode, so `selected` mode is not a separate
  mechanism — it is "default off" plus the same toggle.
- Per-client `prefs.enforcement` overrides the org default; `inherit` follows it.
- Overlapping windows on the same day are rejected in the editor.
- Hours/week counts general blocks plus (rule length × its day count).
- **RBAC**: viewing follows chart access; editing requires `editMinRole`; including or
  excluding a client requires `trackMinRole` (default manager, stricter than editing);
  the org master switch and scope require admin+ (`cavCanConfigure`);
  overriding a block requires `overrideMinRole`. Read-only roles get disabled
  buttons and an inert preferences card, never a hidden-but-clickable control.
- **HIPAA**: including or excluding a client is audit-logged against *their* record
  (`cavTrackAudit`) with a before/after diff, because it changes whether their
  scheduling data is used — bulk roster actions write one entry per client, not one
  entry for the batch. Excluding never deletes PHI, so retention is unaffected.
  Opening the Schedule tab logs a `viewed` audit entry; every save
  logs a `changed` entry with a field-level diff; overrides log who bypassed the
  block. Away-period reasons are free text shown to any booking staff, so the
  helper copy tells users to keep them non-clinical (minimum necessary).
- **New tab vs. same tab**: no new navigational targets — everything is in-place
  (tab switch, dialogs, drawer). Client profiles opened from elsewhere keep the
  existing behavior documented in `clients/README.md`.
- **Motion**: picker popovers use `--dur-fast` / `--ease-decelerate`; timeline
  hover uses `--dur-fast`; reduced-motion disables the popover animation.

## Persistence

- Client availability: inside the existing `vitalhis_clients_v2` blob, on each
  client record under `availability`.
- Org settings: `vitalhis_client_availability_v1`; saves dispatch
  `vitalhis-cav-settings-changed` so open screens (profile tab, booking drawer)
  react without a reload.

## Backend / build notes

- **Master switch is a feature flag, not a delete.** Turning `enabled` off must
  never cascade a delete or soft-delete of `client.availability`. Retention rules
  for the underlying records are unchanged by the flag.
- **Audit the org toggle.** Switching tracking on/off changes PHI visibility
  app-wide and is audit-logged client-side here; the server must log it too, with
  actor, timestamp and before/after.
- **Enforce the admin gate server-side.** `cavCanConfigure` is a UI gate only —
  the settings write endpoint must reject an `enabled` change from below admin.
- **Server-side enforcement.** The block/warn decision must be re-evaluated on
  the booking API — the client-side check is advisory only. Overrides need a
  server-recorded actor, timestamp and (recommended) reason.
- **Audit persistence.** `window.logAudit` is a prototype store; view/edit/override
  events on availability must land in the real audit trail with the acting user.
- **Minimum-necessary scoping.** Availability rides with the client record, so the
  same RBAC + location-visibility scope that gates the chart must gate it server-side.
- **Per-client tracking must be enforced server-side.** `availabilityTracked` is a
  scheduling-policy field on the client record: the booking API must resolve
  `cavTracked` itself before applying warn/block, and the portal/intake service must
  skip untracked clients when deciding whether to request availability. The
  `trackMinRole` gate is UI-only here and needs a real permission check on the write.
- **Scope changes are a bulk write.** `cavApplyScope` rewrites a flag on every client
  row in one go; server-side this must be a single transactional/batched operation with
  one audit entry per affected record (or a batch entry that names the count and actor),
  and it must be idempotent if retried.
- **`scopeMode: 'new'` needs a real timestamp.** The prototype stamps existing clients
  `false` because `joined` is a display string. With a proper `createdAt` the server
  should instead compare `client.createdAt >= settings.enabledAt` and store
  `enabledAt`, which avoids the bulk write and stays correct for records imported with
  a backdated creation date.
- **Client-submitted availability** needs a portal/intake endpoint that writes to a
  `pending` queue rather than the live record, plus notification to staff.
- **Freshness** (`confirmedAt` + `freshnessDays`) should also drive a work queue /
  report ("clients whose availability is stale"), not only the in-tab banner.
- **Preferences are not yet enforced**: `maxPerWeek`, `minNoticeHours` and
  `timeOfDay` are captured and displayed but not validated at booking time —
  backend should enforce (or at least warn on) max-per-week and minimum notice.
- **Timezones**: windows are stored as local wall-clock strings. A multi-region
  deployment needs the client's timezone stored alongside and conversion at
  booking time.
- **Recurring series**: expansion should check each occurrence against
  availability and surface the ones that fall outside.
