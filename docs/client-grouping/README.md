# Siblings and session days

## Overview
Two settings on each client's profile (the **Preferences** tab, and the client side pane), under **Flags**, which are saved together with **Save** (Cancel undoes the changes). They warn; nothing is blocked and nothing is changed in Clockify.

**Siblings are together when they have the same pick-up** that day: the last session ends at the same time, at the same place. Any services can fill the time before it, and they can arrive at different times (one 1–5 PM and the other 4–5 PM is fine). So no child waits for the other at the end, which the family would be billed for.

The clinic can turn the sibling rule off on the [Settings](../settings/README.md) page (**Keep siblings together**, on by default).

For a client's own therapies, **one visit** means sessions at the same time or back to back, on the same day, at the same place.

| Setting | What it asks for |
|---|---|
| **Siblings** | Brothers and sisters are picked up at the same time. Linking on one profile shows on each of theirs. Up to 6 in a family. |
| **Session days: Stack on the same day** | Each OT or speech session sits next to another of the client's sessions (a client with only one session is fine). |
| **Session days: OT and speech one day, ABA another** | OT and speech are in one visit, with no ABA on that day. |

The rules in detail (`packages/shared/src/grouping.ts`):
- **Who is warned about a sibling:** the one who comes on fewer days (both, if equal). Jade three days a week and Liam two: Liam's sessions are checked, so Jade's extra day is fine. A sibling with no sessions in that week is ignored.
- **Same place:** the same location (or none given), and not at home while the other is at the clinic.
- **Back to back is not together:** one child 10–11 and the other 11–12 is flagged, and so is a different pick-up. A different drop-off is not flagged.
- **OT, speech, ABA** come from the service's discipline, or its name, by the words under **Therapies** in Settings → Clockify names (`therapyWords`, see [name-rules](../name-rules/README.md)). Other services are never OT or speech.
- **Therapist assistant sessions** are ignored.

## Where it shows
| Screen | What happens |
|---|---|
| Recurring sessions | A check on the session: **Sibling apart**, **Not stacked** or **Day split**. Compares recurring sessions that run on the same dates. |
| Week draft | The same warnings on draft sessions, counting the week's drafts and the Clockify sessions that aren't cancelled. |
| Sick-day cover | "… also comes that day" on a session when a sibling has a session that day, whether or not the sibling rule is on. |
| Recommend schedule | Places each session so it ends at the sibling's pick-up (or back to back with one that does), and where the session days setting asks; then any free time, so it still recommends a week when nothing fits. |

Booking and editing a single session don't check these.

## Data model
Migration `0055_client_grouping.sql`: `clients.session_days` (`stack`, `split` or null) and `clients.sibling_group` (a shared id; null = no sibling linked). Ours only. Queries are in `apps/api/src/lib/client-grouping.ts`.

## API
| Route | Permission | Does |
|---|---|---|
| `PUT /api/clients/:id/session-days` | `clients.edit` | `{ sessionDays }`. |
| `GET /api/clients/:id/sibling-options` | `clients.edit` | Clients of the same workspace who can be linked (names only). |
| `POST /api/clients/:id/siblings` | `clients.edit` | `{ siblingId }`. Joins the two families. `409 too_many_siblings` past 6. |
| `DELETE /api/clients/:id/siblings/:siblingId` | `clients.edit` | Takes that sibling out. A family of one is cleared. |

`GET /api/clients/:id` includes `grouping`. Recurring sessions and drafts get the `sibling_apart`, `not_stacked` and `split_days` warnings; cover sessions include `siblingsThen`.

## Access & audit
- A change writes `client.updated` with `{ changed: ['sessionDays'] }` or `{ changed: ['siblings'] }` for each client it affects: no names, not the values.
- Listing who can be linked writes `clients.viewed` with a count.
- Siblings' names appear in warnings only on screens that need their own permission and are already audited. Cover counts a named sibling in `cover.viewed`.

## Notes
- **Not built:** moving a session so the warning goes away, and checks on single bookings.
- Proposals don't show these warnings; Recommend schedule only prefers times that fit.
- Knowledge center: *Keep siblings and therapies together* (`client-grouping`).
- The sibling switch is `clinic_settings.siblings_together` (migration `0056_siblings_together.sql`).
- Tests: `apps/api/test/client-grouping.test.ts`.
