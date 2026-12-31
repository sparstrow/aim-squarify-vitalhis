import { z } from 'zod';
import { BULK_EDIT_MAX } from './limits.ts';
import { DYAD_SETTINGS } from './dyad.ts';
import { GENDERS } from './gender.ts';
import { clientFlagsSchema } from './client-flags.ts';
import { SESSION_DAYS, clientGroupingSchema } from './grouping.ts';
import { therapistLeftSchema } from './caseload.ts';
import { CLIENT_MISSING } from './client-missing.ts';
import type { GoalUnit } from './schedule.ts';
import { repeatWeeksSchema } from './repeat.ts';
import { filterTreeSchema } from './table-filter.ts';

/**
 * Clients = Clockify projects, synced in (added here or in Clockify, renamed there). The services a client
 * takes are ours: picked here from the services catalogue (Clockify task names) and used for scheduling.
 */

/**
 * The tabs of the Clients table. The first four are the status of clients not archived in Clockify
 * ("discharged" reads Stopped service); archived clients are under Archived only, and All has everyone.
 */
export const CLIENT_STATUSES = ['active', 'new', 'on_hold', 'discharged', 'archived', 'all'] as const;
export const CLIENT_TABS = CLIENT_STATUSES;
export type ClientTab = (typeof CLIENT_TABS)[number];

/**
 * Where a client is with the clinic, set here (never by the sync). Separate from `archived`, which
 * mirrors the Clockify project. new: just synced in, details not filled in yet. active: receiving services. on_hold: paused. discharged: stopped services.
 */
export const CARE_STATUSES = ['new', 'active', 'on_hold', 'discharged'] as const;
export type CareStatus = (typeof CARE_STATUSES)[number];
export const CARE_STATUS_LABELS: Record<CareStatus, string> = {
  new: 'New',
  active: 'Active',
  on_hold: 'On hold',
  discharged: 'Stopped service',
};

export const CLIENT_FILTER_FIELDS = [
  'name',
  'parentName',
  'parentEmail',
  'careStatus',
  'service',
  'priceGroup',
  'rateMatch',
  'priceCheck',
  'serviceCheck',
  'gender',
  'missing',
  'dyad',
  'goal',
  'standing',
  'startDate',
  'dateOfBirth',
  'availability',
  'sessionDays',
  'lastSession',
  'nextSession',
] as const;
export type ClientFilterField = (typeof CLIENT_FILTER_FIELDS)[number];

/** Weekly goals, standing sessions and availability: read, filtered and sorted with schedule.plan only. */
export const CLIENT_PLAN_FIELDS = ['goal', 'standing', 'availability'] as const;
/** Values of the filters that ask whether something is filled in. */
export const CLIENT_SET_VALUES = ['set', 'not_set'] as const;

export const CLIENT_GROUP_BY = ['none', 'careStatus', 'priceGroup', 'rateMatch', 'archived'] as const;
export type ClientGroupBy = (typeof CLIENT_GROUP_BY)[number];

export const CLIENT_SORT_KEYS = ['name', 'parentName', 'parentEmail', 'careStatus', 'priceGroup', 'services', 'missing', 'gender', 'dateOfBirth', 'age', 'startDate', 'goal', 'standing', 'lastSession', 'nextSession'] as const;
export type ClientSortKey = (typeof CLIENT_SORT_KEYS)[number];

export const clientFilterTreeSchema = filterTreeSchema(CLIENT_FILTER_FIELDS);
export type ClientFilterTree = z.infer<typeof clientFilterTreeSchema>;

export const clientSortSchema = z.object({
  key: z.enum(CLIENT_SORT_KEYS),
  dir: z.enum(['asc', 'desc']),
});
export type ClientSort = z.infer<typeof clientSortSchema>;

export const CLIENT_PAGE_SIZES = [100, 200, 500] as const;

