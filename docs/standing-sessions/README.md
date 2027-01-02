# Weekly recurring sessions page

## Overview

`/standing-sessions` (menu, under Sessions) lists every client's weekly recurring sessions in one
table that works like the Appointments page. The sessions themselves are the ones on a client's Agreed
schedule (see [scheduling-assistant](../scheduling-assistant/README.md)); this page adds no new kind of
record.

On screen these are **weekly recurring sessions** (until December 2026: "standing sessions"). The code, the
address, the tables and the audit codes still say `standing`; only the words people see changed.

- **Tabs:** *Current* (still has a date to come), *To check* (current with a warning; "no hours set"
  alone doesn't count), *Ended* (no more dates) and *All*.
- **Find:** search (client, service or therapist), Filter, Advanced filter, Group by, Display (columns,
  density, frozen columns), saved Views, sorting, keyboard shortcuts (`?`) and Export to Excel
- **List, By therapist or By client:** the same sessions as a usual week, a column per weekday and no dates, with a row per
  therapist or client. It follows the tab, search and filters, up to 500 at once. The choice is kept in the browser.
- **In the calendars too:** *Booked sessions / Recurring sessions* on Calendar, Staff view, Client view and
  My calendar (`apps/web/src/components/schedule/person-recurring.tsx`).
- **Therapists** (`appointments.read_own`) see only their own, as a calendar or a list, to look at. The server
  picks them by the staff member their account is linked to, whatever the request asks for, and leaves out the
  warnings (they can say something about a client or an avoid list). `own.linkedStaff` is 0 when the account
  isn't linked, and the page says so. The audit event has `own: true`.
- **Every column** sorts from its header and is in the Filter menu, including start time and Warnings.
  (see [table-toolkit](../table-toolkit/README.md) and [export](../export/README.md)).
- **Has warnings:** a button that shows only the ones with something to check, on whichever tab is open.
  Its number is how many of the listed ones have a warning (`summary.withWarnings`), so it follows the tab,
  search and filters. The **Warnings** column (called *Checks* until December 2026; still `checks` in the code)
  shows how many problems each has, then what they are.
- **Change:** New recurring session (pick the client, then the same form as on the client), a details
  pane with Edit and Remove, and ticked rows with *Edit sessions* (therapist, location and room, Until
  date) or *Remove*. Up to 200 at once.
- **Therapists by service:** once a service is picked (New recurring session, Edit, the client's form
  and the Draft session sheet), the therapist list shows only staff who offer it, from their
  *Services offered* ([staff](../staff/README.md)). In *Edit sessions* it shows those who offer every
  ticked row's service. **Show all therapists** at the bottom of the list shows everyone (for a
  cover), and a therapist already on the session stays listed, marked "doesn't offer this service".
  Search works on whichever list is shown. Staff with no services offered appear only under Show all.
- One person's calendar is on their profile (below).

### On a profile

With `schedule.plan`, one person's recurring sessions also show on their profile. Both views read
`POST /api/standing-sessions/query` with `staffId` or `clientId`, and a click opens this page's details
pane, with Edit and Remove.

