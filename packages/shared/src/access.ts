import { z } from 'zod';
import { passwordSchema } from './auth.ts';
import { canAny, ROLES, type Permission } from './rbac.ts';

// ─── What each role can do, as create / read / update / delete per area ───
// Built from a role's granted permissions (the same ones the API checks), so it can't drift.

export const ACCESS_OPS = ['create', 'read', 'update', 'delete'] as const;
export type AccessOp = (typeof ACCESS_OPS)[number];

export interface AccessArea {
  key: string;
  label: string;
  /** What create / read / update / delete mean here. Absent: the area has no such action. */
  ops: Partial<Record<AccessOp, { label: string; any: readonly Permission[]; own?: Permission }>>;
}

export const ACCESS_AREAS: readonly AccessArea[] = [
  {
    key: 'sessions',
    label: 'Calendar & appointments',
    ops: {
      create: { label: 'Book sessions (saved to Clockify)', any: ['appointments.create'] },
      read: { label: 'See sessions', any: ['appointments.read'], own: 'appointments.read_own' },
      update: { label: 'Edit sessions (saved to Clockify)', any: ['appointments.edit'] },
      delete: { label: 'Delete sessions in Clockify', any: ['appointments.delete'] },
    },
  },
  {
    key: 'sync',
    label: 'Clockify sync',
    ops: { update: { label: 'Sync now', any: ['clockify.sync'] } },
  },
  {
    key: 'clients',
    label: 'Clients',
    ops: {
      create: { label: 'Add clients (also made in Clockify)', any: ['clients.create'] },
      read: { label: 'See clients', any: ['clients.read'] },
      update: { label: 'Care status and services taken', any: ['clients.edit'] },
    },
  },
  {
    key: 'help',
    label: 'Procedures & guides',
    ops: { read: { label: 'See the scheduling procedures or the Knowledge center', any: ['procedures.read', 'knowledge.read'] } },
  },
  {
    key: 'services',
    label: 'Services & disciplines',
    ops: {
      create: { label: 'Add disciplines', any: ['services.edit'] },
      read: { label: 'See services', any: ['services.read'] },
      update: { label: 'Service type and discipline', any: ['services.edit'] },
      delete: { label: 'Delete disciplines', any: ['services.edit'] },
    },
  },
  {
    key: 'staff',
    label: 'Staff',
    ops: {
      read: { label: 'See staff', any: ['staff.read'] },
      update: { label: 'Active, details, hours, services, account link', any: ['staff.edit'] },
    },
  },
  {
    key: 'staff_hours',
    label: 'Therapists’ hours',
    ops: { update: { label: 'Weekly hours', any: ['staff.edit', 'staff.hours'] } },
  },
  {
    key: 'staff_scheduling',
    label: 'Therapists’ scheduling details',
    ops: { update: { label: 'Services, weekly hours limits, where they work, booking status, day they joined', any: ['staff.edit', 'staff.scheduling'] } },
  },
  {
    key: 'time_off',
    label: 'Time off',
    ops: {
      create: { label: 'Request time off (own) or add it to a profile', any: ['staff.edit', 'time_off.edit'], own: 'time_off.request' },
      read: { label: 'See everyone’s requests', any: ['time_off.approve', 'time_off.read'] },
      update: { label: 'Approve or decline requests', any: ['time_off.approve'] },
    },
  },
  {
    key: 'locations',
    label: 'Locations',
    ops: {
      create: { label: 'Add locations, units and rooms', any: ['locations.edit'] },
      read: { label: 'See locations and rooms', any: ['locations.read'] },
      update: { label: 'Rooms, capacity, hours and clinic holidays', any: ['locations.edit'] },
      delete: { label: 'Remove locations, units and rooms', any: ['locations.edit'] },
    },
  },
  {
    key: 'scheduling',
    label: 'Scheduling',
    ops: {
      create: { label: 'Add agreed schedules (goals) and drafts', any: ['schedule.plan'] },
      read: { label: 'See agreed schedules and draft weeks', any: ['schedule.plan'] },
      update: { label: 'Change them (publishing to Clockify is its own tick)', any: ['schedule.plan'] },
      delete: { label: 'End or remove them', any: ['schedule.plan'] },
    },
  },
  {
    key: 'billable',
    label: 'Billable or non-billable',
    ops: { read: { label: 'Whether a session is billable', any: ['billing.status'] } },
  },
  {
    key: 'billing',
    label: 'Dollar values',
    ops: {
      read: { label: 'Session amounts, rates and price groups', any: ['billing.read'] },
      update: { label: 'Client price groups', any: ['billing.edit'] },
    },
  },
  {
    key: 'access',
    label: 'Accounts & access',
    ops: {
      create: { label: 'Invite people', any: ['users.manage'] },
      read: { label: 'See who has which access', any: ['users.manage', 'settings.read'] },
      update: { label: 'Change roles, and what each role can do', any: ['users.manage'] },
      delete: { label: 'Turn accounts off, cancel invites', any: ['users.manage'] },
    },
  },
  {
    key: 'audit',
    label: 'Audit log',
    ops: { read: { label: 'See the audit log', any: ['audit.read'] } },
  },
];

