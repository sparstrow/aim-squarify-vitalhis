import type { HelpMap } from '@/components/help/types';

export const MY_NOTIFICATIONS_HELP = {
  mine: {
    title: 'For you',
    body: 'Changes to your own sessions, time off and weekly hours, newest first. Several changes made together come as one. Click a session to open that day on your calendar.',
    note: 'Changes you make yourself aren’t listed. Choose what you hear about in My notification settings.',
  },
  page: {
    title: 'My notification settings',
    body: 'What VitalHIS tells you about, and where. These are yours alone: nobody else’s notifications change.',
  },
  what: {
    title: 'What you hear about',
    body: 'In VitalHIS puts it in the bell and on the Notifications page. On my phone also sends an alert to each device where you turned alerts on. An alert never says who, when or where.',
    note: 'Only coming sessions count. A change made in Clockify arrives after the next sync.',
  },
  device: {
    title: 'Alerts on this device',
    body: 'Lets VitalHIS alert this phone or computer even when it’s closed. Turn it on once on each device you want alerts on.',
    note: 'Pressing Sign out turns it off on that device.',
  },
  quiet: {
    title: 'Quiet hours',
    body: 'Alerts about your sessions, time off and hours wait until quiet hours end. They show in VitalHIS right away.',
    note: 'Team chat alerts aren’t held back. Turn those off above, or mute a chat.',
  },
} as const satisfies HelpMap;
