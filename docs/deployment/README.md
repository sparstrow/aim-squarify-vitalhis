# Deployment: Supabase + Coolify

## Overview
Production is one Docker container, built by Coolify from this repo's `Dockerfile`:
- The API also serves the built web app, so the app and `/api` share one origin (the SameSite=Strict session cookie and CSRF check need that).
- Every start runs the migrations first (`dist/cli/migrate.js`: locked, applies only new files), then starts the server.
- The database is the Supabase project, used only as hosted Postgres (see CLAUDE.md). Moving to AWS RDS later changes `DATABASE_URL` and `DATABASE_SSL_CA` only.
- Coolify's proxy (Traefik) ends HTTPS and gets the Let's Encrypt certificate; the container listens on port 3000.

Not covered by a HIPAA agreement yet: Supabase and the VPS host don't sign a BAA on their standard plans. The code is built to the HIPAA rules, but sign a BAA (Supabase Team plan + HIPAA add-on, or AWS RDS) before relying on this for real client data.

## 1. Supabase (once)
1. **Connection string.** Project → **Connect** → **Session pooler** (works over IPv4, and keeps sessions, which pg-boss needs). Copy the URI and put in your database password. Don't use the *Transaction pooler* (port 6543): it breaks the job queue and the migration lock.
2. **Certificate.** Project Settings → Database → **SSL Configuration** → *Download certificate*. The app checks the server against it (`DATABASE_SSL=verify`).
3. **Turn off the Data API.** Project Settings → **Data API** → turn it off (or remove `public` from *Exposed schemas*). The app never uses it, and left on it would let anyone with the project's anon key read tables.
4. **Enforce SSL.** Project Settings → Database → *Enforce SSL on incoming connections*: on.

The deploy step also revokes table access from Supabase's API roles (`anon`, `authenticated`) as a second lock (see *Notes*).

## 2. Connect GitHub to Coolify (once)
1. Coolify → **Sources** → **+ Add** → **GitHub App**. Name it (e.g. `sparstrow-github`), keep *Webhook endpoint* as your Coolify URL, choose **Personal account** (or the organization that owns the repo), **Register now**.
2. GitHub opens: confirm creating the app, then **Install**. Choose **Only select repositories** → `aim-squarify-vitalhis` → Install. You're sent back to Coolify, which shows the source as connected.

Pushes to the deployed branch now redeploy automatically.

## 3. The application in Coolify
1. **Projects** → **+ Add** → `VitalHIS` → the `production` environment → **+ New** → **Private Repository (with GitHub App)** → pick the source from step 2 → `sparstrow/aim-squarify-vitalhis`.
2. Branch `foundation` (later `main`). **Build Pack: Dockerfile**. **Ports Exposes: 3000**.
3. **Domains:** `https://vitalhis.sparstrow.com` (or the name you pick). At your DNS provider, add an **A record** for that name pointing to the VPS's IP. Coolify gets the HTTPS certificate once DNS resolves.
4. **Health check:** path `/api/health`, port 3000 (the image also has its own HEALTHCHECK).
5. **Environment Variables** (Developer view lets you paste them all at once). For secrets, untick *Build Variable* so they stay out of the build:

| Name | Value |
|---|---|
| `DATABASE_URL` | the Session pooler URI (secret) |
| `DATABASE_SSL` | `verify` |
| `DATABASE_SSL_CA` | the certificate's text, `-----BEGIN CERTIFICATE-----` to `-----END CERTIFICATE-----` (tick *Is Multiline?*) |
| `WEB_ORIGIN` | `https://vitalhis.sparstrow.com` |
| `COOKIE_SECURE` | `true` |
| `TRUST_PROXY` | `true` (Traefik sets X-Forwarded-For, so the audit log gets the real IP) |
| `CLINIC_TIME_ZONE` | `America/Toronto` |
| `CLOCKIFY_API_KEY` | the Clockify API key (secret) |
| `CLOCKIFY_WORKSPACE_IDS` | same as the dev `.env` |
| `CLOCKIFY_LOCATION_FIELD_ID`, `CLOCKIFY_ROOM_FIELD_ID`, `CLOCKIFY_STATUS_FIELD_ID`, `CLOCKIFY_TYPE_FIELD_ID`, `CLOCKIFY_FREE_FIELD_ID` | same as the dev `.env` |
| `SQUARE_ACCESS_TOKEN`, `SQUARE_LOCATION_ID` | the Square access token (secret) and location id, for [invoices](../invoices/README.md). Leave both out for no invoicing |
| `SQUARE_ENVIRONMENT` | `sandbox` for Square's test account, `production` to bill real families |
| `AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY` | optional, for [Ask VitalHIS](../ai-chat/README.md) (the key is secret). Needs a health-privacy agreement with the provider first |
| `SMTP_URL`, `MAIL_FROM` | optional: without them, invite links are shown to copy by hand |
| `PUSH_PUBLIC_KEY`, `PUSH_PRIVATE_KEY`, `PUSH_CONTACT` | optional, for [Team chat](../chat/README.md) phone alerts (`PUSH_PRIVATE_KEY` is secret; `PUSH_CONTACT` is `mailto:` or `https://`). Set all three together or leave all three empty |

`NODE_ENV=production`, `PORT=3000` and `WEB_DIST` are set by the Dockerfile. In production the API refuses to start unless `COOKIE_SECURE=true` and `DATABASE_SSL=verify`.

6. **Deploy.** The log shows the build, then `Done: N migration(s) applied.` (or `Database is up to date.`), then `Server listening`.

## 4. Data
- Moving the dev database's data to Supabase (one time) is done from a workstation with `pg_dump`/`psql` from the `postgres:17` image: schema and data of the `public` schema, without the `sessions` rows (no one is signed in on the new site) and without the `pgboss` job schema (the app makes its own). Everyone signs in with the same email and password as in dev.
- New accounts: invite from a staff profile, or in Coolify's **Terminal** for the container: `node dist/cli/create-user.js` (prompts for the password; never put one in an argument).
- API keys for a trusted program: `node dist/cli/api-key.js create|list|revoke` in the same Terminal. See [api-keys](../api-keys/README.md).

## Notes
- **Supabase API roles.** After the first deploy, run once on Supabase (SQL editor):
  ```sql
  REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
  REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
  REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
  ```
  It's not a migration because those roles exist only on Supabase; RDS doesn't need it.
- **Connections.** The API pool holds up to 10 connections and pg-boss up to 3. The Session pooler's limit depends on the Supabase compute size; if you see "max clients reached", raise the pool size in Supabase (Database → Connection pooling).
- **Clockify sync** runs every 15 min in the container by default. Its schedule lives in the database (Settings → Scheduled jobs); `CLOCKIFY_SYNC_CRON` is only the first default, read once when no schedule is saved yet. A dev app with the same key syncs into its own database: both only read from Clockify.
- **Caching.** `/assets/*` (fingerprinted by Vite) is cached for a year; `index.html` and other files are revalidated; `/api` answers are never cached.
- **Local check of the image:** `docker build -t vitalhis:local .` then run it with a `DATABASE_URL` and `NODE_ENV=development` on port 3000.
