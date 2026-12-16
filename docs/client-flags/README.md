# Client flags

## Overview
Two switches on each client's profile (the **Preferences** tab, and the client side pane), under **Flags**. They warn; nothing is blocked and nothing is changed in Clockify.

**Nothing is saved until you click Save.** The whole Flags card (the two switches, the kept therapists, Can be in a dyad, Session days and Siblings) is a draft: **Cancel** puts back what was saved, and "Not saved yet" shows while there are changes. Switching a flag off and saving removes its therapists. See [client-grouping](../client-grouping/README.md) for Session days and Siblings.

| Flag | When it's on |
|---|---|
| **Give notice before a change** | A reminder to tell the family when a session's time or client is edited, a standing session's day, time or therapist is edited, a week draft moves them off their standing session, or cover is being looked for. |
| **Keep this therapist** | You pick the therapist, or small team. Booking, editing, drafting or keeping a standing session with anyone else warns. Sick-day cover, the Slot Finder, Recommend schedule and proposals don't count others as fitting. |

"Keep this therapist" applies only to services that a picked therapist offers, so keeping an ABA therapist says nothing about speech sessions. Therapist assistant sessions are never affected. It is separate from **Preferred therapists**, which only orders lists.

A new flag is a new switch plus the rule that reads it (code and a migration); flags aren't defined from a settings screen.

## Data model
Migration `0054_client_flags.sql`: `clients.notice_before_change`, `clients.keep_therapist` (booleans, off) and `client_kept_staff` (client, therapist; soft delete). Ours only. The rules are `apps/api/src/lib/client-flags.ts`.

## API
| Route | Permission | Does |
|---|---|---|
| `PUT /api/clients/:id/flags` | `clients.edit` | `{ noticeBeforeChange, keepTherapist, keptStaffIds }`, replacing both. Keep needs at least one therapist; new ones must be active, in the client's workspace and not on the avoid list. |
| `GET /api/clients/:id/kept-staff-options` | `clients.edit` | Therapists of the client's workspace who offer a client service (names only). |

`GET /api/clients/:id` includes `flags`. The booking checks return `keep` (the kept names when the therapist isn't one), and `check` also returns `notice`. Agreed schedules include `noticeBeforeChange`; standing sessions and drafts get a `keep_therapist` warning, drafts also `tell_family`; cover sessions include `notice` and `keptOnly`; the Slot Finder has a `keep_therapist` problem.

## Access & audit
- Changing flags writes `client.updated` with `{ changed: ['flags'], kept: <count> }`: no names, not the values.
- The warnings appear on screens that already need their own permission and are already audited.

## Notes
- Save sends the flags, then Session days, then Can be in a dyad, then each sibling added or removed, one request each (each is audited on its own). If one fails, the card shows what was saved.
- The reminders don't send anything to the family and don't record that they were told.
- Deleting a session doesn't remind.
- A therapist kept before they left or went onto the avoid list stays listed until removed.
- Knowledge center: *Flag a client who needs notice or keeps their therapist* (`client-flags`).
- Tests: `apps/api/test/client-flags.test.ts`.
