# VitalHIS: instructions for coding agents

The full project rules are in [CLAUDE.md](CLAUDE.md). Read it first; everything there applies to every agent, not only Claude. The one rule agents most often miss:

## Appointments: validate, warn, explain (always)
Any feature that changes data that can affect appointments (sessions, drafts, standing sessions, services a client takes, holds or end dates, staff hours or time off, client availability or time off, rooms and locations, clinic settings such as holidays or cancellation rules) must do all three:
- **Validate on the server** against the appointments it touches (booked sessions in Clockify, draft sessions, standing sessions), in the same request as the change. A UI-only check doesn't count. Warn, never silently drop or move sessions; refuse only what the product already refuses.
- **Show the result as warnings** on the appointments: add or reuse a warning kind in the shared warning schema (`packages/shared/src/schedule.ts`) and produce it where the others are (`checkDrafts` for appointments, drafts and programs, `agreed-schedule.ts` for standing sessions, the booking checks in `routes/staff-profile.ts`), so the appointments table and the session warnings list flag a later problem, not only the moment of the change. Add a test for each place.
- **Pop up the affected appointments while the change is being made**: before saving, list what is affected (counts, the late or risky ones called out, what will happen to each) and ask what to do (cancel, delete, keep). Check again when saving, because time passes. Reference: the pause/end pop-up in `apps/web/src/components/service-hold.tsx` and `apps/api/src/lib/service-hold.ts`.