- **Therapist profile, Recurring sessions tab:** *Calendar* or *List* (the choice is remembered in the
  browser; Calendar to begin with).
  - Calendar is a usual week: a column per weekday (the weekend only when used), no dates. A red outline is
    something to check. It opens on the hours that have sessions; **Full day** shows the rest (see
    [calendar](../calendar/README.md#hours-shown)).
  - Calendar is also marked with their working hours (`staff.read`): time outside them is hatched, and each
    day's hours and location are written under its name. The fitted hours take in the whole working day, and
    the weekend shows when they work then. It's the schedule in effect today, else the next to start; a line
    above says which dates, when new hours start, and links to **Availability**. Time off isn't shown (the
    week has no dates). Someone with no hours set is not marked. It reads `GET /api/staff/:id/availability`.
  - List is day by day, with time, client, service, location, room, From/Until and checks.
- **Client profile, Recurring sessions tab:** the same *Calendar* or *List*, with **Add**. The list is the one
  from the Agreed schedule panel: what to check written out, and **Show past**.

The Schedule tab of a profile only shows what is booked.

One of a client who has stopped service, or of a service that has ended, stays listed as a record: it's in nobody's way
(no overlap or travel warning, on it or on the others) and its therapist counts as free.

Ended ones are left out, except with Show past. The total ("7 recurring sessions a week") counts those that have started; later
ones are counted apart.

Nothing on this page writes to Clockify.

### Sessions already made

Changing a recurring session only decides the weeks not made yet; the weekly job
([auto-sessions](../auto-sessions/README.md)) has already put the next weeks in Clockify. So after saving a
single edit (the Agreed schedule panel, the client's Recurring sessions tab, and this page), or a bulk edit, with `appointments.edit` and
`schedule.plan`, the app asks **"Also change the N sessions already made from <date>?"** with a list (date,
time, therapist, status; all ticked) and **Change them** / **Leave them**. The list holds the made sessions
from today (or the session's From date, if later) that differ from the recurring session's values now:
weekday, start, length, service, location, room, and the therapist (only for people with `appointments.create` and `appointments.delete`, since it re-creates the session). Cancelled ones are left out. Changing them writes the
recurring session's values to those sessions in Clockify (each its own write and audit event) and updates
their draft rows. **Removing** a recurring session (single or bulk, with `appointments.delete`) asks the same
for the sessions already made: **Delete them** deletes them in Clockify. A result toast says how many
changed and how many failed.

The reverse also exists: changing a session made from a recurring session can change the recurring session
([appointments](../appointments/README.md), "This and following").

## Data model

No new tables. It reads `standing_sessions` with clients, services and staff. Migration
`0052_standing_sessions_views.sql` lets saved views use the table key `standing_sessions`.

## API

All routes need `schedule.plan`. Request and response shapes are in
`packages/shared/src/standing-sessions.ts`.

| Route | Does |
|---|---|
| `POST /api/standing-sessions/query` | One page of rows with their checks, the tab counts, weekly minutes, how many have a warning, groups, filter values (every one there is, with 0 when the open tab has none; counts follow the tab) and the disciplines (for colouring a week calendar). `onlyWarnings: true` lists only those with a warning. |
| `GET /api/standing-sessions/options` | Clients with a service taken, and active therapists with the client services each offers (`serviceIds`). |
| `POST /api/standing-sessions/export` | Excel file (all matches, this page or the ticked rows). Also needs `data.export`. |
| `POST /api/standing-sessions/bulk-update` | Changes therapist, location and room, or end date on the ids given. |
| `POST /api/standing-sessions/bulk-delete` | Removes (soft delete) the ids given. |

| `POST /api/standing-sessions/made` | Body `{ standingSessionIds, from, mode: 'update' \| 'delete' }`. The sessions already made from them on or after `from` (cancelled left out; `update` lists only those that differ from the recurring session). Needs `schedule.plan` and `appointments.edit` (`update`) or `appointments.delete` (`delete`). |
| `POST /api/standing-sessions/apply-made` | Body `{ mode, entryIds }`: sets the ticked sessions to their recurring session's values, or deletes them, in Clockify. Answers `{ changed, unchanged, failed, errors: [{ code, count }] }`; one failure doesn't undo the others. |

Adding and editing one session use the per-client routes,
`POST` / `PUT` / `DELETE /api/clients/:id/standing-sessions`.

A bulk change runs each session in its own transaction and returns `done`, `unchanged` or `failed` with
a message for each, so one refusal (for example a therapist the client can't be booked with) doesn't
stop the rest.

## Access & audit

| Event | Metadata |
|---|---|
| `standing_sessions.viewed` | Row count, page, tab, grouping, whether there was a search, filter field names, condition count, and `onlyWarnings` when on. Never the search text or filter values. |
| `standing_sessions.options_viewed` | Client and staff counts. |
| `standing_sessions.exported` | Row count, scope, columns (and the query details above for "all"). |
| `client.standing_session_updated` / `_deleted` | One per session changed in bulk, marked `bulk: true`. A change made from a session's details ("This and following") also writes `_updated` (and `_created` when the recurring session was split), with `scope` and `from`. |
| `standing_sessions.made_viewed` | Recurring session count, sessions listed, mode. |
| `standing_sessions.made_applied` | Mode, requested / changed / unchanged / failed counts. Each session changed or deleted also writes its own `appointment.updated` / `appointment.deleted` with `scope: 'standing'`. |

## Notes
- Editing a recurring session on this page or the client's profile changes it in place, as before; it doesn't split at a date. Only a change made from a session's details with "This and following" splits it.
- Clockify can't move a session to another therapist, so a therapist change on the sessions already made creates each for the new therapist and deletes the old one (`old_not_deleted` if the delete fails); see [appointments](../appointments/README.md).
- Tests: `apps/api/test/standing-scope-edit.test.ts`.

- The checks are worked out when the page is read, so each request checks every recurring session and
  pages the result on the server. That suits a clinic's few hundred; revisit if it grows far past that.
- Bulk edit has no day, time, length or service: those differ from session to session.
- To stop a session from a date, set **Until**. *Remove* is for ones entered by mistake.
- A recurring session that starts before the client's start date (Clients, `clients.start_date`) shows
  the check "Starts before client's start date" (`before_client_start`, warning only). In the form,
  **From** defaults to the client's start date when it is later than today.
