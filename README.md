# VitalHIS

Clinic app for Aim Pediatric Therapy. Session data comes from Clockify; clients, staff, rooms and locations live in our own Postgres.

```
apps/web         React client (Vite, shadcn/ui, TanStack)
apps/api         Fastify server (auth, audit, data, Clockify sync)
packages/shared  Zod schemas, types and roles shared by both
docs/            Functional spec, one folder per feature
prototype/       The original Claude Design prototype (reference only)
```

## Run it locally

Requires Node 22+, pnpm and Docker.

```sh
pnpm install
pnpm db:up                                   # Postgres in Docker on localhost:15432
cp apps/api/.env.example apps/api/.env       # then set DEV_OWNER_PASSWORD (12+ chars)
pnpm db:migrate
pnpm --filter @vitalhis/api db:seed:dev      # creates the dev owner from .env
pnpm dev                                     # web on :5173, api on :3001
```

Open http://localhost:5173 and sign in with the dev owner.

To create a real account (password is prompted, never passed on the command line):

```sh
pnpm user:create --email jane@clinic.ca --name "Jane Doe" --role owner
```

## Checks

```sh
pnpm typecheck
pnpm test        # API integration tests; needs `pnpm db:up`
pnpm build
```

See [CLAUDE.md](CLAUDE.md) for the rules every change follows, and [docs/](docs/README.md) for the spec.
