# Session Status

## Overview
The clinic uses a single-select Clockify custom field named **Session Status** to record what happened to a session, replacing the older practice of tagging sessions as cancelled:

- **Completed** (default)
- **No Show**
- **Cancellation - More than 24hr Notice (Non-Billable)**
- **Cancellation - Less than 24hr Notice (Billable)**
- **Free Emergency Cancellation**
- **Therapist time off**: the therapist is away; not billed, and shows who has the session instead ([sessions during time off](../therapist-time-off/README.md))
- **To Be Confirmed**

Nobody marks each session completed: staff only change the status on sessions that didn't happen, won't happen, or still need confirming.

How the status is shown (`{ label, kind } | null`):
- The label and kind (`scheduled`, `completed`, `cancelled`, `unconfirmed`, `other`) always come from the server; the web app never matches status names itself.
- **Upcoming sessions** with `Completed` or a blank status show **Scheduled**.
- **Past sessions** with a blank status and **no tags** show **Completed**; past sessions with a blank status and **tags** (before the field existed, tags recorded what happened) show `null` (displayed as a dash `—`), unless a cancellation tag or cancellation fee service is present, in which case they show **Cancelled**.
- Unless the [cancellation policy](../cancellation-policy/README.md) is on (off by default), choosing a status changes **only** the status — it does not change `billable`, service, tags, or session times.
- When `CLOCKIFY_STATUS_FIELD_ID` is not configured on the server, status editing controls are hidden.

### Cancellation policy
When turned on under **Settings → Cancellations**, changing a session's status in this app also sets `billable` and the service (non-billable notices, one free emergency cancellation per client per calendar month, matching cancellation fee services, and restoring billing if changed back). Off by default, and never applied to changes made in Clockify. See [cancellation-policy](../cancellation-policy/README.md).

## Data model
- `apps/api/migrations/0062_session_status.sql`:
  - Adds `session_status text` to `clockify_time_entries` (synced from `raw.customFields` for `CLOCKIFY_STATUS_FIELD_ID`, or updated when edited in the app).
  - Adds three keys to `clinic_settings.name_rules` (`completedStatus`, `cancelledStatuses`, `unconfirmedStatuses`), preserving any already-edited rules.
- Shared (`packages/shared/src/name-rules.ts`):
  - `SESSION_STATUS_KINDS` (`'scheduled' | 'completed' | 'cancelled' | 'unconfirmed' | 'other'`), `SCHEDULED_LABEL`, `CANCELLED_LABEL`, `shownStatus(...)`, and `isCancelledSession(serviceName, tags, rules, status)`.
- Shared (`packages/shared/src/appointments.ts`):
  - `appointmentSchema` includes `status: { label, kind } | null`.
  - `appointmentDetailSchema` includes `savedStatus: string | null`.
  - `editOptionsSchema` includes `statuses: string[]` (in Clockify's order; empty when unconfigured) and `defaultStatus: string | null`.
  - `APPOINTMENT_FILTER_FIELDS`, `APPOINTMENT_GROUP_BY`, `APPOINTMENT_SORT_KEYS`, and `appointmentsFacetsResponseSchema` include `status`.
- Server (`apps/api/src/lib/session-status.ts`, `apps/api/src/lib/clinic-settings.ts`):
  - `statusFor(name, billable)`, `rowStatus(...)`, `shownStatusSql(...)`, `pickStatus(...)`, and `cancelledSql(alias, rules)` (which checks `session_status` against `cancelledStatuses`, alongside cancellation services and, only without a status, tags).

**The status wins.** A session's tags count only when it has no status: for cancelled or not, the free cancellation count, who cancelled, billing and invoices.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| `POST` | `/api/appointments/query` | `appointments.read` or `appointments.read_own` | Each appointment includes `status: { label, kind } \| null`; supports filtering, grouping, and sorting by `status`. |
| `POST` | `/api/appointments/facets` | `appointments.read` or `appointments.read_own` | Includes `status` facet buckets. |
| `GET` | `/api/appointments/:id` | `appointments.read` | Includes `status` and `savedStatus`. |
| `GET` | `/api/appointments/edit-options?workspaceId=` | `appointments.edit` or `appointments.create` | Includes `statuses` and `defaultStatus` from Clockify's custom field options (empty / `null` when `CLOCKIFY_STATUS_FIELD_ID` is not set). |
| `PATCH` | `/api/appointments/:id` | `appointments.edit` | Optional `status` string. Returns `409 not_configured` if `CLOCKIFY_STATUS_FIELD_ID` is not set. |
| `POST` | `/api/appointments/bulk-update` | `appointments.edit` | Optional `changes.status`. Returns `409 not_configured` if `CLOCKIFY_STATUS_FIELD_ID` is not set. |
| `POST` | `/api/appointments` | `appointments.create` | Optional `status` (defaults to `defaultStatus` when omitted). Returns `409 not_configured` if `status` is sent when `CLOCKIFY_STATUS_FIELD_ID` is not set. |

## Access & audit
- **Billing-word stripping:** People without `billing.status` never see `(Billable)` or `(Non-Billable)` in a status — not in lists, filters, edit options, exports, or the calendar. When a user without `billing.status` picks a stripped label, `pickStatus` maps it back to the full Clockify option if unambiguous.
- **Audit:** Edits record only the field name (`"status"` in `changed`), never the status value.

## Notes
- Configuration: `CLOCKIFY_STATUS_FIELD_ID` in `apps/api/src/config.ts` (and `apps/api/.env`).
- Which status names count as completed, cancelled, or unconfirmed is configured under **Settings → Clockify names**; see [name-rules](../name-rules/README.md).
- A session whose status matches `cancelledStatuses` counts as cancelled everywhere `isCancelledSession` / `cancelledSql` is used (the therapist is free at that time, no cover is needed, and draft/sibling checks ignore it).
