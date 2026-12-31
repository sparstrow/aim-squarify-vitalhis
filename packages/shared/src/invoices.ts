import { z } from 'zod';
import { normName } from './name-rules.ts';

/**
 * Client invoices (/invoices): the weekly billing run. Sessions of one week become one invoice per
 * client and invoice group (ABA, OT…), created as drafts in Square, checked, then sent from here.
 *
 * Late cancellations are never written as therapy. They go on an invoice of their own, whose lines
 * say "Late cancellation fee", because no therapy took place.
 */

/** Minutes billed time is rounded to. Each gives hours with at most two decimals, as Square takes them. */
export const ROUND_MINUTES = [3, 6, 15, 30] as const;
export const INVOICE_GROUPS_MAX = 12;
export const INVOICE_LINES_MAX = 60;

const name = z.string().trim().min(1).max(120).refine((s) => normName(s) !== '', 'Use letters or numbers.');
const names = z.array(name).max(40).transform((v) => v.filter((w, i) => v.findIndex((x) => normName(x) === normName(w)) === i));

export const invoiceGroupSchema = z
  .object({
    /** In the invoice's title: "ABA". */
    name: z.string().trim().min(1).max(40),
    /** Printed on the invoice, such as the supervisor's name and registration number. */
    description: z.string().trim().max(1000),
    /** Which services it holds (exact name), and what each is called on the invoice. */
    services: z.array(z.object({ service: name, label: name }).strict()).max(INVOICE_LINES_MAX),
  })
  .strict();
export type InvoiceGroup = z.infer<typeof invoiceGroupSchema>;

export const invoicingSchema = z
  .object({
    /** {group} and {date} (the week's Monday) are filled in. */
    title: z.string().trim().min(1).max(200),
    /** The title of an invoice for late cancellations; {date} is filled in. */
    feeTitle: z.string().trim().min(1).max(200),
    /** Days after the draft is made that it's due. */
    dueDays: z.number().int().min(0).max(90),
    roundMinutes: z.union(ROUND_MINUTES.map((m) => z.literal(m)) as [z.ZodLiteral<3>, z.ZodLiteral<6>, z.ZodLiteral<15>, z.ZodLiteral<30>]),
    /**
     * Sessions without a Session Status that have one of these tags (exact name) are left off. With a
     * status, the status decides: a tag that disagrees holds the session back for a look.
     */
    skipTags: names,
    /** Services left off (exact names). */
    skipServices: names,
    groups: z
      .array(invoiceGroupSchema)
      .max(INVOICE_GROUPS_MAX)
      .superRefine((groups, ctx) => {
        if (new Set(groups.map((g) => normName(g.name))).size !== groups.length) ctx.addIssue({ code: 'custom', message: 'Two groups have the same name.' });
        const services = groups.flatMap((g) => g.services.map((s) => normName(s.service)));
        if (new Set(services).size !== services.length) ctx.addIssue({ code: 'custom', message: 'A service is listed twice.' });
      }),
  })
  .strict();
export type Invoicing = z.infer<typeof invoicingSchema>;

/** What the local invoicing app used (migration 0100 matches). Descriptions are typed in Settings: they name people. */
export const DEFAULT_INVOICING: Invoicing = {
  title: 'Aim Pediatric Therapy - {group} Therapy Week of {date}',
  feeTitle: 'Aim Pediatric Therapy - Late Cancellation Fees Week of {date}',
  dueDays: 0,
  roundMinutes: 15,
  skipTags: ['Booked off', 'Cancellation - 24hr Notice (Non-Billable)', 'Free Emergency Cancellation', 'Holiday', 'Therapist Cancellation', 'Waive off', 'Invoice: Non-Billable', 'Paid'],
  skipServices: ['Floater Session'],
  groups: [
    {
      name: 'ABA',
      description: '',
      services: [
        { service: 'ABA Direct - Clinic', label: 'ABA Services (Clinic)' },
        { service: 'ABA Direct - Online', label: 'ABA Services (Online)' },
        { service: 'ABA Direct - In home', label: 'ABA Services (In-home)' },
        { service: 'ABA Supervision', label: 'ABA Services (Supervision)' },
        { service: 'Assessment - ABA', label: 'Assessment (ABA)' },
        { service: 'Therapy Assistance', label: 'ABA Services (Therapy Assistance)' },
        { service: 'Late Pick-up', label: 'Late Pick-up' },
      ],
    },
    {
      name: 'OT',
      description: '',
      services: [
        { service: 'Occupational Therapy - Clinic', label: 'Occupational Therapy (Clinic)' },
        { service: 'Occupational Therapy - In home', label: 'Occupational Therapy (In-home)' },
        { service: 'Assessment - OT', label: 'Assessment (OT)' },
      ],
    },
    {
      name: 'SLP',
      description: '',
      services: [
        { service: 'Speech Therapy - Clinic', label: 'Speech-Language Pathology (Clinic)' },
        { service: 'Speech Therapy - In home', label: 'Speech-Language Pathology (In-home)' },
        { service: 'Assessment - SLP', label: 'Assessment (SLP)' },
      ],
    },
    { name: 'RC', description: 'Respite Care Services', services: [{ service: 'Respite Care', label: 'Respite Care' }] },
  ],
};

