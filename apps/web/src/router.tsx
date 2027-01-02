import { createRootRouteWithContext, createRoute, createRouter, Outlet, redirect } from '@tanstack/react-router';
import type { QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { CANCELLATION_KINDS, startPage, type SessionResponse } from '@vitalhis/shared';
import { Toaster } from '@/components/ui/sonner';
import { AppShell } from '@/components/app-shell';
import { ErrorPage } from '@/components/error-page';
import { NotFound } from '@/components/states';
import { forgetEverything, ownSessionsOnly, sessionQuery } from '@/lib/session';
import { LoginPage } from '@/pages/login';
import { AcceptInvitePage } from '@/pages/accept-invite';
import { AuditLogPage } from '@/pages/audit-log';
import { TimeOffPage, TIME_OFF_TABS } from '@/pages/time-off';
import { RolesPage } from '@/pages/roles';
import { UsersPage } from '@/pages/users';
import { AskSettingsPage, CancellationsSettingsPage, InvoicesSettingsPage, HolidaysSettingsPage, NameRulesSettingsPage, NotificationSettingsPage, SchedulingSettingsPage, SignInSettingsPage } from '@/pages/settings';
import { ScheduledJobsPage } from '@/pages/scheduled-jobs';
import { SettingsIndex, SettingsLayout } from '@/components/settings/settings-layout';
import { MyNotificationSettingsPage } from '@/pages/my-notification-settings';
import { KnowledgePage } from '@/pages/knowledge';
import { ProceduresPage } from '@/pages/procedures';
import { SlotFinderPage } from '@/pages/slot-finder';
import { CoverPage } from '@/pages/cover';
import { ScheduleProposalsPage } from '@/pages/schedule-proposals';
import { CancellationResultDialog } from '@/components/free-cancellation';
import { AppointmentsPage } from '@/pages/appointments';
import { StandingSessionsPage } from '@/pages/standing-sessions';
import { ProgramsPage } from '@/pages/programs';
import { ProgramDetailPage } from '@/pages/program-detail';
import { ClientsPage } from '@/pages/clients';
import { InvoicesPage } from '@/pages/invoices';
import { AmountsCheckPage } from '@/pages/amounts-check';
import { CancellationsPage } from '@/pages/cancellations';
import { ServicesPage } from '@/pages/services';
import { StaffPage } from '@/pages/staff';
import { StaffProfilePage } from '@/pages/staff-profile';
import { ClientProfilePage } from '@/pages/client-profile';
import { CLIENT_PROFILE_TABS } from '@/lib/client-profile';
import { STAFF_PROFILE_TABS } from '@/lib/staff-profile';
import { NOTIFICATION_TABS, NotificationsPage } from '@/pages/notifications';
import { NotesPage } from '@/pages/notes';
import { ChatPage } from '@/pages/chat';
import { LocationsPage, LOCATION_TABS } from '@/pages/locations';
import { SchedulePage } from '@/pages/calendar';
import { StaffViewPage } from '@/pages/calendar-staff';
import { ClientViewPage } from '@/pages/calendar-clients';

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: () => (
    <>
      <Outlet />
      {/* Top right, below the 56px header so the bell and menus stay clickable; full width on phones. */}
      <Toaster position="top-right" offset={{ top: 64, right: 16 }} mobileOffset={{ top: 64, left: 12, right: 12 }} />
      <CancellationResultDialog />
    </>
  ),
  notFoundComponent: NotFound,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: z.object({
    redirect: z.string().optional(),
    reason: z.enum(['idle', 'expired', 'signed-out']).optional(),
  }),
  beforeLoad: async ({ context }) => {
    // Already signed in: the page itself goes back to where this tab was.
    // Can't tell (server not answering): show the page anyway, signing in says what's wrong.
    const session = await context.queryClient.ensureQueryData(sessionQuery).catch(() => null);
    if (!session) forgetEverything(context.queryClient);
  },
  component: LoginPage,
});

/** Public: the link in an invite email. Works whether or not someone is signed in on this browser. */
const acceptInviteRoute = createRoute({ getParentRoute: () => rootRoute, path: '/accept-invite', component: AcceptInvitePage });

/** Everything under this route requires a signed-in user. */
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: async ({ context, location }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (!session) throw redirect({ to: '/login', search: { redirect: location.href }, state: { returnTo: { href: location.href, state: location.state } } });
    return { session };
  },
  component: AppShell,
});

