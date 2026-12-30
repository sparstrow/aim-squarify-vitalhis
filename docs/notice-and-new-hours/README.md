# Notice rule and new hours

Plan: [scheduling-plan.md](../scheduling-plan.md), step 9. Guides: Knowledge center → *Set the notice rule*, *Send new hours*, *Approve new hours and lock hours*, *Ask for and approve time off*.

## Overview
- **Notice days** (Settings, owners and admins): how far ahead time off and new hours should be asked for. Default 14 (the clinic's two-week rule); 0 turns it off.
- **Short notice**: a time-off request sent fewer days before its first day than the notice days shows a red "Short notice (N days)" badge to the scheduling team. A reminder, not a refusal.
- **New hours**: on the Time off page, **My hours** shows a therapist's approved hours and lets them **send new hours** from a date (optionally to an end date): one span per weekday with a location, a name and a short note. They start as *Waiting for approval* and count nowhere (booking, checks, calendars, drafts, the hours-end badge) until approved.
  - The start can't be earlier than today + notice days, or inside hours the clinic locked. One waiting request per person; withdraw it to send different hours.
- **Approving** (Time off page → **New hours**, or the profile's Availability tab → *Waiting for approval*) replaces the person's approved hours from the first day to the last (if any): schedules before it end the day before, schedules inside it are removed, one that spans it is split around it. Declined hours are kept for the therapist to see and never count.
  - Badges: short notice, "N booked sessions outside the new hours" (sessions from the start, or today, that fall outside the new hours), and the lock it would break.
- **Locked until** (profile → Availability → Edit dates): therapists can't send new hours starting before that date (the six-month rule). The scheduling team can still edit the schedule. A lock icon shows on the schedule chip.
- The menu count on Team and Time off includes waiting new hours.

States: My hours and New hours have loading, error and empty states; an unlinked account gets "Your account isn't linked"; Send stays off while the form is invalid or the date too early; Send new hours is off while a request waits.

## Data model
Migration 0035:
- `clinic_settings.notice_days` smallint, default 14, 0–90.
- `staff_availability_schedules`: `status` (`pending` · `approved` · `declined`, default approved: every existing schedule), `locked_until`, `note` (≤300), `decided_by`, `decided_at`. A request is a schedule row with its hours in `staff_availability`, like any other.

Every reader of schedules uses approved ones only: `loadScheduleHours` (booking checks, calendars, recurring and draft checks), the profile's Availability, and the Staff page's hours-end badge. The time-off `noticeDays` is `starts_on − created_at` (clinic date).

Shared: `hoursRequestSchema`, `hoursRequestsSchema`, `myHoursSchema`, `myHoursInputSchema` in `packages/shared/src/staff-profile.ts`; `noticeDays` on clinic settings and on time off; `lockedUntil` on schedules; `requests` on Availability.

## API
| Route | Permission | Does |
|---|---|---|
| `GET /api/hours/mine` | `time_off.request` | Linked staff with their approved schedules and lock, the notice days and earliest start, recent requests, known locations. |
| `POST /api/hours/mine` | `time_off.request` | Send `{ staffId?, label, startsOn, endsOn, blocks, note }`. `400 short_notice`, `409 hours_locked`, `409 already_waiting`, `409 not_linked`. |
| `DELETE /api/hours/mine/:id` | `time_off.request` | Withdraw a waiting request (its own only). |
| `GET /api/hours/requests` | `time_off.approve` | Waiting (soonest first) and decided in the last 60 days. |
| `POST /api/hours/:id/decision` | `time_off.approve` | `{ decision: approved \| declined }`. `409 already_decided`. |
| `PUT /api/settings` | `users.manage` | Now also `{ noticeDays }`. |
| `POST/PUT /api/staff/:id/availability/schedules` | `staff.edit` | Now also `lockedUntil` (left out = unchanged). |

## Access & audit
Workforce data, not PHI. Audit (ids and counts only): `staff.hours_requested` `{ scheduleId, blocks, minutesPerWeek }`, `staff.hours_withdrawn` `{ scheduleId }`, `staff.hours_approved` `{ scheduleId, shortened, removed, split }`, `staff.hours_declined` `{ scheduleId }`, and `settings.updated` `{ changed: ['noticeDays'], noticeDays }`. The note is never in the audit log.

## Notes
- Tests: `apps/api/test/hours-requests.test.ts` (notice default and change, short-notice days, sending, notice and lock refusals, waiting hours not counting, outside-sessions count, withdraw, approve splitting the current schedule, decline, permissions).
- The send form takes one span per weekday; the team can still set split days on the profile after approving.
