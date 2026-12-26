import { z } from 'zod';
import { ROLES, PERMISSIONS } from './rbac.ts';

export const loginRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(1024),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

/** The signed-in user as the client sees them. Contains no PHI. */
export const sessionUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  name: z.string(),
  role: z.enum(ROLES),
  permissions: z.array(z.enum(PERMISSIONS)),
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

export const sessionResponseSchema = z.object({
  user: sessionUserSchema,
  /** Seconds of inactivity before the server ends the session (clinic setting); null = never for inactivity. */
  idleTimeoutSeconds: z.number().int().positive().nullable(),
});
export type SessionResponse = z.infer<typeof sessionResponseSchema>;

/** Password policy for accounts that can reach PHI. */
export const PASSWORD_MIN_LENGTH = 8;
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters.`)
  .max(1024);
