# Settings

## Overview
A **Settings** page (sidebar, below Roles & access) with clinic-wide switches that turn features on or off for everyone. Owners and admins (`users.manage`) see and change it; others don't see the page.

Today it has one switch, under **Features**:
- **Where they work** (off by default): the Where they work card on staff profiles, and every setting warning that goes with it (booking form, session form, calendar outline, standing and draft sessions, the therapist picker order). While it's off the card is hidden and nothing is checked. Settings already ticked on profiles are kept, and come back when it's switched on. See [where-they-work](../where-they-work/README.md).

Under **Notifications**: which notifications owners and admins get, grouped by module (today **Therapists → A therapist's last day has passed**). See [staff-last-day](../staff-last-day/README.md).

States: loading skeleton, error with retry, no-access for roles without `users.manage`. A change shows a toast and refreshes what depends on it.

## Data model
`clinic_settings` (migration 0032): a single row (`id boolean PRIMARY KEY CHECK (id)`), one boolean column per switch (`where_they_work`), plus `updated_at` and `updated_by`.

Shared: `clinicSettingsSchema`, `clinicSettingsUpdateSchema` (`packages/shared/src/clinic-settings.ts`).

## API
| Route | Permission | Does |
|---|---|---|
| `GET /api/settings` | signed in | `{ whereTheyWork }`. The app reads it to hide what's off. |
| `PUT /api/settings` | `users.manage` | Change one or more switches; unknown keys are `400`. Returns the settings. |

The server applies the switches itself, not just the UI: with Where they work off, every query that reads a therapist's settings for a check sees none (`workSettingsSql` in `apps/api/src/lib/clinic-settings.ts`).

## Access & audit
- Not PHI. Each change writes `settings.updated` with the switch names and new values (`{ changed: ['whereTheyWork'], whereTheyWork: false }`). Saving the same values writes nothing.

## Notes
- Tests: `apps/api/test/clinic-settings.test.ts` (access, validation, checks off then on, saved settings kept, audit).
- Add a switch only when a feature needs one: a column in a new migration, a key in the schema, a row on the page.
