# Access: roles, invites and dollar values

## Overview
Each person who signs in has one **role**. Owners and admins add people and give roles on the **Users** page (Settings → Organization, `/settings/users`) or from a staff member's profile on the **Staff** page, and decide what each role can do on the **Roles & access** page (`/settings/roles`).

### Roles (defaults; editable on Roles & access)
| Role | For | Can by default |
|---|---|---|
| **Owner** | Clinic owners | Everything, including giving and taking away Owner access. |
| **Admin** | Office managers | Everything except changing Owner accounts or making someone an Owner. |
| **Admin (no billing)** (`admin_no_billing`) | Office managers who don't handle billing | Everything an Admin can, **without dollar values or whether a session is billable, anywhere**. It can never be given them (see [below](#admin-no-billing)). |
| **Accountant** | Billing | Everything a Scheduler can do, plus dollar values: session amounts, service and client rates, and price groups. Can set clients' price groups. |
| **Scheduler** | Front desk and scheduling coordinator | Calendar and appointments (see, book and edit), clients (care status, services taken), services and staff (see only), Clockify sync, approving time off, and the scheduling assistant (plan and publish). **No dollar values anywhere.** Sees and sets billable / non-billable. |
| **Therapist** (`staff`) | Therapists | Only their own sessions and weekly recurring sessions (via the staff member their account is linked to), without amounts. The Knowledge center shows them only the guides they can use; not the Scheduling procedures. |

### Roles & access page (`/settings/roles`; owner and admin only)
Open it from **Settings** in the menu, the **Roles & access** button on the Users page, or **What each role can do** in a profile's Access section.
- A grid of permissions (rows, grouped by area) by role (columns). Tick or untick, then **Save changes**; **Discard** drops unsaved ticks. Changed cells are highlighted, and closing the tab with unsaved ticks asks first.
- Each column shows how many active accounts have the role, and **Default** when it differs from the defaults below.
- Some permissions need others: ticking **Edit clients** also ticks **See clients**, and unticking **See clients** also unticks **Edit clients**. The same for sessions, services, staff and dollar values, and **Manage accounts and access** needs **See staff** (the Access section is on staff profiles). The server applies the same rule.
- **Owner** is locked: it always has every permission, so there is always someone who can fix the others.
- You can't take **Manage accounts and access** (or **See staff**, which it needs) away from your own role. An owner can take it away from Admin.
- Changes apply on everyone's next request: permissions are read with the session on every request, so nobody has to sign out.
- Below the grid, **What that means: create, read, update, delete** turns the ticks (unsaved ones included) into a C/R/U/D table per area. It is built from `ACCESS_AREAS` in `packages/shared/src/access.ts`.

The defaults (`DEFAULT_GRANTS` in `packages/shared/src/rbac.ts`, seeded by migration 0015, with 0017 and 0018 adding locations and time off, 0022 booking, 0024 scheduling, 0047 data export, 0058 Ask VitalHIS, and 0060 Admin (no billing) and billable status). **Admin (no billing)** is the Admin column without the two billing areas:

