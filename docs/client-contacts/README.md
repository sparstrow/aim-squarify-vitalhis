# Parents and contacts

## Overview
A pediatric clinic writes to parents, not to the child. Each client can list its **parents and contacts**: a name, an optional relationship (Mother, Father, Guardian, Grandparent, Caregiver, or anything typed), an optional email and an optional phone number. A client can have as many as the family needs.

- **Where:** the client details pane (Clients page, click a row) and the card at the top of the profile, in **Parents and contacts**. Add, Edit (pencil), Remove (bin). Each email is a mail link and each phone number a call link, both with a copy button. The Clients search and table don’t use phone numbers.
- **Search:** the Clients page search now also matches parents' **names and emails** (any case, part of the text is enough). Paste the address from a parent's email to find their child. Its placeholder reads "Name, parent or email…", with an ⓘ beside it.
- **Clients table:** **Parent name** and **Parent email** columns show each client's first contact (oldest added), with **+N** beside the name when there are more. "None added" when there is no contact, "No email" when the contact has none. The columns can be hidden, moved or pinned like any other (Display). They are not part of the Excel export.
- States: loading skeleton, empty ("None yet."), error with retry. Without `clients.edit` the list is read-only; without `clients.read` the client pages aren't shown at all.

## Data model (`apps/api/migrations/0044_client_contacts.sql`)
`client_contacts`: `id`, `client_id`, `name` (1–120), `relationship` (≤40, optional), `email` (≤254, optional, must look like an email), `phone` (≤40, optional, added in `0076_contact_phone.sql`), `created_by`, `updated_by`, timestamps, `deleted_at` (soft delete). Indexes on `client_id` and `lower(email)`.

Shared: `clientContactSchema`, `clientContactInputSchema` (trims; empty relationship, email or phone = none; a phone needs 7+ digits, with spaces, `+ ( ) . -` and an `x`/`ext.` extension allowed), `CONTACT_RELATIONSHIPS` (`packages/shared/src/client-contacts.ts`).

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/clients/:id/contacts` | `clients.read` | `{ contacts: [{ id, name, relationship, email, phone }] }`, oldest first. 404 for an unknown client. |
| POST | `/api/clients/:id/contacts` | `clients.edit` | Body `{ name, relationship, email, phone }`. 201 with the list. 400 on a bad email or phone (the value is never echoed). |
| PUT | `/api/clients/:id/contacts/:contactId` | `clients.edit` | Same body. Returns the list. 404 if the contact isn't this client's. |
| DELETE | `/api/clients/:id/contacts/:contactId` | `clients.edit` | Soft delete. Returns the list. |
| POST | `/api/clients/query` | `clients.read` | `search` also matches live contacts' names and emails. Each client also has `contact: { name, email } \| null` (the oldest live contact) and `contactCount`. |

## Access & audit
- PHI. Owners, admins, schedulers and accountants have `clients.read`/`clients.edit` by default; the Staff role has neither.
- Audit (ids and counts only, never names, emails or numbers): `client.contacts_viewed` `{ count }`, `client.contact_created` `{ contactId, hasEmail, hasPhone }`, `client.contact_updated` `{ contactId, changed }`, `client.contact_deleted` `{ contactId }`. The list, which now carries each client's first contact, and its search keep auditing `clients.viewed` (row count, `searched: true`), never names, emails or the text.

## Notes
- Tests: `apps/api/test/client-contacts.test.ts`.
- Kept in VitalHIS only; nothing is written to Clockify.
