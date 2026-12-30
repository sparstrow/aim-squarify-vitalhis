# Settings

## Overview
**Settings** sits at the bottom of the menu. Clicking it opens a menu of **areas**; each area opens with its own **settings menu** beside the page (the prototype's layout: area → groups → pages). Only pages that exist are listed:

| Area | Group | Page | URL | Permission |
|---|---|---|---|---|
| Organization | People & access | Users | `/settings/users` | `users.manage` |
| Organization | People & access | Roles & access | `/settings/roles` | `users.manage` |
| Organization | Security & data | Sign-in security | `/settings/sign-in` | `users.manage` |
| Organization | Security & data | Audit log | `/settings/audit-log` | `audit.read` |
| Organization | Security & data | Scheduled jobs | `/settings/scheduled-jobs` | `settings.access` |
| Configuration | Scheduling | Scheduling rules | `/settings/scheduling` | `users.manage` |
| Configuration | Scheduling | Holidays | `/settings/holidays` | `locations.read` / `locations.edit` |
| Configuration | Communications | Notifications | `/settings/notifications` | `users.manage` |
| Configuration | Integrations | Clockify names | `/settings/name-rules` | `users.manage` |
| Configuration | Integrations | Ask VitalHIS | `/settings/ask-vitalhis` | `users.manage` |

- The menu shows only pages the role can open; an area with none is dropped, and Settings leaves the menu if there are none. `/settings` opens the first allowed page.
- The two areas are side by side at the top of the settings menu; a click switches. **Search settings** matches page names and what's on them (e.g. "notice", "cancel") across both areas, showing each result's area and group; Esc clears it.
- Below `md` the settings menu is one dropdown above the page.
- **How a page is built** (`components/settings/parts.tsx`): `SettingsBody` is the page and decides the columns by its own width; `SettingsSection` + `SettingGrid` hold `SettingRow`s (also `SwitchSetting`, `NumberSetting`) two to a row; `SettingsColumns` puts `SettingsCard`s in two columns. A page with three or more sections gets a `JumpBar`, which stays in view, highlights the section being read, and becomes a list above eight sections (Roles & access). Buttons that must stay reachable (Save changes, Restore defaults) go in its `end`.
- **No explanation under a setting**: what it does, its range and how to type it are in its ⓘ only (also for each permission on Roles & access). Under a name goes only what is true right now, such as sessions that break a rule (`note`).
- **Typed settings are saved with a button, never on leaving a box** (`components/settings/draft.tsx`), because a slip changes what families are billed. Cancellations, Invoices and Clockify names are edited as a whole: `useSettingsDraft` keeps only what changed on top of what's saved, `DraftButtons` (Cancel, Save changes) show in the `JumpBar` once something differs, and an invalid field holds the save. A `NumberSetting` shows its own Cancel and Save (Enter and Esc work). `useLeaveGuard` asks before leaving with unsaved changes. Single switches and lists on the other pages still save at once.
- On Roles & access the role names stay on top while scrolling. Below `xl` the table scrolls in its own box, both ways.
- The old addresses `/users`, `/roles` and `/audit-log` redirect to their `/settings/…` page. The command palette lists every settings page.
- The map lives in one place: `apps/web/src/components/settings/nav.ts` (`SETTINGS_AREAS`). The layout is `settings-layout.tsx`; routes are children of `/settings` in `router.tsx`. A new settings page is a row in `SETTINGS_AREAS` plus a child route. Only add an area or group when a real page needs it.

### Sign-in security
**Sign out after inactivity** (`idleSignOutMinutes`, migration 0097, 15): minutes without activity before everyone is signed out. 15 to 720, or 0 for off; the page offers 15 minutes to 12 hours, and Off. It replaced the `SESSION_IDLE_MINUTES` environment variable, which is no longer read.
- The server checks it on every request (`sessionOverSql` in `auth/sessions.ts`, also for chat's live connection), so a change covers sign-ins already open.
- `GET /api/auth/session` returns it as `idleTimeoutSeconds` (null = off). Open tabs get the new value with their regular ping, and ask once more before signing anyone out (`lib/idle.ts`), so a tab with the old value doesn't end the sign-in for the others.
- **Off** asks for confirmation and leaves a warning on the page. It means no time limit at all: `SESSION_MAX_HOURS` (12 hours after signing in) counts only while a time is set. Signing out, closing the browser or turning the account off still ends a sign-in. Setting a time again ends sign-ins older than `SESSION_MAX_HOURS` at once.
- **Signing in again** brings every tab back to its page (`lib/return-to.ts`). A tab sent to the sign-in page keeps its address and history state in its own history entry, never in the URL or localStorage, because a client profile's client id is in there. Signing in or out on one tab tells the others through localStorage (only the time). Each tab remembers whose it was (`sessionStorage`, an account id), so if a different person signs in, the tabs start on the calendar. After **Sign out** the page is not kept: signing in opens the calendar.
- Automatic logoff is a HIPAA safeguard: off is meant for setting the app up, not for daily use.

### Scheduling rules
Under **Features**:
- **No male therapists for female clients** (on by default): new pairs are refused and existing ones flagged. Shows how many sessions break it and who has no gender set; turning it on lists the affected sessions first. See [gender-rule](../gender-rule/README.md).
- **Where they work** (off by default): the Where they work card on staff profiles, and every setting warning that goes with it (booking form, session form, calendar outline, recurring and draft sessions, the therapist picker order). While it's off the card is hidden and nothing is checked. Settings already ticked on profiles are kept, and come back when it's switched on. See [where-they-work](../where-they-work/README.md).
- **Keep siblings together** (on by default): linked siblings should be picked up at the same time. While it's off, recurring and draft sessions aren't flagged for it and Recommend schedule ignores it; the links are kept. Sick-day cover still says when a sibling comes that day. See [client-grouping](../client-grouping/README.md).

Under **Appointment warnings** (migration 0078; these used to be fixed in code): which checks give a warning, everywhere warnings show (booking, the session form, calendars, drafts, recurring sessions, programs, the upcoming warnings on profiles). All on by default:

| Setting | Key | What it checks |
|---|---|---|
| Therapist's hours | `checkHours` | outside the weekly hours, or no hours set |
| Where the therapist is | `checkWorkLocation` | another location than the hours at that time |
| Time off waiting for approval | `checkPendingTimeOff` | requested time off; approved time off is always checked |
| When the client can come | `checkClientAvailability` | outside the client's times |
| Upcoming warnings: weeks ahead | `warningWeeks` (1–12, default 4) | how far the profile card looks |

Under **Group program accounts** (`groupStaffIds`, up to 20 of our staff ids, migration 0094): shared accounts that group program clients are booked under, while the therapist who runs the program is booked separately. Such an account isn't one person, so several clients at the same time isn't a double-booking (or a dyad) anywhere: booking, the session form, calendars, drafts, recurring sessions, programs, the Slot Finder and slots held by a proposal. The same client twice under it is still flagged, and so is a client who is with someone else then. The rule is `clashingSessions()` in `packages/shared/src/dyad.ts`. The migration puts the clinic's own shared account on the list; elsewhere it starts empty. Taking an account off first shows how many sessions ahead share a time with another client's (`lib/group-accounts.ts`); nothing is cancelled.

The switches change warnings only: the Slot Finder, sick-day cover and Recommend schedule still use hours and client times to look for people. Double bookings (except on group program accounts), approved time off, first and last days, paused or ended services, full rooms and closed days are facts, not policy, and are always checked.

**Mark sessions during time off** (`markTimeOffSessions`, migration 0089, on): sessions made during approved time off get the "Therapist time off" status ([sessions during time off](../therapist-time-off/README.md)).

**Keep sessions while a client is away** (`markClientAwaySessions`, migration 0099, on): recurring sessions during a client's time off go on the schedule as cancelled by the client ([client-time-off](../client-time-off/README.md)).

Under **Limits and reminders** (migration 0078): **Goal tolerance** (`goalToleranceMinutes`, 0–60, 5), **Proposal check weeks** (`proposalCheckWeeks`, 1–12, 4), **Paused service reminder** (`resumeReminderDays`, 1–60, 7), **Leaving soon** (`leavingSoonDays`, 1–180, 30) and **Hours end soon** (`hoursEndSoonDays`, 1–180, 21). **Regular without a recurring session** (`regularWeeks`, 0–4 of the last 4 weeks, 0 = off, migration 0088): see [caseload](../caseload/README.md).

**ABA supervision hours** (`supervisionHours`, migration 0108): how many hours a month for each size of weekly goal. See [supervision](../supervision/README.md).

Also on this page: **Notice days**, **Proposal hold days** and how therapist assistants attend.

### Scheduled jobs
Every automatic job (Make sessions ahead, Clockify sync, Last days) with an on/off switch, a preset schedule, next and last run, recent runs and Run now. See [scheduled-jobs](../scheduled-jobs/README.md).

### Holidays
One list of closed days (whole clinic or one location, all day or part of it, optionally yearly). Nothing is scheduled in a closed time, calendars show the holiday, and sessions already booked can be marked with the Holiday status from here. See [holidays](../holidays/README.md).

### Ask VitalHIS
Off by default: whether staff can use the AI chat. It can't be turned on until a provider is set up on the server. See [ai-chat](../ai-chat/README.md).

### Cancellations
Off by default: when turned on, changing a session's [Session Status](../session-status/README.md) in this app also sets whether it is billable and switches to the matching cancellation fee service (with a monthly free emergency cancellation allowance per client). Changes made in Clockify never trigger it. See [cancellation-policy](../cancellation-policy/README.md).

### Clockify names
How the app reads Clockify service, tag, and Session Status names (the therapist assistant's service, which services, tags, and statuses mean a cancelled session, completed/unconfirmed statuses, other fees, the words that say which therapy a service is, and the words and tags that say a session's setting). See [name-rules](../name-rules/README.md) and [session-status](../session-status/README.md).

### Notifications
Which notifications owners and admins get, grouped by module (today **Therapists → A therapist's last day has passed**). See [staff-last-day](../staff-last-day/README.md).

States: loading skeleton, error with retry, no-access for roles without Settings access (`settings.access`) and the page's own permission. A change shows a toast and refreshes what depends on it.

## Data model
`clinic_settings` (migration 0032): a single row (`id boolean PRIMARY KEY CHECK (id)`), one column per setting (the switches are `where_they_work`, `siblings_together`, `gender_rule` and `ai_chat`; `name_rules` is a jsonb object, migration 0061; `status_billing` is a jsonb object, migration 0063; `group_staff_ids` is a `uuid[]`, migration 0094), plus `updated_at` and `updated_by`.

Shared: `clinicSettingsSchema`, `clinicSettingsUpdateSchema` (`packages/shared/src/clinic-settings.ts`).

## API
| Route | Permission | Does |
|---|---|---|
| `GET /api/settings` | signed in | `{ whereTheyWork, siblingsTogether, noticeDays, … }`. The app reads it to hide what's off. |
| `PUT /api/settings` | `users.manage` + `settings.access` | Change one or more switches; unknown keys are `400`, and so is an account that isn't on the staff list. Returns the settings. |
| `POST /api/settings/group-accounts/preview` | `users.manage` + `settings.access` | `{ staffId }` → `{ booked, drafts, standing }`: that account's sessions ahead at the same time as another client's. |

The server applies the switches itself, not just the UI: with Where they work off, every query that reads a therapist's settings for a check sees none (`workSettingsSql` in `apps/api/src/lib/clinic-settings.ts`).

## Access & audit
- **The whole Settings area is for Owners and Admins only**: every page and every route behind it needs the `settings.access` permission ("Settings access") in addition to the page's own permission (`users.manage`, `audit.read`, `locations.edit`). Admin (no billing) never has it. The menu entry and all `/settings/*` pages are hidden or show the no-access state without it. `GET /api/settings` and holiday reads stay open to what they were, because other pages read them.
- Not PHI. Each change writes `settings.updated` with the switch names and new values (`{ changed: ['whereTheyWork'], whereTheyWork: false }`); for name rules and the cancellation policy only the key name (`{ changed: ['nameRules'] }`, `{ changed: ['statusBilling'] }`). Saving the same values writes nothing. Taking a group program account off adds the counts of its sessions at the same time (`sameTime`), counted again on save; looking at them first writes `settings.group_account_previewed` with the counts.

## Notes
- Tests: `apps/api/test/clinic-settings.test.ts` (access, validation, checks off then on, saved settings kept, audit); `auth.test.ts` (the inactivity limit: longer, shorter, off); `group-accounts.test.ts` (the list, and each place that checks for a double-booking).
- Add a switch only when a feature needs one: a column in a new migration, a key in the schema, a row on the right settings page.
- Knowledge guides: "Find your way around Settings" (`find-settings`), "Change when people are signed out for inactivity" (`idle-sign-out`), "Book group program clients under one account" (`group-program-accounts`).
