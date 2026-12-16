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
pnpm db:seed             # fill the dev database with the invented sample cars
pnpm db:stop             # stop both servers
pnpm db:reset-test       # wipe and recreate the test server (needed once for a pre-marker test DB)
```

Ports are never assumed. Each server's URL is looked up by name from Prisma's own server state,
so it does not matter which port or start order Prisma picked. If `.env` has a `DATABASE_URL`
that differs from the running dev server (for example you moved it), `db:start` says so and
leaves it alone; edit `.env` by hand. `pnpm dev` and `pnpm db:migrate` refuse to run if
`DATABASE_URL` is the test server.

`db:seed` imports `tests/fixtures/dealercenter-sample.csv` through the real import code. It writes
only to the running `dealersites-dev` server and refuses any other database. The sample's photo
URLs do not exist, so its cars show "Photo coming soon".

## Run the site

```bash
pnpm db:start && pnpm db:deploy && pnpm db:seed
pnpm dev                 # then open http://aamotorpdx.localhost:3000
```

The dealer comes from the host name, so plain `localhost:3000` is a 404.

### Reading emails locally

Without an email account, put this in `.env` and restart `pnpm dev`:

```bash
EMAIL_TRANSPORT=file
PLATFORM_SENDING_DOMAIN=platform.example.com
PLACEHOLDER_EMAIL=dealer@example.com
```

Every form you send then writes three text files to `.emails/` (git-ignored): `lead-<id>-reply.txt` to the
shopper, `lead-<id>-adf.txt` to DealerCenter and `lead-<id>-alert.txt` to the dealer.
`PLACEHOLDER_EMAIL` stands in for dealer addresses that are still `TODO_FROM_OWNER`; without it those
emails fail with `placeholder_address`. Without `ANTHROPIC_API_KEY`, or with `AI_REPLIES=off`, the reply
is the dealer's template. The file mailbox refuses to run in production.

With neither `EMAIL_TRANSPORT` nor `RESEND_API_KEY` set, emails fail with `no_transport` (see the lead's
`lastError`) and the lead stays due for a retry.

### Running the cron jobs locally

On the host, `vercel.json` calls `/api/cron/retry-leads` every minute and `/api/cron/import-inventory`
every 3 hours. Locally nothing calls them. Set `CRON_SECRET` in `.env` to any value, restart `pnpm dev`,
and call one yourself:

```bash
curl -H "Authorization: Bearer <your CRON_SECRET>" http://localhost:3000/api/cron/retry-leads
```

It answers with the number of leads it took on, such as `{"leads":1}`. A lead is due again 1, 2, 5, 15 and
60 minutes after its failed attempts, and is marked `FAILED` after the sixth. A lead younger than 45
seconds is left to the run that its form started. To retry one right away, set its `nextAttemptAt` to
the past.

## Tests

```bash
pnpm test                # starts the servers if needed, migrates the test DB, runs Vitest
pnpm test:e2e            # Playwright in headless Google Chrome (must be installed)
```

Tests always run against the test database, never `DATABASE_URL`. Before migrating or
truncating, they check the live server, not just the URL: it must carry a marker table
(`dealersites_guard.test_marker`). Setup creates the marker only on the `dealersites-test`
server and only while it has no tables; any other server (or one already holding tables) is
refused untouched. Database test files run serially. The log line `[tests] test database:
host:port` shows the target.

No test calls Claude. To see how the live reviewer judges the replies in
`tests/fixtures/reply-checks.json`, put `ANTHROPIC_API_KEY` in `.env` and run
`pnpm check:replies --yes`. It makes one paid call per reply, about 250, and needs no database. Without
`--yes` it only prints the number of calls.

With Docker instead: `docker compose up -d` (its init script creates `dealersites_test` with the
marker), set `DATABASE_URL=postgres://postgres:postgres@localhost:5432/dealersites` and
`TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/dealersites_test`, then run
`pnpm vitest run` (not `pnpm test`, which starts Prisma's servers).

The e2e run builds the app into `.next-e2e`, serves it on port 3100 against the test database, and
stops it afterwards. Emails go to `.emails-e2e/`, and Claude is never called. It wipes and reseeds the test database, so don't run it alongside `pnpm test`.
