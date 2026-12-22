# Plan: session type, coverage and the therapist's Clients tab

Agreed in discussion on 2026-12-22. **Built**: see [session-type](session-type/README.md) and [caseload](caseload/README.md) for how it works now. What changed while building:
- A session that belongs to a standing session takes its type from that first, before the saved field.
- "Occasional" became **No standing session**. Only a standing session makes a client regular; counting "n of the last 4 weeks" is a setting, off by default, because so many therapists were away over the holidays.
- A draft published without a standing session behind it stays Not set.
- Clients marked Only them can always be switched, even when they were only covered.

## Why
- The Clients tab lists only the clients a therapist was put on by hand. In the live app, one therapist had five clients who came nearly every week and weren't on it, so a handover would miss them.
- Coverage is recorded only as a **Coverage** tag. It doesn't say who was covered, and it's copied along when last week's schedule is duplicated.
- So the app can't tell a client who needs a new therapist from one who was only covered.

## The Clockify field
Created by the clinic on 2026-12-22 and checked: id `6b2a8c7563d45f3f15889fa1`, visible, not required, no default.

| Setting | Value |
|---|---|
| Name | Session Type |
| Kind | Dropdown, one choice |
| Options | `Standing`, `One-time`, `Coverage` |
| Default value | None |
| Required | No |
| Projects | All, as with Session Status |

- **Blank means Not set.** There is no "Not set" option, and no default: a default would label every old and copied session wrongly.
- **No option for a moved session.** A standing session whose time changes for one day is still `Standing`; the app shows where it moved from.
- **Covering for** is kept in this app, not in Clockify: a dropdown of therapists there would need updating with every hire.
- The option names are read from Clockify, and which name means which type is set in Settings, Clockify names, like the session statuses. The field's id goes in the server's settings (`CLOCKIFY_TYPE_FIELD_ID`), in dev and live. Without it, the field is hidden and types come from the tag and standing sessions only.

## Step 1. Session type on appointments
**Which type a session has,** first match wins:
1. the saved Session Type;
2. a Coverage tag: Coverage;
3. it belongs to a standing session, with that session's own therapist: Standing; with another therapist: Coverage, for the standing session's therapist;
4. otherwise: Not set.

**Filled in by the app** when a session is saved here:
- booked with Repeats weekly, made ahead or published from a standing session: Standing;
- booked once: One-time;
- one day of a standing session given to another therapist: Coverage, and Covering for is the therapist it came from.

**Changed by hand** in the booking and edit forms, and in bulk:
- to **Standing**: opens Add to standing sessions, so there is really a standing session behind it;
- to **Coverage**: asks **Covering for**, suggesting whoever has that standing slot. It may be left empty;
- to **One-time**: offers a note for the reason. This uses the notes appointments already have.

**Shown** on the session's details, the calendars, and as a column, filter and export on Appointments (with Covering for).

**Time changed for one day:** stays Standing and says "Moved from Tue 4:00 PM".

**The Coverage tag:** replaced by the field. The clinic only used it to see who covered. The app still reads it on older sessions, and never adds it.

**Existing sessions** show the type worked out above. Nothing is written to Clockify for them until someone saves one.

*Data:* `session_type` on `clockify_time_entries`, synced like `session_status`; a small table for Covering for, keyed on the session, which follows it when a new therapist makes Clockify replace the entry (as notes do).

## Step 2. Coverage and one-time sessions don't repeat
- **Copy of last week** and **Copy of an earlier draft** leave out One-time sessions. A Coverage session goes back to the therapist who was covered; when that isn't known, it's left out. The draft says how many of each.
- A week duplicated **inside Clockify** still copies the type. The app can't stop that, so it flags a second week of the same coverage: "Coverage again, check".

## Step 3. Clients tab: who really needs a switch

| Group | Who | Switch |
|---|---|---|
| Regular | Has a standing session with them, or came in at least 3 of the last 4 weeks, not counting coverage | Yes |
| Occasional | Some sessions that weren't coverage, but fewer than that | Check first |
| Coverage only | Every session with them was coverage | No |
| Listed, no recent sessions | On the tab today, not seen in the last 4 weeks and nothing booked | Check first |

- A cancelled session still counts as a week they had (the slot is theirs); a week the clinic was closed isn't counted against them.
- Each client shows their weekly slots, the last session and the next one.
- Coverage only shows how many, the hours, the last date and who was covered.
- A regular client who isn't listed on the client's service is marked **Not listed**. Ticking them for a switch lists them, so nobody is missed.
- "3 of the last 4 weeks" is clinic policy, so it can be a setting: to be decided.
- The tab stays separate from Services. Each service on the **Services** tab shows how many regular clients it has, and opens Clients there.

## Step 4. Links

| Where | What changes |
|---|---|
| Ending a service | The pop-up also names the regular clients of that service and offers Switch clients from the day after |
| A therapist's last day | Counts and offers the regular clients, listed or not, and leaves out coverage |
| Sick-day cover page | Which sessions are already covered and by whom; who has covered this client before ("3 times, last Dec 8") |
| "Booked for a service they don't offer" notification | Not raised for coverage |

## Step 5. Time off
On a therapist's time off: "5 sessions: 3 covered, 2 still need someone", with a link to Sick-day cover for that day.

## Later, only if wanted
- Coverage given in the last 30 days, with hours, on the therapist's Overview.
- Who has covered this client, on the client's profile.

## Rules for every step
From `CLAUDE.md`: server checks and permissions, audit with ids and counts only, tests, ⓘ help, loading, empty, error and no-access states, a docs page, and a Knowledge center guide with demo-clinic screenshots. The demo clinic's Clockify stand-in gets the new field too.

## Needed from the clinic
Whether "3 of the last 4 weeks" is right for a regular client, and should be a setting.
