# Services and price groups

## Overview
**Services** are the task names on Clockify projects. **Prices** are Clockify task rates: they're set and changed in Clockify and shown here read-only.

A Clockify project named **"Project Template - <name>"** is a price group's rate card, not a client. Today there are three:
- **Brampton:** the current Brampton rates.
- **Brampton 1.0:** the previous Brampton rates. Older clients are still on them.
- **Mississauga.**

A client project created from a template copies its task rates. A client whose rates were changed by hand goes on the single **Custom rates** group, and their own Clockify rates apply.

The **Services** page (`/services`) has two parts.

**Price groups**
- A card per group with its client count, plus a **Not assigned** card. Each card links to the Clients page filtered to that group.
- A suggestion banner: "N clients can be assigned from their Clockify rates", with the count per group and how many can't be matched. **Assign price groups** (needs `clients.edit`, and a confirmation) puts each unassigned client on their suggested group.
- A warning when clients are on a group their Clockify rates don't match. It links to the Clients page's **Needs review** filter.

**Services table** (powered by the shared [table toolkit](../table-toolkit/README.md), evaluated client-side over `/api/services/catalog`)
- **Status tabs:** **All** (default, active services), **Client services** (active client services), **Internal** (active internal services), and **Inactive** (`active=false`), each with live counts across the filtered set.
- **Toolbar:** Search (`/`), **Filter** (`F`: Type and Status with counts), **Advanced** (`Shift+F`: full filter tree over service name, type, status, each template's hourly rate in dollars, sessions last week, and clients taking, with instant "Show N services" preview), active removable filter chips + Clear all, **Group by** (`G`: Discipline, Type or Status, with Collapse all / Expand all), **Display** (row density, column visibility, drag + Up/Down reordering, left/right freezing, Reset columns), **Views** (`V`: server-side saved views under `table_key = 'services'`), and the `⌘?` keyboard shortcuts button.
- Columns: service, **discipline** (see [disciplines](../disciplines/README.md)), status (Active / Inactive), type, each template's hourly rate (— if it doesn't price the service), **sessions last week** (the previous Monday to Sunday in the clinic time zone, `CLINIC_TIME_ZONE`; the dates show under the header) and the number of clients who have it picked. Every column is sortable from its header.
- **Status:** a service is Inactive when no active task on a non-archived Clockify project has that name any more. Today that is only the three `_TEST…` tasks from testing.
- **Type** is **Client service** or **Internal**. Internal means staff time that isn't charged to clients but is paid to the therapist, such as Admin Hours, IT Assistance and Lead IT Hours. With `services.edit` the type is a select that saves on change.
- Internal services aren't offered in a client's services multi-select.
- **Bulk edit:** with `services.edit`, a checkbox column (header checkbox selects every row shown, group header checkboxes select the group, and `X` / `Shift+X` toggle selection from the keyboard). **Edit services** opens a dialog to set the discipline and/or type of all selected services at once.
- **Details pane:** clicking a service opens its side pane with status, type, discipline, **Can be a dyad** (whether two clients with one therapist at the same time in this service count as a [dyad](../dyads/README.md) rather than a double-booking; on by default for `ABA Direct - Clinic` and `ABA Direct - In home`), sessions last week, clients taking, hourly rates, and notes.
- Only the table rows scroll; the price group cards and toolbar stay put.

States: loading, no services yet, error with retry, no matches, and no access.

## Dated prices
Each sync also remembers when a price changed (`service_prices`), so earlier sessions keep their old price in the [Amounts check](../amounts-check/README.md). A service's details show since when, and what it was before.

## How a client's Clockify rates are matched
On each sync, each client's active task rates are compared with each template's. Only services both of them price are compared. Extra tasks, such as the old "Cancellation Fee - Regular", are ignored.
- **template:** every shared rate equals exactly one template's. That template is suggested.
- **custom:** shared rates exist but differ from every template. Custom rates is suggested.
- **ambiguous:** more than one template matches. Nothing is suggested.
- **none:** no comparable rates. Nothing is suggested.

