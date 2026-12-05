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

**Services table**
- Columns: service (with an Inactive badge), type, each template's hourly rate (— if it doesn't price the service), sessions in the last 90 days and the number of clients who have it picked.
- **Type** is **Client service** or **Internal**. Internal means staff time that isn't charged to clients but is paid to the therapist, such as Admin Hours, IT Assistance and Lead IT Hours. With `services.edit` the type is a select that saves on change.
- Internal services aren't offered in a client's services multi-select.
- Filters: type, show inactive and search.

States: loading, no services yet, error with retry, no matches, and no access.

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

## Data model (`apps/api/migrations/0006_price_groups.sql`)
- `services.kind`: `client` (default) or `internal`.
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
| GET | `/api/services/catalog` | `services.read` | `{ priceGroups: [{ id, name, kind, clientCount }], services: [{ id, name, active, kind, rates: { [groupId]: cents }, currency, sessions90d, clientCount }], rateCheck: { unassigned, suggested: { [groupId]: n }, noSuggestion, mismatched } }`. Names, rates and counts only, so not audited. |
| PATCH | `/api/services/:id` | `services.edit` | Body `{ kind: 'client' \| 'internal' }`. Returns `{ id, kind }`. |
| GET | `/api/services` | `clients.read` | The catalogue for the clients multi-select: `{ id, name, active, kind }`. |

The client endpoints for price groups (`/api/price-groups`, `PUT /api/clients/:id/price-group`, `POST /api/clients/price-groups/assign-suggested`) are in [clients](../clients/README.md#api).

## Access & audit
- **Roles:** owner and admin have `services.read` and `services.edit`. Staff have neither.
- **Audited:** changing a service's type (`service.updated`, `{ changed: ['kind'], kind }`). Price group changes on clients are audited as described in [clients](../clients/README.md#access--audit).

## Notes / not yet built
- Rates can't be edited here. Change them in Clockify: on the template for a group, or on the client's project for Custom rates.
- **Internal hours tracking is next:** hours logged against internal services, per therapist, for pay. Today internal services are only labelled.
- Duplicate or old task names in Clockify (for example "Late Pick up" and "Late Pick-up") show as separate services until they're renamed there.