| Area | Action | Owner | Admin | Accountant | Scheduler | Therapist |
|---|---|---|---|---|---|---|
| Calendar & appointments | R see sessions | ✓ | ✓ | ✓ | ✓ | own only |
| | U edit sessions (to Clockify) | ✓ | ✓ | ✓ | ✓ | – |
| | D delete sessions in Clockify | ✓ | ✓ | – | – | – |
| Clockify sync | U sync now | ✓ | ✓ | ✓ | ✓ | – |
| Clients | R see clients | ✓ | ✓ | ✓ | ✓ | – |
| | U care status, services taken | ✓ | ✓ | ✓ | ✓ | – |
| Procedures & guides | R Knowledge center (`knowledge.read`), only the guides for what the role can use; migration 0101 | ✓ | ✓ | ✓ | ✓ | own only |
| | R Scheduling procedures (`procedures.read`) | ✓ | ✓ | ✓ | ✓ | – |
| Data export | R export tables to Excel (`data.export`, plus the table's own read permission) | ✓ | ✓ | – | – | – |
| Services & disciplines | C add disciplines | ✓ | ✓ | – | – | – |
| | R see services | ✓ | ✓ | ✓ | ✓ | – |
| | U type and discipline | ✓ | ✓ | – | – | – |
| | D delete disciplines | ✓ | ✓ | – | – | – |
| Staff | R see staff | ✓ | ✓ | ✓ | ✓ | – |
| | U active, details, hours, services, account link | ✓ | ✓ | – | – | – |
| Time off | C request own time off | ✓ | ✓ | – | – | own only |
| | U approve or decline requests | ✓ | ✓ | – | ✓ | – |
| Scheduling | C R U D agreed schedules (goals) and drafts (`schedule.plan`) | ✓ | ✓ | – | ✓ | – |
| | Publish a week to Clockify (`schedule.publish`, needs `schedule.plan` and booking) | ✓ | ✓ | – | ✓ | – |
| Billable or non-billable | R whether a session is billable (`billing.status`; setting it also needs booking or editing) | ✓ | ✓ | ✓ | ✓ | ✓ |
| Dollar values | R amounts, rates, price groups | ✓ | ✓ | ✓ | – | – |
| | U client price groups | ✓ | ✓ | ✓ | – | – |
| Accounts & access | C invite people | ✓ | ✓ | – | – | – |
| | R who has which access | ✓ | ✓ | – | – | – |
| | U change roles | ✓ | ✓ | – | – | – |
| | D turn accounts off, cancel invites | ✓ | ✓ | – | – | – |
| Ask VitalHIS | R ask questions (`ai_chat.use`; answers follow the role's other permissions) | ✓ | ✓ | ✓ | ✓ | ✓ |
| Audit log | R see the audit log | ✓ | ✓ | – | – | – |

Sessions and clients come from Clockify, so nobody creates them in the app.

### Users page (`/settings/users`; owner and admin only)
Everyone who can sign in, connected to a staff member or not, with search and the tabs All, Active, Waiting and Turned off. Open it from **Settings** in the menu or the **Users** button on the Staff page.
- **Add user** asks for a name, email and role, and lists what the role can do now. The account is made right away, without a password, so it can be connected to a staff member at once (the **App account** column and pane on the Staff page, unchanged).
- The person chooses their own password with a one-time link, good for 7 days. It's emailed, or shown once to copy if email isn't set up or failed.
- **Password reset link:** see below.
- **Statuses:** Active; Waiting (no password yet, with the link's end date); Turned off; Invited (an open invite from a staff profile, with no account until it's accepted).
- A therapist who isn't connected shows an amber **Connect on Staff**.
- Click a name to change the name or role (Save / Cancel), get a **New set-up link** (the old one stops), **Turn off account** / turn it back on, or **Remove**. Remove is only for accounts without a password yet: it stops the link, disconnects staff and frees the email.
- On your own account you can change only your name (`PUT /api/auth/name`, also **Change name** in everyone's account menu). Owner accounts are view only for an admin.
- Email can't be changed here: remove and re-add someone who is waiting, or use `pnpm user:update`.

### Password reset links
For an account that already has a password: click the name on the Users page, then **Password reset link**.
- The link is emailed to the account's address and works once, for **24 hours**. When it was emailed, nobody else sees it: the API doesn't return it.
- Only if email isn't set up or the send failed is it shown once to the sender, to copy and pass on. Whoever holds it can sign in as that person, so the audit log records who made it.
- Nothing changes until it's used: the current password keeps working. A newer link stops the older one.
- Using it (`/accept-invite`, headed **Choose a new password**) sets the password, clears a lockout, signs out every other session and signs the person in. Name and role don't change.
- An open link stops working if the account is turned off, its role changes, or its password is changed with `pnpm user:update`.
- It takes the same access as giving the account's role (an admin can't reset an owner), and nobody can make one for their own account.
- There's no "Forgot password" on the sign-in page: an owner or admin sends the link.

### Access section (staff profile; owner and admin only)
- **No account:** **Invite to VitalHIS** asks for an email and a role, then sends the invite.
- **Saved email (invite later):** without an account, the section shows the staff member's saved email with **Add email** / **Change**. Saving sends nothing. With an email saved, the button reads **Invite now** and the invite form starts with it. Sending an invite saves its address too. Leave the field empty to remove it.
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

**Nobody else sees roles.** The Access section and the Roles & access page aren't shown without `users.manage`. The account button in the top bar (and the menu drawer on a phone) shows the role under your name only for owners and admins; everyone else sees their email.

### Accepting an invite (`/accept-invite`)
The email holds a link `…/accept-invite#token=…`.
- The page reads the token, removes it from the address bar, and shows the invited email (read-only) with the staff member's name filled in.
- The person sets their name and a password, entered twice, at least 8 characters.
- **Create account** makes the account with the invited role, links it to the staff member, and signs them in.
- A used, cancelled, replaced or expired link shows "This link can't be used".

### Admin (no billing)
The role can manage people and roles, so hiding billing isn't enough on its own. The server also refuses every way to get it back:
- The role can't hold a billing permission, whoever ticks it (`NEVER_GRANTED`; 403 `never_granted`). A stray database row is ignored.
- Nobody can tick or untick a billing permission they don't hold, for any role (`grantBlocked`; 403 `billing_only`). Those boxes are greyed out, and **Default** leaves them alone.
- **Giving a role** (an invite, a new account, a set-up link, a role change) takes holding every permission that role holds now (`canAssignRole`; 403 `more_access`), so nobody gets more access through a second account. Seeing all sessions covers seeing one's own.
  - By default every role but its own holds `billing.status`, so Admin (no billing) can't invite schedulers or therapists: an owner or admin does. To let it invite therapists, untick **See billable or non-billable** for Therapist.
- **Changing an account** (turn off or on, remove, link to staff, enter the last day that turns it off) is looser, so it can still shut off a leaver's account: only accounts whose role holds `billing.read` are refused (`canManageAccount`; 403 `billing_only`).
- As for everyone, you can't change your own role.

### Billable or non-billable
Without `billing.status` (by default only Admin (no billing)):
- **Sessions:** `billable` is null and the tab counts are 0. The Billable column, badge, tabs, filter, group-by, switch and bulk-edit field are hidden.
- Asking for a billable tab, filter, group or export column, or sending `billable` when booking or editing, returns 403 `billing_only`. Sorting by it falls back to newest first.
- **Booking** makes a billable session. **Editing** keeps what the session had.
- **Tag names** lose the words: "Cancellation - 24hr Notice (Non-Billable)" shows as "Cancellation - 24hr Notice". A tag that says nothing else ("Invoice: Non-Billable") is hidden and stays on the session when it's edited. Filters, counts and exports use the shown names (`apps/api/src/lib/billing-tags.ts`).
- The audit log still lists `billable` among the fields an edit changed, never its value.

### Dollar values
Without `billing.read` (by default Admin (no billing), Schedulers and Therapists), the API leaves dollar values out. The web app hides the matching columns and sections:
- **Appointments:**
  - `amountCents` is null and the billable total is 0.
  - Sorting by amount falls back to newest first.
  - The Amount column and the "$ billable" total are hidden.
- **Appointment details:** no amount. "Billable" still shows with `billing.status`.
- **Clients:**
  - `priceGroup`, `suggestedPriceGroup` and `rates` are left out, and `rateMatch` is `none`.
  - The price group, rate match and price check facets are empty.
  - Filtering or grouping by them returns 403 `billing_only`.
  - The web app removes those conditions from saved views and links.
  - The Price group column, filters and group-bys are hidden.
- **Client pane:** the Price group and rates section is hidden.
- **Services:** rates are `{}`, there are no price groups, and the rate check is zeroed. The rate columns and the price-group card are hidden.
- **[Invoices](../invoices/README.md)** have three permissions: see (`invoices.read`), prepare (`invoices.prepare`) and send (`invoices.send`). Each includes the ones before it, and seeing dollar values, sessions and clients. Never for Admin (no billing).
- **Price group changes** need `billing.edit`. That covers `/api/price-groups`, `PUT /clients/:id/price-group`, bulk edit with `priceGroupId`, and "assign from Clockify rates".

## Data model (`apps/api/migrations/0014_roles_invites.sql`, `0015_role_permissions.sql`)
- `roles`: adds `accountant` and `scheduler`. `staff` is now labelled Therapist.
- `user_invites`: `staff_id`, `email` (lower-case), `role`, `token_hash` (SHA-256 of the link's token; the token itself isn't stored), `invited_by`, `expires_at` (7 days; 24 hours for a reset link), `accepted_at` / `accepted_user_id`, `revoked_at`, timestamps.
  - A staff member has at most one open invite.
- Accepting an invite inserts into `users` and sets `staff.user_id`.
- `0104_password_reset_links.sql`: `user_invites.purpose`, `setup` (invites and set-up links) or `reset` (a password reset link, always for a `user_id`).
- `0059_users_page.sql`: `users.password_hash` may be null (no password chosen yet; sign-in is refused like a wrong password). `user_invites` points at either `staff_id` (an invite) or `user_id` (the set-up link of an account), never both, with at most one open link per account.
- `0060_admin_no_billing.sql`: the `admin_no_billing` role with its permissions, and `billing.status` for every other role (they could all see billable before).
- `staff.email` (`0040_staff_email.sql`, lower-case, nullable): the saved email to invite later. Workforce contact data, not PHI.
- `role_permissions`: (`role`, `permission`) pairs, plus `granted_by` and `created_at`. Seeded with the defaults. Rows for `owner` are ignored: the owner always has everything.

The permission keys, their labels (`PERMISSION_INFO`), what each needs (`PERMISSION_REQUIRES`) and the defaults are in `packages/shared/src/rbac.ts`. The session lookup (`apps/api/src/auth/sessions.ts`) reads the role's permissions on every request; `requirePermission` and the money checks use them. `canAssignRole` holds the rule for giving a role, `canManageAccount` the one for changing an account, `grantBlocked` the one for ticking billing.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/staff/:id/access` | `users.manage` | `{ staffId, account, invite, savedEmail }`. `account` is `{ id, name, email, role, isActive, lastLoginAt }` or null. `invite` is `{ id, email, role, createdAt, expiresAt, expired }` or null. |
| POST | `/api/staff/:id/invite` | `users.manage` | Body `{ email, role }`. Returns 201 `{ access, emailSent, link }`. 409 `already_linked` / `email_taken`; 403 `owner_only` / `more_access`. Replaces an open invite. |
| PUT | `/api/staff/:id/email` | `users.manage` | Body `{ email }` (`''` or null clears it). Saves the email without inviting; returns the access. 400 for a bad address, 404 unknown staff. |
| DELETE | `/api/staff/:id/invite` | `users.manage` | Cancels the open invite. 404 if there is none. |
| PATCH | `/api/staff/:id/account` | `users.manage` | Body `{ role?, isActive? }`. 403 `self` for your own account, 403 `owner_only`. Turning an account off revokes its sessions. |
| GET | `/api/users` | `users.manage` | `{ users: [{ id, name, email, role, status, lastLoginAt, staff, linkExpiresAt }], invites: [{ id, email, role, expiresAt, staff }] }`. `status` is `active`, `waiting` or `off`; `invites` are open staff invites. |
| POST | `/api/users` | `users.manage` | Body `{ name, email, role }`. Returns 201 `{ user, emailSent, link }`. 409 `email_taken` / `already_invited`; 403 `owner_only`. |
| POST | `/api/users/:id/link` | `users.manage` | A new set-up link, or a password reset link once the account has a password; the old one stops. 201 `{ user, emailSent, link, reset }`; `link` is null for a reset link that was emailed. 403 `self` / `owner_only` / `more_access` / `billing_only`, 409 `turned_off`. |
| PATCH | `/api/users/:id` | `users.manage` | Body `{ name?, role?, isActive? }`. Returns the user. 403 `self` / `owner_only`. |
| PUT | `/api/auth/name` | signed in | Body `{ name }`, nothing else. Changes the caller's own name and returns the session. 400 for a blank name. Refused for API keys. |
| DELETE | `/api/users/:id` | `users.manage` | Remove an account with no password yet (soft delete). 204; 409 `already_set_up`. |
| GET | `/api/roles` | `users.manage` | `{ roles: [{ role, label, description, permissions, defaults, locked, accounts }] }`. |
| PUT | `/api/roles` | `users.manage` | Body `{ grants: { scheduler?: [...], ... } }` replaces those roles' permissions (required ones are added). 403 `role_locked` for Owner, 403 `self_lockout` for removing `users.manage` from your own role, 403 `never_granted` / `billing_only` for billing ticks (see Admin (no billing)). Returns the roles. |
| POST | `/api/invites/inspect` | public, rate limited | Body `{ token }`. Returns `{ email, name, expiresAt, reset }`, or 404 `invite_invalid`. |
| POST | `/api/invites/accept` | public, rate limited | Body `{ token, name, password }`. Creates the account and links it (or, for a set-up or reset link, sets the password of the account; a reset ignores `name`), signs in (sets the session cookie) and returns the session. 404 `invite_invalid`, 409 `email_taken`. |

The token travels only in POST bodies, never in a URL path or query. Error messages never repeat what was sent.

**Email:** set `SMTP_URL` (e.g. `smtps://user:pass@smtp.example.com:465`), `MAIL_FROM` and `APP_URL` (where the web app is served; defaults to the first `WEB_ORIGIN`). Without `SMTP_URL`, invites aren't emailed and the link is shown to the owner or admin. The email holds a link only: no names, roles or PHI.

## Access & audit
- **Settings access** (`settings.access`): the whole Settings area (Users, Roles & access, Audit log, Holidays, Notifications and every Configuration page) needs it on top of each page's own permission. It is default-granted to Owner and Admin only (migration `0066_settings_access.sql`) and is in `NEVER_GRANTED` for Admin (no billing), so Roles & access refuses it there (`never_granted`) and nobody can take it from their own role (`self_lockout`). Admin (no billing) keeps `users.manage`, which still covers accounts and invites on a staff profile (`/api/staff/:id/...`) and reading `GET /api/roles` for the invite form. Routes behind Settings access: `/api/users*`, `PUT /api/roles`, `POST /api/roles/export`, `/api/audit-events*`, `PUT /api/settings`, `/api/notification-settings`, and holiday changes plus `GET /api/holidays/:id/sessions`.
- Audited, with ids, roles and counts only (never emails, names or tokens):
  - `invite.created` `{ inviteId, role, emailSent, replacedInvite }`.
  - `invite.revoked`.
  - `staff.email_saved` `{ cleared }` (never the address).
  - `invite.accepted`, together with `user.created` `{ role, via: 'invite' }`, `staff.updated` `{ changed: ['user'], via: 'invite' }` and `auth.login.succeeded` `{ via: 'invite' }`.
  - `invite.rejected` `{ reason }` for bad or expired links.
  - `user.password_reset_requested` `{ inviteId, role, emailSent, replacedInvite }` (who made a reset link).
  - `user.password_reset` `{ inviteId, sessionsRevoked }` (it was used), then `auth.login.succeeded` `{ via: 'password_reset' }`.
  - `user.role_changed` `{ from, to, staffId }` (no `staffId` from the Users page; the same for turning off and on).
  - `user.updated` `{ changed: ['name'] }` (plus `via: 'self'` for your own name) and `user.removed` `{ unlinkedStaffIds }`. Users page accounts also write `user.created` `{ role, via: 'app' }`, and `invite.created` / `invite.accepted` on the user.
  - `user.deactivated` `{ staffId, sessionsRevoked }`.
  - `user.reactivated`.
  - `role.permissions_changed` `{ role, added, removed }` (permission keys), one per changed role.
- Refused role changes and refused Roles & access edits write `access.denied`.
- Account emails and roles are workforce data, not PHI, so reading the Access section isn't audited.
- Tests: `apps/api/test/users.test.ts`, `apps/api/test/access.test.ts`, `apps/api/test/roles.test.ts`, `apps/api/test/admin-no-billing.test.ts`.

## Notes
- By default Therapists see only their own sessions. To let them see everyone's, tick **See all sessions** for Therapist on Roles & access.
- Roles themselves are fixed (Owner, Admin, Admin (no billing), Accountant, Scheduler, Therapist); only what they can do is editable. A new permission for a new feature needs a migration that grants it to the right roles.
- The web app refreshes your own permissions when you save, and everyone else's within 5 minutes or on reload. The server applies changes at once either way.
- Nobody can reset their own forgotten password from the sign-in page. Someone who manages accounts sends a reset link; a sole owner locked out uses `pnpm user:update`.
