# Therapist assistant

## Overview
Some clients need a therapist assistant alongside certain services. The assistant is booked as **their own session** of the Clockify service **Therapy Assistance**: same client, same time, billed as a separate charge.

- **Which services:** at the top of the client's **Agreed schedule** tab (and the client details pane), each service's pop-up (pencil) has a **Needs a therapist assistant** switch, and the table shows **Needed** in its Assistant column. Once any is on, **Preferred assistants** (add with an optional team note, remove) appear under the table; those are saved at once.
- **Who can assist:** active staff who have Therapy Assistance on their services, or had a session of it in the last 180 days. Preferred assistants come first. Anyone on the client's avoid list is left out.
- **Booking:** picking the client and a switched-on service shows **Needs a therapist assistant**. **Also book the assistant** (ticked) saves two sessions from one form. With billing access, both charges and the total are shown. Unticked, only the therapist is booked.
- **If the assistant booking fails:** the therapist sessions stay booked, the form says which assistant sessions are missing and never sends the therapist ones again. Booking the same session again skips the therapist (already booked) and books the assistant.
- **Warnings (never blocking):** recurring sessions with no assistant session covering them, and booked sessions on the Appointments table and session details (from the day the service was switched on). Calendars don't show it yet.
- **Coverage:** **Settings → Therapist assistant attends** is **Whole session**, the only choice for now.

A session is *covered* when another staff member has a Therapy Assistance session for the same client that starts no later and ends no earlier. An assistant's session alongside a therapist's is not treated as a double booking for the client.

## Data model (`apps/api/migrations/0050_therapist_assistant.sql`)
- `client_assistant_services`: client and service that needs an assistant (soft delete).
- `client_preferred_assistants`: client, staff member, optional note of up to 200 characters (soft delete).
- `clinic_settings.assistant_coverage`: `'whole'`.
- Shared contract: `packages/shared/src/assistant.ts`; `agreedSchedule.assistant`, the standing warning `needs_assistant`, `appointment.assistantMissing`.
- Ours only: nothing new is sent to Clockify beyond the two sessions.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| PUT | `/api/clients/:id/assistant-services` | `schedule.plan` | The full set of services that need one. Only services the client takes, never Therapy Assistance. |
| POST | `/api/clients/:id/preferred-assistants` | `schedule.plan` | Active staff in the client's workspace, not on the avoid list. |
| DELETE | `/api/clients/:id/preferred-assistants/:staffId` | `schedule.plan` | |
| GET | `/api/appointments/assistant-options` | `appointments.create` | Services that need one, who can assist, coverage. Hourly rates only with `billing.read`. |

Booking itself is unchanged: the form calls `POST /api/appointments` once for the therapist and once for the assistant.

## Access & audit
- Changes are audited as `client.assistant_services_updated`, `client.preferred_assistant_added` and `client.preferred_assistant_removed`, inside the same transaction.
- Reading the booking options is audited as `client.assistant_viewed`.
- Audit details hold ids and counts only, never names or note text.

## Notes
- Cancellation-tagged sessions are still treated as sessions until they are made non-billable or removed.
- The assistant's session takes the same location, room, tags and billable setting as the therapist's.
