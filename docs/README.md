# VitalHIS functional spec

One folder per feature. Each README covers: Overview, Data model, API, Access & audit, Notes.

| Feature | Status | Doc |
|---|---|---|
| Foundation: sign-in, sessions, roles, audit log | Built | [foundation](foundation/README.md) |
| Appointments: Clockify sync, table, edit, bulk edit, delete (one from the details pane, or in bulk), booking new sessions (one or a weekly series, saved to Clockify) | Built | [appointments](appointments/README.md) |
| Clients: client profile (`/clients/profile`, tabs Overview, Schedule, Agreed schedule, Services, Billing; no client id in the URL), synced from Clockify projects, services taken (multi-select), status (active / on hold / stopped service), bulk edit | Built | [clients](clients/README.md) |
| Services and price groups: Clockify tasks, template rates, internal hours, client price groups | Built | [services](services/README.md) |
| Disciplines: ABA, Speech, OT and others as categories for services; group, filter and bulk-set on the Services page | Built | [disciplines](disciplines/README.md) |
| Calendar: read-only Schedule (day / week / month / agenda), Staff view and Client view of Clockify sessions, coloured by discipline | Built | [calendar](calendar/README.md) |
| Staff: found from Clockify sessions (limited members included), renames followed by user id, active list import, bulk active/inactive, linking app accounts so Staff-role users see their own sessions, services offered (filled from the report with clients' services taken) | Built | [staff](staff/README.md) |
| Staff profile: `/staff/:id` with Overview, Schedule (their sessions by day / week / month / agenda), Availability (weekly hours per location, in dated schedules such as this term and next, with an "hours end" badge on the Staff page), Services, Time off and Access tabs; header with job title, years at the clinic and years of experience; last day, booking status (Open / No new clients / Not bookable) and a status note, with "Left" days on the calendars and booking warnings | Built | [staff-profile](staff-profile/README.md) |
| Time off (whole days or part of a day): therapists request their own, the scheduling team approves or declines (`/time-off`, sidebar count); unavailable hours and time off in red on the calendars; session form warns when the therapist isn't available | Built | [time-off](time-off/README.md) |
| Locations: `/locations` with Location → Unit → Room, capacity in sessions at once (assistants, supervisors and dyads count once), weekly hours and holidays, weekly usage per room and day, and linking to Clockify's Location and Room no. fields | Built | [locations](locations/README.md) |
| Notifications and service reviews: where each service came from, sync adds services from sessions, "needs review" when no session uses one, bell, notifications page with history | Built | [notifications](notifications/README.md) |
| Access: roles (Owner, Admin, Accountant, Scheduler, Therapist), invites by email from a staff profile that link the new account, role changes and turning accounts off, dollar values only with billing access, a **Roles & access** page where owners and admins tick what each role can do (with a live create/read/update/delete summary) | Built | [access](access/README.md) |
| App shell: collapsible sidebar | Built | [foundation](foundation/README.md#app-shell) |
| Table toolkit & keyboard controls: filter tree, grouping, display/freeze, saved views, command palette & shortcuts | Built | [table-toolkit](table-toolkit/README.md) |
| Scheduling assistant: Scheduling permissions (plan / publish, for Admin and Scheduler), clients' agreed schedules (weekly goals in hours or sessions, with session length) with ticks under each client in the Client view and a Goals filter, standing weekly sessions per client, checked against the therapist's hours, location, last day, booking status and clashes, each therapist's weekly hours goal (min–max) under their name in the Staff week view, weekly drafts in the Staff and Client week views (from standing sessions, last week or another draft; just this week or from now on), and checks on every draft session (hours, location, time off, double-booking, room space, booking status) with a to-check count and cover notes. Next: review and publish one week to Clockify ([plan](scheduling-assistant-plan.md)) | Building (steps 1–6 built) | [scheduling-assistant](scheduling-assistant/README.md) |

The spec for the old prototype is in [`prototype/docs`](../prototype/docs/README.md), for reference only.
