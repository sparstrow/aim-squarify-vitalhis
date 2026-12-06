# Access: roles, invites and dollar values

## Overview
Each person who signs in has one **role**. Owners and admins give roles from a staff member's profile on the **Staff** page.

### Roles
| Role | For | Can |
|---|---|---|
| **Owner** | Clinic owners | Everything, including giving and taking away Owner access. |
| **Admin** | Office managers | Everything except changing Owner accounts or making someone an Owner. |
| **Accountant** | Billing | Everything a Scheduler can do, plus dollar values: session amounts, service and client rates, and price groups. Can set clients' price groups. |
| **Scheduler** | Front desk | Calendar and appointments (see and edit), clients (care status, services taken), services and staff (see only), Clockify sync. **No dollar values anywhere.** |
| **Therapist** (`staff`) | Therapists | Only their own sessions (via the staff member their account is linked to), without amounts. |

The full create / read / update / delete table is in the app: **Staff → Roles & access**, or **What each role can do** in a profile's Access section. It is built from `packages/shared/src/access.ts` (`ACCESS_AREAS`), which uses the same permissions the API checks, so it always matches what's enforced.

| Area | Action | Owner | Admin | Accountant | Scheduler | Therapist |
|---|---|---|---|---|---|---|
| Calendar & appointments | R see sessions | ✓ | ✓ | ✓ | ✓ | own only |
| | U edit sessions (to Clockify) | ✓ | ✓ | ✓ | ✓ | – |
| | D delete sessions in Clockify | ✓ | ✓ | – | – | – |
| Clockify sync | U sync now | ✓ | ✓ | ✓ | ✓ | – |
| Clients | R see clients | ✓ | ✓ | ✓ | ✓ | – |
| | U care status, services taken | ✓ | ✓ | ✓ | ✓ | – |
| Services & disciplines | C add disciplines | ✓ | ✓ | – | – | – |
| | R see services | ✓ | ✓ | ✓ | ✓ | – |
| | U type and discipline | ✓ | ✓ | – | – | – |
| | D delete disciplines | ✓ | ✓ | – | – | – |
| Staff | R see staff | ✓ | ✓ | ✓ | ✓ | – |
| | U active, services offered, account link | ✓ | ✓ | – | – | – |
| Dollar values | R amounts, rates, price groups | ✓ | ✓ | ✓ | – | – |
| | U client price groups | ✓ | ✓ | ✓ | – | – |
| Accounts & access | C invite people | ✓ | ✓ | – | – | – |
| | R who has which access | ✓ | ✓ | – | – | – |
| | U change roles | ✓ | ✓ | – | – | – |
| | D turn accounts off, cancel invites | ✓ | ✓ | – | – | – |
| Audit log | R see the audit log | ✓ | ✓ | – | – | – |

Sessions and clients come from Clockify, so nobody creates them in the app.

### Access section (staff profile; owner and admin only)
- **No account:** **Invite to VitalHIS** asks for an email and a role, then sends the invite.
  - If email isn't set up on the server, nothing is sent. The dialog shows the link to copy and send by hand. It is shown once and not stored.
- **Invited:** shows the email, the role, when it was sent and when it expires.
  - **Send a new invite** replaces the old one, and the old link stops working.
  - **Cancel invite** also stops the link working.
  - An expired invite says so.
- **Account:**
  - Shows the name, email and last sign-in.
  - A **Role** select, which takes effect on their next request.
  - **Turn off account** (asks first) signs them out everywhere and blocks sign-in. **Turn account back on** undoes it. Nothing is deleted.
  - You can't change your own access, and only an owner can change an Owner account.

**Nobody else sees roles.** The Access section isn't shown without `users.manage`. The sidebar shows the role under your name only for owners and admins; everyone else sees their email.

### Accepting an invite (`/accept-invite`)
The email holds a link `…/accept-invite#token=…`.
- The page reads the token, removes it from the address bar, and shows the invited email (read-only) with the staff member's name filled in.
- The person sets their name and a password, entered twice, at least 8 characters.
- **Create account** makes the account with the invited role, links it to the staff member, and signs them in.
- A used, cancelled, replaced or expired link shows "This invite link can't be used".

### Dollar values
Without `billing.read`, which applies to Schedulers and Therapists, the API leaves dollar values out. The web app hides the matching columns and sections:
- **Appointments:**
  - `amountCents` is null and the billable total is 0.
  - Sorting by amount falls back to newest first.
  - The Amount column and the "$ billable" total are hidden.
