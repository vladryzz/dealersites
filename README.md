# Dealer Sites

Multi-dealer car dealership sites on Next.js 15, Prisma and Postgres.

**Putting a dealer online:** follow [docs/onboarding/checklist.md](docs/onboarding/checklist.md). A production build refuses every dealer
whose config still has `TODO_FROM_OWNER`, among them `legalApprovedOn`: the day the lawyer and the dealer had approved the legal texts.
`ALLOW_PLACEHOLDER_CONFIG=1 pnpm build` builds anyway, on your own computer only: Vercel ignores it.

## Database

Development and tests use two separate local Postgres servers from Prisma's own
`prisma dev` (no Docker needed): `dealersites-dev` and `dealersites-test`. The app only reads
`DATABASE_URL`, so any Postgres works.

```bash
pnpm install             # also generates the Prisma client (src/generated, not committed)
pnpm db:start            # start both servers, detached; writes DATABASE_URL to .env if unset
pnpm db:migrate          # create/apply migrations on the dev database (refuses the test server)
pnpm db:deploy           # apply committed migrations without creating new ones (refuses a marked test database)
pnpm db:seed             # fill the dev database with the invented sample cars and two logins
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

To see the home page with a video before the dealer has sent one, put the address of any sample in
`SAMPLE_HERO_VIDEO` in `.env` (and its still in `SAMPLE_HERO_STILL`, its author and
license in `SAMPLE_HERO_CREDIT`). Production never uses them.

### Dealer portal and owner admin

Both are on the platform host and nowhere else: <http://app.localhost:3000> in development, `app.` in front of
`PLATFORM_SENDING_DOMAIN` on the host. Dealers see their own leads at `/portal`; the owner sees every dealer at
`/admin`. `pnpm db:seed` adds a dealer and an owner to sign in with; how to get in is at the top of
`scripts/seed-dev.ts`, and `pnpm db:code` prints the code for the second step. They exist only in the development database.

```bash
pnpm user <email> --dealer <slug>   # a dealer's user
pnpm user <email> --owner           # an owner
pnpm user <email>                   # a new password for an existing user
pnpm reset-code <email>             # lets them set up a new authenticator app
```

The command asks for the password (at least 12 characters) without showing it, and prints which database it
writes to: the one in `DATABASE_URL`. A new password signs the user out everywhere at once, and so does "Log out":
it ends that user's sessions on all their devices, not only in the browser where it was pressed. To end somebody's
access, give them a new password that nobody knows. A user who opened a credit application can't be deleted,
because the record of who opened it has to stay.

**The second step.** Everybody, owners too, signs in with the password and a six-digit code from an authenticator app
(TOTP, RFC 6238). At the first login after this came in, nothing opens before the app is set up: a QR code, the same key
as text, and a first code to confirm. Then ten recovery codes are shown once; each works once, and only their hashes are
stored. No code works twice, and wrong ones are limited like wrong passwords. Sessions from before have to sign in again.
If the phone and the recovery codes are gone, an owner resets a dealer's second step on the dealer's page; for an owner
it takes `pnpm reset-code`. Until the person has signed in again, their password alone is enough to set up an app, so do
it only for somebody you have spoken with. The app's key is encrypted with `PII_ENCRYPTION_KEY`: while that is missing or
wrong, nobody can finish signing in. Every password and code that was checked is noted in `LoginEvent` with the user, the
time and whether it was right, never with what was typed, and deleted after 365 days.

**What an owner can delete.** A lead's page has a button for its credit application and one for the whole lead, for a
shopper who asks for it. Both ask first and can't be undone. `OwnerAction` keeps who did it, when and the lead's id. The
record of who had opened the application stays too. Copies in emails, in DealerCenter and in backups are not reached.

**Active, payment due or paused.** On a dealer's page the owner sets the state of that dealer's website. A change works
within a minute, and `OwnerAction` keeps who made it and when. A dealer without a state (`DealerAccount`) is active.

| State | Shoppers | The dealer, signed in |
| --- | --- | --- |
| Active | the website | their leads |
| Payment due | the website, with no sign of it | their leads, with a notice on top |
| Paused | one plain page (status 503), without forms or phone number | the leads and credit applications they had, with a notice |

`PLATFORM_CONTACT` is the address or phone number in the notice. During a pause only new leads stop: leads from before
are still answered and retried, DealerCenter's file is still read, and credit applications are still deleted after 90
days. If the database can't say within a second (3 for a form that meets a server without any answer yet) whether a website is paused, the last known state counts, and otherwise
the website is open (`src/dealers/website-state.ts`), so a fault of ours never closes a paying dealer's website. The
dealer's pages then open without the notice, and the owner's say "Not known".

An open credit application closes after 10 minutes without activity. The owner's page counts as "not finished"
every lead with an email that still hasn't gone out 3 minutes after the form, and shows deletions that are more
than 26 hours late: the purge runs once a day.

`SESSION_SECRET` (at least 32 characters, `openssl rand -base64 32`) is required on the host. Without it nobody can
sign in, and forms are sent on without the token check and the limit per visitor; each one logs `session_secret`.

### Held leads

Every form makes us write to the address typed into it, so suspicious ones are held: saved and shown in the portal
as "Held", but nothing is sent for them, then or later. Very many are refused, and then nothing is saved. The numbers
are in `src/leads/limits.ts`, counted per dealer over saved leads:

| | Held from | Refused from |
| --- | --- | --- |
| Same email address within an hour, without "+tag" | 6th | 21st |
| Same visitor's address within an hour (IPv6: the /64) | 11th | 31st |
| The dealer's leads within an hour | 41st that isn't held | 501st, held ones included |
| The dealer's leads within 24 hours | 201st that isn't held | 1001st, held ones included |

The last two rows refuse only a form that would be held anyway. So at most 40 automatic replies an hour and 200 a day
go out per dealer, and however many held leads come in, a form that looks real isn't held or refused because of them.

One dealer's forms are saved one at a time. A form that waits longer than a few seconds isn't saved: the shopper is
asked to send it again in a minute or call. Each refusal is counted in `RefusedForms` per dealer, ten minutes and rule,
with nothing about the form, and the owner's page shows the last 24 hours. The log gets `Forms refused` with the dealer,
the rule and the number, at most once a minute for each dealer and rule.

A form is also held if its hidden field is filled in, or if its signed token is missing, forged, from another
dealer's site, less than 2 seconds old or more than 24 hours old. The retry job emails the dealer at most once an
hour how many leads are held. There is no button to release one: the dealer contacts the shopper and enters the lead
in DealerCenter.

### When something breaks

**Emails that come back.** Resend accepts an email before it knows whether it arrives, and reports the rest to
`/api/webhooks/resend` on the platform host. To set it up, add a webhook in the Resend account with the address
`https://app.<PLATFORM_SENDING_DOMAIN>/api/webhooks/resend` and the events `email.bounced`, `email.failed`,
`email.suppressed` and `email.complained`, and put its signing secret in `RESEND_WEBHOOK_SECRET`. Without the secret
the address refuses everything, and an email that came back looks as if it had arrived. The lead then says
"Didn't arrive" or "Marked as spam" with what to do, and the dealer gets an email if it was the reply or the lead for
DealerCenter. In production `/admin` warns when the secret is missing or unusable, and when reports were refused in the
last 24 hours because their signature was wrong. Strangers can cause that too, so it sends no email. If a real report
came after the last refused one, the secret is right. No reports is normal when no email came back.

