# Locations per service

## Overview
Some clients take services at different clinics, for example ABA at one and OT at the other. In the **Services** table (top of the profile's **Agreed schedule** tab, and the client details pane), the **Different locations per service** switch (off by default, under the table) adds a **Location** column. Switching it on opens a pop-up asking where they have each service: a location, or **No fixed location** for in-home and online; nothing is saved until each has an answer. Adding a service then asks for its location too. Switching it off saves at once and keeps the locations for next time.

- **Booking:** picking the service fills in its location, over where the therapist's hours put them. Choosing another one shows a warning; nothing is blocked.
- **Recurring sessions:** a new one fills in the location; one somewhere else is marked to check.
- **Therapist assistant:** the assistant's session is booked at the same location as the therapist's, so Therapy Assistance has no location of its own.
- **Rates** are not changed. They still come from Clockify.

Weekly drafts, schedule proposals and editing an existing session don't check the location yet. A location is per service, not per weekday.

## Data model (`apps/api/migrations/0051_client_service_locations.sql`)
- `clients.per_service_locations` (boolean, off by default).
- `client_services.location_id` (a location, or none). Kept while the switch is off.
- Shared contract: `packages/shared/src/service-locations.ts`; `agreedSchedule.serviceLocations`, the standing warning `other_location`, and `usualLocation` on a client's service options.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| PUT | `/api/clients/:id/service-locations` | `schedule.plan` | Switch on or off and set locations. Only services the client takes, never Therapy Assistance. Returns the agreed schedule. |
| GET | `/api/appointments/edit-options/services` | edit or create appointments | Adds `usualLocation` to a service when the client has one. |

## Access & audit
- `client.service_locations_updated` (ids and on/off only), in the same transaction as the change.
- `client.service_locations_viewed` when the service list carries a client's locations.

## Notes
- A removed location is ignored; pick another on the client.