/** POST body, so search text and filter values (client names) never land in a URL. */
export const clientsQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  /** Legacy alias for `tab` (kept for compatibility). When both are omitted, defaults to 'active'. */
  status: z.enum(CLIENT_STATUSES).optional(),
  tab: z.enum(CLIENT_TABS).optional(),
  /** Legacy service filter: a service id, or 'none' for clients with no services picked yet. */
  service: z.union([z.string().uuid(), z.literal('none')]).optional(),
  /** Legacy price group filter: a group id, 'none', or 'review'. */
  priceGroup: z.union([z.string().uuid(), z.literal('none'), z.literal('review')]).optional(),
  filter: clientFilterTreeSchema.optional(),
  groupBy: z.enum(CLIENT_GROUP_BY).default('none'),
  sort: clientSortSchema.optional(),
  page: z.number().int().min(1).max(10_000).default(1),
  pageSize: z.union([z.literal(100), z.literal(200), z.literal(500)]).default(100),
});
export type ClientsQuery = z.input<typeof clientsQuerySchema>;

/** The clients list without its pages: what Previous / Next on a client profile walk through. */
export const clientsOrderQuerySchema = clientsQuerySchema.omit({ page: true, pageSize: true });
export type ClientsOrderQuery = z.input<typeof clientsOrderQuerySchema>;

/** Ids only, in list order. */
export const clientsOrderResponseSchema = z.object({ ids: z.array(z.string().uuid()) });
export type ClientsOrderResponse = z.infer<typeof clientsOrderResponseSchema>;

/** Every client, by name, with only what the list on a client profile shows. */
export interface ClientNamesResponse {
  clients: { id: string; name: string; careStatus: CareStatus; archived: boolean }[];
}

export const serviceSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  /** False once no active Clockify project has a task with this name. */
  active: z.boolean(),
  /** client: taken by and charged to clients. internal: staff time not charged (admin, IT). */
  kind: z.enum(['client', 'internal']),
});
export type Service = z.infer<typeof serviceSchema>;
/**
 * One pause of a client's service. It covers the days from `from` up to, not including, `resumedOn`.
 * `until` is when the family expects to restart (null = not known): it never ends the pause by itself.
 * `resumedOn` is the first day back once somebody confirmed it (can be ahead); null = still open.
 */
export const servicePauseSchema = z.object({
  id: z.string().uuid(),
  from: z.string(),
  until: z.string().nullable(),
  resumedOn: z.string().nullable(),
  /** It closed because the service ended, not because they came back. */
  serviceEnded: z.boolean(),
});
export type ServicePause = z.infer<typeof servicePauseSchema>;
/** The pause that covers a day, if any. */
export const pauseOn = <P extends Pick<ServicePause, 'from' | 'resumedOn'>>(pauses: readonly P[], day: string): P | undefined =>
  pauses.find((p) => p.from <= day && (p.resumedOn === null || p.resumedOn > day));
/** The pauses that aren't over: the one now, and those ahead. */
export const pausesAhead = <P extends Pick<ServicePause, 'resumedOn'>>(pauses: readonly P[], today: string): P[] => pauses.filter((p) => p.resumedOn === null || p.resumedOn > today);

/** Pauses in plain names, for the assistant and Ask VitalHIS. */
export const pausesForReader = (pauses: readonly ServicePause[]) =>
  pauses.map((p) => ({ from: p.from, expectedBack: p.until, firstDayBack: p.serviceEnded ? null : p.resumedOn, ...(p.serviceEnded ? { serviceEndedOn: p.resumedOn } : {}) }));

export const SERVICE_SOURCES = ['user', 'sessions'] as const;
export type ServiceSource = (typeof SERVICE_SOURCES)[number];

/**
 * A service on a client or staff profile, with where it came from and how many stored sessions use it.
 * user: added (or kept) by someone here. sessions: added because sessions used it.
 * needsReview: sessions added it and no session uses it any more (e.g. a session logged under the
 * wrong service, then corrected in Clockify). Fix with Remove or Keep.
 */
