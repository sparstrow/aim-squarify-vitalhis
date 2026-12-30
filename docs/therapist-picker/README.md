# Therapist picker

## Overview
A button beside the therapist list in every session form (**See who is available**) opens **Pick a therapist**: every active therapist, in the order to ask them, for the session as it's filled in. The list itself is unchanged, for quick picks.

**Where:** the booking form (and its therapist assistant), the edit form, the draft session form, the recurring session form, and *Who covers* in the decision about a therapist's time off. A proposal's session form already has the same check in its own list.

**The order:** three groups, all shown.
- **Available**: nothing in the way. The client's preferred therapists, those who already see them, those who want more hours, then the least booked.
- **One thing in the way**: there but with a warning, then a possible [dyad](../dyads/README.md), then busy or away.
- **Not a good match**: more than one thing, and last those ruled out whatever the time (doesn't offer the service, not bookable, avoid list, gender rule).

Each row shows their hours that week, and what they have then ("Has … , 1–3 PM", with *draft* or *every week*). **Choose** puts them in the form; nothing is saved until the form is. Someone the form's own list wouldn't offer is listed without the button.

**Who could cover it:** under a busy therapist, who could take each client session they have then. The family's flags apply ([only them, notice before a change](../client-flags/README.md)). The therapist who has the form's session now counts as free, since it moves: "Swap with …". **Give it to them** saves that other session at once, after a confirmation that lists what to check:
- a draft: that week only;
- a booked session: through the same route as its form, that one only, type Coverage for its therapist when it was a recurring one or had no type;
- a recurring one has no button: it's changed on the client's profile.

**In the form:** once somebody is picked for a new or changed session and already has one then, a line under the list says so, with *See who could cover it*.

**Days checked:** the days being booked (up to 26); for a recurring session, the coming weeks set in *Proposal check weeks*, up to its last day; for one booked or draft session, its day. A session past midnight is checked up to midnight.

States: skeleton, error with retry, "Fill in the day and time first", no therapists, no match for the search. People without the permissions see the list only. ⓘ help in `apps/web/src/components/therapist-picker/help.ts`.

## Data model
No tables of its own. Shared shapes and the order (`pickRank`) are in `packages/shared/src/slot-finder.ts`. The checks are `evaluateSlot` (`apps/api/src/lib/slot-finder.ts`), the same as the [Slot Finder](../slot-finder/README.md) and [Sick-day cover](../sick-day-cover/README.md), with three differences here:
- unpublished drafts count, as sessions and hours, for people with `schedule.plan`;
- the session being changed is left out;
- a recurring session that already has its session that day keeps only the person who has that one busy, so a swap shows at once.

A cancelled session, whatever the notice, keeps nobody busy. Neither does a recurring session whose session was booked and then deleted, for that week only, or one of a client who has stopped service (after their last day, or at once on Stopped service without one) or of a service that has ended (also in the Slot Finder, proposals and Sick-day cover). A paused service or a client on hold still keeps the time.

## API
Both need `staff.read` and one of `schedule.plan`, `appointments.create`, `appointments.edit`.

| Route | Does |
|---|---|
| `POST /api/therapist-picker` | `{ dates, start, end, clientId or projectId?, serviceId or serviceName?, location?, setting?, entryId?, draftId?, standingId? }` → every active therapist with `group`, `problems`, `sessions`, `dyadWith`, `dyadRefused`, hours and goal |
| `POST /api/therapist-picker/cover` | `{ kind, id, dates, ignore? }` → one session and who could take it, `notice`, `keptOnly`, `cantCount`. A draft or a hold is only shown to people with `schedule.plan` (`404` otherwise) |

## Access & audit
- `slot_finder.therapists_viewed`: the client (when known) and `{ days, fits, almost, clients }` counts.
- `slot_finder.cover_viewed`: ids and counts.
- Handing a session over is audited by the route that saves it.

## Notes
- Read-only: the server checks each session again when it's saved.
- The assistant has it as `find_therapists` ([assistant-connector](../assistant-connector/README.md)).
- [Auto scheduling](../auto-scheduling/README.md) doesn't suggest swaps.
- Knowledge center: *Pick the best therapist for a session* (`therapist-picker`).
- Tests: `apps/api/test/therapist-picker.test.ts`.