/** "March 23 2026", or "March 05 2026" on a line: as the clinic's invoices have always written them. */
export function invoiceDate(day: string, padded = false): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const month = new Date(Date.UTC(y, m - 1, d)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
  return `${month} ${padded ? String(d).padStart(2, '0') : d} ${y}`;
}

/** Time billed for a session: rounded to the nearest step. */
export const billedSeconds = (seconds: number, roundMinutes: number) => Math.round(seconds / 60 / roundMinutes) * roundMinutes * 60;

/**
 * A client's name as Square has it, to suggest a match: "Sam Lee (SL)" and "Sam Lee - (HK)" are
 * both "sam lee".
 */
export const customerNameKey = (clientName: string) => normName(clientName.split(' - ')[0]!.replace(/\s*\([^)]*\)\s*$/, ''));

// ─── The week ───

export const INVOICE_KINDS = ['sessions', 'late_fees'] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];

/** Something to look at before an invoice can be made. */
export const INVOICE_PROBLEMS = [
  /** A session has no price in Clockify, or it's zero. */
  'no_price',
  /** Its service isn't in any invoice group in Settings. */
  'no_group',
  /** The client isn't linked to a Square customer. */
  'no_customer',
  /** Two sessions of the same service overlap: the family may pay twice. */
  'duplicate',
  /** A late cancellation, while the client still has a free one that month. */
  'free_left',
  /** The client already has an invoice for this week and group, made here. */
  'second_invoice',
] as const;
export type InvoiceProblem = (typeof INVOICE_PROBLEMS)[number];
/** These can be accepted; the others have to be fixed. */
export const ACCEPTABLE_PROBLEMS = ['duplicate', 'free_left', 'second_invoice'] as const satisfies readonly InvoiceProblem[];
export const isAcceptable = (p: InvoiceProblem) => (ACCEPTABLE_PROBLEMS as readonly string[]).includes(p);
export const INVOICE_PROBLEM_LABELS: Record<InvoiceProblem, string> = {
  no_price: 'No price',
  no_group: 'Service not set up',
  no_customer: 'Not linked to Square',
  duplicate: 'Possible duplicate',
  free_left: 'Free one not used',
  second_invoice: 'Already has an invoice',
};

/** Why a session isn't on an invoice. */
export const LEFT_OFF_REASONS = ['unconfirmed', 'mismatch', 'unknown_status', 'no_client', 'late_not_billable', 'status', 'tag', 'service', 'upcoming', 'too_short'] as const;
export type LeftOffReason = (typeof LEFT_OFF_REASONS)[number];
/** Someone has to decide before these can be billed. The others are left off for good reason. */
export const REVIEW_REASONS = ['unconfirmed', 'mismatch', 'unknown_status'] as const satisfies readonly LeftOffReason[];
export const isReviewReason = (r: LeftOffReason) => (REVIEW_REASONS as readonly string[]).includes(r);
export const LEFT_OFF_LABELS: Record<LeftOffReason, string> = {
  unconfirmed: 'To be confirmed',
  mismatch: 'The status doesn’t match the tag or service',
  unknown_status: 'The status isn’t set up',
  no_client: 'It has no client',
  late_not_billable: 'Late or no-show, but marked non-billable: no fee',
  tag: 'It has no status, and its tag says not to bill it',
  status: 'Its status says not to bill it',
  service: 'This service isn’t invoiced',
  upcoming: 'It hasn’t ended yet',
  too_short: 'Too short to bill after rounding',
};

export const invoiceLineSchema = z.object({
  name: z.string(),
  day: z.string(),
  /** Hours for therapy; 1 for a fee. */
  quantity: z.number(),
  rateCents: z.number().int(),
  amountCents: z.number().int(),
});
export type InvoiceLine = z.infer<typeof invoiceLineSchema>;

export const invoiceSessionSchema = z.object({
  id: z.string(),
  startAt: z.string(),
  serviceName: z.string().nullable(),
  staffName: z.string().nullable(),
  durationSeconds: z.number().int(),
  billedSeconds: z.number().int(),
  problems: z.array(z.enum(INVOICE_PROBLEMS)),
});
export type InvoiceSession = z.infer<typeof invoiceSessionSchema>;