export const linkedServiceSchema = serviceSchema.extend({
  source: z.enum(SERVICE_SOURCES),
  sessions: z.number().int(),
  lastSessionAt: z.string().nullable(),
  needsReview: z.boolean(),
  /** Who added or kept it (source = user), when known. */
  addedBy: z.string().nullable(),
  /** Every time it was or will be paused, oldest first (clients only; empty for staff). */
  pauses: z.array(servicePauseSchema),
  /** The first day a therapist offers it (staff only); null = no limit. Client services are always null. */
  startsOn: z.string().nullable(),
  /** The last day of the service: a client's that has ended, kept as history, or a therapist's (can be ahead). */
  endedOn: z.string().nullable(),
});
export type LinkedService = z.infer<typeof linkedServiceSchema>;

export const SERVICE_REVIEW_ACTIONS = ['remove', 'keep'] as const;
export const serviceReviewActionSchema = z.object({ action: z.enum(SERVICE_REVIEW_ACTIONS) });
export type ServiceReviewAction = z.infer<typeof serviceReviewActionSchema>;

/**
 * Pause one service of a client, or change a pause's dates. `from` is the first day without sessions (can be ahead
 * or past); `until` (after it, and today or later) is when they expect to restart; null = not known yet.
 */
export const servicePauseSaveSchema = z.object({
  from: z.iso.date(),
  until: z.iso.date().nullable(),
  /** Also remove the unpublished draft sessions that fall in the pause (needs schedule access). Booked sessions are cancelled or deleted separately. */
  cleanup: z.boolean().optional(),
  /** The booked sessions about to be cancelled or deleted because of the pause, so Resume can offer them again. */
  stoppedIds: z.array(z.uuid()).max(BULK_EDIT_MAX).optional(),
});
export type ServicePauseSave = z.infer<typeof servicePauseSaveSchema>;
/** The first day back. The day the pause starts means it never happened: it's taken off. */
export const servicePauseResumeSchema = z.object({ on: z.iso.date() });
/** End one service of a client on a day (they keep what they had up to then); null brings it back. */
export const serviceEndSchema = z.object({
  endedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  /** Also end the standing sessions and remove the draft sessions after that day (needs schedule access). Booked sessions are deleted separately. */
  cleanup: z.boolean().optional(),
});
export type ServiceEnd = z.infer<typeof serviceEndSchema>;
export const serviceEndPreviewRequestSchema = z.object({ endedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
export const serviceHoldPreviewRequestSchema = servicePauseSaveSchema.pick({ from: true, until: true });

export const servicesResponseSchema = z.object({ services: z.array(serviceSchema) });
export type ServicesResponse = z.infer<typeof servicesResponseSchema>;

export const PRICE_GROUP_KINDS = ['template', 'custom'] as const;
/**
 * template: the client's Clockify rates equal exactly one template's. custom: they differ from every
 * template. ambiguous: they equal more than one. none: nothing to compare (no rates on shared services).
 */
export const RATE_MATCHES = ['template', 'custom', 'ambiguous', 'none'] as const;
export type RateMatch = (typeof RATE_MATCHES)[number];

export const priceGroupRefSchema = z.object({ id: z.string().uuid(), name: z.string(), kind: z.enum(PRICE_GROUP_KINDS) });
export type PriceGroupRef = z.infer<typeof priceGroupRefSchema>;

export const clientSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string(),
  name: z.string(),
  archived: z.boolean(),
  careStatus: z.enum(CARE_STATUSES),
  /** Their last day of service (YYYY-MM-DD), or null. The day after it, they're set to stopped service. */
  lastDay: z.string().nullable(),
  /** The day they start service (YYYY-MM-DD), or null. Standing sessions start from it by default. */
  startDate: z.string().nullable(),
  /** YYYY-MM-DD, or null. The age is worked out from it (age.ts), never stored. */
  dateOfBirth: z.string().nullable(),
  /** Set on the profile; null = not set (the gender rule then checks nothing). */
  gender: z.enum(GENDERS).nullable(),
  services: z.array(linkedServiceSchema),
  /** The price group the client is on (set here), or null. */
  priceGroup: priceGroupRefSchema.nullable(),
  /** What the client's Clockify task rates say: see RATE_MATCHES. */
  rateMatch: z.enum(RATE_MATCHES),
  /** The group their Clockify rates point to (a template, or Custom rates), or null. */
  suggestedPriceGroup: priceGroupRefSchema.nullable(),
  /** Latest session that has started, and the next one ahead (sessions logged ahead in Clockify). */
  lastSessionAt: z.string().nullable(),
  nextSessionAt: z.string().nullable(),
  /** Can share a therapist with another client (see dyad.ts). Null = not set. */
  dyad: z.enum(DYAD_SETTINGS).nullable(),
  /** What scheduling needs and isn't filled in (client-missing.ts). Only what the reader may see. */
  missing: z.array(z.enum(CLIENT_MISSING)),
});
export type Client = z.infer<typeof clientSchema>;

