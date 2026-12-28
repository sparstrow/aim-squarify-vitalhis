import { z } from 'zod';
import { ROLES } from './rbac.ts';

// ─── Users page (users.manage): every app account, connected to a staff member or not ───

export const userNameSchema = z.string().trim().min(1).max(200);
const userEmailSchema = z.string().trim().toLowerCase().email().max(254);

/** waiting: hasn't chosen a password yet, so can't sign in. off: turned off. */
export const USER_STATUSES = ['active', 'waiting', 'off'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const userAccountSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  email: z.string(),
  role: z.enum(ROLES),
  status: z.enum(USER_STATUSES),
  lastLoginAt: z.string().nullable(),
  /** Staff members connected to this account (on the Staff page). */
  staff: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  /** When the open set-up link (waiting) or password reset link stops working; null when there is none. */
  linkExpiresAt: z.string().nullable(),
});
export type UserAccount = z.infer<typeof userAccountSchema>;

/** An open invite sent from a staff profile: there's no account until they accept it. */
export const userStaffInviteSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  role: z.enum(ROLES),
  expiresAt: z.string(),
  staff: z.object({ id: z.string().uuid(), name: z.string() }),
});
export type UserStaffInvite = z.infer<typeof userStaffInviteSchema>;

export const usersResponseSchema = z.object({ users: z.array(userAccountSchema), invites: z.array(userStaffInviteSchema) });
export type UsersResponse = z.infer<typeof usersResponseSchema>;

export const userCreateSchema = z.object({ name: userNameSchema, email: userEmailSchema, role: z.enum(ROLES) });
export type UserCreate = z.infer<typeof userCreateSchema>;

export const userLinkResultSchema = z.object({
  user: userAccountSchema,
  /** False when email isn't set up on the server or sending failed: share `link` by hand then. */
  emailSent: z.boolean(),
  /**
   * The set-up or password reset link (secret: anyone with it can choose the password).
   * Null for a reset link that was emailed: only the account's owner gets that one.
   */
  link: z.string().nullable(),
  /** True for a password reset link: the account already has a password. */
  reset: z.boolean(),
});
export type UserLinkResult = z.infer<typeof userLinkResultSchema>;

export const userUpdateSchema = z
  .object({ name: userNameSchema.optional(), role: z.enum(ROLES).optional(), isActive: z.boolean().optional() })
  .refine((u) => Object.values(u).some((v) => v !== undefined), { message: 'Pick a change.' });
export type UserUpdate = z.infer<typeof userUpdateSchema>;

/** Anyone signed in may change their own name; never their own role or access. */
export const ownNameSchema = z.object({ name: userNameSchema }).strict();
export type OwnName = z.infer<typeof ownNameSchema>;
