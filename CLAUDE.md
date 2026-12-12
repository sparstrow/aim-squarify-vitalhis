# VitalHIS — project instructions

## What this is
A minimal, standalone clinic app for **Aim Pediatric Therapy**. Session/time data comes from **Clockify** (detailed report, synced in); everything Clockify can't hold — users, clients, rooms, locations — lives in our own Postgres.

`prototype/` is the old Claude Design clickable prototype. It is **reference only** (design language, page ideas) — don't build on it, and don't port features from it unless the user asks for them.

## Scope: one feature at a time
The user decides which features are needed, one by one. Build only what they ask for. Don't add speculative modules, settings, tiers, or "future-proof" structure. Smaller is better.

## Stack (locked)
- `apps/web` — Vite, React, TypeScript, shadcn/ui (Tailwind v4), TanStack Query + Router.
- `apps/api` — Node, TypeScript, Fastify, Zod, `pg`.
- `packages/shared` — Zod schemas, types, RBAC (`rbac.ts`) used by both sides.
- pnpm workspaces. Background jobs (Clockify sync) will use `pg-boss` when that feature lands.

## Database: portable Postgres
Supabase is used **only as a hosted Postgres** today; the plan is to move to AWS RDS. So:
- No Supabase Auth, PostgREST/supabase-js, Edge Functions, Storage, Realtime, or `auth.uid()` RLS.
- Plain SQL migrations in `apps/api/migrations/NNNN_name.sql`, standard Postgres 15+ only. Never edit an applied migration — add a new one (the runner rejects edited files).
- Only `DATABASE_URL` (+ SSL settings) should change when moving hosts.

## HIPAA-minded code (always)
BAA/hosting is out of scope for now, but code must be compliant by construction:
- **Every route** that touches PHI checks a permission from `packages/shared/src/rbac.ts` on the server (`requirePermission`). UI checks are for display only.
- **Every read/write of PHI writes an audit event** (`writeAudit`), inside the same transaction as the change. Audit metadata holds ids/counts only — never names, notes or clinical text. `audit_log` is append-only (DB trigger).
- Minimum necessary: endpoints return only the fields the role needs.
- Never log request bodies, PHI, cookies or tokens. Error messages sent to the client never echo input values.
- PHI tables get `created_at`/`updated_at`/`deleted_at` (soft delete) and stay referenced by the audit log.
- Secrets only in server env vars. Nothing sensitive in the web bundle, URLs or localStorage.
- Sessions: httpOnly SameSite=Strict cookie, server-side idle timeout + client auto-logoff, CSRF header on unsafe methods.

## Design language
shadcn/ui, Neutral base, Clockify blue primary (`#0287c5` light / `#03a9f4` dark), light + dark themes. Tokens in `apps/web/src/index.css`. Add components with the shadcn CLI from `apps/web` (`pnpm dlx shadcn@latest add <name>`) — then check imports: the CLI has written `from "cn"` instead of `from "@/lib/utils"`. Use the motion tokens (`--dur-*`, `--ease-*`); reduced motion is respected globally.

## Every feature ships with
- Server: Zod-validated routes, permission check, audit events, integration tests (`apps/api/test`, real Postgres).
- Client: loading, empty, error and no-access states.
- Client: an ⓘ help button (`HelpTarget`, `apps/web/src/components/help/`) on the page title, each section or card title, and any field, filter, column or badge whose meaning isn't obvious (never inside a button, link or tab trigger: put it beside them). Each says what it is and what it's for, in a sentence or two of plain language for clinic staff. Keep the help text in one `HelpMap` per page or feature (`help.ts` next to it). Never put client names, notes or other PHI in help text.
- Docs: a `docs/<feature>/README.md` (Overview / Data model / API / Access & audit / Notes) and an entry in `docs/README.md`.
- Knowledge center: every feature and workflow built adds a guide to `/knowledge` or updates the one it changes (`apps/web/src/components/knowledge/guides.ts`): the steps, what the app shows in each situation, and a sharp screenshot beside each step taken in the demo clinic only (made-up people, never the dev app). How: `docs/knowledge-center/README.md`.

## Commands
`pnpm db:up` (Docker Postgres on :15432) · `pnpm db:migrate` · `pnpm --filter @vitalhis/api db:seed:dev` · `pnpm dev` · `pnpm test` · `pnpm typecheck` · `pnpm build`