After a permanent bounce or a spam complaint Resend sends nothing more to that address, for any dealer, until somebody
removes it from **Suppressions** in the Resend account. Correct the cause first, or it comes back.

**Emails to the owner.** `OWNER_ALERT_EMAIL` takes one address or several with commas. They get an email when a
trouble starts, once a day while it lasts, and when it ends. After an email about a trouble the next one about it
waits at least an hour, and news about several goes into one email. A trouble is whatever makes a dealer "need
attention" on `/admin` (`src/watch/attention.ts`), except held leads, which the dealer hears about, and emails to the
dealer that fail. So is a scheduled job that has stopped.

- Failed emails of the last 24 hours count from the first for DealerCenter and the dealer's alerts, and from 3 replies.
- If a trouble has at least 3 leads or forms, and three times as many as the last email said, one more email goes out.
- Failed emails are over once a later one of the same kind was sent and no problem with it was reported for an hour.
  Replies go to a different shopper each time, so they also need fewer than 2 failures in the last 24 hours. That is
  less than it takes to start, or failures that come every 8 hours would be news several times a day.
  Without a later one, the last email after 24 hours says that we can't tell whether it is fixed, and how to test it.
- Replies from the dealer's template instead of Claude count when the latest 5 were, or more than half of at least 5 in
  24 hours. It is over once Claude wrote most of the latest 5 and, with at least 5 in 24 hours, three quarters of those,
  or a middling share would be news several times a day. The email says why, from the code in `Lead.replyReason`:
  a missing key, no credit, a limit, Claude too slow, our own check, or `AI_REPLIES=off`. That last
  one has no daily reminder, because somebody wants it so. If Claude is turned on again and 3 of the latest 5 replies fail
  for another reason, a new email says so. The reason is that of the latest 5. `/admin` shows Claude's share, and the
  reason while it lasts.