/** A client on the Clients table: with their first parent or contact (oldest first), and how many they have. */
export const clientListRowSchema = clientSchema.extend({
  contact: z.object({ name: z.string(), email: z.string().nullable() }).nullable(),
  contactCount: z.number().int(),
  sessionDays: z.enum(SESSION_DAYS).nullable(),
  /** Not ended; null without schedule.plan. */
  plan: z
    .object({
      goals: z.array(z.object({ name: z.string(), unit: z.enum(['hours', 'sessions'] satisfies GoalUnit[]), amount: z.number(), everyWeeks: repeatWeeksSchema })),
      /** Recurring sessions, running or starting later, and how many of them are every 2 weeks. */
      standing: z.number().int(),
      standingEveryTwo: z.number().int(),
      /** ISO weekdays they can come, 1 = Monday. */
      availability: z.array(z.number().int()),
    })
    .nullable(),
});
export type ClientListRow = z.infer<typeof clientListRowSchema>;

export const clientsTabCountsSchema = z.object({
  active: z.number().int(),
  new: z.number().int(),
  on_hold: z.number().int(),
  discharged: z.number().int(),
  archived: z.number().int(),
  all: z.number().int(),
});
export type ClientsTabCounts = z.infer<typeof clientsTabCountsSchema>;

export const clientGroupSummarySchema = z.object({
  key: z.string().nullable(),
  count: z.number().int(),
});
export type ClientGroupSummary = z.infer<typeof clientGroupSummarySchema>;

