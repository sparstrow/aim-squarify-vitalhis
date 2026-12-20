# Standing sessions page

## Overview

`/standing-sessions` (sidebar, after Appointments) lists every client's standing weekly sessions in one
table that works like the Appointments page. The sessions themselves are the ones on a client's Agreed
schedule (see [scheduling-assistant](../scheduling-assistant/README.md)); this page adds no new kind of
record.

- **Tabs:** *Current* (still has a date to come), *To check* (current with a warning; "no hours set"
  alone doesn't count), *Ended* (no more dates) and *All*.
- **Find:** search (client, service or therapist), Filter, Advanced filter, Group by, Display (columns,
  density, frozen columns), saved Views, sorting, keyboard shortcuts (`?`) and Export to Excel
- **Every column** sorts from its header and is in the Filter menu, including start time and Checks.
  (see [table-toolkit](../table-toolkit/README.md) and [export](../export/README.md)).
- **Change:** New standing session (pick the client, then the same form as on the client), a details
  pane with Edit and Remove, and ticked rows with *Edit sessions* (therapist, location and room, Until
  date) or *Remove*. Up to 200 at once.
- **Therapists by service:** once a service is picked (New standing session, Edit, the client's form
  and the Draft session sheet), the therapist list shows only staff who offer it, from their
  *Services offered* ([staff](../staff/README.md)). In *Edit sessions* it shows those who offer every
  ticked row's service. **Show all therapists** at the bottom of the list shows everyone (for a
  cover), and a therapist already on the session stays listed, marked "doesn't offer this service".
  Search works on whichever list is shown. Staff with no services offered appear only under Show all.
- Table only; there is no calendar view here.

Nothing on this page writes to Clockify.

## Data model

No new tables. It reads `standing_sessions` with clients, services and staff. Migration
`0052_standing_sessions_views.sql` lets saved views use the table key `standing_sessions`.

## API

All routes need `schedule.plan`. Request and response shapes are in
`packages/shared/src/standing-sessions.ts`.

| Route | Does |
|---|---|
| `POST /api/standing-sessions/query` | One page of rows with their checks, the tab counts, weekly minutes, groups and filter values. |
| `GET /api/standing-sessions/options` | Clients with a service taken, and active therapists with the client services each offers (`serviceIds`). |
| `POST /api/standing-sessions/export` | Excel file (all matches, this page or the ticked rows). Also needs `data.export`. |
| `POST /api/standing-sessions/bulk-update` | Changes therapist, location and room, or end date on the ids given. |
| `POST /api/standing-sessions/bulk-delete` | Removes (soft delete) the ids given. |

Adding and editing one session use the per-client routes,
`POST` / `PUT` / `DELETE /api/clients/:id/standing-sessions`.

A bulk change runs each session in its own transaction and returns `done`, `unchanged` or `failed` with
a message for each, so one refusal (for example a therapist the client can't be booked with) doesn't
stop the rest.

## Access & audit

| Event | Metadata |
|---|---|
| `standing_sessions.viewed` | Row count, page, tab, grouping, whether there was a search, filter field names and condition count. Never the search text or filter values. |
| `standing_sessions.options_viewed` | Client and staff counts. |
| `standing_sessions.exported` | Row count, scope, columns (and the query details above for "all"). |
| `client.standing_session_updated` / `_deleted` | One per session changed in bulk, marked `bulk: true`. |

## Notes

- The checks are worked out when the page is read, so each request checks every standing session and
  pages the result on the server. That suits a clinic's few hundred; revisit if it grows far past that.
- Bulk edit has no day, time, length or service: those differ from session to session.
- To stop a session from a date, set **Until**. *Remove* is for ones entered by mistake.
- A standing session that starts before the client's start date (Clients, `clients.start_date`) shows
  the check "Starts before client's start date" (`before_client_start`, warning only). In the form,
  **From** defaults to the client's start date when it is later than today.
