import type { HelpMap } from '@/components/help/types';

/** ⓘ help for Locations, Roles & access, the Audit log and Notifications. */
export const ADMIN_HELP = {
  locations: {
    title: 'Locations',
    body: 'The clinic’s locations, their units and rooms, with each room’s capacity and the disciplines it suits. Used to pick a room when booking and to see how full rooms get.',
    note: 'Locations and rooms are matched to sessions by Clockify’s Location and Room no. fields.',
  },
  // ─── Locations ───
  locationsStructure: {
    title: 'Structure',
    body: 'The clinic’s places, from big to small: a location (a clinic site), then optionally units (a building or suite inside it), then rooms. Pick one to see it.',
  },
  clockifyLocation: {
    title: 'Clockify value (location)',
    body: 'The exact text staff pick or type in Clockify’s Location field for this place. It is how sessions are matched to this location. Case and extra spaces are ignored.',
    note: 'Changing it here doesn’t change sessions already in Clockify: they keep the old value until edited there.',
  },
  clockifyRoom: {
    title: 'Clockify value (room)',
    body: 'The text staff type in Clockify’s Room no. field for this room. It is how sessions are matched to the room, and it must be unique within the location.',
    note: 'Until staff fill in Room no. on sessions, room usage shows 0.',
  },
  capacity: {
    title: 'Capacity (sessions at once)',
    body: 'How many sessions can run in the room at the same time. A child with their therapist is one session. An assistant or supervisor joining, or a dyad (one therapist with two children), is still one.',
  },
  roomDisciplines: {
    title: 'Disciplines a room is for',
    body: 'Which kinds of therapy the room suits. When booking a session, a room is only offered if it is for the service’s discipline, or if it has none ticked.',
    note: 'None ticked means any discipline.',
  },
  roomUnit: {
    title: 'Unit',
    body: 'The building or suite the room is in, for locations that have more than one. A room can also sit directly under the location with no unit.',
  },
  busiest: {
    title: 'Busiest',
    body: 'The most sessions running at the same moment in the chosen week, shown against capacity. Red means more sessions than the room or location can hold, at least for a while.',
  },
  sessionsThisWeek: {
    title: 'Sessions this week',
    body: 'How many sessions from Clockify fall in the week shown. Deleted sessions and internal (non-client) tasks are not counted.',
  },
  inClockify: {
    title: 'In Clockify',
    body: 'Every value staff have used in the Location and Room no. fields over the last year, how many sessions used it, and which place here it links to. “Not linked” means no place here matches it, so those sessions don’t count toward a room: add the room, or fix the value on those sessions in Clockify.',
  },
  clockifyLocationField: {
    title: 'Location field',
    body: 'The values used in Clockify’s Location field. Each should link to one of your locations.',
  },
  clockifyRoomField: {
    title: 'Room no. field',
    body: 'The values used in Clockify’s Room no. field, with the location each was used at. Add an unlinked one as a room, or fix the value on those sessions in Clockify.',
  },
  weeklyHours: {
    title: 'Weekly hours',
    body: 'The days and times this location is open. They apply to every unit and room here. Hours are changed as a draft and saved together.',
  },
  placePickerLocation: {
    title: 'Location',
    body: 'Where the session happens. Choosing a location clears the room, because rooms belong to a location.',
    note: 'Saved to Clockify’s Location field.',
  },
  placePickerRoom: {
    title: 'Room',
    body: 'Rooms at the chosen location that suit the service’s discipline, with how much space each has at the session’s time. A full room is shown but can’t be picked. “Joins a session here” means the child or therapist is already in that room then, so no extra space is needed.',
    note: 'Saved to Clockify’s Room no. field.',
  },
  roomsExport: {
    title: 'Export rooms',
    body: 'Downloads the rooms shown in this table as an Excel (.xlsx) file, including their capacity and session usage for the selected week.',
    note: 'Every download is recorded in the audit log against your account. Needs the “Export to Excel” permission.',
  },

  // ─── Roles & access ───
  roles: {
    title: 'Roles & access',
    body: 'Each person who signs in has one role. This page sets what each role can do. Give someone a role on the Users page or their staff profile.',
    note: 'Changes apply to everyone from their next click. Only people who can manage accounts and access see this page.',
  },
  permissionColumn: {
    title: 'Permissions',
    body: 'One row per thing a person can do, grouped by area. Tick a box to give the role that permission, then Save changes. Some permissions include others: ticking Edit clients also ticks See clients.',
    note: 'The Owner role always has everything, so someone can always fix the rest. You can’t take Manage accounts and access away from your own role. Admin (no billing) can never be given the Billing permissions, and you can’t change a Billing permission you don’t have yourself.',
  },
  crudSummary: {
    title: 'Create, read, update, delete',
    body: 'The same ticks, summed up per area: what each role can add, see, change and remove. It updates as you tick, before you save. Clients come from Clockify, so nobody creates them here.',
  },
  ownOnly: {
    title: 'Own only',
    body: 'The role only gets this for its own records, such as a therapist seeing their own sessions.',
  },
  rolesExport: {
    title: 'Export roles & access',
    body: 'Downloads the saved permissions matrix as an Excel (.xlsx) file, showing what each role can do.',
    note: 'Exports the saved permissions only — unsaved ticks are not included. Every download is recorded in the audit log against your account. Needs the “Export to Excel” permission.',
  },

  // ─── Audit log ───
  auditLog: {
    title: 'Audit log',
    body: 'A record of every sign-in and every time protected records are viewed or changed: who, what, when and from where. Events hold ids and counts only, never names or notes; Field changes also shows the values.',
    note: 'Entries can’t be edited or deleted. Only people with audit access see this page.',
  },
  auditView: {
    title: 'Events or field changes',
    body: 'Events: who did what, and when. Field changes: one row for each field that was added, changed or removed, with the value before and after.',
  },
  changeKey: {
    title: 'Record key',
    body: 'The record’s own id. Search for it, or click it in the table, to see every change to that record together. A client’s or therapist’s id (the last part of their profile’s address) also brings up what belongs to them.',
  },
  changeValues: {
    title: 'Old and new value',
    body: 'What the field held before and after. Notes, descriptions and passwords are never kept: they read “(not kept)”.',
    note: 'Changes made before this was recorded have no values.',
  },
  auditKind: {
    title: 'Kind of event',
    body: 'Changes: something was added, edited, sent or removed. Views: something was only looked at, searched or downloaded. Sign-ins & access: signing in and out, accounts, invites, roles and refused attempts.',
    note: 'Works together with the filters beside it, and Export follows both.',
  },
  auditResult: {
    title: 'Result',
    body: 'Whether the action went through. Success: it worked. Failed: it was tried and didn’t work. Denied: the person didn’t have permission.',
  },
  auditRecord: {
    title: 'Record',
    body: 'The kind of record involved and its internal id. It is an id, not a name, so the log itself holds no client details.',
  },
  auditExport: {
    title: 'Export audit log',
    body: 'Downloads the audit log as an Excel (.xlsx) file. Export the events currently loaded on screen, or every event matching your filters, up to 10,000, in the order shown.',
    note: 'Every download is recorded in the audit log against your account. Needs the “Export to Excel” permission.',
  },

  // ─── Notifications ───
  notifications: {
    title: 'Notifications',
    body: 'Things to check. Booked for a service: a session was booked with a therapist for a service that isn’t on their list. Service reviews: Clockify sessions add services to a client’s profile, and when none uses a service any more it appears here to be removed or kept. Last days: the day after a client’s or therapist’s last day, the app sets the client to Stopped service or the therapist to inactive, and tells you here.',
    note: 'You only see ones about clients if you can see clients, and staff if you can see staff.',
  },
  notificationsHistory: {
    title: 'Open and History',
    body: 'Open shows services still waiting for review. History keeps closed ones: removed, kept, no longer needed, or closed by you.',
    note: 'The X closes a notification only for you; it stays open for others and the service keeps its warning. Remove or Keep closes it for everyone.',
  },
  notOfferedActions: {
    title: 'Add or ignore',
    body: 'Add puts the service on the therapist’s list with no first or last day; you can set dates on their Services tab. Ignore leaves the list as it is, for coverage or another one-off. If someone books them for it again later, you’re told again.',
    note: 'Needs permission to edit staff. Sessions aren’t changed either way.',
  },
  serviceReviewActions: {
    title: 'Remove or keep',
    body: 'Remove service takes it off the profile, for when the session was logged under the wrong service. Keep service means the client or therapist really does take or offer it, and the warning goes away.',
    note: 'Needs permission to edit clients or staff.',
  },
} satisfies HelpMap;
