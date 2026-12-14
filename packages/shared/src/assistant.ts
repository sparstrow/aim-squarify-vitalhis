import { z } from 'zod';

/**
 * Therapist assistant: some clients need one alongside certain services. The assistant has their own
 * session (the assistant service) covering the therapist's, billed on its own. A session or standing
 * session of a flagged service with no assistant covering it gets a warning; nothing is blocked.
 */

/** The Clockify task name of the assistant's own session (compared ignoring case). */
export const ASSISTANT_SERVICE_NAME = 'Therapy Assistance';
export const isAssistantService = (name: string | null | undefined) => (name ?? '').trim().toLowerCase() === ASSISTANT_SERVICE_NAME.toLowerCase();

/** What the app says wherever a session needs an assistant and has none. */
export const NEEDS_ASSISTANT_TEXT = 'Needs a therapist assistant';

export const ASSISTANT_COVERAGE = ['whole'] as const;
export type AssistantCoverage = (typeof ASSISTANT_COVERAGE)[number];
export const ASSISTANT_COVERAGE_LABELS: Record<AssistantCoverage, string> = { whole: 'Whole session' };

/** PUT /api/clients/:id/assistant-services (schedule.plan): the full set of services that need one. */
export const clientAssistantServicesInputSchema = z.object({
  serviceIds: z.array(z.string().uuid()).max(50).refine((ids) => new Set(ids).size === ids.length, 'Each service once.'),
});
export type ClientAssistantServicesInput = z.input<typeof clientAssistantServicesInputSchema>;

/**
 * Part of the agreed schedule. Preferred assistants are added and removed with
 * POST /api/clients/:id/preferred-assistants (body as preferred therapists) and
 * DELETE /api/clients/:id/preferred-assistants/:staffId.
 */
export const agreedAssistantSchema = z.object({
  /** Services (of the client's) that need an assistant. */
  serviceIds: z.array(z.string().uuid()),
  preferred: z.array(z.object({ staffId: z.string().uuid(), note: z.string().nullable() })),
  /** Active staff who provide the assistant service (on their services, or a session of it in the last 180 days). */
  providerStaffIds: z.array(z.string().uuid()),
});
export type AgreedAssistant = z.infer<typeof agreedAssistantSchema>;

/**
 * GET /api/appointments/assistant-options?workspaceId=&clientId= (clientId = Clockify project id;
 * appointments.create): what the booking form needs about this client.
 */
export const assistantOptionsSchema = z.object({
  /** Service names that need an assistant for this client. Empty: none. */
  serviceNames: z.array(z.string()),
  /** Who can assist, preferred first, then by name. Without anyone on the client's avoid list. */
  assistants: z.array(z.object({ staffId: z.string().uuid(), name: z.string(), preferred: z.boolean() })),
  /** The client's hourly rate in cents by service name (flagged services and the assistant service). Only with billing.read; else empty. */
  rates: z.record(z.string(), z.number().int()),
  coverage: z.enum(ASSISTANT_COVERAGE),
});
export type AssistantOptions = z.infer<typeof assistantOptionsSchema>;
