import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the Slot Finder. */
export const SLOT_FINDER_HELP = {
  page: {
    title: 'Slot Finder',
    body: 'Pick a time and a service, and see which therapists can take it, with the reason when someone can’t.',
    note: 'For schedulers (Plan schedules). It only looks: nothing is booked until you press Book or Add to draft.',
  },
  slot: {
    title: 'The slot',
    body: 'The day, time and service you want to fill. Every active therapist is checked against it with the same rules as booking.',
  },
  repeat: {
    title: 'Repeat',
    body: 'Just this day, or the same weekday and time every week. Weekly slots show how many of the weeks each therapist can take.',
  },
  service: {
    title: 'Service',
    body: 'Therapists must offer this service (on their profile). Its name also gives the setting, such as In-home or Clinic.',
  },
  location: {
    title: 'Location',
    body: 'Where the session would be. Therapists whose hours that day are at another location show as Almost fits. Pick Any to skip this check.',
  },
  client: {
    title: 'Client',
    body: 'Optional. Adds the client’s checks: therapists to avoid, therapists not taking new clients, and the client’s own time off and sessions. Therapists who already see the client come first.',
    note: 'Searching for a client is recorded in the audit log.',
  },
  fits: {
    title: 'Fits',
    body: 'Free at this time on every day asked, with nothing in the way. Best first: the client’s preferred therapists, those who already see this client, those who want more hours, then the least booked.',
  },
  almost: {
    title: 'Almost fits',
    body: 'One thing is in the way, said in words (for example outside their hours, or away one week). Worth a look if no one fits.',
    note: '“Could be a dyad with …” means they’re booked with one client then in the same service that allows dyads (such as ABA Direct), and both that client and yours are set to Yes for dyads. Whether to do it is your call.',
  },
  cant: {
    title: 'Can’t',
    body: 'Doesn’t offer the service, isn’t bookable, must not be booked with this client, or has more than one thing in the way.',
  },
  hours: {
    title: 'Hours this week',
    body: 'Hours already in Clockify the week of the (first) day, without cancelled sessions, with their weekly minimum and maximum when set. Wants more hours means they’re under their minimum.',
  },
  clientNotes: {
    title: 'About the client',
    body: 'Things about the client at this time, whoever takes the slot: time off, outside when they can come, a session already booked then, a service they don’t take, or a time that doesn’t suit siblings’ pick-up or their therapy days.',
  },
  noRoom: {
    title: 'No room free then',
    body: 'Every room at this location that suits the service is full at that time, whoever takes the slot. Cancelled sessions don’t use a room.',
    note: 'Which rooms suit a service comes from the disciplines set on each room, on the Locations page.',
  },
} satisfies HelpMap;
