# Name rules

## Overview
Clockify has no field for "this is the therapist assistant's service", "this session was cancelled" or "this session is in-home", so the app reads them from service and tag names. These rules used to be fixed in code; now they're a clinic setting under **Settings → Name rules** (owners and admins), so a clinic that names things differently in Clockify changes them here instead of in code.

| Rule | Default | Used for |
|---|---|---|
| **Therapist assistant service** (exact name) | Therapy Assistance | Telling assistant sessions from therapy sessions: the "needs a therapist assistant" warnings, booking the assistant with the therapist, preferred assistants, dyad / room counting, siblings, Slot Finder and cover. |
| **Supervision: services starting with** | ABA Supervision | A supervising therapist who sits in on the client's session (`supervisionServices`, `goTogether`): the two aren't a double booking when they're the same therapy, on booked, draft and recurring sessions, in Slot Finder, Recommend and Recommend schedule. Empty: they are. |
| **Cancelled: services starting with** | Cancellation fee | A cancelled session: no cover needed, the therapist is free, not counted in draft and sibling checks, flagged in Ask VitalHIS. |
| **Cancelled: tags starting with** | Cancel | Same; "Cancel" matches "Cancellation - 24hr Notice (Non-Billable)". |
| **Other fees: services starting with** | Late pick-up, Late pickup | Not a therapy service: services fill skips them, and they have no setting. Cancellation fees count as fees too. |
| **Session settings: words in the service name** | Clinic: Clinic · In-home: In-home, Inhome · Online: Online | Where a session is, for the [Where they work](../where-they-work/README.md) warnings. Whole words only ("Clinical" isn't Clinic). Checked in the order In-home, Online, Clinic, Community, School. |
| **Session settings: tags** | Community: Community · School: School | Same, and checked first. |
| **Completed status** (exact name) | Completed | The [Session Status](../session-status/README.md) that means "went as planned". Upcoming sessions with it show as Scheduled. |
| **Cancelled statuses: starting with** | Cancellation, Free Emergency Cancellation, Therapist Cancellation, Holiday | Session Status values starting with one of these count as cancelled (no cover needed, therapist is free, ignored in draft and sibling checks). |
| **Therapies** (whole words, per therapy) | ABA: ABA, Behavior, Behaviour, Behavioral, Behavioural · OT: Occupational, OT · Speech: Speech, SLP | Which therapy a service is (`therapyWords`), for the session-day warnings: the discipline is read first, then the service name. Rules saved before this existed use the defaults. |
| **Unconfirmed statuses: starting with** | To Be Confirmed | Session Status values starting with one of these mean the session still needs confirmation from the family or therapist. |
| **Session type** (exact names, per type) | Recurring: Standing · One-time: One-time · Coverage: Coverage | Which option of Clockify's Session Type field means what ([session type](../session-type/README.md)). The first name that matches is the one saved. |
| **Coverage: tags** | Coverage | Older sessions with this tag count as coverage. The app never adds it. |
| **Holiday status** (exact name) | Holiday | The [Session Status](../session-status/README.md) of sessions on a day the clinic is closed: recurring ones get it by themselves, others when marked on Settings → Holidays (see [holidays](../holidays/README.md)). |
| **Holiday tag** (exact name) | Holiday | The tag sessions get beside that status when the app saves them on a closed day. |

Matching ignores case and punctuation: everything that isn't a letter or digit counts as one space (`normName`), so "In-home", "in home" and "IN HOME" are the same. Each field is a comma-separated list. Edits are kept in the page and saved together with **Save changes**; an invalid entry (empty, punctuation only, over 60 characters, more than 20 words) turns red and holds the save. **Restore defaults** fills in every default, to be saved too.

The defaults are exactly what the code read before, so nothing changed for the clinic when this shipped. (One small difference: a service starting "Cancellation" but not "Cancellation fee" now gets its setting read like any other service.)

## Data model
`clinic_settings.name_rules jsonb` (migration 0061, extended with `completedStatus`, `cancelledStatuses`, and `unconfirmedStatuses` in migration 0062, `holidayStatus` in migration 0064, `therapistOffStatus` and `therapistCancelStatuses` in migration 0089, `supervisionServices` in migration 0099, and `holidayTag` in migration 0102), `NOT NULL` with the defaults above, `CHECK (jsonb_typeof = 'object')`. The shape is validated by `nameRulesSchema` in `packages/shared/src/name-rules.ts` on every write; a stored value that doesn't parse falls back to the defaults on read, so a request never fails over it.

Shared (`packages/shared/src/name-rules.ts`): `NameRules`, `DEFAULT_NAME_RULES`, `normName`, `isAssistantService(name, rules)`, `isCancelledSession(service, tags, rules, status)`, `shownStatus(session, rules)`, `SESSION_STATUS_KINDS`, `isFeeService(name, rules)`, `sessionSetting(service, tags, rules)`. Every helper takes the rules explicitly: there is no fixed name left in code.

Server (`apps/api/src/lib/clinic-settings.ts`): `loadNameRules(db)`, `normNameSql(expr)` (same normalising in SQL), `startsWithAnySql(expr, names)` and `cancelledSql(alias, rules)` (checks `session_status`, `task_name`, and `tags`). A rule goes into SQL as a literal of its normalised form, which holds only letters, digits and single spaces, so nothing in a rule can change a query (no quotes, no `LIKE` wildcards).

Web: `useNameRules()` (`apps/web/src/lib/clinic-settings.ts`) reads them from `GET /api/settings`, with the defaults until it loads. The server always checks with the saved rules.

## API
Part of the settings routes:

| Route | Permission | Does |
|---|---|---|
| `GET /api/settings` | signed in | Includes `nameRules`. |
| `PUT /api/settings` | `users.manage` | `{ nameRules }` replaces the rules as a whole; a bad shape or unknown key is `400`. |

## Access & audit
- Service and tag names only: not PHI.
- A change writes `settings.updated` with `{ changed: ['nameRules'] }` (the names of what changed, not the rule text). Saving the same rules writes nothing.

## Notes
- Tests: `apps/api/test/name-rules.test.ts` (helpers with default and custom rules, validation, `cancelledSql` agreeing with `isCancelledSession`, literals that can't change a query, access, audit, services fill using the clinic's fee names).
- Still fixed in code, and candidates for later: price-group template names ("Project template – …", "Custom rates") and the words that mark a tag as billable or non-billable.
