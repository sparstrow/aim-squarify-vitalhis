# Session type: Recurring, One-time or Coverage

## Overview
Every appointment has a **Session type**, kept in Clockify's **Session Type** field, and coverage says **who was covered**. From it the app knows which clients really belong to a therapist, which sessions shouldn't repeat, and what's still to cover when someone is away.

**Which type a session has** (first match):
1. It belongs to a recurring session here: with that session's therapist it's **Recurring**; with anyone else it's **Coverage** for that therapist. This can't be changed by hand while the link is there.
2. The type saved in Clockify.
3. A *Coverage* tag (sessions from before the field): **Coverage**. The app never adds the tag.
4. Otherwise **Not set**.

| Type | Filled in when | Notes |
|---|---|---|
| Recurring | booked with Repeats weekly, made ahead, or published from a recurring session | Moved for one day it stays Recurring and says "moved from Tue 4:00 PM". To make a session Recurring, use **Add to recurring sessions**. |
| One-time | booked once | Add the reason as a note on the appointment. |
| Coverage | a recurring session's day given to another therapist, or picked by hand | **Covering for** suggests whoever has the client's recurring session then. It can be left as *Not known*. |

**Where it shows:** the appointment's details, the booking, edit and bulk edit forms, the Appointments table (column, filter, grouping, sort, export) and a *Coverage* label on calendars.

**Copying a week:** a new draft copied from last week or an earlier draft leaves One-time sessions out. Coverage goes back to the therapist who was covered, or is left out when that isn't known. The draft says how many. A week duplicated inside Clockify copies the type too, which the app can't stop, so the same coverage a second week running gets the warning **Coverage again**.

**Linked features**

| Where | What the type changes |
|---|---|
| [Clients tab](../caseload/README.md) | Regular clients, no recurring session, coverage only |
| [Services tab](../service-dates/README.md) | Each service shows its regular clients; ending or removing one offers to switch them |
| [Sick-day cover](../sick-day-cover/README.md) | What's already covered and by whom; who has covered this client before |
| [Time off](../time-off/README.md) | "2 sessions to decide, 3 covered", with Find cover |
| [Sessions during time off](../therapist-time-off/README.md) | Cover booked from there is Coverage; a session moved to another day is One-time |
| [Notifications](../notifications/README.md) | "Booked for a service they don't offer" isn't raised for coverage |

## Setup
- Clockify: a dropdown custom field on time entries, **Session Type**, with the options `Standing`, `One-time` and `Coverage`. The app calls Clockify's `Standing` option **Recurring** on screen and still saves `Standing`. Not required, and **no default** (a default would label every old and copied session wrongly).
- Server: `CLOCKIFY_TYPE_FIELD_ID` = the field's id. Without it the type can't be picked; sessions still read as Recurring or Coverage from their recurring session or tag.
- If the options are renamed in Clockify, change the names in Settings, Clockify names, **Session type** ([name rules](../name-rules/README.md)).

## Data model
- `0087_session_type.sql`: `clockify_time_entries.session_type` (the option as Clockify has it, synced like `session_status`); `sessionTypes` and `coverageTags` in the name rules; `session_coverage` (`entry_id`, `covered_staff_id`): who was covered, which Clockify can't hold. It follows a session whose therapist change makes Clockify replace the entry, and is dropped at the next sync when Clockify says the session isn't coverage any more.
- The type is worked out in SQL when read (`sessionTypeSql`, `coveredStaffSql` in `apps/api/src/lib/session-type.ts`); nothing is written to old sessions until someone saves them.

Shared: `packages/shared/src/session-type.ts`.

## API
No routes of its own. `type` and `coveringFor` (our staff id) are optional on `POST /api/appointments`, `PATCH /api/appointments/:id` and `POST /api/appointments/bulk-update`; appointments return `type`, `typeFixed`, `coveringFor` and `movedFrom`. `409 not_configured` when a type is sent and the field isn't set up. `GET /api/appointments/edit-options` returns `typesOn` (the field is set up and its options are found) and `therapists` for Covering for.

## Access & audit
- Same permissions and audit events as the appointment itself. The audit names the changed fields, never who was covered.

## Notes
- The [assistant connector](../assistant-connector/README.md) shows the type and who was covered, and can set both.
- A published draft with no recurring session behind it stays **Not set**.
- Cancelled coverage doesn't count as coverage given.
- Knowledge center: *Say if a session is recurring, one-time or coverage* (`session-type`).
- Tests: `apps/api/test/session-type.test.ts`, `caseload.test.ts`, `staff-service-dates.test.ts`.
