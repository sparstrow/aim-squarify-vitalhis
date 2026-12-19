# Settings

## Overview
A **Settings** page (sidebar, below Roles & access) with clinic-wide switches that turn features on or off for everyone. Owners and admins (`users.manage`) see and change it; others don't see the page.

Under **Features**:
- **Where they work** (off by default): the Where they work card on staff profiles, and every setting warning that goes with it (booking form, session form, calendar outline, standing and draft sessions, the therapist picker order). While it's off the card is hidden and nothing is checked. Settings already ticked on profiles are kept, and come back when it's switched on. See [where-they-work](../where-they-work/README.md).
- **Keep siblings together** (on by default): linked siblings should be picked up at the same time. While it's off, standing and draft sessions aren't flagged for it and Recommend schedule ignores it; the links are kept. Sick-day cover still says when a sibling comes that day. See [client-grouping](../client-grouping/README.md).

Also there: **Notice days**, **Proposal hold days** and how therapist assistants attend.

Under **Ask VitalHIS** (off by default): whether staff can use the AI chat. It can't be turned on until a provider is set up on the server. See [ai-chat](../ai-chat/README.md).

Under **Name rules**: how the app reads Clockify service and tag names (the therapist assistant's service, which services and tags mean a cancelled session, other fees, and the words and tags that say a session's setting). See [name-rules](../name-rules/README.md).

Under **Notifications**: which notifications owners and admins get, grouped by module (today **Therapists → A therapist's last day has passed**). See [staff-last-day](../staff-last-day/README.md).

States: loading skeleton, error with retry, no-access for roles without `users.manage`. A change shows a toast and refreshes what depends on it.

## Data model
`clinic_settings` (migration 0032): a single row (`id boolean PRIMARY KEY CHECK (id)`), one column per setting (the switches are `where_they_work`, `siblings_together` and `ai_chat`; `name_rules` is a jsonb object, migration 0061), plus `updated_at` and `updated_by`.

Shared: `clinicSettingsSchema`, `clinicSettingsUpdateSchema` (`packages/shared/src/clinic-settings.ts`).

## API
| Route | Permission | Does |
|---|---|---|
| `GET /api/settings` | signed in | `{ whereTheyWork, siblingsTogether, noticeDays, … }`. The app reads it to hide what's off. |
| `PUT /api/settings` | `users.manage` | Change one or more switches; unknown keys are `400`. Returns the settings. |

The server applies the switches itself, not just the UI: with Where they work off, every query that reads a therapist's settings for a check sees none (`workSettingsSql` in `apps/api/src/lib/clinic-settings.ts`).

## Access & audit
- Not PHI. Each change writes `settings.updated` with the switch names and new values (`{ changed: ['whereTheyWork'], whereTheyWork: false }`); for name rules only the name (`{ changed: ['nameRules'] }`). Saving the same values writes nothing.

## Notes
- Tests: `apps/api/test/clinic-settings.test.ts` (access, validation, checks off then on, saved settings kept, audit).
- Add a switch only when a feature needs one: a column in a new migration, a key in the schema, a row on the page.
