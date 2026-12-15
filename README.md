# Dealer Sites

Multi-dealer car dealership sites on Next.js 15, Prisma and Postgres.

## Database

Development and tests use two separate local Postgres servers from Prisma's own
`prisma dev` (no Docker needed): `dealersites-dev` and `dealersites-test`. The app only reads
`DATABASE_URL`, so any Postgres works.

```bash
pnpm install             # also generates the Prisma client (src/generated, not committed)
pnpm db:start            # start both servers, detached; writes DATABASE_URL to .env if unset
pnpm db:migrate          # create/apply migrations on the dev database (refuses the test server)
pnpm db:deploy           # apply committed migrations without creating new ones
pnpm db:stop             # stop both servers
pnpm db:reset-test       # wipe and recreate the test server (needed once for a pre-marker test DB)
```

Ports are never assumed. Each server's URL is looked up by name from Prisma's own server state,
so it does not matter which port or start order Prisma picked. If `.env` has a `DATABASE_URL`
that differs from the running dev server (for example you moved it), `db:start` says so and
leaves it alone; edit `.env` by hand. `pnpm dev` and `pnpm db:migrate` refuse to run if
`DATABASE_URL` is the test server.

## Tests

```bash
pnpm test                # starts the servers if needed, migrates the test DB, runs Vitest
```

Tests always run against the test database, never `DATABASE_URL`. Before migrating or
truncating, they check the live server, not just the URL: it must carry a marker table
(`dealersites_guard.test_marker`). Setup creates the marker only on the `dealersites-test`
server and only while it has no tables; any other server (or one already holding tables) is
refused untouched. Database test files run serially. The log line `[tests] test database:
host:port` shows the target.

With Docker instead: `docker compose up -d` (its init script creates `dealersites_test` with the
marker), set `DATABASE_URL=postgres://postgres:postgres@localhost:5432/dealersites` and
`TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/dealersites_test`, then run
`pnpm vitest run` (not `pnpm test`, which starts Prisma's servers).