export const clientsResponseSchema = z.object({
  clients: z.array(clientListRowSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  /** Counts per tab for the current filter (excluding the tab itself). */
  tabCounts: clientsTabCountsSchema,
  /** Group totals across the whole filtered set (present when groupBy !== 'none', capped at 500). */
  groups: z.array(clientGroupSummarySchema).optional(),
});
export type ClientsResponse = z.infer<typeof clientsResponseSchema>;

export const clientsFacetsQuerySchema = z
  .object({
    tab: z.enum(CLIENT_TABS).default('all'),
  })
  .default({ tab: 'all' });
export type ClientsFacetsQuery = z.input<typeof clientsFacetsQuerySchema>;

export const clientFacetOptionSchema = z.object({
  /** Service / price group id or enum value, or null for "No services" / "Not assigned". */
  value: z.string().nullable(),
  label: z.string(),
  count: z.number().int(),
  active: z.boolean().optional(),
});
export type ClientFacetOption = z.infer<typeof clientFacetOptionSchema>;

export const clientsFacetsResponseSchema = z.object({
  careStatus: z.array(clientFacetOptionSchema),
  service: z.array(clientFacetOptionSchema),
  priceGroup: z.array(clientFacetOptionSchema),
  rateMatch: z.array(clientFacetOptionSchema),
  priceCheck: z.array(clientFacetOptionSchema),
  serviceCheck: z.array(clientFacetOptionSchema),
  gender: z.array(clientFacetOptionSchema),
  missing: z.array(clientFacetOptionSchema),
  dyad: z.array(clientFacetOptionSchema),
  sessionDays: z.array(clientFacetOptionSchema),
  /** Empty without schedule.plan. */
  goal: z.array(clientFacetOptionSchema),
  standing: z.array(clientFacetOptionSchema),
  availability: z.array(clientFacetOptionSchema),
});
export type ClientsFacetsResponse = z.infer<typeof clientsFacetsResponseSchema>;

export const clientSessionSchema = z.object({
  id: z.string().uuid(),
  startAt: z.string(),
  endAt: z.string().nullable(),
  durationSeconds: z.number().int().nullable(),
  serviceName: z.string().nullable(),
  staffName: z.string().nullable(),
});
export type ClientSession = z.infer<typeof clientSessionSchema>;

export const clientRateSchema = z.object({
  serviceId: z.string().uuid(),
  serviceName: z.string(),
  rateCents: z.number().int(),
  currency: z.string(),
  groupRateCents: z.number().int().nullable(),
});
export type ClientRate = z.infer<typeof clientRateSchema>;

export const clientDetailSchema = clientSchema.extend({
  flags: clientFlagsSchema,
  /** Services whose kept therapist has left with nobody taking over. */
  therapistLeft: z.array(therapistLeftSchema),
  grouping: clientGroupingSchema,
  /** Sessions in the last 12 months, and the 10 most recent. */
  sessionsLastYear: z.number().int(),
  recentSessions: z.array(clientSessionSchema),
  /** This week's sessions (Monday to Sunday, clinic time) that have an end, without the ones marked as their therapist's time off. */
  thisWeek: z.array(z.object({ serviceName: z.string().nullable(), minutes: z.number().int(), cancelled: z.boolean() })),
  /** The next session ahead that is going ahead: not cancelled, nor marked as the therapist's time off (`nextSessionAt` counts those too). */
  nextGoingAheadAt: z.string().nullable(),
  /** The client's own task rates in Clockify, with the rate the comparison group charges (null if it doesn't price that service). */
  rates: z.array(clientRateSchema),
});
export type ClientDetail = z.infer<typeof clientDetailSchema>;

/** The full list of services the client takes (replaces the current list). */
export const clientServicesUpdateSchema = z.object({
  serviceIds: z.array(z.string().uuid()).max(50),
});
export type ClientServicesUpdate = z.input<typeof clientServicesUpdateSchema>;

/** Assign a price group, or null to clear it. */
/** Longest client name when adding one. */
export const CLIENT_NAME_MAX = 100;

/**
 * Add a client: a Clockify project made from a price group's template. Without `confirmSimilar`,
 * nothing is saved while a client with almost the same name exists; the answer lists them.
 */
export const clientCreateSchema = z.object({
  name: z.string().trim().min(2).max(CLIENT_NAME_MAX).transform((s) => s.replace(/\s+/g, ' ')),
  priceGroupId: z.string().uuid(),
  confirmSimilar: z.boolean().default(false),
});
export type ClientCreate = z.input<typeof clientCreateSchema>;
export type ClientCreateResult =
  | { created: true; client: { id: string; name: string } }
  | { created: false; similar: { id: string; name: string; archived: boolean; careStatus: CareStatus }[] };
/** The price groups a new client can be made from. */
export interface ClientTemplates {
  templates: { id: string; name: string }[];
}

/** A name for comparing: no initials in brackets, accents or capitals, so "Ana Diaz (AD)" = "ana díaz". */
export const plainClientName = (name: string) =>
  name.normalize('NFD').replace(/\p{M}/gu, '').replace(/\([^)]*\)/g, ' ').toLowerCase().replace(/\s+/g, ' ').trim();

