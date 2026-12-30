# Every 2 weeks

## Overview
A recurring session, a goal and a session in a schedule proposal can come **every week** (as before, and the default) or **every 2 weeks**.

- **Which weeks:** one that is every 2 weeks is on in the week of its *First session* and every second week from there. Weeks run Monday to Sunday, so changing its day or time later keeps the same weeks.
- **The weeks off:** nothing is made or drafted, and the therapist is free. Two clients can share a time on opposite weeks without a warning.
- **Goals:** "1 session every 2 weeks". Its 2 weeks run from the week of the goal's From date and are counted together: booked, drafted, and recurring sessions still to be made.
- **Hours a week** (a therapist's usual week, the recurring sessions list, supervision needed) count one that is every 2 weeks for half.

**Changing a session to every 2 weeks (or to the other weeks).** Before saving, a pop-up lists what is already booked or drafted in the weeks it will be off, with the late ones called out: go back, save and keep them, or save and delete the ticked ones and the drafts. Any that stay get the warning *off week* on the appointments table, the draft and the session, until somebody cancels or deletes them.

Where it's picked: the recurring session form (client profile, Weekly recurring sessions), **Repeats** in New session, **Add to recurring sessions**, the goal form and a proposal's session.

## Data model (`apps/api/migrations/0111_every_two_weeks.sql`)
- `standing_sessions.every_weeks` (1 or 2, default 1) and `anchor_week`: the Monday of a week it's on, set only when it's 2.
- `client_goals.every_weeks` and `schedule_proposal_sessions.every_weeks` (default 1). When a proposal is accepted, a session is on from its first date.

The rule is in `packages/shared/src/repeat.ts` (`isOnWeek`, `nextRepeat`, `repeatDates`, `shareWeeks`) and, for SQL, `apps/api/src/lib/repeat.ts` (`onWeekSql`, `shareWeeksSql`). Anything that reads recurring sessions by weekday has to use one of them.

## API
| Method | Path | Notes |
|---|---|---|
| POST | `/api/standing-sessions/off-weeks` `{ standingSessionId, anchorWeek }` | What it has from now on in the weeks it would be off: `{ sessions, drafts, noticeHours, canDelete }`. Saves nothing |
| PUT | `/api/clients/:id/standing-sessions/:standingId?dropOffWeeks=true` | Saves, and drops its drafts in the weeks off |
| POST | `/api/standing-sessions/apply-made` `{ mode: 'delete', entryIds }` | Deletes the ticked sessions, as elsewhere |

Recurring sessions and goals carry `everyWeeks` (left out when saving: 1) and recurring sessions `anchorWeek` (any day of the week will do; left out: the week of its first date). The week goals give `otherWeek` for a goal of 2 weeks: the lengths of the sessions in the other week.

## Access & audit
`schedule.plan`, as for recurring sessions; deleting booked ones also needs `appointments.delete`. The list writes `standing_sessions.made_viewed` with `mode: off_weeks` and counts only. Dropped drafts are counted on `client.standing_session_updated`.

## Notes
- A session dropped or deleted because its week is off lets go of its recurring session, so going back to every week makes that week again.
- A session moved by hand to another week still belongs to the week it was made for: no off-week warning.
- A client's booked sessions copied from last week leave out the ones whose recurring session is off in the new week.
- Holds for a schedule proposal keep the time every week until it's accepted, also for a session every 2 weeks.
- Auto scheduling: scenarios 26 and 27 in [auto scheduling](../auto-scheduling/README.md).
- Only every week and every 2 weeks: a session twice a month on fixed dates (the 1st and the 15th) isn't offered.
- Tests: `apps/api/test/every-two-weeks.test.ts`, and one each in the auto scheduling, proposals, connector and Summary tests.
