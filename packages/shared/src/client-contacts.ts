import { z } from 'zod';

/**
 * Parents and guardians of a client (a pediatric clinic writes to the parents). Each has a name, an
 * optional relationship (Mother, Father, Guardian…), an optional email and an optional phone number. The Clients search also
 * matches their names and emails, so an email from a parent leads to the right client.
 */
export const CONTACT_NAME_MAX = 120;
export const CONTACT_RELATIONSHIP_MAX = 40;
export const CONTACT_EMAIL_MAX = 254;
export const CONTACT_PHONE_MAX = 40;
/** Kept as typed: digits with the usual punctuation and an optional extension, at least 7 digits. */
const isPhone = (v: string) => /^\+?[0-9 ().-]+( ?(x|ext\.?) ?[0-9]+)?$/i.test(v) && v.replace(/\D/g, '').length >= 7;
/** Suggestions for the relationship field; anything else may be typed. */
export const CONTACT_RELATIONSHIPS = ['Mother', 'Father', 'Guardian', 'Grandparent', 'Caregiver'] as const;

const trimmedOrNull = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v ? v : null));

export const clientContactSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  relationship: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
});
export type ClientContact = z.infer<typeof clientContactSchema>;

export const clientContactInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(CONTACT_NAME_MAX),
  relationship: trimmedOrNull(CONTACT_RELATIONSHIP_MAX),
  email: z
    .string()
    .trim()
    .max(CONTACT_EMAIL_MAX)
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || z.string().email().safeParse(v).success, 'Enter a valid email address.'),
  phone: z
    .string()
    .trim()
    .max(CONTACT_PHONE_MAX)
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || isPhone(v), 'Enter a valid phone number.'),
});
export type ClientContactInput = z.input<typeof clientContactInputSchema>;

export const clientContactsResponseSchema = z.object({ contacts: z.array(clientContactSchema) });
export type ClientContactsResponse = z.infer<typeof clientContactsResponseSchema>;