- **Appointment details:** no amount. "Billable" still shows.
- **Clients:**
  - `priceGroup`, `suggestedPriceGroup` and `rates` are left out, and `rateMatch` is `none`.
  - The price group, rate match and price check facets are empty.
  - Filtering or grouping by them returns 403 `billing_only`.
  - The web app removes those conditions from saved views and links.
  - The Price group column, filters and group-bys are hidden.
- **Client pane:** the Price group and rates section is hidden.
- **Services:** rates are `{}`, there are no price groups, and the rate check is zeroed. The rate columns and the price-group card are hidden.
- **Price group changes** need `billing.edit`. That covers `/api/price-groups`, `PUT /clients/:id/price-group`, bulk edit with `priceGroupId`, and "assign from Clockify rates".

## Data model (`apps/api/migrations/0014_roles_invites.sql`)
- `roles`: adds `accountant` and `scheduler`. `staff` is now labelled Therapist.
- `user_invites`: `staff_id`, `email` (lower-case), `role`, `token_hash` (SHA-256 of the link's token; the token itself isn't stored), `invited_by`, `expires_at` (7 days), `accepted_at` / `accepted_user_id`, `revoked_at`, timestamps.
  - A staff member has at most one open invite.
- Accepting an invite inserts into `users` and sets `staff.user_id`.

Permissions are in `packages/shared/src/rbac.ts`: `billing.read`, `billing.edit` and `users.manage` are new. `canAssignRole` holds the owner-only rule.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/staff/:id/access` | `users.manage` | `{ staffId, account, invite }`. `account` is `{ id, name, email, role, isActive, lastLoginAt }` or null. `invite` is `{ id, email, role, createdAt, expiresAt, expired }` or null. |
| POST | `/api/staff/:id/invite` | `users.manage` | Body `{ email, role }`. Returns 201 `{ access, emailSent, link }`. 409 `already_linked` / `email_taken`; 403 `owner_only`. Replaces an open invite. |
| DELETE | `/api/staff/:id/invite` | `users.manage` | Cancels the open invite. 404 if there is none. |
| PATCH | `/api/staff/:id/account` | `users.manage` | Body `{ role?, isActive? }`. 403 `self` for your own account, 403 `owner_only`. Turning an account off revokes its sessions. |
| POST | `/api/invites/inspect` | public, rate limited | Body `{ token }`. Returns `{ email, name, expiresAt }`, or 404 `invite_invalid`. |
| POST | `/api/invites/accept` | public, rate limited | Body `{ token, name, password }`. Creates the account, links it, signs in (sets the session cookie) and returns the session. 404 `invite_invalid`, 409 `email_taken`. |

The token travels only in POST bodies, never in a URL path or query. Error messages never repeat what was sent.

**Email:** set `SMTP_URL` (e.g. `smtps://user:pass@smtp.example.com:465`), `MAIL_FROM` and `APP_URL` (where the web app is served; defaults to the first `WEB_ORIGIN`). Without `SMTP_URL`, invites aren't emailed and the link is shown to the owner or admin. The email holds a link only: no names, roles or PHI.

## Access & audit
- Audited, with ids, roles and counts only (never emails, names or tokens):
  - `invite.created` `{ inviteId, role, emailSent, replacedInvite }`.
  - `invite.revoked`.
  - `invite.accepted`, together with `user.created` `{ role, via: 'invite' }`, `staff.updated` `{ changed: ['user'], via: 'invite' }` and `auth.login.succeeded` `{ via: 'invite' }`.
  - `invite.rejected` `{ reason }` for bad or expired links.
  - `user.role_changed` `{ from, to, staffId }`.
  - `user.deactivated` `{ staffId, sessionsRevoked }`.
  - `user.reactivated`.
- Refused role changes write `access.denied`.
- Account emails and roles are workforce data, not PHI, so reading the Access section isn't audited.
- Tests: `apps/api/test/access.test.ts`.

## Notes
- Therapists still see only their own sessions.
- Scheduler doesn't include deleting sessions in Clockify or editing services and staff. To change what a role can do, edit `GRANTS` in `rbac.ts`. The matrix updates with it.
- There's no password reset by email yet. An owner can reset a password with `pnpm user:update`.