/** 'yes', 'own' (only their own records), 'no', or 'n/a' when the area has no such action. */
export type AccessLevel = 'yes' | 'own' | 'no' | 'n/a';

export function accessLevel(granted: readonly Permission[], area: AccessArea, op: AccessOp): AccessLevel {
  const o = area.ops[op];
  if (!o) return 'n/a';
  if (canAny(granted, o.any)) return 'yes';
  if (o.own && canAny(granted, [o.own])) return 'own';
  return 'no';
}

// ─── Accounts and invites (Access section of a staff profile; owner and admin only) ───

export const INVITE_TTL_DAYS = 7;
/** A password reset link opens an account that's in use, so it lasts much less. */
export const PASSWORD_RESET_TTL_HOURS = 24;

const email = z.string().trim().toLowerCase().email().max(254);

export const staffAccountSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  email: z.string(),
  role: z.enum(ROLES),
  isActive: z.boolean(),
  lastLoginAt: z.string().nullable(),
});
export type StaffAccount = z.infer<typeof staffAccountSchema>;

export const staffInviteSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  role: z.enum(ROLES),
  createdAt: z.string(),
  expiresAt: z.string(),
  expired: z.boolean(),
});
export type StaffInvite = z.infer<typeof staffInviteSchema>;

export const staffAccessSchema = z.object({
  staffId: z.string().uuid(),
  /** The app account linked to this staff member, or null. */
  account: staffAccountSchema.nullable(),
  /** An invite not yet accepted or cancelled (possibly expired), or null. */
  invite: staffInviteSchema.nullable(),
  /** Their email, saved to invite them later (also saved when an invite is sent), or null. */
  savedEmail: z.string().nullable(),
});
export type StaffAccess = z.infer<typeof staffAccessSchema>;

/** Save (or clear, with null or '') the staff member's email without inviting them. */
export const staffEmailSaveSchema = z.object({ email: z.union([z.literal('').transform(() => null), email]).nullable() });
export type StaffEmailSave = z.input<typeof staffEmailSaveSchema>;

export const inviteCreateSchema = z.object({ email, role: z.enum(ROLES) });
export type InviteCreate = z.infer<typeof inviteCreateSchema>;

export const inviteCreateResultSchema = z.object({
  access: staffAccessSchema,
  /** False when email isn't set up on the server or sending failed: share `link` by hand then. */
  emailSent: z.boolean(),
  /** The invite link (secret: anyone with it can create the account). */
  link: z.string(),
});
export type InviteCreateResult = z.infer<typeof inviteCreateResultSchema>;

/** Change a linked account: its role, or turn it off / on. */
export const accountUpdateSchema = z
  .object({ role: z.enum(ROLES).optional(), isActive: z.boolean().optional() })
  .refine((u) => u.role !== undefined || u.isActive !== undefined, { message: 'Pick a change.' });
export type AccountUpdate = z.infer<typeof accountUpdateSchema>;

// Public: the one-time link page (invite, set-up and password reset). The token travels in the body, never the URL path or query.
const token = z.string().min(20).max(200);
export const inviteTokenSchema = z.object({ token });
/** `reset`: the account already has a password and this link replaces it. */
export const invitePreviewSchema = z.object({ email: z.string(), name: z.string(), expiresAt: z.string(), reset: z.boolean() });
export type InvitePreview = z.infer<typeof invitePreviewSchema>;
export const inviteAcceptSchema = z.object({ token, name: z.string().trim().min(1).max(200), password: passwordSchema });
export type InviteAccept = z.infer<typeof inviteAcceptSchema>;
