# Cancellations

## Overview
`/cancellations` (menu, under Sessions): every cancelled or missed session of a month, by kind, and which clients still have their [free emergency cancellation](../cancellation-policy/README.md). Nothing is stored: it's worked out from the sessions' [Session Status](../session-status/README.md) each time it's opened, so a status changed in Clockify shows after the next sync. It works the same after Clockify is gone.

**Kinds** (`cancellationKind`, `packages/shared/src/cancellations.ts`). The names come from Settings → Cancellations and Clockify names, never from code. The first that fits:

| Kind | When |
|---|---|
| none | No status, or the completed one, unless the service is a cancellation fee (then *Late*); the holiday status; a status that is neither cancelled nor late |
| By the therapist | `therapistCancelStatuses` or `therapistOffStatus` |
| Free emergency | The [switch](../cancellation-policy/README.md#the-switch-in-clockify) on a late status, or `freeStatus` |
| Late | `clientLateStatus` or `lateFee`, and a cancelled status |
| No show | The same, but not a cancelled status: nobody came |
| Enough notice | `clientCancelStatus` or `notBilled` |
| Other | Any other cancelled status. In the drop-down only when there is one |

**Free emergency view**
- Lists the clients with a session that month: only they can use one. Used and left follow `freePerMonth` and `freeCovers`, like the policy itself.
- *Charged* counts late cancellations and no-shows that are billable.
- One bar per month for the last twelve. An empty month had no sessions.
- The service filter picks the clients, but a free one used in another therapy still counts: it's the client's.

**The other views** list the sessions. For the therapist's ones, *What happened* is the decision from [time off sessions](../therapist-time-off/README.md); opening one that needs a decision lets you decide. Without one, its therapist cancelled more than a week ago and nobody is asked any more.

**Charts:** twelve months up to now, or up to the picked month when that's earlier or still to come, so January isn't an empty year. They fold away, kept per browser on a computer.

**Screen sizes:** from `md` up the list fills the height that's left and scrolls by itself. On a phone rows are cards, and the charts and filters open from two buttons.

## Data model
None. Reads `clockify_time_entries`, `clients`, `staff`, `session_time_off_decisions` and `clinic_settings`.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/cancellations?month=YYYY-MM&therapy=aba\|ot\|speech` | `appointments.read` | This month without `month`. `{ month, thisMonth, lastMonth, months, rules, sessions, clients, byClient, byTherapist }` |
| GET | `/api/cancellations/clients/:id?month=` | `appointments.read` | One client's sessions over the same twelve months. 404 when the client is gone |

## Access & audit
- What is billed (`billed`) is left out without `billing.status`, and so are the *Charged* column, tab and bars.
- Both write `cancellations.viewed` with the month and counts only; the second names the client by id.
- The URL holds the month and the kind, never a client.
- The assistant looks at it with `view`: `cancellations` and `client_cancellations`. Ask VitalHIS has the page too.

## Notes
- It reads only, so no appointment warnings, auto scheduling rules or profile summary lines change.
- The sync re-reads recent days. Statuses changed in Clockify on older sessions show here after a backfill (`clockify-sync --from --to`).
