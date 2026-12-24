# Where they work

Plan: [scheduling-plan.md](../scheduling-plan.md), step 5.

## Overview
**Off by default.** Turned on or off on the [Settings](../settings/README.md) page; while off, the card is hidden and nothing below is checked (saved settings are kept).

The settings each therapist works in, so the team stops offering in-home sessions to clinic-only therapists (or online sessions to people who don't do them).

- **Where it's set:** a **Where they work** card on the staff profile's Overview tab. **Edit** opens a dialog with five checkboxes: *Clinic*, *In-home*, *Online*, *Community*, *School*. With none ticked, nothing is checked.
- **Locations** are shown on the same card but not stored again: they come from the therapist's availability hours (each block has a location, or *Any location*), with the existing **primary location** first. That primary location is the "preferred location" from the plan. **Edit hours** jumps to the Availability tab. Booking already warns "Works at Brampton then" for a session at a location their hours don't name.
- **A session's setting** comes from:
  1. a *Community* or *School* tag, else
  2. the service name: "… - In home" / "In-home" → In-home, "… - Online" → Online, "… - Clinic" → Clinic.
  Cancellation fees and services that name no setting (for example *ABA Supervision*) aren't checked.
- **What it does (warnings only, never refused):**
  - **Booking form:** under the therapist, "Doesn't do in-home sessions", and the button reads "Book anyway". Once a service is picked, the therapist picker lists those who work in its setting first, then those with nothing set, then the rest.
  - **Session form:** an amber "Doesn't do in-home sessions" alert, using the form's service and tags (so changing the service updates it).
  - **Calendars:** the session chip gets the red outline, and its label says why.
  - **Recurring sessions and draft sessions:** a "Doesn't do in-home sessions" warning (counted in the draft's "to check"). These have no tags, so only the service name is read.
  - **Add a draft session / Draft session pane:** the same note under the therapist as soon as the service and therapist are picked, before the session is added or changed.

States: the card shows the settings as badges or "Not set"; the locations line has its own loading state; editing needs `staff.edit` (everyone with `staff.read` sees the card). Save errors show in the dialog.

## Data model
`staff.work_settings text[] NOT NULL DEFAULT '{}'` (migration 0031), limited to `clinic`, `in_home`, `online`, `community`, `school`. Saved in that order, without repeats.

Shared (`packages/shared/src/staff.ts`): `WORK_SETTINGS`, `WORK_SETTING_LABELS`, `sessionSetting(serviceName, tagNames)`, `settingMismatch(setting, workSettings)`, `staffWorkSettingsUpdateSchema`. The `wrong_setting {setting}` warning kind is in the recurring and draft warnings (`schedule.ts`).

## API
| Route | Permission | Does |
|---|---|---|
| `GET /api/staff/:id`, `GET /api/staff` | `staff.read` | Each member now has `workSettings`. |
| `PUT /api/staff/:id/work-settings` | `staff.edit` or `staff.scheduling` (the assistant) | Replace the settings (`{ workSettings: [...] }`). `400` for an unknown setting, `404` for an unknown person. Returns the member. |
| `POST /api/staff-availability/check-many` | booking | Takes the form's `setting`; returns `wrongSetting` (the setting, or null). |
| `POST /api/staff-availability/check` | `appointments.edit` | Takes the form's `setting` (left out = the session's own, from its service and tags); returns `wrongSetting`. |
| `POST /api/calendar/query` | sessions read | Each session has `setting`; `workSettings` lists the settings of the people shown who have any. |
| `GET /api/appointments/create-options` | `appointments.create` | Each therapist has `workSettings` (for the picker order). |
| `GET /api/clients/:id/agreed-schedule` | `schedule.plan` | Its `staff` list (the draft form's therapists) has each one's `workSettings`. |
| Agreed schedule, draft weeks | `schedule.plan` | Recurring and draft sessions can carry `{ kind: 'wrong_setting', setting }`. |

## Access & audit
- Not PHI (no client is named). Changing settings writes `staff.details_updated` with `{ changed: ['workSettings'], settings: <count> }`. Saving the same settings writes nothing.
- The checks return only the setting, never client data.

## Notes
- Tests: `apps/api/test/work-settings.test.ts` covers how the setting is read, access and validation, ordering and the audit, the booking and session-form checks (including the form overriding the session's setting), the calendar fields, the recurring and draft warnings, and the picker's data.
- The real settings per therapist arrive with the email-file import, round 2 (step 4b), or are ticked by hand.
- *School*: no service or tag names it yet, so a session is only School if it carries a *School* tag.
