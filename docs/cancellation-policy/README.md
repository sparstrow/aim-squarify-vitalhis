# Cancellation policy

## Overview
When the cancellation policy is turned on (**Settings → Cancellations**), changing a session's [Session Status](../session-status/README.md) **in this app** also sets whether the session is billable and switches its service when a fee applies. **Off by default** (`enabled: false`): while it is off, changing a status changes only the status.

| Picked status | Condition | Saved status | Billable | Service | Outcome |
|---|---|---|---|---|---|
| Normal status (e.g. `Completed`, `To Be Confirmed`) | No prior policy change on the session (or manual edit since) | Picked status | Unchanged | Unchanged | `none` |
| Normal status | Session still matches the prior policy change (`status_undo`) | Picked status | Restored to before | Restored to before | `restored` |
| `notBilled` (e.g. `Cancellation - More than 24hr Notice`, `Therapist Cancellation`, `Holiday`) | Any | Picked status | `false` | Unchanged | `not_billed` |
| `freeStatus` (`Free Emergency Cancellation`), picked by hand (only without the switch, below) | Client has a free one left this month | `freeStatus` | `false` | Unchanged | `free` |
| `freeStatus`, picked by hand | Client has none left this month | `freeStatus` | `false` | Unchanged | `free_over_limit` (warning) |
| `lateFee` (`Cancellation - Less than 24hr Notice`, `No Show`) | Session wasn't billed anyway (`!billable`) | Picked status | `false` | Unchanged | `was_not_billed` |
| `lateFee` | Client has a free one left this month | Picked status, and the switch on. Without the switch: `freeStatus` | `false` | Unchanged | `free` |
| `lateFee` | No free one left; matching `Cancellation Fee - …` task exists for client | Picked status | `true` | Matching fee service (50% rate lives on that service in Clockify) | `fee` |
| `lateFee` | No free one left; original service is already a fee service | Picked status | `true` | Unchanged | `fee` |
| `lateFee` | No free one left; no matching fee rule or no matching Clockify task on client | Picked status | Unchanged | Unchanged | `no_fee_service` |

Name matching follows [name rules](../name-rules/README.md): case and punctuation are ignored (`normName`), and `notBilled`, `lateFee`, and `fees[].service` match the start of the name (`startsWithAny`). When multiple `fees` entries match a service, the longest normalized `service` prefix wins (`feeServiceFor`).

### The switch in Clockify
`CLOCKIFY_FREE_FIELD_ID` is the id of an on/off time entry field in Clockify, *Free Emergency Cancellation*. With it set:
- A free one keeps the status that says why (late, or no show) and turns the switch on. It shows as the status with **(Free)** after it, never "(Billable)", in lists, filters, calendars and exports.
- `freeStatus` leaves the Status list and is refused (`400 free_is_ticked`), except on a session that has it already. Sessions that have it still count as free.
- The tick box also shows on a session that is late already, as it was saved, and can be changed without changing the status (`useFree` alone).
- `free_cancellation` is the switch **and** a late status (`clientLateStatus` or `lateFee`), worked out again on every sync. A switch left on under another status means nothing, and VitalHIS turns it off when it changes the status.
- A free one that was marked in Clockify has no earlier billing here: it's taken to have been billed before.

Without it, a free one is saved as `freeStatus`, as before. A switch that is off and one never set are the same, so they don't count as a change made in Clockify.

### Free cancellations per calendar month
- **Limit & scope:** `freePerMonth` (`0`–`31`, default `1`; `0` disables free cancellations) and `freeCovers`:
  - `day` (default): one free cancellation covers every late cancellation for that client on the same calendar day (`freeLeft` allows another on a day already in `usedDays`, or when distinct `usedDays` is below `freePerMonth`).
  - `session`: each free cancellation covers one session (`usedDays.length < freePerMonth`).
- **Calendar month and day:** Evaluated in the **clinic time zone** (`CLINIC_TIME_ZONE`).
- **What counts as used:** Existing sessions for the same client in that calendar month with `free_cancellation`, or whose `session_status` matches `freeStatus`. Sessions that weren't billed (`was_not_billed`) do not consume a free one.

### The tick box and the pop-up
- **Tick box:** picking a `lateFee` status shows **Use the free emergency cancellation** (single and bulk edit). Ticked by itself when the client has one left; greyed out, with the day it was used, when not. Unticked sends `useFree: false`: the fee applies and the free one is kept. It only shows while the policy is on, for a billed session, when `freePerMonth` isn't `0`.
- **Pop-up:** after a save, a dialog says what happened: free one used (or covered by the one already used that day), fee charged, over the limit, or no fee service, and how many are left that month. Several sessions: listed by what happened, with the client and day. Also after cancelling a client's sessions from a pause, an end date or their time off.
- **New therapist in the same save:** the policy isn't applied (the session is created again for them); the form says so and hides the box.

