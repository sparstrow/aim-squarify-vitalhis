# Recurring appointments

## Overview
A session can be one of a weekly **recurring series**:
- **Booked series:** booked in one go with **Repeats weekly** in New session (also from the Slot Finder).
- **Standing series:** made from a client's standing session by the "Make sessions ahead" job or a
  published draft week (see [standing-sessions](../standing-sessions/README.md) and
  [auto-sessions](../auto-sessions/README.md)).

Such a session shows a small muted **repeat symbol** after the client's name: in the Appointments table,
on the phone cards and in the session details pane ("Part of a recurring series", with ⓘ help). Hover or
focus the symbol for "Part of a recurring series".

Editing one (**Save changes** in the edit form) or deleting one (**Delete** in the details pane) first asks
**"Edit recurring appointment — This appointment is part of a recurring series. Which events should this
apply to?"** (the delete dialog asks the same under "Which events?"):
- **This event** (default): only this occurrence.
- **This and following events:** this occurrence and every later one of the series.
- **All events:** every occurrence that hasn't started yet, earlier ones included.
- **Choose events:** a list of the occurrences still to come (and this one), to tick.

Under the choices the app shows what the choice reaches, checked on the server before saving: **"N sessions
will be changed / deleted"** and every risky one with what will happen to it: *Locked in Clockify* (will be
refused), *Clinic closed that day* (its new day is a [holiday](../holidays/README.md); will be refused),
*Inside the N-hour notice* (a late change or late cancellation; the notice hours are the
[cancellation policy](../cancellation-policy/README.md)'s). **Continue** saves; **Cancel** goes back. Saving
checks every session again (time has passed), and the result toast says how many changed and why any
failed ("6 sessions changed, 1 failed: locked in Clockify.").

Rules:
- A session that has already **started is never reached** through the series; only the session being
  edited changes if it is itself in the past.
- Only what was changed is applied to the others. A new day moves each other session by the **same number
  of days within its own week** (a Tue/Thu series moved Tue→Wed becomes Wed/Fri); a new start or length sets
  the same start or length; service, location, room and status set the same value (status through the
  cancellation policy, in start order per client). A new therapist re-creates each session for them (see
  [appointments](../appointments/README.md)); re-created sessions stay in the series. Client, tags and
  billable are never carried (moving to another client changes only that session; the form doesn't ask).
- For a **standing series**, *This and following events* also changes (or ends, on delete) the standing
  session from this session's date, and *All events* from today; *Choose events* leaves it alone. This is the
  behaviour described in [appointments](../appointments/README.md) ("Sessions made from a standing session").
- There is no drag-to-move on the calendars today; edit and delete are the only ways to change a session here.

Validate, warn, explain: the scoped save validates each session as a single edit does (locked, changed in
Clockify, clinic closed, room full, clients to avoid, gender rule) and refuses only those, never silently
dropping or moving others. A changed session then shows the usual session warnings (no new warning kind:
the series link itself can't make a session wrong). The pop-up before saving is the series preview below.

## Data model
Migration `0075_booked_series.sql`: `booked_series_entries (workspace_id, clockify_entry_id, series_id,
created_by, created_at, updated_at, deleted_at)`, primary key `(workspace_id, clockify_entry_id)`. Clockify
has no notion of a series, so the link is ours, keyed by the Clockify entry (it survives syncs). Every session
created by one booking request with more than one session gets the same `series_id`, written the moment
Clockify accepts it. A session re-created for another therapist moves its link to the new entry. Ids only,
no PHI.

Standing series need no new table: they are linked through `draft_sessions.standing_session_id` /
`clockify_entry_id`. `lib/booked-series.ts` loads either kind; `seriesKinds()` answers "which of these rows
is in a series" for a page of the table in one query.

## API
Shapes in `packages/shared/src/standing-scope.ts` and `appointments.ts`.

| Route | Does |
|---|---|
| `POST /api/appointments` | Unchanged body; a request with several sessions links them as one booked series. |
| `POST /api/appointments/query`, `GET /api/appointments/:id` | Each row/detail has `recurring: 'booked' \| 'standing'` when it is part of a series (left out otherwise). |
| `GET /api/appointments/:id/series` | `{ kind, standingSessionId, noticeHours, fromDate, sessions }`: this session and the series' sessions that haven't started (not cancelled), each with `locked` / `late`. |
| `POST /api/appointments/:id/series-preview` | Body `{ mode: 'update' \| 'delete', scope, ids?, start?, end?, location? }` (the edit's new values). Answers `{ sessions: [{ …session, newDate?, newStart?, risks: ('locked' \| 'late' \| 'clinic_closed')[] }], noticeHours }`. Changes nothing. |
| `PATCH /api/appointments/:id` | Optional `scope: 'one' \| 'following' \| 'all' \| 'chosen'` and `ids` (for `chosen`) beside the edit. A scope other than `one` answers the session plus `series: { changed, unchanged, failed, errors: [{ code, count }] }`. |
| `DELETE /api/appointments/:id` | Optional body `{ scope, ids }`; a scope other than `one` answers the same counts. |

A scope on a session that isn't part of a series is refused (400 `not_standing`); ticked ids that aren't
occurrences still to come of this series are refused (400 `not_in_series`).

## Access & audit
- Booked series: `appointments.edit` (change) or `appointments.delete` (delete), checked on the server.
  Standing series also need `schedule.plan` (the change reaches the standing session). The UI asks the
  question only to people who may answer it; everyone else edits just the one session.
- Every session written is audited on its own as a single edit or delete is (`appointment.updated`,
  `appointment.deleted`, `appointment.created` for a re-created one), with `scope` in the metadata. Then:

| Event | Metadata |
|---|---|
| `appointment.series_viewed` | Count of sessions listed, kind. |
| `appointment.series_previewed` | Scope, mode, kind, count reached, count risky. |
| `appointments.series_updated` | Scope, kind, standing session or series id, requested / changed / unchanged / failed, field names changed. |
| `appointments.series_deleted` | Scope, kind, standing session or series id, deleted / failed (and the standing session change). |

`appointments.created` (a weekly booking) also records the `seriesId`. Never names, times or notes.

## Notes
- Clockify writes can't share a database transaction: each session is written to Clockify and then saved
  and audited in its own transaction, so one failure never undoes the others (and is reported). A standing
  session's change is one transaction.
- Series booked before migration 0075 aren't linked (there was nothing to link them by), so they show no
  symbol and are edited one by one.
- The demo seed links one weekly booking as a series, for the Knowledge center screenshots.
- Knowledge center: "Change or delete a recurring series" (`recurring-appointments`), and "Change one
  session, the ones after it, or the ones you pick" for standing series.
