# Recurring appointments

## Overview
A session can be one of a weekly **recurring series**:
- **Weekly recurring series:** the sessions of a client's recurring session, made by the "Make sessions ahead" job,
  a published draft week, **Repeats**, or **Add to recurring sessions** (see
  [standing-sessions](../standing-sessions/README.md) and [auto-sessions](../auto-sessions/README.md)).
- **Booked series:** older weekly bookings, from before Repeats made recurring sessions. They still
  work as before; Add to recurring sessions turns one into a weekly recurring series.

**Repeats** (New session, also from the Slot Finder; every week, or every 2 weeks counted from the week of **Starts on**) makes one recurring session per weekday picked. It
keeps going, or ends after a number of sessions or on a date. Only the first weeks are booked at once: up to the
end of the weeks the job covers (*Weeks of sessions ahead*), and at least one week from the start. The job makes
the rest. A date unticked in the list is remembered, so the job never makes it. Tags, status and billable apply
to the sessions booked now; the job uses the defaults. The form warns when the job is switched off.

**Add to recurring sessions** is in the details pane of every client session that isn't part of a recurring
session. A pop-up shows the weekly slot, the upcoming appointments that join (same client, therapist, service,
weekday, start and length, to 5 minutes), warnings for the recurring session and for each week the job will
make, and an optional Until date. If the client already has that recurring session, they join it instead. Nothing
is written to Clockify; the job makes the missing weeks.

Such a session shows a small muted **repeat symbol**: in the top right corner of its card on the calendars
(`recurring` on `POST /api/calendar/query`), and after the client's name in the Appointments table,
on the phone cards and in the session details pane ("Part of a recurring session" or "Part of a weekly series booked together", with ⓘ help). Hover or
focus the symbol to see which.

Editing one (**Save changes** in the edit form) or deleting one (**Delete** in the details pane) first asks
**"Edit recurring appointment — This appointment is part of a recurring series. Which events should this
apply to?"** (the delete dialog asks the same under "Which events?"):
- **This event** (default): only this occurrence.
- **This and following events:** this occurrence and every later one of the series.
- **All events:** every occurrence that hasn't started yet, earlier ones included.
- **Selected appointments:** the dates still to come (and this one), to tick; the same change is made to each.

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
- For a **weekly recurring series**, *This and following events* also changes (or ends, on delete) the recurring
  session from this session's date, and *All events* from today; *Selected appointments* leaves it alone. This is the
  behaviour described in [appointments](../appointments/README.md) ("Sessions made from a recurring session").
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

Standing series need no new table (migration `0077_standing_links.sql` lets a `draft_sessions` row have no week, so a
session can be linked before its week is planned; a left-out date is such a row, deleted): they are linked through `draft_sessions.standing_session_id` /
`clockify_entry_id`. `lib/booked-series.ts` loads either kind; `seriesKinds()` answers "which of these rows
is in a series" for a page of the table in one query.

## API
Shapes in `packages/shared/src/standing-scope.ts` and `appointments.ts`.

| Route | Does |
|---|---|
| `POST /api/appointments` | Optional `standing: { weekdays (1 = Monday), startsOn, endsOn, skip }` makes the recurring sessions and joins the booked ones; taken back if nothing could be booked. Without it, several sessions are linked as one booked series (the app no longer sends that). |
| `POST /api/appointments/:id/standing-preview` | Body `{ endsOn }`. What Add to recurring sessions would do: the slot, `existing`, `joined`, `warnings`, `upcoming` with their warnings, `autoSessionsOn`. Changes nothing. |
| `POST /api/appointments/:id/standing` | Same body; does it, checking again. Answers `{ standingSessionId, existing, joined }`. Refusals: `already_standing`, `service_not_taken`, `cancelled`, `running`, `not_client_session`, `ends_before_start`. |
| `POST /api/appointments/query`, `GET /api/appointments/:id` | Each row/detail has `recurring: 'booked' \| 'standing'` when it is part of a series (left out otherwise). |
| `GET /api/appointments/:id/series` | `{ kind, standingSessionId, noticeHours, fromDate, sessions }`: this session and the series' sessions that haven't started (not cancelled), each with `locked` / `late`. |
| `POST /api/appointments/:id/series-preview` | Body `{ mode: 'update' \| 'delete', scope, ids?, start?, end?, location? }` (the edit's new values). Answers `{ sessions: [{ …session, newDate?, newStart?, risks: ('locked' \| 'late' \| 'clinic_closed')[] }], noticeHours }`. Changes nothing. |
| `PATCH /api/appointments/:id` | Optional `scope: 'one' \| 'following' \| 'all' \| 'chosen'` and `ids` (for `chosen`) beside the edit. A scope other than `one` answers the session plus `series: { changed, unchanged, failed, errors: [{ code, count }] }`. |
| `DELETE /api/appointments/:id` | Optional body `{ scope, ids }`; a scope other than `one` answers the same counts. |

A scope on a session that isn't part of a series is refused (400 `not_standing`); ticked ids that aren't
occurrences still to come of this series are refused (400 `not_in_series`).

## Access & audit
- Making a recurring session from appointments (`standing`, `standing-preview`, and `POST /api/appointments` with
  `standing`) needs `schedule.plan`; the last also needs `appointments.create`. Audited as
  `appointment.standing_previewed`, `client.standing_session_created` and `client.standing_session_linked` (ids and counts).
- Booked series: `appointments.edit` (change) or `appointments.delete` (delete), checked on the server.
  Weekly recurring series also need `schedule.plan` (the change reaches the recurring session). The UI asks the
  question only to people who may answer it; everyone else edits just the one session.
- Every session written is audited on its own as a single edit or delete is (`appointment.updated`,
  `appointment.deleted`, `appointment.created` for a re-created one), with `scope` in the metadata. Then:

| Event | Metadata |
|---|---|
| `appointment.series_viewed` | Count of sessions listed, kind. |
| `appointment.series_previewed` | Scope, mode, kind, count reached, count risky. |
| `appointments.series_updated` | Scope, kind, recurring session or series id, requested / changed / unchanged / failed, field names changed. |
| `appointments.series_deleted` | Scope, kind, recurring session or series id, deleted / failed (and the recurring session change). |

`appointments.created` (a weekly booking) also records the `seriesId`. Never names, times or notes.

## Notes
- Clockify writes can't share a database transaction: each session is written to Clockify and then saved
  and audited in its own transaction, so one failure never undoes the others (and is reported). A recurring
  session's change is one transaction.
- Series booked before migration 0075 aren't linked (there was nothing to link them by), so they show no
  symbol and are edited one by one.
- The demo seed links one weekly booking as a series, for the Knowledge center screenshots.
- Knowledge center: "Repeat a session every week, and change or delete the series" (`recurring-appointments`), and "Change one
  session, the ones after it, or the ones you pick" for weekly recurring series.
