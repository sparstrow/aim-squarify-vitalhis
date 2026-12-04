import { z } from 'zod';

/** Every API error has this shape. Messages are safe to show and never contain PHI. */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
