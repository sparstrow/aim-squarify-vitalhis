# Client flags

## Overview
A client has one switch under **Flags** on their profile (the **Preferences** tab, and the client side pane), and keeps a therapist **per service** on the services table. They warn; nothing is blocked and nothing is changed in Clockify.

| Setting | Where | When it's on |
|---|---|---|
| **Give notice before a change** | Flags card | A reminder to tell the family when a session's time or client is edited, a recurring session's day, time or therapist is edited, a week draft moves them off their recurring session, or cover is being looked for. |
| **Only them** (keep this therapist) | A service's pop-up (pencil, under **Services** at the top of the Agreed schedule tab) | The therapists listed for that service are the only ones who should see the client for it. Booking, editing, drafting or keeping a recurring session with anyone else warns. Sick-day cover, the Slot Finder, Recommend schedule and proposals don't count others as fitting (Sick-day cover shows them under Almost fits, to ask the family about). It applies to that service only. |

The therapists on a service are the client's **preferred therapists** for that service (they come first in the Slot Finder and Recommend schedule); **Only them** turns "preferred" into "kept". Only therapists who offer the service can be listed, never someone on the client's avoid list, and never the Therapy Assistance service. See [schedule-proposals](../schedule-proposals/README.md) for how preferred therapists are used.

**Nothing is saved until you click Save.** The Flags card (the notice switch, Can be in a dyad, Session days and Siblings) is a draft with **Cancel** and "Not saved yet". A service's pop-up has its own **Save**. See [client-grouping](../client-grouping/README.md) for Session days and Siblings.

A new flag is a new switch plus the rule that reads it (code and a migration); flags aren't defined from a settings screen.

## Data model
`clients.notice_before_change` (boolean, off). Migration `0057_client_service_staff.sql` adds `client_service_staff` (client, service, therapist, `keep`, optional `note` ≤ 200; one live row per client, service and therapist; soft delete) and copies the old lists into it: each preferred or kept therapist is put on every service the client takes that they offer, with `keep` set from the old "keep this therapist". The old `client_preferred_staff`, `client_kept_staff` and `clients.keep_therapist` are no longer read and are left for a later cleanup. Ours only. The rules are `apps/api/src/lib/client-flags.ts` (`keptFor` returns who is kept for a service).

## API
| Route | Permission | Does |
|---|---|---|
| `PUT /api/clients/:id/flags` | `clients.edit` | `{ noticeBeforeChange }`. |
| `PUT /api/clients/:id/service-staff` | `schedule.plan` | `{ rows: [{ serviceId, staffId, keep, note }] }`, replacing the client's whole set. Services must be ones the client takes (never Therapy Assistance); a new therapist must be active in the client's workspace, offer that service and not be on the avoid list (409 `client_excluded`); one already listed may stay. Rows of a service the client no longer takes don't count. |

`GET /api/clients/:id` includes `flags` (`keepTherapist` and `keptStaff` with their services are derived). Agreed schedules include `noticeBeforeChange`, `serviceStaff` and, per therapist, the `serviceIds` they offer (all client services, so one just added to the client can list its therapists before it is saved). The booking checks return `keep` (the kept names when the therapist isn't one), and `check` also returns `notice`. Recurring sessions and drafts get a `keep_therapist` warning, drafts also `tell_family`; cover sessions include `notice` and `keptOnly`; the Slot Finder has a `keep_therapist` problem.

## Access & audit
- Changing the notice flag writes `client.updated` with `{ changed: ['flags'] }`. Changing the therapists writes `client.service_staff_updated` with `{ added, removed, changed, kept }` counts: no names, no notes.
- The warnings appear on screens that already need their own permission and are already audited.

## Notes
- Save sends the flags, then Session days, then Can be in a dyad, then each sibling added or removed, one request each (each is audited on its own). If one fails, the card shows what was saved.
- The reminders don't send anything to the family and don't record that they were told.
- Deleting a session doesn't remind.
- A therapist kept before they left or went onto the avoid list stays listed until removed or switched. Each row can have a start and an end day; see [caseload](../caseload/README.md).
- Knowledge center: *Flag a client who needs notice or keeps their therapist* (`client-flags`).
- Tests: `apps/api/test/client-flags.test.ts`.