- A car file counts if a tenth of its rows had to be skipped, or if half of the cars have no price, mileage or photo that
  we can use. Fewer gaps are only marked on `/admin`. `/admin` names the first three rows, each with its reason and its car
  if we know it, and the list of imports on the dealer's page has up to 50, also when the file was rejected.
- Refused forms count from 20 within an hour. They are counted by ten minutes.
- A credit application that may not have been saved counts from the first, for 24 hours or until a later one was saved. One
  that turns out to be saved after all, a few seconds after the shopper's answer, doesn't count. If its
  ID photo couldn't be stored, the later one must have a photo too. `FailedApplications` holds the number and a code.
- 15 different applications opened by one login within 24 hours are unusual: a used-car lot gets a few a week, so that is
  more than a month's worth. The number is in `src/watch/openings.ts`.
- Five wrong codes of one login within an hour, after the right password, can mean a stolen password. Each login is a
  trouble of its own for 24 hours, so the owner hears of it once a day (`src/watch/wrong-codes.ts`).

Some troubles concern every dealer (`src/watch/site.ts`). A known text is stored encrypted (`KeyCheck`), so a wrong
`PII_ENCRYPTION_KEY` shows within a minute. Once a day the retry job stores, reads and deletes a file without anything
personal where the ID photos go, and every 10 minutes while that fails. In production a missing `PII_ENCRYPTION_KEY`,
`SESSION_SECRET` or setting of the storage counts as well.

**When these emails fail themselves.** No email tells about that, or there would be a loop. `/admin` warns while the
latest one to the owner, or to a dealer, came back, was marked as spam, was given up or has been waiting for more than
15 minutes. The warning ends with the next one that arrives, after 30 days, or after 24 hours if it came back maybe only
for now. It ends sooner once `OWNER_ALERT_EMAIL` has changed, or once an alert about a lead has reached the dealer
without a problem for an hour. While the last one to the owner failed and nothing else is due, a test goes there once a
day, so the warning ends by itself after a repair. A test that fails too doesn't make the warning last
longer; after that `/admin` still says quietly that nothing arrives. `/api/health` leaves these tests out, also while one
is being sent, but not the first email to a new address. To see a change, `Notice.sentTo` holds four characters of a hash of the owner's addresses.
Without `OWNER_ALERT_EMAIL` nobody is told of anything, and in production `/admin` says so.