export const proposedInvoiceSchema = z.object({
  clientId: z.string(),
  clientName: z.string(),
  kind: z.enum(INVOICE_KINDS),
  /** The invoice group; null for sessions whose service isn't set up, and '' for late fees. */
  group: z.string().nullable(),
  title: z.string(),
  hours: z.number(),
  totalCents: z.number().int(),
  currency: z.string(),
  lines: z.array(invoiceLineSchema),
  sessions: z.array(invoiceSessionSchema),
  problems: z.array(z.enum(INVOICE_PROBLEMS)),
});
export type ProposedInvoice = z.infer<typeof proposedInvoiceSchema>;

export const INVOICE_STATUSES = ['creating', 'draft', 'sent', 'part_paid', 'paid', 'refunded', 'cancelled'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  creating: 'Not finished',
  draft: 'Draft',
  sent: 'Sent',
  part_paid: 'Partly paid',
  paid: 'Paid',
  refunded: 'Refunded',
  cancelled: 'Cancelled',
};

export const invoiceSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  clientName: z.string(),
  kind: z.enum(INVOICE_KINDS),
  group: z.string(),
  week: z.string(),
  title: z.string(),
  number: z.string().nullable(),
  status: z.enum(INVOICE_STATUSES),
  dueDate: z.string(),
  overdue: z.boolean(),
  hours: z.number(),
  totalCents: z.number().int(),
  paidCents: z.number().int(),
  currency: z.string(),
  lines: z.array(invoiceLineSchema),
  /** Its sessions that were changed, made non-billable or deleted since. */
  changedSessions: z.number().int(),
  createdAt: z.string(),
  sentAt: z.string().nullable(),
  /** Last read from Square. */
  checkedAt: z.string().nullable(),
});
export type Invoice = z.infer<typeof invoiceSchema>;

export const SQUARE_ENVIRONMENTS = ['sandbox', 'production'] as const;
export type SquareEnvironment = (typeof SQUARE_ENVIRONMENTS)[number];

export const invoiceWeekSchema = z.object({
  from: z.string(),
  to: z.string(),
  /** Null: Square isn't connected, so drafts can't be made. */
  square: z.enum(SQUARE_ENVIRONMENTS).nullable(),
  proposed: z.array(proposedInvoiceSchema),
  invoices: z.array(invoiceSchema),
  leftOff: z.array(
    z.object({
      id: z.string(),
      clientId: z.string().nullable(),
      clientName: z.string().nullable(),
      startAt: z.string(),
      serviceName: z.string().nullable(),
      staffName: z.string().nullable(),
      durationSeconds: z.number().int(),
      status: z.string().nullable(),
      reason: z.enum(LEFT_OFF_REASONS),
      /** The tag that disagrees with the status, or that says not to bill it. */
      tag: z.string().nullable(),
    }),
  ),
  /** Clients of this week set to never be invoiced. */
  notInvoiced: z.array(z.object({ clientId: z.string(), clientName: z.string() })),
});
export type InvoiceWeek = z.infer<typeof invoiceWeekSchema>;

/** POST /api/invoices: make one draft in Square. */
export const invoiceCreateSchema = z
  .object({
    week: z.iso.date(),
    clientId: z.uuid(),
    kind: z.enum(INVOICE_KINDS),
    group: z.string().max(40),
    /** What the person saw. A session changed since: refused, so they look again. */
    expectedCents: z.number().int().min(0),
    accept: z.array(z.enum(ACCEPTABLE_PROBLEMS)).max(ACCEPTABLE_PROBLEMS.length),
  })
  .strict();
export type InvoiceCreate = z.infer<typeof invoiceCreateSchema>;

/** Invoices already in Square for this week, made in Square or in another app. */
export const squareWeekSchema = z.object({
  found: z.array(z.object({ clientId: z.string(), kind: z.enum(INVOICE_KINDS), group: z.string(), number: z.string().nullable(), status: z.string(), totalCents: z.number().int() })),
});
export type SquareWeek = z.infer<typeof squareWeekSchema>;

export const customerLinksSchema = z.object({
  clients: z.array(
    z.object({
      clientId: z.string(),
      clientName: z.string(),
      customerId: z.string().nullable(),
      /** The one customer with this name, when there is exactly one. */
      suggestedId: z.string().nullable(),
    }),
  ),
  customers: z.array(z.object({ id: z.string(), name: z.string(), hasEmail: z.boolean(), hasCard: z.boolean() })),
});
export type CustomerLinks = z.infer<typeof customerLinksSchema>;

export const customerLinkSaveSchema = z
  .object({ links: z.array(z.object({ clientId: z.uuid(), customerId: z.string().min(1).max(191).nullable() }).strict()).min(1).max(500) })
  .strict();
export type CustomerLinkSave = z.infer<typeof customerLinkSaveSchema>;

export const invoiceListSchema = z.object({ invoices: z.array(invoiceSchema), square: z.enum(SQUARE_ENVIRONMENTS).nullable() });
export type InvoiceList = z.infer<typeof invoiceListSchema>;
