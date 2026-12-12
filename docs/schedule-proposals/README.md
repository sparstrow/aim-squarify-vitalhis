# Schedule Proposals

## Overview
Step 11 of the [scheduling plan](../scheduling-plan.md): taking a new client from "created" to "booked every week". It ships in four parts:

| Part | What | Status |
|---|---|---|
| 11a | The client's availability and preferred therapists | Built |
| 11b | Recommend and adjust a weekly schedule | Next |
| 11c | Propose, record changes, propose again | Planned |
| 11d | Accept: the schedule becomes standing sessions | Planned |

### 11a: when the client can come
On the client profile's **Agreed schedule** tab:

- **When they can come**: weekly times the family offers: a weekday, from and to (quarter hours; *End of day* is allowed), where (Any, Clinic, In-home, Online, Community, School), an optional location, and optional dates (for a time that only holds for a while, like a school term).
- **Preferred therapists**: therapists the family would like, each with an optional team note. The picker lists only active therapists who offer one of the client's services and are not on the client's avoid list.
- **Session shape** is the goal's session length, as before: the goal card reads "6 h a week · 2 h sessions (3 a week)", or adds "any length" when no length is set (no separate switch was added).

Once a client has at least one time in effect on a date, any session that date not inside a time on that weekday is flagged **Outside when the client can come**:

- the booking form and the session form (a warning; saving still works);
- standing sessions and draft-week sessions (a warning in their list of things to check);
- the Slot Finder, in the *About the client* note.

The Slot Finder also lists the client's preferred therapists first among those who fit.

With no time set (or none in effect that date), nothing is flagged.

## Data model
Migration `0037_client_availability.sql`:

- `client_availability`: `client_id`, `weekday` (1 = Monday … 7), `start_time` < `end_time` (`24:00` allowed), `setting` (nullable = any), `location` (≤ 120), `starts_on` / `ends_on` (optional), `created_by` / `updated_by`, timestamps, `deleted_at`.
- `client_preferred_staff`: `client_id`, `staff_id`, `note` (≤ 200), `created_by`, timestamps, `deleted_at`. At most one live row per client and therapist.

Both are ours only; Clockify isn't changed.

## API
All need `schedule.plan`. Each write returns the client's whole agreed schedule (`AgreedSchedule`), which now carries `availability` and `preferred`. Each staff entry also carries `offersClientService`.

| Method | Path | Notes |
|---|---|---|
| POST | `/api/clients/:id/availability` | `{weekday, start, end, setting?, location?, startsOn?, endsOn?}` → 201 |
| PUT | `/api/clients/:id/availability/:windowId` | Same body |
| DELETE | `/api/clients/:id/availability/:windowId` | Soft delete |
| POST | `/api/clients/:id/preferred-staff` | `{staffId, note?}` → 201. 404 if the therapist isn't active here; 409 `client_excluded` (avoid list) or `already_preferred` |
| DELETE | `/api/clients/:id/preferred-staff/:staffId` | Soft delete |

The checks add:

- `outsideAvailability` (boolean) to `POST /api/staff-availability/check` and to each result of `check-many`;
- `{kind: 'outside_availability'}` to standing and draft warnings;
- `client.outside` (dates) and `candidate.preferred` to the Slot Finder result.

## Access & audit
- Permission: `schedule.plan` on every route; the UI section is shown on the Agreed schedule tab only.
- Audit (same transaction, ids only):
  - `client.availability_updated` `{change: created|updated|deleted, availabilityId}`;
  - `client.preferred_staff_added` `{staffId, note: boolean}`;
  - `client.preferred_staff_removed` `{staffId}`.
- The note is free text for the team; the form says never to write clinical details. It's never logged or put in audit metadata.

## Notes
- Times are clinic-local (the configured time zone), like standing sessions.
- The check is per date: a time with dates only counts within them; on a date where no time is in effect, the client is treated as "not set".
- Demo clinic: *Maya Singh (MS)* is a new client waiting for a schedule: goals for ABA (6 h, 2 h sessions) and Speech (1 × 1 h), clinic times Mon/Wed 3–7 PM and Fri 2–6 PM, and a preferred therapist. Existing demo databases get new migrations without a rebuild: `pnpm --filter @vitalhis/api demo:migrate`.
- Knowledge center: *Set when a client can come*.