**A new `OWNER_ALERT_EMAIL`** gets an email at once, "Alerts now go to this address", and `/admin` shows "Checking your
address" until an hour has passed without a report that it came back. If the last email to the owner may or may not have
gone out, that one is repeated first, word for word, and nothing new is written meanwhile. This can hold back new alerts
for up to about 80 minutes.

**Jobs.** Each scheduled job notes its successes in `JobRun`. It counts as stopped after 5 minutes (retries),
3.5 hours (import) or 26 hours (purge) without one; a long run of the retry job that still gets ahead has up to 10
minutes. A job that has never run counts from the first success of any job. The retry job looks for trouble every
minute; the other two do it before their own work, because a dead retry job can't report itself.

**Health.** `GET /api/health` on the platform host is for an outside monitor: 200 if the database answers, the retry
job works and the owner's alerts arrive, otherwise 503, and nothing else. A failed alert counts for 24 hours at most, or
until a later one went out or `OWNER_ALERT_EMAIL` has changed. A 503 can mean any of the three, and while it lasts it
can hide a second problem, so look at `/admin` each time. The answer may be 5 seconds old. Set up such a monitor: when
email itself is down, nothing else can tell you.

**Deploying while emails are pending.** An email that failed is sent again under the same key, and Resend refuses a key
whose email has changed. So before a deployment that changes senders, recipients, subjects or the tags of emails, wait
until `/admin` shows 0 under "Not finished", or those emails can be given up.

**Migrations on a live site.** The old version still runs while a migration is applied. So dropping or renaming a column
takes two deployments: first a version that no longer uses the old column, then the migration that removes it.
A version from before the switch for dealers' websites knows no pause: going back to one opens every paused website again.

### Reading emails locally

Without an email account, put this in `.env` and restart `pnpm dev`:

```bash
EMAIL_TRANSPORT=file
PLATFORM_SENDING_DOMAIN=platform.example.com
PLACEHOLDER_EMAIL=dealer@example.com
```

Every form you send then writes three text files to `.emails/` (git-ignored): `lead-<id>-reply.txt` to the
shopper, `lead-<id>-adf.txt` to DealerCenter and `lead-<id>-alert.txt` to the dealer.
For a held lead there is none of them; the retry job writes `held-<id>-notice.txt` to the dealer instead. The emails
about a reply or a lead for DealerCenter that came back are `reply-<id>-notice.txt` and `dealercenter-<id>-notice.txt`,
those to the owner `owner-<id>-notice.txt`.
`PLACEHOLDER_EMAIL` stands in for dealer addresses that are still `TODO_FROM_OWNER`; without it those
emails fail with `placeholder_address`. Without `ANTHROPIC_API_KEY`, or with `AI_REPLIES=off`, the reply
is the dealer's template. The file mailbox refuses to run in production.

With neither `EMAIL_TRANSPORT` nor `RESEND_API_KEY` set, emails fail with `no_transport` (see the lead's
`lastError`) and the lead stays due for a retry.

### Credit applications

`/finance` takes Social Security numbers, so it works only with an encryption key. Make one, put it in `.env`
as `PII_ENCRYPTION_KEY`, and restart `pnpm dev`:

```bash
openssl rand -base64 32
```

Without a valid key the page shows the dealer's phone number instead of the form, and the server refuses
applications. Use a different key on the host, and keep **two** safe copies of that one in different places, such as a
password manager and a sealed envelope: nothing can be decrypted without it. Never just replace it: that makes every stored application unreadable and locks everybody out of the portal.

**Changing the encryption key**, for example because somebody may have seen it. Each encrypted value carries the id of
its key, so two keys can be in use at the same time.

1. Make a new key and save it in two safe places. Keep the one before until step 5.
2. On the host set `PII_ENCRYPTION_KEY` to the new key and `PII_ENCRYPTION_KEY_OLD` to the one before, and deploy.
3. Run this here. It asks for the host's settings one by one, shows none of them and saves none of them. For
   `DATABASE_URL` it needs the direct address, without `-pooler`, so that only one run at a time can start:

   ```bash
   ( export ID_SCAN_STORAGE=; for name in DATABASE_URL PII_ENCRYPTION_KEY PII_ENCRYPTION_KEY_OLD S3_ENDPOINT S3_BUCKET S3_ACCESS_KEY S3_SECRET_KEY; do read -rs "value?$name: "; echo; export "$name=$value"; done; pnpm rotate-key )
   ```

   It encrypts applications, ID scans and the keys of authenticator apps again. It can be stopped and run again at any time.
