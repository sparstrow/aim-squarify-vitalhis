# Clients

## Overview
Clients are **added here or in Clockify, and renamed and archived in Clockify** (one Clockify project per client) and synced in with the sessions. What Clockify can't hold lives here. Today that is the **services each client takes**, picked from a multi-select and used later for scheduling, the client's **price group** (see [services](../services/README.md)), and the client's **status**: New, Active, On hold or Stopped service (stored as `discharged`). While it's On hold or Stopped service nothing is drafted or published for them; recurring sessions stay on the profile. A client the Clockify sync creates starts as **New**, so staff can see whose details still need filling in; someone changes it by hand once done. New clients show in the Calendar's Client view and can be planned in schedule proposals, like Active ones. Status is set in the client panel and shown as a column; it is separate from *archived*, which follows the Clockify project.

**Add client.** The button on the Clients page (`clients.create`, which comes with `clients.edit`) asks for a **name** and a **template**, then opens the new profile. No billing access is needed: the template list carries names only, and Admin (no billing) has the permission by default. The template still sets what the family pays; changing the price group afterwards takes `billing.edit`.
- The templates are the price groups whose Clockify project is marked as a template there (`price_groups.for_new_clients`, kept by the sync), so an old price list isn't offered.
- Clockify makes the project with its own "create from template" call, which copies the services, prices, team and custom fields (tried on the live workspace on 2026-12-29: all 21 services matched). The colour isn't copied, so it is sent along. Clockify's own *Client* field (the family) stays empty.
- The client is saved here straight away: status New, the template's price group and its prices. No services taken are added: a template has every service.
- The same name is refused. Almost the same name (without the initials in brackets, capitals or accents) lists those clients and asks first.
- No answer from Clockify is never retried, so a client can't be made twice; the message says to look after the next sync. If Clockify made the client but saving here failed, the next sync brings them in without a price group.
- A sync that read Clockify's list just before a client was added leaves that client alone (`listedAt` in `syncClients`).

**Date of birth and age.** On the profile's top card (Details on a phone) and in the details pane, with a pencil (`clients.edit`) that opens a pop-up to set or clear it: "May 4, 2019 · 7 years". Only the date is stored; the age is worked out from it each time it's shown (`packages/shared/src/age.ts`), in full years, or in months under two, so it never goes out of date. It can't be in the future or before 1900. Nothing about scheduling depends on it, and it isn't in Missing information.

