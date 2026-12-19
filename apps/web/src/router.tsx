import { createRootRouteWithContext, createRoute, createRouter, Outlet, redirect } from '@tanstack/react-router';
import type { QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { Toaster } from '@/components/ui/sonner';
import { AppShell } from '@/components/app-shell';
import { NotFound } from '@/components/states';
import { sessionQuery } from '@/lib/session';
import { LoginPage } from '@/pages/login';
import { AcceptInvitePage } from '@/pages/accept-invite';
import { HomePage } from '@/pages/home';
import { AuditLogPage } from '@/pages/audit-log';
import { TimeOffPage, TIME_OFF_TABS } from '@/pages/time-off';
import { RolesPage } from '@/pages/roles';
import { UsersPage } from '@/pages/users';
import { SettingsPage } from '@/pages/settings';
import { KnowledgePage } from '@/pages/knowledge';
import { SlotFinderPage } from '@/pages/slot-finder';
import { CoverPage } from '@/pages/cover';
import { ScheduleProposalsPage } from '@/pages/schedule-proposals';
import { AppointmentsPage } from '@/pages/appointments';
import { StandingSessionsPage } from '@/pages/standing-sessions';
import { ClientsPage } from '@/pages/clients';
import { ServicesPage } from '@/pages/services';
import { StaffPage } from '@/pages/staff';
import { StaffProfilePage, STAFF_PROFILE_TABS } from '@/pages/staff-profile';
import { ClientProfilePage } from '@/pages/client-profile';
import { CLIENT_PROFILE_TABS } from '@/lib/client-profile';
import { NotificationsPage } from '@/pages/notifications';
import { NotesPage } from '@/pages/notes';
import { LocationsPage, LOCATION_TABS } from '@/pages/locations';
import { SchedulePage } from '@/pages/calendar';
import { StaffViewPage } from '@/pages/calendar-staff';
import { ClientViewPage } from '@/pages/calendar-clients';

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: () => (
    <>
      <Outlet />
      <Toaster position="bottom-right" />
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
    if (await context.queryClient.ensureQueryData(sessionQuery)) throw redirect({ to: '/' });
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
    if (!session) throw redirect({ to: '/login', search: { redirect: location.href } });
    return { session };
  },
  component: AppShell,
});

const homeRoute = createRoute({ getParentRoute: () => appRoute, path: '/', component: HomePage });
const auditLogRoute = createRoute({ getParentRoute: () => appRoute, path: '/audit-log', component: AuditLogPage });
const appointmentsRoute = createRoute({ getParentRoute: () => appRoute, path: '/appointments', component: AppointmentsPage });
const standingRoute = createRoute({ getParentRoute: () => appRoute, path: '/standing-sessions', component: StandingSessionsPage });
const clientsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/clients',
  // Only a price group id or 'none' / 'review': never anything identifying a client.
  validateSearch: z.object({
    priceGroup: z.union([z.string().uuid(), z.enum(['none', 'review'])]).optional().catch(undefined),
    services: z.enum(['review']).optional().catch(undefined),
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

const staffRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/staff',
  // Only 'review' (staff with services to review): never anything identifying a person.
  validateSearch: z.object({ services: z.enum(['review']).optional().catch(undefined) }),
  component: StaffPage,
});
// A staff id is workforce data, not PHI, so it may sit in the path. The tab is a search param.
const staffProfileRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/staff/$staffId',
  validateSearch: z.object({ tab: z.enum(STAFF_PROFILE_TABS).optional().catch(undefined) }),
  component: StaffProfilePage,
});
// Calendar screens: no search params; the date and the selected session live in page state.
const calendarRoute = createRoute({ getParentRoute: () => appRoute, path: '/calendar', component: SchedulePage });
const calendarStaffRoute = createRoute({ getParentRoute: () => appRoute, path: '/calendar/staff', component: StaffViewPage });
const calendarClientsRoute = createRoute({ getParentRoute: () => appRoute, path: '/calendar/clients', component: ClientViewPage });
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
const usersRoute = createRoute({ getParentRoute: () => appRoute, path: '/users', component: UsersPage });
const rolesRoute = createRoute({ getParentRoute: () => appRoute, path: '/roles', component: RolesPage });
const settingsRoute = createRoute({ getParentRoute: () => appRoute, path: '/settings', component: SettingsPage });
const knowledgeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/knowledge',
  // A guide id (e.g. "booking"): never a name.
  validateSearch: z.object({ guide: z.string().regex(/^[a-z0-9-]{1,40}$/).optional().catch(undefined) }),
  component: KnowledgePage,
});
const slotFinderRoute = createRoute({ getParentRoute: () => appRoute, path: '/slot-finder', component: SlotFinderPage });
// The therapist and day are picked on the page and travel in the POST body, never the URL.
const coverRoute = createRoute({ getParentRoute: () => appRoute, path: '/cover', component: CoverPage });
const proposalsRoute = createRoute({ getParentRoute: () => appRoute, path: '/schedule-proposals', component: ScheduleProposalsPage });
const timeOffRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/time-off',
  validateSearch: z.object({ tab: z.enum(TIME_OFF_TABS).optional().catch(undefined) }),
  component: TimeOffPage,
});
const notificationsRoute = createRoute({ getParentRoute: () => appRoute, path: '/notifications', component: NotificationsPage });
// Notes page: no search params; filters stay in state and travel in the POST body.
const notesRoute = createRoute({ getParentRoute: () => appRoute, path: '/notes', component: NotesPage });

const routeTree = rootRoute.addChildren([loginRoute, acceptInviteRoute, appRoute.addChildren([homeRoute, calendarRoute, calendarStaffRoute, calendarClientsRoute, appointmentsRoute, standingRoute, clientsRoute, clientProfileRoute, servicesRoute, staffRoute, staffProfileRoute, locationsRoute, notesRoute, notificationsRoute, usersRoute, rolesRoute, settingsRoute, knowledgeRoute, slotFinderRoute, coverRoute, proposalsRoute, timeOffRoute, auditLogRoute])]);

export function makeRouter(queryClient: QueryClient) {
  return createRouter({ routeTree, context: { queryClient }, defaultPreload: 'intent' });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof makeRouter>;
  }
}