4. Run it once more 10 minutes after the deployment, when no server uses the old key any more.
5. If it reports no failure, remove `PII_ENCRYPTION_KEY_OLD` on the host and deploy. Throw the old key away two days
   later, when no backup needs it.

The same way back leads out of a wrong key: put the right one into `PII_ENCRYPTION_KEY` and the wrong one into
`PII_ENCRYPTION_KEY_OLD`, then go on with step 3.

**When the key is lost**, first sign in to the portal and open a credit application. If the portal still opens
applications, the host still has the key. Don't replace it yet. Ask whoever set up the host whether the key can be read
there and save two copies of it; then nothing is lost. The host doesn't show a value that was saved as sensitive. In that
case let the dealers open the applications they need and save what they need from them first.

If the portal opens none any more and every copy is gone, or the dealers have saved what they need, make a new key, save two copies, set it as `PII_ENCRYPTION_KEY` on the
host and deploy. The site then takes applications again, but the owner's page keeps saying that the key is a wrong one,
and nobody can finish signing in. To accept the new key, run this here with the direct address again. `PII_ENCRYPTION_KEY` is the new key,
exactly as it is on the host now, and not `SESSION_SECRET`, which looks just like it:

```bash
( for name in DATABASE_URL PII_ENCRYPTION_KEY; do read -rs "value?$name: "; echo; export "$name=$value"; done; pnpm accept-lost-key )
```

It shows what is lost and changes nothing before you have typed a sentence. The stored applications and ID photos can't
be read any more, so the dealers have to ask these shoppers to apply again. Everybody whose app was set up with the lost
key is signed out and sets up a new one; until then their password alone is enough, so have them sign in right away.
It refuses while the old key still works. The unreadable applications stay until their 90 days are over: if a copy of the
key turns up before that, put it into `PII_ENCRYPTION_KEY_OLD` and run `pnpm rotate-key`.

Name, email and phone go on the lead. Everything else is one encrypted value in `CreditApp.encrypted`, and the
ID scan is encrypted into the bucket `S3_BUCKET`. To keep scans in `.id-scans/` (git-ignored) instead, add
`ID_SCAN_STORAGE=file`; it refuses to run in production. The bucket must be private and must not keep old
versions of deleted files, or scans would outlive their 90 days. DealerCenter's files come from another bucket,
`S3_FEED_BUCKET`, so whoever delivers them has no way to the scans. Without it every import fails and says so.

The portal gets only the last four digits of a Social Security number. The whole number is a request of its own, and
`CreditAppAccess` notes each: the details, the number and the scan. `/finance`, `/login`, `/portal` and `/admin` have a
strict content security policy (`src/csp.ts`), so a link to the form or away from it loads a new page.

Messages of other forms are cleaned before they are saved (`cleanMessage` in `src/leads/details.ts`): what looks like a
Social Security number or a date of birth is replaced.

Use only invented people when you try the form. `219-09-9999` is a published specimen number that it accepts.

### Running the cron jobs locally

On the host, `vercel.json` calls `/api/cron/retry-leads` every minute, `/api/cron/import-inventory`
every 3 hours and `/api/cron/purge-pii` once a day. Locally nothing calls them. Set `CRON_SECRET` in `.env` to any value, restart `pnpm dev`,
and call one yourself:

```bash
curl -H "Authorization: Bearer <your CRON_SECRET>" http://localhost:3000/api/cron/retry-leads
```

