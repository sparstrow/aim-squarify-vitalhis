# Foundation: sign-in, sessions, roles, audit log

## Overview
The base every feature builds on: people sign in with email and password, get a role, and everything security-relevant is written to an append-only audit log. No clinic features yet.

Screens: **Sign in** (`/login`), **Audit log** (Settings → Organization, `/settings/audit-log`; anyone with `audit.read`). There is no home page: `/` opens the calendar, or the first page the person may open (`startPage`).

## App shell
One list of pages, groups and access: `packages/shared/src/app-menu.ts`. The menu, the phone's bar and the first page after signing in all come from it, by the person's **permissions** (never the role's name, since roles can be edited). Add a page there and its icon in `components/app-menu.tsx`. The API enforces access regardless.

- **Computers and tablets** (768px and up): a rail (76px) with each name under its icon. Calendar, Chat, Clients and Notes are links; **Sessions, Planning, Team, Billing, Clinic** and **Guides** open a list beside the rail. A group with one page the person may open is shown as that page; an empty one is left out. Rows share the window's height (39 to 52px) so everything fits a 625px window; a shorter one scrolls. Ask VitalHIS and Settings are at the bottom.
- **Phones:** a bar at the bottom with up to four pages and **More**, which holds the rest, Settings and the account. `phoneBarFor` picks them: Calendar first, Chat last, and between them Clients, then Invoices (who can see invoices but not plan schedules), Time off (who has no client list, such as a therapist), then Appointments, then the rest of the menu in order.
- **Counts:** new chats on Chat; requests waiting on Team, on Time off in its list, and on More on a phone.
- Tests: `apps/api/test/app-menu.test.ts` (every role, and access taken away).

## Data model (`apps/api/migrations/0001_foundation.sql`)
| Table | Purpose |
|---|---|
| `roles` | Valid role keys: `owner`, `admin`, `accountant`, `scheduler`, `staff` (shown as Therapist). What each role may do is stored in `role_permissions` and edited on the Roles & access page; see [access](../access/README.md). |
| `users` | People who sign in. Email stored lowercase, unique among non-deleted users. Argon2id password hash. Lockout counters. Soft delete (`deleted_at`). |
| `sessions` | One row per sign-in. Stores only the SHA-256 of the cookie token. `last_seen_at` drives the idle timeout; `expires_at` is the hard cap; `revoked_at` on sign-out/expiry. |
| `audit_log` | Append-only (a trigger blocks UPDATE, DELETE, TRUNCATE). Who, what, outcome, which record, IP, user agent, request id, PHI-free metadata. |
| `schema_migrations` | Applied migrations with checksums; edited migrations are refused. |

## API
| Method | Path | Access | Notes |
|---|---|---|---|
| POST | `/api/auth/login` | Public, 10/min per IP | Sets the session cookie. Same error for unknown email and wrong password. |
| POST | `/api/auth/logout` | Signed in | Revokes the session, clears the cookie. |
| GET | `/api/auth/session` | Signed in | Current user, permissions, idle timeout. Also keeps the session alive. |
| GET | `/api/audit-events?limit&before` | `audit.read` | Newest first, keyset pagination by id. |
| POST | `/api/audit-events/query` | `audit.read` | The Audit log page: `{ page, limit, upTo?, filter?, sort?, dir? }`, filtered and sorted on any column. `kind` (`changes`, `views`, `access`: the tabs above the log, sorted out by `auditKind` in `packages/shared/src/audit.ts`) can be filtered on too. `upTo` fixes the newest event so pages don't shift as new ones are written. POST keeps filter values out of URLs. Audited with count, page and filter field names. |
| GET | `/api/health` | Public | `ok` or `unavailable`, nothing else. |

All POST/PUT/PATCH/DELETE requests must send `x-vitalhis-csrf: 1`. Every response is `cache-control: no-store`. Errors are `{ error: { code, message } }` and never echo submitted values.

## Access & audit
- **Roles:** owner and admin can read the audit log; staff can't. Add permissions in `rbac.ts` as features need them, and grant them in a migration.
- **Sessions:** httpOnly, SameSite=Strict cookie (`__Host-vh_session` in production), cleared when the browser closes. Server idle timeout: a clinic setting, 15 min by default, 0 = off ([sign-in security](../settings/README.md#sign-in-security)); hard cap 12 h (`SESSION_MAX_HOURS`), except while the clinic has the timeout off. The client warns a minute before and signs out, sharing activity across tabs, and clears all cached data when the session ends. Signing in again brings each tab back to its page.
- **A page that can't open** (`components/error-page.tsx`, the router's `defaultErrorComponent`) asks the server whether the sign-in still counts. Ended: goes to the sign-in page by itself. Server not answering: says so, tries again every 10 seconds and opens the page once it can. Otherwise: Try again or Go home. The error's text is never shown.
- **Lockout:** 5 failed passwords locks the account for 15 min (`LOGIN_MAX_FAILURES`, `LOGIN_LOCKOUT_MINUTES`).
- **Audited events:** sign-in succeeded/failed/locked, sign-out, session expired, user created, email/password changed, audit log viewed, access denied. Failed sign-ins for unknown accounts don't store the typed email.
- **Transport:** in production the API refuses to start unless `COOKIE_SECURE=true` and `DATABASE_SSL=verify`.

## Notes
- Accounts are created by invite from a staff profile (see [access](../access/README.md)), or with `pnpm user:create`. A forgotten password is reset with a link from the Users page (see [access](../access/README.md)).
- Change an account's email and password with `pnpm user:update --from old@clinic.ca --email new@clinic.ca`. The new password is typed at a hidden prompt (or `VITALHIS_NEW_USER_PASSWORD`), never an argument. It clears any lockout, signs out all of that account's sessions, and writes a `user.credentials_changed` audit event (no email or password in it).
- Database is plain Postgres, so it can move from Supabase to AWS RDS by changing `DATABASE_URL` (and `DATABASE_SSL_CA`).
- Not yet built: MFA, self-service "Forgot password", audit retention policy (HIPAA expects 6 years).
