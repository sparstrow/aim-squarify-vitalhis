import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the Services page, its bulk edit and the disciplines dialog. */
export const SERVICES_HELP = {
  services: {
    title: 'Services',
    body: 'Every kind of session the clinic logs. They’re the task names on Clockify projects, so a new one appears after the next sync. Here you set each service’s discipline and whether it’s a client service or internal.',
    note: 'Rates are read-only here; change them in Clockify.',
  },
  priceGroups: {
    title: 'Price groups',
    body: 'Sets of hourly rates, one per Clockify “Project Template” project, plus Custom rates for clients whose rates were changed by hand. Each card shows how many clients are on the group; click it to see them.',
    note: 'Only people with billing access see this section.',
  },
  rates: {
    title: 'Rates (per hour)',
    body: 'What an hour of this service costs in each price group, from the “Project Template” projects in Clockify. Change it there and it updates here on the next sync. When a price changes, VitalHIS remembers the day and the old price, so earlier sessions keep theirs in the Amounts check.',
    note: 'The day is when the sync first saw the new price.',
  },
  assignSuggested: {
    title: 'Assign from Clockify rates',
    body: 'Some clients have no price group yet. Their Clockify rates are compared with each template, and “Assign price groups” puts each of them on the group that matches.',
    note: 'Clients already on a group aren’t changed. Needs billing edit access.',
  },
  mismatched: {
    title: 'Rates don’t match their group',
    body: 'These clients are on one price group, but their rates in Clockify match a different one. Review them on the Clients page and move them or leave them as they are.',
  },
  discipline: {
    title: 'Discipline',
    body: 'The therapy area a service belongs to, such as ABA, Speech or OT. Used to group and filter services and to colour the calendar.',
    note: 'Kept in VitalHIS only; Clockify isn’t changed.',
  },
  type: {
    title: 'Type',
    body: 'Client services are charged to clients. Internal services are staff time that isn’t charged to clients, such as admin or IT hours; they can’t be picked as a client’s services.',
    options: [
      { value: 'client', label: 'Client service', desc: 'Can be taken by a client and booked in sessions.' },
      { value: 'internal', label: 'Internal', desc: 'Staff time, not charged to clients; not offered on client profiles.' },
    ],
  },
  dyadAllowed: {
    title: 'Can be a dyad',
    body: 'When on, two clients with one therapist at the same time in this service count as a dyad, not a double-booking. On by default for ABA Direct - Clinic and ABA Direct - In home (for siblings at home).',
    note: 'Speech, OT, ABA Supervision and group programs stay one-on-one.',
  },
  bulkEdit: {
    title: 'Edit several services',
    body: 'Set the discipline, the type, or both for all the selected services at once. A field left on “Leave as is” isn’t changed.',
  },
  disciplines: {
    title: 'Disciplines',
    body: 'The list of categories for services. Add one, rename it in place, or delete it; a deleted discipline’s services go back to “No discipline”.',
    note: 'Kept in VitalHIS only. Needs the “Edit services” permission.',
  },
  export: {
    title: 'Export services',
    body: 'Downloads the services list as an Excel (.xlsx) file with the columns currently shown on screen, in the same order. Export the selected rows or every service matching your current filters.',
    note: 'Every download is recorded in the audit log against your account. Needs the “Export to Excel” permission.',
  },
} satisfies HelpMap;
