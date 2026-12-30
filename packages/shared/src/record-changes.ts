import { z } from 'zod';
import type { Permission } from './rbac.ts';
import { filterTreeSchema, type FilterTree } from './table-filter.ts';

/**
 * Field changes: one row per field that was added, changed or removed, with the value before and
 * after. Written by database triggers (migration 0112).
 */

/** Each kind of record that is logged: what it's called, and what someone needs to read its values. */
export const CHANGE_RECORDS = {
  api_keys: { label: 'API key', needs: 'users.manage' },
  client_assistant_services: { label: 'Client assistant service', needs: 'clients.read' },
  client_availability: { label: 'Client availability', needs: 'clients.read' },
  client_contacts: { label: 'Client contact', needs: 'clients.read' },
  client_goals: { label: 'Weekly goal', needs: 'clients.read' },
  client_kept_staff: { label: 'Kept therapist', needs: 'clients.read' },
  client_preferred_assistants: { label: 'Preferred assistant', needs: 'clients.read' },
  client_preferred_staff: { label: 'Preferred therapist', needs: 'clients.read' },
  client_rates: { label: 'Client rate', needs: 'billing.read' },
  client_service_pauses: { label: 'Service pause', needs: 'clients.read' },
  client_service_staff: { label: 'Client’s therapist for a service', needs: 'clients.read' },
  client_services: { label: 'Client service', needs: 'clients.read' },
  client_square_customers: { label: 'Square customer', needs: 'invoices.read' },
  client_time_off: { label: 'Client time away', needs: 'clients.read' },
  clients: { label: 'Client', needs: 'clients.read' },
  clinic_holidays: { label: 'Holiday', needs: 'settings.access' },
  clinic_settings: { label: 'Clinic settings', needs: 'settings.access' },
  clockify_time_entries: { label: 'Session', needs: 'appointments.read' },
  disciplines: { label: 'Discipline', needs: 'services.read' },
  draft_sessions: { label: 'Draft session', needs: 'appointments.read' },
  invoice_lines: { label: 'Invoice line', needs: 'invoices.read' },
  invoices: { label: 'Invoice', needs: 'invoices.read' },
  job_settings: { label: 'Scheduled job', needs: 'settings.access' },
  location_hours: { label: 'Location hours', needs: 'locations.read' },
  location_units: { label: 'Unit', needs: 'locations.read' },
  locations: { label: 'Location', needs: 'locations.read' },
  notes: { label: 'Note', needs: 'clients.read' },
  notification_settings: { label: 'Notification setting', needs: 'settings.access' },
  price_group_rates: { label: 'Price group rate', needs: 'billing.read' },
  price_groups: { label: 'Price group', needs: 'billing.read' },
  program_clients: { label: 'Program client', needs: 'appointments.read' },
  program_day_clients: { label: 'Program day client', needs: 'appointments.read' },
  program_day_staff: { label: 'Program day therapist', needs: 'appointments.read' },
  program_days: { label: 'Program day', needs: 'appointments.read' },
  programs: { label: 'Program', needs: 'appointments.read' },
  role_permissions: { label: 'Role permission', needs: 'users.manage' },
  rooms: { label: 'Room', needs: 'locations.read' },
  schedule_proposal_sessions: { label: 'Proposed session', needs: 'appointments.read' },
  schedule_proposal_versions: { label: 'Proposal version', needs: 'appointments.read' },
  schedule_proposals: { label: 'Schedule proposal', needs: 'appointments.read' },
  schedule_recommendations: { label: 'Schedule recommendation', needs: 'appointments.read' },
  schedule_weeks: { label: 'Draft week', needs: 'appointments.read' },
  service_prices: { label: 'Price', needs: 'billing.read' },
  services: { label: 'Service', needs: 'services.read' },
  session_coverage: { label: 'Session coverage', needs: 'appointments.read' },
  session_time_off_decisions: { label: 'Time off decision', needs: 'appointments.read' },
  staff: { label: 'Therapist', needs: 'staff.read' },
  staff_availability: { label: 'Therapist hours', needs: 'staff.read' },
  staff_availability_schedules: { label: 'Hours schedule', needs: 'staff.read' },
  staff_client_exclusions: { label: 'Client to avoid', needs: 'clients.read' },
  staff_services: { label: 'Therapist service', needs: 'staff.read' },
  staff_time_off: { label: 'Therapist time off', needs: 'staff.read' },
  staff_time_off_hours: { label: 'Time off hours', needs: 'staff.read' },
  standing_sessions: { label: 'Recurring session', needs: 'appointments.read' },
  user_invites: { label: 'Invite', needs: 'users.manage' },
  users: { label: 'User account', needs: 'users.manage' },
} as const satisfies Record<string, { label: string; needs: Permission }>;
export type ChangeRecord = keyof typeof CHANGE_RECORDS;

export const CHANGE_TYPES = ['insert', 'update', 'delete'] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];
export const CHANGE_TYPE_LABELS: Record<ChangeType, string> = { insert: 'Insertion', update: 'Modification', delete: 'Deletion' };

const FIELD_LABELS: Record<string, string> = {
  start_at: 'Start',
  end_at: 'End',
  project_name: 'Client',
  user_name: 'Therapist',
  task_name: 'Service',
  client_name: 'Clockify client',
  session_status: 'Status',
  session_type: 'Type',
  deleted_at: 'Removed',
  deleted_in_source_at: 'Removed from Clockify',
  password_hash: 'Password',
  rate_cents: 'Rate',
  amount_cents: 'Amount',
  total_cents: 'Total',
  paid_cents: 'Paid',
  clockify_id: 'Clockify session id',
};

/** `starts_on` → "Starts on", `staff_id` → "Staff". */
export function changeFieldLabel(field: string): string {
  const known = FIELD_LABELS[field];
  if (known) return known;
  const words = field.replace(/_ids?$/, '').replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const CHANGE_FILTER_FIELDS = ['key', 'when', 'user', 'record', 'field', 'type'] as const;
export type ChangeFilterField = (typeof CHANGE_FILTER_FIELDS)[number];
export type ChangeFilterTree = FilterTree<ChangeFilterField>;

/** A POST body, so nothing searched for sits in a URL. Newest first. */
export const changeQuerySchema = z.object({
  filter: filterTreeSchema(CHANGE_FILTER_FIELDS).optional(),
  page: z.number().int().min(1).max(10_000).default(1),
  limit: z.number().int().min(1).max(100).default(50),
  /** The newest change of the first page, so later pages don't shift as the log grows. */
  upTo: z.string().regex(/^\d{1,18}$/).optional(),
});
export type ChangeQuery = z.input<typeof changeQuerySchema>;

export const recordChangeSchema = z.object({
  id: z.string(),
  changedAt: z.string(),
  /** Who was signed in; null when the app did it by itself. */
  actorEmail: z.string().nullable(),
  /** Where it came from: "Clockify sync", "Scheduled job", "Assistant" or "App". */
  source: z.string().nullable(),
  table: z.string(),
  recordLabel: z.string(),
  recordKey: z.string(),
  /** The client or therapist it belongs to, as far as the reader may see names. */
  about: z.string().nullable(),
  field: z.string(),
  fieldLabel: z.string(),
  type: z.enum(CHANGE_TYPES),
  oldValue: z.string().nullable(),
  newValue: z.string().nullable(),
});
export type RecordChange = z.infer<typeof recordChangeSchema>;

export const changeQueryResponseSchema = z.object({ changes: z.array(recordChangeSchema), upTo: z.string().nullable(), hasMore: z.boolean() });
export type ChangeQueryResponse = z.infer<typeof changeQueryResponseSchema>;