It answers with the number of leads it took on, the number of notices it sent to dealers and the owner, and the number
of visitors' hashes it deleted, such as `{"leads":1,"notices":0,"visitorKeys":0}`; a `null` means that this part failed.
If the retries or the check for trouble failed, the status is 500 and the run doesn't count as a success. A lead is due again 1, 2, 5, 15 and
60 minutes after its failed attempts, and is marked `FAILED` after the sixth. A lead younger than 45
seconds is left to the run that its form started. To retry one right away, set its `nextAttemptAt` to
the past.

`import-inventory` also notes when each dealer's file was last written. If that was 26 hours or more before the import,
the dealer needs attention and the owner gets an email, until an import finds a newer file. So a dealer's file has to come
at least once a day, also when no car has changed. A listed car whose row can't be used stays listed with "Call for
price": nothing of a skipped row is used. Skipped is also a row with more or fewer cells than the header, or with a price
or mileage split at its comma, because then the mileage may stand where the price belongs. If such a row names no car, it
may be about any car that the file lacks, so these stay listed too, without a price, until the file last had them 48 hours
ago. `/admin` says how many wait.

`purge-pii` deletes credit applications and ID scans 90 days after they were sent, and scans whose application
was never saved. It also deletes login attempts and the hashes of visitors' addresses that no longer count, records of logins after 365
days, and the counts of refused forms and failed applications after 30 days; `/privacy` promises the hashes within 48 hours, so the retry job deletes them too. It answers with counts, such as
`{"cleared":2,"scansDeleted":1,"strayScans":0,"loginAttempts":12,"logins":0,"visitorKeys":30,"refusalCounts":4,"failureCounts":0,"failed":0,"left":0,"codes":[]}`, where `left`
is what it had no time for. If anything failed or was left, the status is 500 and the next run tries it again. The
application itself is cleared even if its scan can't be deleted yet. The portal opens nothing that is past its 90
days, even if the purge hasn't run.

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

The local server runs transactions one at a time, so these tests can't show that the locks hold when several
servers work at once. This check does, against a real Postgres:

```bash
CHECK_DATABASE_URL=postgres://... pnpm check:database
```

It acts as four servers and checks the lead limits, the login limits, one run per lead, one email an hour about held
leads, one email to the owner about a trouble, and overlapping imports. It uses only invented data and sends nothing.
Use a direct connection, not a pooler, and run it close to the database. Its last line says whether the result
counts. Run it before the first launch and after changing anything that takes a lock.

**Use a separate, new, empty database, never the one the site will use, not even while it is empty.** The check
deletes everything in it. It refuses a database that isn't empty, and the one in `DATABASE_URL` (from the shell or an
`.env` file here; it can't know one that is set only at the host). Afterwards the database is empty again. If a run was
cut off, its tables and its mark stay: the next run cleans up if they hold no rows, and otherwise asks for a new
database. `pnpm db:deploy` refuses a marked database. One that you marked as a test database yourself loses its rows.

No test calls Claude. To see how the live reviewer judges the replies in
`tests/fixtures/reply-checks.json`, put `ANTHROPIC_API_KEY` in `.env` and run
`pnpm check:replies --yes`. It makes one paid call per reply, about 250, and needs no database. Without
`--yes` it only prints the number of calls. `pnpm check:replies --whole --yes` writes whole replies instead, with the time
limits of a real lead, and says how long each call took, how many ended as the template, and why.

With Docker instead: `docker compose up -d` (its init script creates `dealersites_test` with the
marker), set `DATABASE_URL=postgres://postgres:postgres@localhost:5432/dealersites` and
`TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/dealersites_test`, then run
`pnpm vitest run` (not `pnpm test`, which starts Prisma's servers).

The e2e run builds the app into `.next-e2e`, serves it on ports 3100 and 3101 (with a sample video) against the test database, and
stops it afterwards. Emails go to `.emails-e2e/`, encrypted ID scans to `.id-scans-e2e/` (deleted afterwards), and Claude is never called. It wipes and reseeds the test database, so don't run it alongside `pnpm test`.
