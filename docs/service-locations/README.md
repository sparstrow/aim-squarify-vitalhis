# Location of a service

## Overview
The client's **service** is the one place a session's location comes from. In the **Services and goals** table (the profile's **Goals and Services** tab, and the client details pane) every service has a **Location**: one of the clinic's, or **No fixed location** for in-home and online. Until one is picked it says *No location yet* and counts as missing information (**Service location**).

- **Every form fills it in** once the client and service are picked: new session, edit session, recurring session and draft session.
  1. The service's location. *No fixed location* leaves it blank on purpose.
  2. No answer yet: where the therapist's hours put them at that time, else their primary location.
  3. Neither: blank for a new session.
  - A location picked by hand stays, until the client or service is changed. An existing session keeps its own and is only filled in again when its client or service changes. The room is never filled in.
  - In New session, the only service a client takes is picked by itself.
- **The dropdown** lists the client's location first and the rest under **Other locations**. Picking another one shows a warning; nothing is blocked.
- **Sessions somewhere else are flagged** (`other_location`): recurring sessions, draft sessions and booked ones still to come.
- **Changing a service's location** first lists what is still planned somewhere else: recurring sessions, drafts that aren't published and booked sessions, with the ones inside the notice hours and those whose therapist works elsewhere then. The person picks **Move** or **Keep**; nothing moves by itself. Moving clears the rooms.
- **Suggestion:** when all recurring sessions of an unanswered service are at one location, its row offers **Use …**. Somebody confirms it; it's never saved by itself.
- **Therapist assistant:** the assistant's session is booked at the same location as the therapist's, so Therapy Assistance has no location of its own.
- **Rates** are not changed.

## Data model
- `client_services.location_id` (`0051`) and `client_services.no_fixed_location` (`0106`). Both empty = no answer. A removed location counts as no answer.
- `clients.per_service_locations` (`0051`) was the switch before this, when only some clients had locations per service. It is no longer read. Locations saved while it was off are used now.
- Shared contract: `packages/shared/src/service-locations.ts` (`locationToFill` is the order above); `agreedSchedule.serviceLocations` (`services`, `suggested`, `options`), `missing.locationServiceIds`, and `usualLocation` on a client's service options (null = no fixed location, left out = no answer). Forms use `useFillLocation` (`apps/web/src/lib/usual-location.ts`).

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| POST | `/api/clients/:id/service-locations/preview` `{ serviceId, locationId }` | `schedule.plan` | Counts of what is planned somewhere else. `bookedIds` only for someone who can edit sessions. Saves nothing. |
| PUT | `/api/clients/:id/service-locations` `{ locations: [{ serviceId, locationId }], move? }` | `schedule.plan` | `locationId` null = no fixed location. `move` also moves the recurring and unpublished draft sessions, found again in the same transaction. Only services the client takes, never Therapy Assistance. Returns the agreed schedule. |
| GET | `/api/appointments/edit-options/services` | edit or create appointments | Adds `usualLocation` to each service that has an answer. |

Booked sessions are moved with `POST /api/appointments/bulk-update`, from a list looked up again when saving.

## Access & audit
- `client.service_locations_updated` (service ids, and how many recurring and draft sessions moved), in the same transaction as the change.
- `client.service_locations_checked` (service id and counts) when the affected sessions are looked up.
- `client.service_locations_viewed` when the service list carries a client's locations.

## Notes
- A location is per service, not per weekday.
- [Schedule proposals](../schedule-proposals/README.md) read it each time: a session there has no location of its own to fill in.
- [Auto scheduling](../auto-scheduling/README.md) adds goal sessions at the service's location, and lists a session that is somewhere else without changing it.
