# Clients to avoid / therapists to avoid

Plan: [scheduling-plan.md](../scheduling-plan.md), step 8 (merged with the client preference "never with this therapist").

## Overview
A therapist and a client who must never be booked together. **One list**, shown and edited from both sides:
- **Staff profile → Overview → Clients to avoid** (a therapist doesn't want to, or shouldn't, work with a client).
- **Client profile → Preferences → Therapists to avoid** (for example the family asked for someone else).

Each entry has a **reason category** (*Safety*, *Comfort*, *Family request* or *Other*) and an optional **note** (up to 1,000 characters) recording why and who asked, so staff don't have to search old emails. The pencil on each row changes both. The reason and note are shown only on these two cards; everywhere else it just says **"Can't be booked with this client"**.

**What it does:**
- **Booking form:** a red note under the therapist and the **Book** button is disabled. The server refuses it anyway (`409 client_excluded`).
- **Session form:** a red alert. Moving a session to a client on the list is refused; a session already booked with them can still be edited.
- **Calendars:** sessions already booked with the pair get the red outline, and the label says "Can't be booked with this client".
- **Recurring sessions and draft sessions:** the therapist is greyed out in the picker ("can't be booked with this client"); the server refuses a new pair. Rows saved before the pair was listed stay, with a red "Can't be booked with this client" warning (counted in the draft's "to check").
- **Publishing:** those draft sessions are never created in Clockify; they get the publish error "This therapist can't be booked with this client".

States: loading skeleton, error with retry, "None" when empty; the card is hidden without `staff.read` and `clients.read`; Add, reason and Remove only with `staff.edit` or `clients.edit`. Removing asks first.

## Data model
`staff_client_exclusions` (migration 0033): `staff_id`, `client_id`, `reason` (`safety` · `comfort` · `family_request` · `other`), `note` (optional, 1–1,000 characters; migration 0034), `created_by`/`updated_by`, timestamps, `deleted_at` (soft delete). One live row per pair (partial unique index).

Shared: `packages/shared/src/exclusions.ts` (`EXCLUSION_REASONS`, labels, `CLIENT_EXCLUDED_TEXT`, schemas). The `client_excluded` warning kind is in the recurring and draft warnings; `excluded` is on calendar sessions and on both availability checks; `excludedStaffIds` is on the agreed schedule; `client_excluded` is a publish error.

## API
| Route | Permission | Does |
|---|---|---|
| `GET /api/staff/:id/exclusions` | `staff.read` + `clients.read` | The therapist's list, and the clients that can still be added. |
| `GET /api/clients/:id/exclusions` | `staff.read` + `clients.read` | The client's list, and the therapists that can still be added. |
| `POST /api/exclusions` | the above + `staff.edit` or `clients.edit` | Add `{ staffId, clientId, reason, note? }`. A blank note is stored as none. `409 already_excluded`; `400` if they're not in the same workspace. |
| `PUT /api/exclusions/:id` | same | Change `{ reason?, note? }` (at least one). |
| `DELETE /api/exclusions/:id` | same | Remove (soft delete). |

Refusals (`409 client_excluded`, no reason in the body): `POST /api/appointments`, `PATCH /api/appointments/:id` and bulk edit when the client changes to one on the list, recurring session create/change, draft session create/change, and per session in publish.

## Access & audit
- PHI (it links a client to a therapist). Every list read writes `exclusions.viewed` (`{ count }`); changes write `exclusion.created` (`{ note: true/false }`) / `exclusion.updated` (`{ changed: ['reason', 'note'] }`) / `exclusion.deleted`, each with `{ staffId, clientId }`. The reason and the note's text are never in the audit log, and never in a refusal.
- Refused bookings write `appointment.created` / `appointment.updated` failures with `reason: 'client_excluded'`.
- The calendar's `excluded` flag is only sent to accounts with `staff.read` and `clients.read`.
- Client ids are only in API paths, never in browser URLs.

## Notes
- Tests: `apps/api/test/exclusions.test.ts` (access, both sides, audit, refusals in booking, recurring and drafts, both checks, calendar flag, warnings and publishing).
- The email-file import (step 4b) will bring the real list, with a separate review because it's PHI.