### Undo and manual choice
- **Undo:** When the policy changes a session, it saves `status_undo` (`before` and `after` `{ taskId, billable }`). Changing the status back to a normal status restores `before.taskId` and `before.billable` and clears `status_undo` (`restored`).
- **Manual choice wins:** If someone changes the service or `billable` manually (in the same edit, in a later edit in this app, or in Clockify) so the session no longer matches `status_undo.after`, `before` is ignored and `status_undo` is cleared — the manual choice is kept.

### Client cancellations (pausing or ending a service)
Pausing or ending one of a client's services can cancel its booked sessions for the client in one step ([service hold](../service-hold/README.md)). Sessions with `noticeHours`+ hours' notice (default 24) are saved as `clientCancelStatus`; sessions starting sooner are late and only cancelled when someone ticks to include them, saved as `clientLateStatus`. Each goes through the same status change as any other, so this policy decides free or fee.

### What does NOT trigger the policy
- **Booking new sessions** (`POST /api/appointments`) does not run the cancellation policy.
- **Changes made in Clockify:** The Clockify sync never triggers the policy.

## Data model
- `apps/api/migrations/0063_status_billing.sql`:
  - Adds `clinic_settings.status_billing jsonb NOT NULL` (default `enabled: false`, `freePerMonth: 1`, `freeCovers: 'day'`, `freeStatus: 'Free Emergency Cancellation'`, `notBilled`, `lateFee`, and the 7 default `fees` mappings), `CHECK (jsonb_typeof(status_billing) = 'object')`.
  - Adds `clockify_time_entries.status_undo jsonb` (`{"before": {"taskId", "billable"}, "after": {"taskId", "billable"}}`, or `null` when there is nothing to undo).
- `apps/api/migrations/0118_free_cancellation_switch.sql`: `clockify_time_entries.free_cancellation boolean NOT NULL DEFAULT false`.
- Shared (`packages/shared/src/status-billing.ts`, `packages/shared/src/clinic-settings.ts`):
  - `statusBillingSchema`, `DEFAULT_STATUS_BILLING`, `FREE_COVERS` (`'day' | 'session'`), `FEE_RULES_MAX` (`40`).
  - `latePercent` (0–100, default 50): what a late cancellation costs in the amounts VitalHIS works out itself, also while the policy is off. See [amounts-check](../amounts-check/README.md).
  - `noticeHours`, `clientCancelStatus`, `clientLateStatus` (older saved policies get 24 and the default status names), `feeServiceFor(service, fees)`, `freeLeft(usedDays, day, rules)`, `decideStatusBilling(...)`, `STATUS_OUTCOMES`, `statusPreviewSchema`, `statusPreviewResponseSchema`.
  - `clinicSettingsSchema.statusBilling` and `clinicSettingsUpdateSchema`.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| `GET` | `/api/settings` | signed in | Includes `statusBilling`. |
| `PUT` | `/api/settings` | `users.manage` | `{ statusBilling }` replaces the cancellation policy as a whole; validated by `statusBillingSchema` (`400` on invalid shape or unknown key). |
| `POST` | `/api/appointments/status-preview` | `appointments.edit` | Body `{ ids, status, useFree? }` (`1`–`500` UUIDs). Returns `{ enabled, sessions: [{ id, outcome, status, service, free: { left, usedOn } \| null }] }` so the UI can show what saving will do before applying. Without `billing.status` it answers as if every session were billable, so it can't reveal which are; a non-billable session may then say a fee applies, and saving still leaves it unbilled. |
| `PATCH` | `/api/appointments/:id` | `appointments.edit` | Runs the policy when `statusBilling.enabled` is `true` and `status` changes (unless the caller's manual `taskId`/`billable` choice applies). `useFree: false` keeps the free one. Answers with `cancellations: [{ id, outcome, day, freeLeft, sameDay }]` for a late or free one (with a `scope`, one per session). |
| `POST` | `/api/appointments/bulk-update` | `appointments.edit` | Runs the same per-session policy when `changes.status` is set. Takes `changes.useFree` and answers with `cancellations` too. |

## Access & audit
- Policy rules (`statusBilling`) contain only status and service names — not PHI.
- Updating `statusBilling` writes `settings.updated` with `{ changed: ['statusBilling'] }` (never the rule values). Saving unchanged rules writes nothing.
- Appointment edits triggered by the policy still write `appointment.updated` with changed field names only (no PHI values), the policy's outcome, and `freeDeclined: true` when a free one was left but not used.
- Billing-word stripping (`billing.status`) still applies to statuses and previews returned to users without billing access.

## Notes
- **Per-API-instance queue:** Status-billing updates serialize per client through an in-process queue on the API instance so concurrent edits (or bulk updates) for the same client cannot double-spend the monthly free cancellation. This queue is per API instance, not distributed across multiple replicas.
- **No fee service:** If a client has no matching active fee task in Clockify (or no rule in `fees` matches the session's service), the policy leaves `billable` and the service unchanged (`no_fee_service`).
