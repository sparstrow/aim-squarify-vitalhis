# Sick-day cover

## Overview
Its own page, **Sick-day cover** (`/cover`, menu under Planning and in the command palette, for `schedule.plan`). Pick a therapist who can't make it and a day (today to start) and see **every client session they have that day**, each with **who could take it**. By itself it only looks. A session marked **Therapist time off**, or cancelled by the therapist, with nothing decided has a **Decide** button, which books the cover or the new day, or records that the family declined ([sessions during time off](../therapist-time-off/README.md)).

**Above the sessions:**
- How many sessions need cover, and how many have nobody free.
- The therapist's own time off recorded for the day, or a note that none is, with a link to their Time off tab (recording it keeps them off other people's lists).
- **Also off:** the others with time off that day, approved or asked for.
- **Already covered:** their sessions that day somebody else already has ([coverage](../session-type/README.md) for them), and with whom. They aren't counted as to cover.
- **Decided:** their sessions marked "Therapist time off" or cancelled by them that are covered, moved, declined or cancelled by the clinic, and how.
- How many cancelled sessions were left out, and how many of their recurring sessions that weekday are neither booked nor drafted (not those of clients who have stopped).

**The sessions listed:**
- Client sessions in Clockify starting that day (clinic time), except cancelled ones (by their status, a cancellation fee, or without a status a tag starting "Cancel…") and late pick-up fees.
- Sessions for them in an unpublished week's draft, marked **Draft**.
- Marked **Client away** when the client has time off then, and **Room full** when the session's room has no space for another therapist (somebody else no longer shares it with what this therapist has there), and **Outside their time off** when the therapist's recorded part-day time off is for other hours. Neither counts as needing cover. When the clinic is closed for a [holiday](../holidays/README.md), `closed` gives the holiday's name and there is nothing to cover.

**Who can take it** is the [Slot Finder](../slot-finder/README.md) check for that day, time, service, location and client:
- **Can take it:** offers the service, free then, inside their weekly hours and maximum, no time off, fits the location, not on the client's avoid list. Best first: the client's preferred therapists (preferred assistants for a Therapy Assistance session), those who already see the client, those under their weekly minimum, then the least booked.
- Someone who had this session and cancelled it is still listed when they're free, after the others, marked **Cancelled this session**. Their time off is what takes them off the list.
- Someone who covered this client in the last year shows **Covered them 3 times, last Dec 8**.
- **Almost fits** (open when nobody can take it): one kind of thing in the way, said in words. For a client set to **Only them**, that includes everyone whose only obstacle is "Client keeps their therapist".
- **Not a good match** (closed until opened): everyone else, each with what's in their way. The groups are the same as in the [therapist picker](../therapist-picker/README.md).

**Or somewhere else that day** (`otherWays`, `apps/api/src/lib/other-ways.ts`): the same therapy given in another place, for that date only, when a therapist is free for it at the same time. The family is asked first.
- Services of the same discipline whose names say another place than this session's. At the clinic instead of at home, or the other way round, is offered to everyone; other places (online, school) only when the client takes that service already. Never supervision, assessments, fees, or a service that is paused or ended.
- Only therapists with nothing in the way are listed, and it isn't offered when the clinic is closed or the client is away.
- The place is the location on the client's service; for a clinic they're new to, the one their other services are at, when there's only one.
- Whether the hourly price changes is shown with `billing.read`. Without it, only that it may.
- It's booked with **Decide**, under **Service that day** ([sessions during time off](../therapist-time-off/README.md)).

**Dyad options** show only when nobody can take it (and the client isn't away), using the [dyad rules](../dyads/README.md). A therapist whose only obstacle is that they're booked then may:
- **take this client together with theirs** (both Yes, and theirs lasts the whole session); or
- **be freed**, when their one session then can move to another therapist who takes that client together with their own (both of those Yes; this client needn't be). The helper must offer the moved service, not be on that client's avoid list and otherwise fit.

At most three of each are listed. They are suggestions: check with the therapists and families first.

"Free" means the same as in the Slot Finder and Recommend: a cancelled session, or a recurring one whose client is away or whose session that week was booked and then deleted, keeps nobody busy and adds no weekly hours. On the day itself:
- A session in an **unpublished draft** does keep them busy, unless its client is away.
- A slot **held for a proposal** doesn't: the proposal hasn't started.

States: skeletons while loading, error with retry, a start message before a therapist is picked, "No sessions that day", a message when the session's service isn't one of ours, and a no-access page without `schedule.plan`. ⓘ help on the page title, the form, the lines that need it, each session, each list and each badge (`apps/web/src/components/cover/help.ts`).

## Client flags
A session for a flagged client says so ([client flags](../client-flags/README.md)). **Give notice before a change** shows a reminder. **Only them** (set per service on the client's services table) puts only the therapists kept for that service under Can take it and in dyads. Others who are free are under Almost fits with "Client keeps their therapist", and when none of the kept ones can, the page says how many there are to ask the family about; if the family would rather not, cancel. In the API they are in `others`, apart from `candidates`, so nothing suggests them by itself. Cover still changes nothing.

## Siblings
When a linked sibling has a session that day too, the session says so ([siblings and session days](../client-grouping/README.md)), so the family's pick-up can be considered. That sibling is counted in `cover.viewed`.

## Data model
No tables of its own: it reads what the Slot Finder reads, plus `draft_sessions`, `schedule_weeks`, `standing_sessions`, `client_time_off` and `client_preferred_assistants`.

Shared: `packages/shared/src/cover.ts`.

## API
| Route | Permission | Does |
|---|---|---|
| `GET /api/cover/staff` | `schedule.plan` | Active therapists (id, name) for the picker. No client data. |
| `POST /api/cover` | `schedule.plan` | `{ staffId, date }` → time off, others off, and each session with its `candidates` (fits, almost), `otherWays` (each with who is free, and the price with `billing.read`) and `others` (everyone else, with why). Read-only. `404` for an unknown therapist. |

## Access & audit
- `cover.viewed` for every look: entity = the therapist, metadata `{ date, sessions, clients, covered? }` (counts; clients named in a dyad suggestion are included). No names, times or reasons.
- The therapist and day go to the server in the request body. The page can be opened with them (`/cover?staff=<id>&date=`), from **Find cover** on time off: a staff id and a day, no client data.
- Time off is shown as who, which hours and whether it's approved: no kind or note.

## Notes
- Sessions that are neither marked as time off nor cancelled by the therapist are still changed by hand.
- Each session is checked on its own: the same free person can be listed for two sessions at once.
- Room space and travel aren't checked.
- A dyad suggestion looks one move deep: it doesn't chain further swaps.
- Knowledge center: *Cover a sick day* (`sick-day-cover`).
- Tests: `apps/api/test/cover.test.ts`; dyad suggestions in `dyad.test.ts`.