export const clientPriceGroupUpdateSchema = z.object({ priceGroupId: z.string().uuid().nullable() });
export type ClientPriceGroupUpdate = z.infer<typeof clientPriceGroupUpdateSchema>;

/** Set the client's care status. */
export const clientCareStatusUpdateSchema = z.object({ careStatus: z.enum(CARE_STATUSES) });
export type ClientCareStatusUpdate = z.infer<typeof clientCareStatusUpdateSchema>;

/** Set or clear (null) the client's last day. */
export const clientLastDayUpdateSchema = z.object({ lastDay: z.iso.date().nullable() });
export type ClientLastDayUpdate = z.infer<typeof clientLastDayUpdateSchema>;

/** Set or clear (null) the client's start date. */
export const clientStartDateUpdateSchema = z.object({ startDate: z.iso.date().nullable() });
export type ClientStartDateUpdate = z.infer<typeof clientStartDateUpdateSchema>;

/** Set or clear (null) the client's date of birth. */
export const clientDateOfBirthUpdateSchema = z.object({ dateOfBirth: z.iso.date().refine((d) => d >= '1900-01-01').nullable() });
export type ClientDateOfBirthUpdate = z.infer<typeof clientDateOfBirthUpdateSchema>;

/** At most this many clients per bulk edit (the largest page). */
export const CLIENT_BULK_MAX = 500;

/** Bulk edit: every field is optional, at least one must be set. */
export const clientBulkUpdateSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(CLIENT_BULK_MAX),
  changes: z
    .object({
      careStatus: z.enum(CARE_STATUSES).optional(),
      /** A price group id, or null to clear. */
      priceGroupId: z.string().uuid().nullable().optional(),
      /** null clears it. */
      gender: z.enum(GENDERS).nullable().optional(),
      /** Add these services to every client, or remove them. */
      services: z
        .object({ mode: z.enum(['add', 'remove']), serviceIds: z.array(z.string().uuid()).min(1).max(50) })
        .optional(),
    })
    .refine((c) => c.careStatus !== undefined || c.priceGroupId !== undefined || c.services !== undefined || c.gender !== undefined, {
      message: 'Pick at least one change.',
    }),
});
export type ClientBulkUpdate = z.infer<typeof clientBulkUpdateSchema>;
export const clientBulkResultSchema = z.object({
  updated: z.number().int(),
  unchanged: z.number().int(),
  /** Sessions ahead the gender rule flags because of this edit. */
  flagged: z.number().int(),
});
export type ClientBulkResult = z.infer<typeof clientBulkResultSchema>;

/**
 * What is still planned for a client's service in the window a pause or an end covers: sessions
 * already booked in Clockify that haven't happened yet, sessions in unpublished drafts, and (ending
 * only) standing sessions that carry on. Booked sessions are split by the clinic's notice hours: a
 * session that starts sooner than that is a late cancellation.
 */
export const servicePlansSchema = z.object({
  standing: z.number().int(),
  drafts: z.number().int(),
  booked: z.number().int(),
  /** Booked sessions that start within the notice hours (a client cancelling now is late). */
  bookedLate: z.number().int(),
  /** The booked ones this user may cancel or delete, capped; `booked` is the full count. Empty without edit or delete access. */
  bookedIds: z.array(z.string().uuid()),
  /** Of those, the late ones. */
  lateIds: z.array(z.string().uuid()),
  canPlan: z.boolean(),
  canDeleteBooked: z.boolean(),
  /** May cancel them (change their status) and the Session Status field is set up in Clockify. */
  canCancelBooked: z.boolean(),
  noticeHours: z.number().int(),
  /** The statuses a client cancellation is saved as (from the cancellation policy). */
  statuses: z.object({ onTime: z.string(), late: z.string() }),
});
export type ServicePlans = z.infer<typeof servicePlansSchema>;