The sync never changes which group a client is on. Only someone with `clients.edit` does, through the client's pane or **Assign price groups**.

At the first sync (Dec 2026) the counts were:

| Result | Clients |
|---|---|
| Brampton | 125 |
| Brampton 1.0 | 115 |
| Mississauga | 56 |
| Custom rates | 5 |
| No comparable rates | 2 |

## Data model (`apps/api/migrations/0006_price_groups.sql`, `0070_service_dyad.sql`)
- `services.kind`: `client` (default) or `internal`.
- `services.dyad_allowed`: `boolean NOT NULL DEFAULT false` (`true` for `ABA Direct - Clinic` and `ABA Direct - In home`).
- `price_groups`: `workspace_id`, `name`, `kind`, `clockify_project_id`, timestamps and `deleted_at`. Not PHI.
  - `kind` is `template` (with `clockify_project_id`) or `custom`. There is one custom group per workspace, named "Custom rates".
  - A template project that disappears or is archived in Clockify gets `deleted_at`.
- `price_group_rates`: `(price_group_id, service_id)`, `rate_cents` per hour and `currency`. Synced from the template's active tasks.
- `client_rates`: the same shape per client, from the client's project. Treated as PHI.
  - Rows that disappear get `deleted_at` and come back if the rate returns.
- `clients.price_group_id` (ours), `clients.rate_match` and `clients.suggested_price_group_id` (from the sync).

## Sync
This runs in the Clockify sync, inside the same transaction as clients and sessions, from the same project list:
- template projects become price groups and are not clients;
- the Custom rates group is created if it's missing;
- template and client rates are upserted, and rows not seen are soft-deleted;
- each client's `rate_match` and suggestion are recomputed.

Rates with no amount, such as the template's Floater Session, are skipped.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/services/catalog` | `services.read` | `{ priceGroups: [{ id, name, kind, clientCount }], lastWeek: { from, to }, disciplines: [{ id, name, serviceCount }], services: [{ id, name, active, kind, disciplineId, dyadAllowed, rates: { [groupId]: cents }, currency, sessionsLastWeek, clientCount }], rateCheck: { unassigned, suggested: { [groupId]: n }, noSuggestion, mismatched } }`. Names, rates and counts only, so not audited. |
| PATCH | `/api/services/:id` | `services.edit` | Body `{ kind?: 'client' \| 'internal', disciplineId?: uuid \| null, dyadAllowed?: boolean }` (at least one). Returns `{ id, kind, disciplineId, dyadAllowed }`. |
| POST | `/api/services/bulk-update` | `services.edit` | Body `{ ids: uuid[] (1–200), kind?, disciplineId? }` (at least one change). Returns `{ updated, unchanged }`. 404 if any id is unknown (nothing changes). |
| GET | `/api/services` | `clients.read` | The catalogue for the clients multi-select: `{ id, name, active, kind }`. |

The client endpoints for price groups (`/api/price-groups`, `PUT /api/clients/:id/price-group`, `POST /api/clients/price-groups/assign-suggested`) are in [clients](../clients/README.md#api).

## Access & audit
- **Roles:** owner and admin have `services.read` and `services.edit`. Staff have neither.
- **Audited:** changing a service's type, discipline, or dyad setting (`service.updated`, `{ changed, ... }`, plus `via: 'bulk'` from a bulk edit), and one `services.bulk_updated` per bulk edit (`{ requested, updated, kind }`). Price group changes on clients are audited as described in [clients](../clients/README.md#access--audit).

## Notes / not yet built
- Rates can't be edited here. Change them in Clockify: on the template for a group, or on the client's project for Custom rates.
- **Internal hours tracking is next:** hours logged against internal services, per therapist, for pay. Today internal services are only labelled.
- Duplicate or old task names in Clockify (for example "Late Pick up" and "Late Pick-up") show as separate services until they're renamed there. As of Dec 2026 neither has ever been used on a time entry. "Late Pick up" only sits on three projects: "Not Available", "ST Hours" and "Test Client".
