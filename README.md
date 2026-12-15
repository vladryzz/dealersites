# Dealer Sites

Multi-dealer car dealership sites on Next.js 15, Prisma and Postgres.

## Database

Development and tests use two separate local Postgres servers from Prisma's own
`prisma dev` (no Docker needed). The app only reads `DATABASE_URL`, so any Postgres works.

```bash
cp .env.example .env     # DATABASE_URL points at the dev server
pnpm install             # also generates the Prisma client (src/generated, not committed)
pnpm db:start            # start dev (port 51214) and test (port 51217) databases, detached
pnpm db:migrate          # create/apply migrations on the dev database
pnpm db:deploy           # apply committed migrations without creating new ones
pnpm db:stop             # stop both databases
```

Start the dev database before the test one (`db:start` does this) so the ports stay as above.

## Tests

```bash
pnpm test                # starts the databases if needed, migrates the test DB, runs Vitest
```

Tests always run against the test database (`TEST_DATABASE_URL`, default is the local test
server), never `DATABASE_URL`. `resetDb()` refuses to truncate anything unless the URL is
local and marked as a test database. Database test files run serially.

With Docker instead: `docker compose up -d`, then set `DATABASE_URL` to
`postgres://postgres:postgres@localhost:5432/dealersites` and `TEST_DATABASE_URL` to
`.../dealersites_test`, and run `pnpm vitest run` (skip `pnpm test`, which starts Prisma's servers).