// No page of its own: the app's address opens the calendar, or the first page the person has.
const startRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  beforeLoad: ({ context }) => {
    throw redirect({ to: startPage(context.session.user.permissions), replace: true });
  },
});
const appointmentsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/appointments',
  // ?warnings=1 opens the list on the next 12 weeks' sessions that have warnings.
  validateSearch: z.object({ warnings: z.coerce.number().pipe(z.literal(1)).optional().catch(undefined) }),
  component: AppointmentsPage,
});
const standingRoute = createRoute({ getParentRoute: () => appRoute, path: '/standing-sessions', component: StandingSessionsPage });
const programsRoute = createRoute({ getParentRoute: () => appRoute, path: '/programs', component: ProgramsPage });
// A program id isn't PHI; client ids never go in URLs.
const programDetailRoute = createRoute({ getParentRoute: () => appRoute, path: '/programs/$programId', component: ProgramDetailPage });
const clientsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/clients',
  // Only a price group id or 'none' / 'review' / 'not_set': never anything identifying a client.
  validateSearch: z.object({
    priceGroup: z.union([z.string().uuid(), z.enum(['none', 'review'])]).optional().catch(undefined),
    services: z.enum(['review']).optional().catch(undefined),
    gender: z.enum(['not_set']).optional().catch(undefined),
  }),
  component: ClientsPage,
});
// The client id rides in history state (lib/client-profile.ts), never the URL; only the tab is a search param.
const clientProfileRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/clients/profile',
  // `open` is a one-time handoff token from another tab (lib/client-profile.ts), never a client id.
  validateSearch: z.object({ tab: z.enum(CLIENT_PROFILE_TABS).optional().catch(undefined), open: z.uuid().optional().catch(undefined) }),
  component: ClientProfilePage,
});
// A service id is catalog data, not PHI, so it may sit in the URL to open its details pane.
const servicesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/services',
  validateSearch: z.object({ service: z.uuid().optional().catch(undefined) }),
  component: ServicesPage,
});

// The week is a date, so it may sit in the URL.
const amountsCheckRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/amounts-check',
  validateSearch: z.object({ week: z.iso.date().optional().catch(undefined) }),
  component: AmountsCheckPage,
});

// A month and a kind of cancellation: nothing about a person, so they may sit in the URL.
const cancellationsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/cancellations',
  validateSearch: z.object({ month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/).optional().catch(undefined), kind: z.enum(['all', ...CANCELLATION_KINDS]).optional().catch(undefined) }),
  component: CancellationsPage,
});

const invoicesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/invoices',
  // Always a Monday; anything else shows last week.
  validateSearch: z.object({ week: z.iso.date().refine((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 1).optional().catch(undefined), view: z.enum(['week', 'unpaid']).optional().catch(undefined) }),
  component: InvoicesPage,
});

const staffRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/staff',
  // Only 'review' (staff with services to review): never anything identifying a person.
  validateSearch: z.object({ services: z.enum(['review']).optional().catch(undefined), gender: z.enum(['not_set']).optional().catch(undefined) }),
  component: StaffPage,
});
// A staff id is workforce data, not PHI, so it may sit in the path. The tab is a search param.
const staffProfileRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/staff/$staffId',
  validateSearch: z.object({ tab: z.enum(STAFF_PROFILE_TABS).optional().catch(undefined), open: z.uuid().optional().catch(undefined) }),
  component: StaffProfilePage,
});
// Calendar screens: no search params; the date and the selected session live in page state.
// Staff view and Client view compare people: someone who sees only their own sessions has just the calendar.
const wholeClinicOnly = ({ context }: { context: { session: SessionResponse } }) => {
  if (ownSessionsOnly(context.session.user.permissions)) throw redirect({ to: '/calendar', replace: true });
};
const calendarRoute = createRoute({ getParentRoute: () => appRoute, path: '/calendar', component: SchedulePage });
const calendarStaffRoute = createRoute({ getParentRoute: () => appRoute, path: '/calendar/staff', beforeLoad: wholeClinicOnly, component: StaffViewPage });
const calendarClientsRoute = createRoute({ getParentRoute: () => appRoute, path: '/calendar/clients', beforeLoad: wholeClinicOnly, component: ClientViewPage });
// Location and unit ids are settings, not PHI, so they may sit in the URL.
const locationsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/locations',
  validateSearch: z.object({
    location: z.uuid().optional().catch(undefined),
    unit: z.uuid().optional().catch(undefined),
    tab: z.enum(LOCATION_TABS).optional().catch(undefined),
  }),
  component: LocationsPage,
});
// Settings: a second menu (areas → groups → pages, components/settings/nav.ts) around its pages.
const settingsRoute = createRoute({ getParentRoute: () => appRoute, path: '/settings', component: SettingsLayout });
const settingsIndexRoute = createRoute({ getParentRoute: () => settingsRoute, path: '/', component: SettingsIndex });
const usersRoute = createRoute({ getParentRoute: () => settingsRoute, path: '/users', component: UsersPage });
const rolesRoute = createRoute({ getParentRoute: () => settingsRoute, path: '/roles', component: RolesPage });
const auditLogRoute = createRoute({ getParentRoute: () => settingsRoute, path: '/audit-log', component: AuditLogPage });
const signInSettingsRoute = createRoute({ getParentRoute: () => settingsRoute, path: '/sign-in', component: SignInSettingsPage });
const schedulingSettingsRoute = createRoute({ getParentRoute: () => settingsRoute, path: '/scheduling', component: SchedulingSettingsPage });
const holidaysSettingsRoute = createRoute({ getParentRoute: () => settingsRoute, path: '/holidays', component: HolidaysSettingsPage });
const cancellationsSettingsRoute = createRoute({ getParentRoute: () => settingsRoute, path: '/cancellations', component: CancellationsSettingsPage });
const invoicesSettingsRoute = createRoute({ getParentRoute: () => settingsRoute, path: '/invoices', component: InvoicesSettingsPage });
const notificationSettingsRoute = createRoute({ getParentRoute: () => settingsRoute, path: '/notifications', component: NotificationSettingsPage });
const nameRulesRoute = createRoute({ getParentRoute: () => settingsRoute, path: '/name-rules', component: NameRulesSettingsPage });
const scheduledJobsRoute = createRoute({ getParentRoute: () => settingsRoute, path: '/scheduled-jobs', component: ScheduledJobsPage });
const askSettingsRoute = createRoute({ getParentRoute: () => settingsRoute, path: '/ask-vitalhis', component: AskSettingsPage });
// The pages' old addresses (bookmarks, links in older notes) open them in Settings.
const movedRoute = (from: '/users' | '/roles' | '/audit-log', to: '/settings/users' | '/settings/roles' | '/settings/audit-log') =>
  createRoute({
    getParentRoute: () => appRoute,
    path: from,
    beforeLoad: () => {
      throw redirect({ to, replace: true });
    },
  });
