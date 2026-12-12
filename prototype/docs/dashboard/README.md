# Dashboard

Source: `ui_kits/vitalhis_app/pages/Dashboard.jsx` · Route: `dashboard`

## Overview

The landing screen after sign-in. Gives a same-day operational snapshot: how
busy today is, top-line practice stats, and a chronological list of today's
appointments.

## Screens & states

Single screen, no tabs or sub-views.

- **Header** — title "Dashboard", subtitle showing today's date, two actions:
  "Report" (secondary) and "New Appointment" (primary). Neither button is
  wired to a handler in the prototype — they render but do nothing yet.
- **Stat row** (4 `StatCard`s): Today's Appointments, Total Clients, Week
  Revenue, Staff on Duty. Each shows an icon, a value, a label, and an
  optional delta ("+3 from yesterday").
- **Today's Schedule card** — a bordered list of every appointment for
  `TODAY_IDX` (the demo's fixed "today"), sorted by start time. Each row:
  a colored left bar (by appointment type), start/end time, client name,
  service · staff, room, and a status badge.

## Data model

Reads directly from `data.jsx` globals — no local state, no store:

- `APPOINTMENTS[]` — `{ id, day (0–4, Mon–Fri), start, end, client, service, staff, room, type, status }`
- `APPT_C` — appointment-type → `{ bg, border, text }` color mapping, keyed by `type`.
- `TODAY_IDX` — hardcoded index (4 = Friday) standing in for "today" across the whole prototype.

The 4 stat values (`12`, `240`, `$4,280`) and their deltas are **hardcoded
strings**, not computed from `APPOINTMENTS`/`CLIENTS`. "Staff on Duty" is the
one exception — it's computed as a count of `STAFF_MEMBERS`/`stfStore` staff
whose `status !== 'off'` (previously a hardcoded `"5"` sourced from a stale
4-entry `window.STAFF` array).

## Interactions & business rules

- Filtering: `APPOINTMENTS.filter(a => a.day === TODAY_IDX)`, sorted by `start`.
- No create/edit/delete here — this is a read-only summary. Booking happens
  from Calendar (see `appointments/`).

## Persistence

None — purely derived from the shared demo data on every render.

## Backend / build notes

- Stat cards need real aggregation queries: count of today's appointments,
  total active clients, revenue for the current week (and the prior week, for
  the delta), and staff currently on duty (cross-reference staff schedules +
  time off for "today").
- "Today" needs to become the real current date/time once wired to a backend
  — right now the whole prototype pins "today" to a fixed demo date
  (29–30 May 2026 depending on the feature) via `TODAY_IDX` / `CAL_NOW` /
  `TODAY_ISO`, which are three separate constants in three different files
  (`data.jsx`, `CalendarKit.jsx`, `StaffKit.jsx`) — **these should be unified
  into a single source of truth for "now"** when this becomes a real app.
- "Report" and "New Appointment" buttons need real handlers (report export;
  opening the same `AppointmentDrawer` used elsewhere — see `appointments/`).