**Start date.** Next to Last day (details pane and profile card, same `clients.edit` permission) a date can be entered for the day a client starts service. Recurring sessions start from it by default (a new one's From is the start date when it is later than today), and a recurring session that starts before it shows the warning "Starts before the client's start date" (never blocking). Sessions made ahead automatically will never come before it. It can't be after the last day, and the last day can't be before it. Sessions already booked in Clockify are not touched.

**Last day.** Under Status in the details pane, or in the card at the top of the profile, a date can be entered for when a client is leaving. The day after it, a nightly job (00:05 clinic time, also once at start-up) sets the status to Stopped service and notifies owners and admins ("… has stopped service"). A date already past acts on save. It acts once per date, so setting the client back to Active by hand sticks until a new date is entered. A client already stopped gets no notification. The notification can be turned off in **Settings → Notifications → Clients**. Sessions already booked in Clockify are not touched; ones after the last day get the warning `client_left` ("After the client's last day"). Recurring sessions stay on the profile as a record: none is drafted after the last day, and a draft made before the date was entered gets the same warning and isn't published ([scheduling-assistant](../scheduling-assistant/README.md)).

Screen: **Clients** (`/clients`), with **List** (default on a computer) and **Cards** (default on a phone) switched from the toolbar (remembered per browser in `localStorage` under `vitalhis.clients.layout`), powered by the shared [table toolkit](../table-toolkit/README.md).
- **Views:** **Cards** shows a responsive grid of profile cards (initials avatar, status badge, services and — with `billing.read` — price group name, plus next and last session) where one tap opens the client profile, with collapsible group sections when grouped and the pager underneath. **List** shows the full table with Display (density, column picking, freezing), keyboard navigation, bulk select/edit and the side details pane.
- **Toolbar:**
  - **Status tabs:** **Active** (default), **New**, **On hold**, **Stopped service**, **Archived** and **All**, with live counts (`tabCounts` across the filtered set, excluding the active tab). The first four are clients not archived in Clockify with that status.
  - **Search** by client name, parent name or email (`/`), **Filter** (`F`: every column; names contain, dates from/to, the rest ticked from a list with live counts from `/api/clients/facets`), and **Advanced** (`Shift+F`: full filter tree with Match All/Any, 1-level nested groups, and debounced "Show N clients" count preview). Active filters show as removable chips with **Clear all**. Deep links from Services (`/clients?priceGroup=<group id | none | review>`) open the All tab with the filter applied.
  - **Group by** (`G`): Status, Price group, Rate match, or Archived in Clockify (with whole-set group counts and Collapse all / Expand all).
  - **Display:** Compact (default here and on Staff) / Standard / Comfortable row density, column visibility, drag + Up/Down reordering, left/right column freezing, and Reset columns.
  - **Views** (`V`): per-user server-side saved views (`table_key = 'clients'`). Keyboard: `?` lists the shortcuts (`J`/`K` row focus, `Enter` opens the client pane, `Alt+←`/`Alt+→` paging).
- **Toolbar layout:** the page title is the first item of the bar (`PageHeader inToolbar`), and gets a row of its own on phones and from 1680 px. Every tool keeps its name; the shortcuts button was taken off this bar and the Staff one (the top bar still has it).
- **Default column order:** client, status, missing info, services, next and last session, then parents and the rest, so the sessions show without scrolling at 1366 px. A browser that has opened the list before keeps its own columns and row height (Display > Reset columns).
- **Table:** client (with an Archived badge), parent name and parent email (the first contact, +N for more; see [client-contacts](../client-contacts/README.md)), status, **missing info** (below), price group (with a warning icon when their Clockify rates match a different group), services (up to three badges, then +n), **dyad**, **weekly goal** (the first two, then +n), **recurring sessions** ("3 a week"), last session and next session (date plus relative time). **Gender**, **date of birth**, **age**, **start date**, **client availability** (weekdays) and **session days** are offered under Display, off until picked (`optional` on the column). Nothing filled in shows a grey "Not set". Goals, recurring sessions and availability count only what hasn't ended, and need `schedule.plan`. Most columns sort from their header.
- **Pagination:** 100, 200 or 500 rows per page. Only the table rows scroll.
- **Bulk select and edit** (`clients.edit`): a checkbox column (click, Shift+click for a range, header box for the page, group header boxes for a group; `X` / `Shift+X` from the keyboard). With rows selected, an action bar shows the count, **Clear** and **Edit clients** (or press `E`). The dialog sets any of: **Status**, **Price group** (or Not assigned), **Services taken** (add or remove services). Fields left on "No change" are untouched; the toast says how many clients changed and how many already matched. Selection covers the rows on the current page only.

Clicking a row opens the client's details pane beside the table. The pane holds:
- **View profile**, which opens the client profile (below). Double-clicking a row does the same.
- **Services and goals** (**Services** without `schedule.plan`): the same card as on the profile's Goals and Services tab: a block per discipline with a row per client service (internal ones aren't offered), added and changed in a pop-up. Users without `clients.edit` see read-only badges instead.
- **Price group:** a select (each template group, Custom rates, Not assigned) that saves on change. Below it, what their Clockify rates say ("match Brampton", "differ from every template", …) with a **Use <group>** shortcut when that differs from the group they're on. For Custom rates clients, their own Clockify rates are listed; for a template client, any rates that differ from the group are listed with the group's rate.
- **Agreed schedule** (with `schedule.plan`): how many weekly recurring sessions they have (the goals are on the services above), with **Edit** opening the agreed schedule panel. See [scheduling-assistant](../scheduling-assistant/README.md).
- Last and next session.
- The 10 most recent sessions (date, time, duration, service, staff).
- Sessions in the last 12 months, shown in the pane's subtitle.

