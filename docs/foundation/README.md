# Foundation: sign-in, sessions, roles, audit log

## Overview
The base every feature builds on: people sign in with email and password, get a role, and everything security-relevant is written to an append-only audit log. No clinic features yet.

Screens: **Sign in** (`/login`), **Home** (`/`, empty until modules exist), **Audit log** (Settings → Organization, `/settings/audit-log`; anyone with `audit.read`). The sidebar hides items the role can't use; the API enforces it regardless.

## App shell
The sidebar can be **pinned** (15rem, labels shown) or **collapsed** to an icon rail (3.5rem) with the button at its top or **Ctrl/⌘+B**. A collapsed rail widens over the page while hovered or focused, without moving the content, and closes shortly after the pointer leaves. The choice is remembered in `localStorage` (`vitalhis.sidebar.pinned`, not sensitive). Below 1024px the sidebar becomes a drawer opened from the top bar.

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