const oldUsersRoute = movedRoute('/users', '/settings/users');
const oldRolesRoute = movedRoute('/roles', '/settings/roles');
const oldAuditLogRoute = movedRoute('/audit-log', '/settings/audit-log');
const knowledgeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/knowledge',
  // A guide id (e.g. "booking"): never a name.
  validateSearch: z.object({ guide: z.string().regex(/^[a-z0-9-]{1,40}$/).optional().catch(undefined) }),
  component: KnowledgePage,
});
const proceduresRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/procedures',
  // A situation's id (e.g. "time-off"): never a name.
  validateSearch: z.object({ situation: z.string().regex(/^[a-z0-9-]{1,40}$/).optional().catch(undefined) }),
  component: ProceduresPage,
});
const slotFinderRoute = createRoute({ getParentRoute: () => appRoute, path: '/slot-finder', component: SlotFinderPage });
// The therapist and day are picked on the page and travel in the POST body, never the URL.
const coverRoute = createRoute({ getParentRoute: () => appRoute, path: '/cover', component: CoverPage, validateSearch: z.object({ staff: z.uuid().optional().catch(undefined), date: z.iso.date().optional().catch(undefined) }) });
const proposalsRoute = createRoute({ getParentRoute: () => appRoute, path: '/schedule-proposals', component: ScheduleProposalsPage });
const timeOffRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/time-off',
  validateSearch: z.object({ tab: z.enum(TIME_OFF_TABS).optional().catch(undefined) }),
  component: TimeOffPage,
});
const notificationsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/notifications',
  validateSearch: z.object({ tab: z.enum(NOTIFICATION_TABS).optional().catch(undefined) }),
  component: NotificationsPage,
});
const myNotificationSettingsRoute = createRoute({ getParentRoute: () => appRoute, path: '/notifications/settings', component: MyNotificationSettingsPage });
/** `chat` and `at` are ids of a chat and a message: nothing about who or what. */
const chatRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/chat',
  component: ChatPage,
  validateSearch: z.object({ chat: z.uuid().optional().catch(undefined), at: z.number().int().positive().optional().catch(undefined), /** VitalHIS AI instead of a chat. */ ai: z.literal(true).optional().catch(undefined) }),
});
// Notes page: no search params; filters stay in state and travel in the POST body.
const notesRoute = createRoute({ getParentRoute: () => appRoute, path: '/notes', component: NotesPage });

const routeTree = rootRoute.addChildren([loginRoute, acceptInviteRoute, appRoute.addChildren([startRoute, calendarRoute, calendarStaffRoute, calendarClientsRoute, appointmentsRoute, standingRoute, programsRoute, programDetailRoute, clientsRoute, clientProfileRoute, servicesRoute, invoicesRoute, amountsCheckRoute, cancellationsRoute, staffRoute, staffProfileRoute, locationsRoute, notesRoute, chatRoute, notificationsRoute, myNotificationSettingsRoute, settingsRoute.addChildren([settingsIndexRoute, usersRoute, rolesRoute, auditLogRoute, signInSettingsRoute, schedulingSettingsRoute, holidaysSettingsRoute, cancellationsSettingsRoute, invoicesSettingsRoute, notificationSettingsRoute, nameRulesRoute, askSettingsRoute, scheduledJobsRoute]), oldUsersRoute, oldRolesRoute, oldAuditLogRoute, knowledgeRoute, proceduresRoute, slotFinderRoute, coverRoute, proposalsRoute, timeOffRoute])]);

export function makeRouter(queryClient: QueryClient) {
  return createRouter({ routeTree, context: { queryClient }, defaultPreload: 'intent', defaultErrorComponent: ErrorPage });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof makeRouter>;
  }
}