States: loading, no clients yet (they come from Clockify), no results (with Clear filters), error with retry, and no access.

### Missing information
What scheduling needs to know about a client and nobody has filled in, in one list: `CLIENT_MISSING` in `packages/shared/src/client-missing.ts` (labels and why each matters); the server works it out in SQL (`apps/api/src/lib/client-missing.ts`).

| Item | Missing when |
|---|---|
| Services | none they still take (ended ones don't count) |
| Parent email | no parent or contact has an email |
| Gender, Dyad, Session days | not set |
| Start date | not set and they haven't had a session yet |
| Weekly goal, Recurring sessions, Client availability | none that is running or starts later (`schedule.plan`) |
| Replacement therapist | the only therapist kept for a service has left and nobody takes over (`schedule.plan`); on Overview it is a red issue of its own, see [caseload](../caseload/README.md) |
| Therapist for a service | a service they take has nobody under Therapists who is still here (`schedule.plan`). Not asked for the assistant's service and fees, nor when a kept therapist left: that is Replacement therapist |
| Recurring session location, Recurring session room | a recurring session with a date still to come has none (`schedule.plan`). Not asked for in-home, online, community and school services (read from the service's name with the name rules) or the assistant's; a room isn't asked for at a location with no rooms |
| Service location | a service they take has neither a location nor **No fixed location** (`schedule.plan`). Not asked for in-home, online, community and school services, the assistant's or fees |

- Nothing counts as missing for clients who stopped service or are archived in Clockify.
- **Clients page:** the Missing info column (count and names; sorts by how many), a "N missing" badge on cards, and the **Missing info** filter (any of the ticked things; "is empty" in Advanced means nothing is missing).
- **Profile, Overview tab:** the **Missing information** card lists each item with the tab where it's filled in; why it matters shows on hover, and under it on phones. Clicking one opens its tab and the pop-up to add it, or focuses the field (`openFill` in `apps/web/src/components/missing-info.tsx` finds the control marked `data-fill="<item>"`). An item someone can't change is shown without the link.
- `missing` on the agreed schedule says which services and recurring sessions they are, by the same rules (`loadAgreedMissing`), for the services table, the recurring session cards and the Summary.
- Which things count is clinic policy, kept in code for now; it could become a setting.

### Client profile (`/clients/profile`)
A full page per client, like the staff profile. It opens from the Clients page (double-click a row, or **View profile** in the details pane), or in a new tab from the [button beside a client's name](../staff-profile/README.md#open-a-profile-in-a-new-tab) anywhere in the app.
- **Top row** (`ProfileBar`, `components/profile-bar.tsx`; the same on staff profiles), on every tab: back button, initials, name, the status badge (with `clients.edit` it opens the choices), "Archived in Clockify" when it applies, chips for what is switched on (**Notice first**, **Keeps** a therapist, **Dyad**, **siblings**; clicking one opens the Flags card), age, **Next** and **Last** session, and the first contact with buttons to call and email. One row, so the tab below starts high on a small laptop. By its own width (a container query) it leaves out the last session first, then the contact and the age, then the next session; flags and badges are never left out. With two or more flags the contact is a first name only.
- **Tab bar** (`SectionTabs`, `components/section-tabs.tsx`; also on staff profiles, a location, Time off and Invoices): a shaded bar with the open tab filled in blue. On profiles it runs from edge to edge (`edge`), so its lines set the top row apart from the tab, and it stays in view while scrolling.
- **All details** (right of the row): **Next** and **Last session**, **Gender**, **Date of birth** (with the age), **Start date** and **Last day** (the pencil opens a pop-up to set or clear each), sessions in the last 12 months, services, and **Parents and contacts** (see [client-contacts](../client-contacts/README.md)). Missing information opens it by itself for a contact, gender or start date. On phones the same facts are the **Details** tab.
- **Tabs** (the bar stays at the top while you scroll):
  - **Overview:** a [Summary](../profile-summary/README.md) in plain English, with what needs a look first. Amber buttons beside its title appear only when needed: recurring sessions to check (goes to Recurring sessions) and services that need review (goes to the services table). Beside it, or under it when the page is narrower than 64rem (a phone, a narrow window, an appointment open beside it): [Upcoming appointment warnings](../appointments/README.md) (`schedule.plan`) and the **Missing information** card (above), when something is missing. Under the Summary, Notes and Conversations: open on screens at least 800px tall, else one line each that opens on a click (it isn't closed again, so a note being typed is never lost). Sessions are on the Schedule tab.
  - **Schedule:** the client's sessions by day, week, month or agenda (the Schedule calendar, kept to this client in the browser), showing each session's therapist name instead of repeating the client's name. **New session** starts with the client filled in. With `schedule.plan`, a **Draft** switch adds their [draft sessions](../scheduling-assistant/README.md).
  - **Goals and Services** (`schedule.plan`; called *Agreed schedule* until December 2026, still `agreed` in the code): the **Services and goals** card (below).
  - **Recurring sessions** (`schedule.plan`): the client's [recurring sessions](../standing-sessions/README.md#on-a-profile) as a **Calendar** (their usual week) or a **List**, with **Add** and, in the list, **Show past**. An amber count on the tab shows how many need checking.
  - **Availability** (`schedule.plan`): the weekly times they can come, shown and entered like a therapist's hours (see [schedule-proposals](../schedule-proposals/README.md)).
  - **Time off** (`schedule.plan`, with how many are coming up): the days the family is away; their recurring sessions then show as cancelled (see [client-time-off](../client-time-off/README.md)).
  - **Preferences:** how the clinic schedules them. Left, the **Flags** card (notice, can be in a dyad, session days and siblings, saved together with **Save**/**Cancel**; see [client-flags](../client-flags/README.md)). Right, **Therapists to avoid** (see [clients-to-avoid](../clients-to-avoid/README.md)). Shown to everyone who can read clients.
  - **Proposal** (`schedule.plan`): see [schedule-proposals](../schedule-proposals/README.md).
  - **Billing** (`billing.read`): the price group and rates.
  - **Services and goals:** a block per discipline (no discipline last, as **Other services**). The left column has its name and the **weekly goal**: one for the whole discipline, as the family agrees to it, with what the recurring sessions give (see [scheduling-assistant](../scheduling-assistant/README.md)). The pencil beside the name opens the goal, and **Set goal** shows when there is none. **Add goal** at the top starts any discipline the clinic offers, before its services are added; **Add** in a block's header offers only that discipline's services; **Add a service without a goal** under the blocks offers all. The right side is a row per service. A row's **…** menu has **Pause**, **End** and **Remove** (after a confirm). A service without a discipline has its goal on its own row. For ABA, a line gives this month's [supervision](../supervision/README.md). It is the card on Goals and Services; someone without `schedule.plan` gets it on a **Services** tab of its own, as a plain list without goals or blocks. Each row also says how many hours **each week** its recurring sessions give, which is how the goal is split between home, clinic and online. A discipline with a goal keeps its block when it has no services. A goal for a service (with no discipline) no longer taken, and past goals, are listed under the blocks. The rows are for reading. **Add** and a row's pencil open a pop-up with, for `schedule.plan`, its **Location** ([fills in their sessions](../service-locations/README.md); required for a new one), **Therapists** with a note each (**Only them** keeps the client to those for that service) and **Needs a therapist assistant**. Each pop-up saves by itself: the service first, then location, assistant and therapists. **Preferred assistants** show under the blocks once a service needs one. Needs-review services show **Keep** / **Remove** in their row.

  Tabs the account can't use are left out. The side sheet from the Calendar's Client view keeps the single-column agreed schedule.
- **Privacy:** the client id never goes in the URL. It rides in the browser history entry, so reload, Back and Forward keep the client, while a copied link or a new tab shows **Pick a client**. Opening in a new tab uses a one-time hand-off: the first tab keeps the id in memory under a random token (60 s, single use) and opens `/clients/profile?open=<token>`; the new tab asks its opener (same origin) for the id, puts it in its own history state and drops the token from the URL. If the token is used up or the first tab is gone, it shows **Pick a client**. Only the profile's tab is in the address (`?tab=schedule`). The Schedule tab asks the calendar for the date range without any client id (`view: 'client_profile'` in the audit event) and keeps this client's sessions in the browser.
- **States:** loading skeleton, "Pick a client", "This client doesn't exist" (404), error with retry, and no access (`clients.read`).

### Switching client from the name
The last breadcrumb on a client profile is the client's name, like on a [staff profile](../staff-profile/README.md). Clicking it lists every client with a search by name, grouped by status with archived ones at the end. Picking one opens their profile in place on the same tab (on Schedule, the same week); the icon on a row opens it in a new browser tab. On phones the same list opens from the button beside the name (`components/client-switcher.tsx`; the parts shared with staff are in `person-switcher.tsx`). The search runs in the browser and the client's id stays out of the URL.

### Previous and next on a profile
Client and staff profiles have **Prev** / **Next** buttons (top bar on desktop, beside the name on phones; `components/profile-pager.tsx`). They open the previous or next person on the same tab, with a “3 of 14” count.
- **Order:** the Clients or Staff list the profile was opened from, with its tab, search, filters, sort and grouping (every page of it). The order is fixed when the profile is opened, so an edit that takes a client out of the filter doesn't change where Next goes (the query is `static`: a save that refreshes everything, such as a gender, doesn't re-run it). It works the same from the new-tab icon beside a name: the list is handed over with the same one-time token as the client.
- **Opened from anywhere else, or after a reload:** everyone active, by name; or everyone, when this person isn't active.
- **Privacy:** the list (its filters can hold names) is kept in memory only, in each tab (`lib/profile-list.ts`); the history entry holds a random key. Client ids stay out of the URL.
- On the Schedule tab the open week is kept too (a date in the history entry).
- What's typed but not saved isn't carried to the next person.

## Data model (`apps/api/migrations/0005_clients.sql`)
- `clients`: one row per Clockify project (`workspace_id`, `clockify_project_id` unique), with `name` and `archived` following Clockify. PHI.
  - Has `created_at`, `updated_at` and `deleted_at`.
  - A project that disappears from Clockify gets `deleted_at`; if it comes back, that is cleared. Clients are never hard-deleted.
- `services`: the catalogue, one row per distinct Clockify task name per workspace (whitespace collapsed). Not PHI.
  - `active` is true while an active task on a non-archived project carries the name.
  - Services are never deleted, only deactivated.
- `client_services`: `(client_id, service_id)` plus `created_by` and timestamps. Ours only; never written to Clockify. PHI.
  - Removing a service sets `deleted_at`; adding it back clears it.
- From `0006_price_groups.sql`: `clients.price_group_id` (set here only), and from the sync `clients.rate_match` and `clients.suggested_price_group_id`; `client_rates` holds each client's Clockify task rates (soft-deleted when gone). See [services](../services/README.md).
- From `0008_client_care_status.sql`: `clients.care_status` (`active` default, `on_hold`, `discharged`; CHECK constraint). Set here only, never by the sync.
- From `0049_client_status_new.sql`: `care_status` adds `new`, which is now the column default (clients already here keep their status).
- From `0067_client_start_date.sql`: `clients.start_date` (date, null = not set), with a check that it is not after `last_day`.
- From `0110_price_group_new_clients.sql`: `price_groups.for_new_clients`, true while the group's Clockify project is marked as a template.
- From `0048_client_last_day.sql`: `clients.last_day`, `clients.last_day_done` (the date already acted on); `notifications.kind` and `notification_settings.kind` add `client_left`. Logic: `apps/api/src/lib/client-departures.ts`, run by the `staff-departures` job and by the save.

Sessions are matched to a client by `(workspace_id, clockify_project_id)`.

## Sync
Each Clockify sync run lists all projects with their tasks (`/projects?hydrated=true`, archived included) before the transaction. Inside the same transaction as the sessions, it:
- upserts clients;
- marks missing projects deleted;
- upserts services and deactivates any no longer seen.

An empty project list is treated as a bad response, and nothing is marked deleted. The sync run's audit event carries the project count (`clients`).

Clockify gives almost every project the same template of ~21 tasks, so tasks don't say which services a client really takes. That is why the picks are kept here. They were first filled from the sessions actually logged: `pnpm --filter @vitalhis/api services:fill --from 2023-01-01` adds every service a client's sessions were logged under (fees and internal time skipped, services removed by hand never re-added). Run on 2026-12-05: 609 services across 282 clients. See [staff](../staff/README.md#services-offered), which the same command fills. Since then every sync adds the services new sessions use, each badge shows where the service came from, and services that sessions added but no session uses any more are flagged (filter **Service check: Needs review**): see [notifications](../notifications/README.md).

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| POST | `/api/clients/query` | `clients.read` | Body: optional `search` (≤100 chars), `tab` (`active` default, `new`, `on_hold`, `discharged`, `archived`, `all`; legacy `status` alias kept), `filter` (validated filter tree over `name`, `parentName`, `parentEmail`, `careStatus`, `service`, `priceGroup`, `rateMatch`, `priceCheck`, `serviceCheck`, `gender`, `missing`, `dyad`, `goal`, `standing`, `startDate`, `dateOfBirth`, `availability`, `sessionDays`, `lastSession`, `nextSession`; `goal`, `standing` and `availability` take `set` / `not_set`), `groupBy` (`none`, `careStatus`, `priceGroup`, `rateMatch`, `archived`), `sort` (`name`, `parentName`, `parentEmail`, `careStatus`, `priceGroup`, `services`, `missing`, `gender`, `startDate`, `goal`, `standing`, `lastSession`, `nextSession`; `priceGroup` needs `billing.read`; without `schedule.plan`, filtering or sorting by goals, recurring sessions or availability is 403 `plan_only`), legacy `service` / `priceGroup` params, `page`, `pageSize` (100/200/500). POST so names in search/filters never land in a URL. Returns `{ clients, page, pageSize, total, tabCounts, groups? }`. Each client has `dyad`, `sessionDays`, `missing` and `plan` (`{ goals, standing, availability }`, null without `schedule.plan`). |
| POST | `/api/clients/order` | `clients.read` | Same body as `/api/clients/query` without the pages. Returns `{ ids }` of the whole list in order (no names), for Prev / Next on the profile. Audits `clients.viewed` with the count and `idsOnly`. |
| GET | `/api/clients/names` | `clients.read` | `{ clients: [{ id, name, careStatus, archived }] }`: every client by name, for the list behind the name on a client profile. Audits `clients.viewed` with `view: 'names'` and the count. |
| POST | `/api/clients/facets` | `clients.read` | Optional body `{ tab? }` (the same tabs). Returns `{ careStatus, service, priceGroup, rateMatch, priceCheck, serviceCheck, gender, missing, dyad, sessionDays, goal, standing, availability }` (the last three empty without `schedule.plan`) options with ids, labels, and client counts (no client names) for the Filter dropdown. |
| GET | `/api/clients/:id` | `clients.read` | The client plus `missing` (only what the reader may see), `rates` (their Clockify rates for client services, each with the comparison group's rate), `sessionsLastYear` and `recentSessions` (10, newest first: `startAt`, `endAt`, `durationSeconds`, `serviceName`, `staffName`). 404 if gone. |
| GET | `/api/clients/templates` | `clients.read` and `clients.create` | `{ templates: [{ id, name }] }`: the price groups a new client can be made from. Not PHI, not audited. |
| POST | `/api/clients` | `clients.read`, `clients.edit` and `billing.edit` | Body `{ name, priceGroupId, confirmSimilar? }`. 201 `{ created: true, client: { id, name } }`, or 200 `{ created: false, similar }` when a client has almost the same name and it wasn't confirmed. 409 `name_taken` / `not_configured`, 400 `bad_choice` / `bad_name`, 502 `unconfirmed` / `clockify_failed`. Audits `client.created` (success or failure, never the name), or `clients.viewed` for the similar names. |
| GET | `/api/services` | `clients.read` | The services catalogue `{ id, name, active }`. Not PHI, so not audited. |
| GET | `/api/price-groups` | `clients.read` | `{ priceGroups: [{ id, name, kind }] }` for the filter and the select. Not PHI, not audited. |
| PUT | `/api/clients/:id/price-group` | `clients.edit` | Body `{ priceGroupId }` (`null` clears). The group must be live and in the client's workspace (400 `bad_choice`). Returns the updated client. |
| PUT | `/api/clients/:id/care-status` | `clients.edit` | Body `{ careStatus: 'active' \| 'on_hold' \| 'discharged' }`. Returns the updated client; setting the current status again is a no-op (no audit event). |
| PUT | `/api/clients/:id/start-date` | `clients.edit` | Body `{ startDate: 'YYYY-MM-DD' \| null }`. Returns the updated client; 400 `bad_dates` if after the last day. Audit `client.updated` with `changed: ['startDate']`. |
| PUT | `/api/clients/:id/date-of-birth` | `clients.edit` | Body `{ dateOfBirth: 'YYYY-MM-DD' \| null }`. Returns the updated client; 400 `bad_dates` if in the future. Audit `client.updated` with `changed: ['dateOfBirth']`, never the date. |
| PUT | `/api/clients/:id/last-day` | `clients.edit` | Body `{ lastDay: 'YYYY-MM-DD' \| null }`. Returns the updated client; a past date also sets `careStatus` to `discharged`. |
| POST | `/api/clients/bulk-update` | `clients.edit` | Body `{ ids (1–500 client ids), changes: { careStatus?, priceGroupId? (null clears), services?: { mode: 'add' \| 'remove', serviceIds } } }`, at least one change. One transaction: a missing client (404) or a bad choice (400 `bad_choice`; added services must be active client services, the group live and in the client's workspace) changes nothing. Clients already as asked are skipped. Returns `{ updated, unchanged }`. |
| POST | `/api/clients/price-groups/assign-suggested` | `clients.edit` | Puts every active client with no group on their suggested group. Returns `{ assigned }`. |
| PUT | `/api/clients/:id/services` | `clients.edit` | Body: `{ serviceIds }` (≤50), the full new list; returns the updated client. A newly added service must be active and in the client's workspace, or the request fails with 400 `bad_choice`. A service the client already has may stay even after it went inactive. Saving the same list does nothing. |

No Clockify ids, notes or rates are returned.

## Access & audit
- **Roles:** owner and admin have `clients.read` and `clients.edit`. Staff have neither yet.
- **Audited:**
  - Every list read (`clients.viewed`): row count, page, `tab` / `status`, `groupBy`, `filterFields` (distinct field names only), `conditionCount`, whether a search was used (never search text or filter values), and legacy service/priceGroup filter kinds.
  - Loading filter facets (`clients.facets_viewed`): `{ services, priceGroups }` counts only (never names).
  - Opening a client (`client.viewed`).
  - Every services change (`client.updated`): `{ changed: ['services'], added, removed }` as counts, written in the same transaction as the change.
  - Every status change (`client.updated`, `{ changed: ['careStatus'] }`; never the old or new value).
  - A last day change (`client.updated`, `{ changed: ['lastDay'] }`, never the date) and each client it stops (`client.left`, `{ notified, via: 'job' | 'save' }`; no actor for the job).
  - Every bulk edit: one `client.updated` per changed client (`{ changed, via: 'bulk', added?, removed? }`, service counts only) and one `clients.bulk_updated` (`{ requested, updated, fields }`).
  - Every price group change (`client.updated`, `{ changed: ['priceGroup'] }`; `via: 'suggested'` when bulk-assigned), plus one `clients.price_groups_assigned` (`{ assigned }`) per bulk assignment.
- The details pane is refreshed from the save's response, not refetched, so one save doesn't log an extra view.

## Notes / not yet built
- Clients can't be created or renamed here; that stays in Clockify.
- Services are not yet used anywhere else. Scheduling will read `client_services`.
- No other client fields yet (contact details, guardians, funding). Add them as they're asked for.
