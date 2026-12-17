# Putting a dealer's website online

This works for any dealer. Keep the dealer's own page open next to it, such as [aamotorpdx.md](aamotorpdx.md): it has
the messages to send and the list of what is missing.

- [Part 1: your steps](#part-1-your-steps), for the owner of this product
- [Part 2: the test sheet](#part-2-the-test-sheet), for step 12
- [Part 3: technical setup](#part-3-technical-setup), for Claude or whoever helps you; "T1" to "T13" in your steps point
  there
- [Part 4: providers](#part-4-providers), with prices and sources

## Part 1: your steps

**Only you** open accounts, pay, accept terms, type passwords and keys, and change the domain. Claude can explain each
screen, but never needs to see a key. **Never paste a key or a password into a chat, an email or a file.** It goes
straight from the page that shows it into the page that needs it.

Four words: the **host** is the company whose computers run the website. The **platform domain** is the web address of
your own product, not the dealer's. **DNS settings** are the list, kept where a domain was bought, that says where its
website and email live. A **lead** is one form that a shopper sent.

### First: the slow answers

**1. Ask the dealer** (you). Send the message on the dealer's page.
*It worked when* every line of "What is missing" there that the dealer can answer has an answer. *Waiting for it:*
steps 2, 3, 10 and 14.

**2. Ask DealerCenter** (you, or the dealer if DealerCenter wants to hear it from them). Send the message on the
dealer's page, once the dealer agrees.
*It worked when* you have a sample file with the dealer's cars, the address for leads, and a way to get the file every
day.
*Waiting for it:* steps 8 and 10.

**3. Ask a lawyer** (you). Claude makes three PDFs (T1): the page of questions, such as
[lawyer-questions.md](lawyer-questions.md), the privacy page and the texting terms. Send all three to the lawyer, then
tell Claude what to change.
*It worked when* the lawyer and the dealer have both approved the final wording in writing. Give Claude that date.
*Waiting for it:* step 10. The website refuses to go online without the date.

### Meanwhile: accounts and settings

**4. Buy a platform domain** (you), if you have none, from any domain seller.
*It worked when* you can open its DNS settings. *Waiting for it:* steps 6, 7 and 10.

**5. Open the accounts** (you) in the table in [Part 4](#part-4-providers). Expect about $60 a month for all of them,
and a few cents for each lead. Step 8 may add $40 to $50 a month: buy nothing for it before DealerCenter has answered.
Use a password manager, and turn on two-step sign-in everywhere.

To save money, start Neon and Resend on their free plans and move to the paid ones shortly before step 10. Open Vercel
only for step 7, which can wait until DealerCenter and the lawyer have answered.

*It worked when* you can sign in to each one. *Waiting for it:* steps 6 to 10.

**6. Set up email** (you, with T4). Add the platform domain at Resend, and copy the lines it shows into the domain's DNS
settings. T4 has two more small things to set there.
*It worked when* Resend says "Verified". *Waiting for it:* steps 7 and 12.

**7. Fill in the host's settings** (you, with Claude explaining). First let Claude upload the program (T2). Then go
through the table in T3 line by line. It also says where you create the database (T5) and the storage (T6).
*It worked when* every line of the table is at the host. *Waiting for it:* step 10.

> **One key must never get lost: `PII_ENCRYPTION_KEY`.** Without it nobody can ever read the credit applications, not even
> the host, and nobody can finish signing in. Before you go on, save it in your password manager **and** in a second safe
> place that isn't this computer, and look once a year whether both are still there. It can be changed, but only
> [step by step](../../README.md#credit-applications).
>
> **If both copies are ever gone:**
> 1. If the portal still opens applications, the host still has the key. Don't replace it yet. Get it back from the host if
>    the host still shows it, and save two copies: then nothing is lost. If it doesn't show it, let the dealers open the
>    applications they need and save what they need first.
> 2. Only then follow "When the key is lost" [on the same page](../../README.md#credit-applications). The stored
>    applications are lost then, and everybody sets up their login again. `pnpm accept-lost-key` asks for the new
>    `PII_ENCRYPTION_KEY`, the one that is on the host now, and not for `SESSION_SECRET`, which looks just like it.

**8. Connect DealerCenter's file** (Claude, with you for any new account). How depends on DealerCenter's answer (T6).
*It worked when* Claude has read a real file of theirs from the storage. *Waiting for it:* step 10.

**9. Run two checks** (you start them, Claude explains): the database under load (T5), and how well the AI judges
replies (T7, about $5).
*It worked when* Claude tells you that both passed. *Waiting for it:* step 10.

### Then: online at a test address

The dealer's old website stays as it is during all of this.

**10. Put the website at a test address** (Claude, after your yes; T8). Open it on your phone.
*It worked when* you see the dealer's real cars with sharp photos, and ten of them match DealerCenter in price and
mileage. *Waiting for it:* steps 11 to 14.

**11. Make the logins** (you and each person at the dealer; T9). Everybody types their own password. Yours was made during step 10.
At the first login everybody also sets up an authenticator app on their phone (any will do, such as Google Authenticator
or the one in a password manager) and saves ten recovery codes. Do that together: nothing opens without it.
*It worked when* you can sign in at `app.` in front of your platform domain, and the dealer sees only their own leads.

**12. Send the test leads** (you and the dealer). Follow [Part 2](#part-2-the-test-sheet).
*It worked when* every line there is ticked. *Waiting for it:* step 14.

**13. Turn on the alarm** (you, with T10). UptimeRobot looks at the website every 5 minutes and emails you if it is
down.
*It worked when* it shows "Up" and its test message reached you.

### Last: the dealer's own domain

**14. Keep the way back** (you, with Claude; some days before step 15).

- Take a screenshot of all DNS settings of the dealer's domain, and show it to Claude. Claude tells you which lines to
  change in step 15, and which must stay.
- Where the settings have a "TTL", set it to 5 minutes or the shortest choice for those lines. Going back is then quick.
- Let Claude collect the old website's addresses, so that old links go on working (T12).
- Check that the old website opens with `https://` in front and without a warning.
- **Nobody cancels the old website yet.** It stays, paid, for at least a month after step 15, and until DealerCenter has
  confirmed that the car list and the leads go on without it.

*It worked when* you have the screenshot and Claude's list of lines, and the old website opened without a warning.
*Waiting for it:* step 15.

**15. Switch the domain** (whoever has its password, the dealer or you; T12). Choose a day when the dealer is
closed, and only after every kind of form showed up in DealerCenter in step 12, also those without a car. Change only
the lines on Claude's list from step 14.
**Leave every line called MX or TXT alone**: the dealer's email depends on them.
*It worked when* the domain shows the new website on your phone with Wi-Fi off, with `www.` and without, and three old
links from Google lead to a page that fits. Send one last test form, then tell the dealer.

**To undo step 15**, put the old lines from the screenshot back. Mostly within the hour, at times a day, visitors are on
the old website again. This works only while the old website is still running. Leave the host's settings as they are.

- No lead is lost. All are still at `app.`, and the dealer and DealerCenter have their emails. Only leads marked "Held"
  were never emailed: the dealer looks at those at `app.`.
- The browser of somebody who used an old link remembers where we sent them. On the old website they may see "page not
  found" for a while. Its home page always works.

### Afterwards

- **Look at your page at `app.` every day for a week, then every week.** It should say "All dealers are running fine".
- **Each time, compare one new and one sold car with DealerCenter.** If DealerCenter stops sending its file, you get
  an email after about a day. A file that comes but is wrong, only you or the dealer can notice.
- **When an email says that something is wrong,** it also says what to do. If it isn't clear, ask Claude.
- **Never cancel** the host, the database, the storage or the AI account without asking Claude what stops.

### If a dealer stops paying

You do this yourself at `app.`: click the dealer's name, and look under "Website". Each change works within a minute.

1. **Press "Set to payment due".** The dealer sees a notice above their leads that the payment is late. Shoppers see
   nothing of it, and the website works as before. The dealer gets no email about it, so also call or write to them.
2. **If they still don't pay, press "Pause website"**, and once more to confirm. Shoppers then see one plain page, and no
   new leads come in. Nothing is deleted, and the dealer can still open the leads they had. A pause of more than a few
   days can cost the website its place in Google.
3. **When they have paid, press "Turn back on".** After "payment due" the button is called "Set to active". The website is
   back as it was, with today's cars.

*It worked when* the dealer's page says the new state, and after a minute the website on your phone fits it.

## Part 2: the test sheet

Tell the dealer first that tests are coming. Invent a person, such as "Test Person". **Never type a real Social Security
number**: use `219-09-9999`, a published sample. For the photo take a library
or store card, never a license or a bank card.

Go slowly. Wait a few seconds before you send a form, and send at most five within an hour with your own email address.
Otherwise the website takes you for a robot: the lead shows as "Held", and nothing is sent.

| | Form | Email to type | It worked when |
| --- | --- | --- | --- |
| ☐ | On a car's page: ask something about the car | yours | a reply came within 30 seconds, about this car; if it names a price, it is the right one |
| ☐ | Sell your car | yours | the reply names your car and offers no amount |
| ☐ | Contact | yours | a reply came |
| ☐ | Financing, with a photo of a library or store card | yours | the reply says only that the application came in |
| ☐ | On an iPhone, in Safari: Financing, with a photo of such a card chosen from the photo library | yours | the photo was accepted |
| ☐ | Contact, three times | `bounced+1@resend.dev`, then `+2`, then `+3` | each lead says "Didn't arrive", and both you and the dealer got an email about it |

Then check:

- ☐ The first reply uses the first name you typed. If it starts with "Hi there", the AI didn't write it: ask Claude why.
- ☐ On your page at `app.`, "Answered in 30 s" is 100%, before you send the three to `bounced+`: those count as not
  answered. "Typical reply" says how many Claude wrote.
- ☐ The dealer got an email for each lead, and not in the spam folder. None shows the Social Security number.
- ☐ The dealer sees each lead in DealerCenter with name, email, phone and message. Look closely at "Contact" and
  "Financing": they have no car, and the rules for such emails (ADF) ask for one, so DealerCenter may drop them
  without a word. **If one is missing there, don't do step 15** before DealerCenter has said what to send instead.
- ☐ The dealer can open the credit application at `app.`, with its photo.
- ☐ On the iPhone the menu, the photos of a car and the phone number all work.

Last, try the switch. Don't rely on a pause before these lines are ticked:

- ☐ At `app.` click the dealer's name, then "Pause website", and once more "Pause website" to confirm. Within a minute
  your phone shows one plain page that says the website is unavailable.
- ☐ The dealer, signed in at `app.`, sees a notice that the website is paused, with the right address or phone number of
  yours in it.
- ☐ While it is paused, Claude checks that `/` and `/finance` each answer 503, with one `Cache-Control` and one
  `Content-Security-Policy`.
- ☐ Still paused, Claude makes a new release. Right after it, when the server has just started, the website is still
  paused.
- ☐ Press "Turn back on". Within a minute the cars are there again, and the dealer's notice is gone.

The three leads that didn't arrive make your page at `app.` show a problem, for up to a day. That is expected.

Afterwards the dealer deletes the test leads in DealerCenter. At `app.` you, as the owner, can delete each test lead with
its application, or only the application, with the buttons on the lead's page; the dealer can't.

## Part 3: technical setup

For Claude or a developer. [The README](../../README.md) explains the program; this part has only what a launch adds.
The owner types every secret, in their own Terminal window and not through Claude: what Claude runs, Claude sees.

**Paste this line first, in every new Terminal window.** Without it the commands below aren't found:

```bash
cd /Users/vitaliyryzhkov/dealersites && export PATH="$HOME/.local/node/bin:$PATH"
```

**A key made on the Mac** goes to the clipboard without being shown:

```bash
openssl rand -base64 32 | tr -d '\n' | pbcopy
```

**A command that needs a secret** asks for it and forgets it afterwards. Nothing lands in the shell's history or in a
file:

```bash
( read -rs "DATABASE_URL?Paste the address, then press Enter: "; export DATABASE_URL; pnpm db:deploy )
```

**T1. PDFs for the lawyer.** Run `pnpm dev`, open `/privacy` and `/texting-terms` at `http://<slug>.localhost:3000`, and
print both as PDF, together with the page of questions. After approval, set `legalApprovedOn` in
`src/dealers/<slug>.ts` to the date, like `"2027-01-31"`.
Any later change to those texts or to the authorization needs a new approval and a new date.

**T2. Code and host.** The program is on the branch `dealer-sites-aamotor-launch`, and `main` doesn't have it yet: merge
the branch into `main` first. Ask the owner before the first push. Create a private GitHub repository and push `main`. In
Vercel, import it on a Pro team. [Each push to `main` then goes live](https://vercel.com/docs/git), so work on branches.
Vercel also builds every other branch as a preview; those builds fail without the settings, which is harmless.

- The commits must carry an email address that belongs to the owner's GitHub account, and that account must be linked to
  Vercel. In the team's settings choose Manual Approval, so that nobody becomes a paid seat by accident.
- The first build fails and names the fields that are still `TODO_FROM_OWNER`. That is right.
  `ALLOW_PLACEHOLDER_CONFIG` doesn't get past it: the host ignores it. One unfinished dealer stops the build for all, so
  keep a new dealer on a branch until its page is complete.
- Set the [function region](https://vercel.com/docs/functions/configuring-functions/region) next to the database: `pdx1`
  for Oregon.

**T3. Settings.** In Vercel under Settings, Environment Variables. Choose **Production** only, and type Secret where the
table says so: [nobody can read a Secret again](https://vercel.com/docs/environment-variables), so save your own copy
first. A change counts only from the next deployment.

| Name | Secret | Where the value comes from |
| --- | --- | --- |
| `DATABASE_URL` | yes | Neon (T5), Connect, with connection pooling **on** |
| `ANTHROPIC_API_KEY` | yes | Claude Console, API keys: make a new one for this website |
| `RESEND_API_KEY` | yes | Resend, API Keys, sending access only |
| `RESEND_WEBHOOK_SECRET` | yes | Resend, Webhooks, the page of the webhook from T4 |
| `OWNER_ALERT_EMAIL` | no | the owner's address; several with commas. Best not at the platform domain |
| `PLATFORM_SENDING_DOMAIN` | no | the platform domain, without `app.` |
| `PLATFORM_CONTACT` | no | optional: your email address or phone number, for dealers whose payment is late. Only signed-in dealers see it |
| `PII_ENCRYPTION_KEY` | yes | the command above. **Two safe copies before anything else.** Never just replace it: see the README |
| `SESSION_SECRET` | yes | the command above once more, for a different value |
| `CRON_SECRET` | yes | the command above with `-hex` instead of `-base64`: only letters and digits |
| `S3_ENDPOINT` | no | Cloudflare R2: `https://<account ID>.r2.cloudflarestorage.com`, without the bucket's name |
| `S3_BUCKET` | no | the name of the bucket for ID photos |
| `S3_FEED_BUCKET` | no | the name of the other bucket, for the car files |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY` | yes | Cloudflare R2, the token from T6. The secret is shown once |

The other names in [.env.example](../../.env.example) stay out of the host: `ALLOW_PLACEHOLDER_CONFIG`,
`EMAIL_TRANSPORT`, `PLACEHOLDER_EMAIL`, `ID_SCAN_STORAGE`, `TEST_DATABASE_URL` and `CHECK_DATABASE_URL` are for a
developer's computer. `AI_REPLIES=off` is a switch for emergencies: every shopper then gets the dealer's standard reply.

**T4. Email.** In Resend:

1. [Add the platform domain](https://resend.com/docs/add-a-domain), and copy its records exactly into the DNS settings.
   They cover SPF, DKIM and the return path. At Cloudflare, switch the proxy off for them.
2. Once it is verified, add [DMARC](https://resend.com/docs/dashboard/domains/dmarc): a TXT record named `_dmarc` with
   `v=DMARC1; p=none; rua=mailto:<a mailbox somebody reads>;`.
3. Add a [webhook](https://resend.com/docs/webhooks/create-webhook) to
   `https://app.<platform domain>/api/webhooks/resend` with the events `email.bounced`, `email.failed`,
   `email.suppressed` and `email.complained`. Its page shows the signing secret.

Dealers start without a `sendingDomain` of their own: replies come from `sales@` the platform domain, and answers go to
the first address in `notifyEmails`. A dealer's own domain needs the same records in its DNS settings. Switch only while
`/admin` shows 0 under "Not finished".

**T5. Database.** In Neon, create a project in [AWS Oregon](https://neon.com/docs/introduction/regions). It has to be on
the Launch plan before step 10. Switch "scale to zero" off then.

1. Keep the [history window](https://neon.com/docs/introduction/restore-window) at 1 day and schedule no snapshots. A
   longer one keeps deleted applications longer than the 90 days that `/privacy` promises, and would have to be named
   there.
2. Create a **second, empty project** in the same region for the check below, and delete it afterwards. Never use the
   real one: the check deletes everything in it. Use the [direct
   address](https://neon.com/docs/connect/connection-pooling), without `-pooler`. Its last line must say that the result
   counts.

   ```bash
   ( read -rs "CHECK_DATABASE_URL?Paste the address of the EMPTY test project: "; export CHECK_DATABASE_URL; pnpm check:database )
   ```

3. Create the tables in the real one with the `pnpm db:deploy` command above, also with the direct address. The build
   doesn't do it.

**T6. Storage and DealerCenter's file.** In [Cloudflare R2](https://developers.cloudflare.com/r2/get-started/) create
two buckets: one for ID photos, one for the car files. Leave public access off for both: buckets are [private at
first](https://developers.cloudflare.com/r2/buckets/create-buckets/). R2 [keeps no old
versions](https://developers.cloudflare.com/r2/api/s3/api/); at another provider, switch versions off, or deleted ID
photos live on. Make a [token](https://developers.cloudflare.com/r2/api/tokens/) with "Object Read & Write" for
these two buckets only. It is for the program, and nobody else gets it.

The program reads one CSV file per dealer, at `dealercenter.feedPath` in the bucket for car files, every 3 hours. The file
has to be written again at least once a day, also when no car has changed: from 26 hours on, the owner gets an email that
it is old. **Nothing in the program brings the file there.** Which way fits depends on DealerCenter's answer:

| DealerCenter can | Then |
| --- | --- |
| write into an S3-type bucket | a second token, for the bucket with the car files only |
| send by SFTP or FTP | a paid service that stores what arrives in R2. [SFTPCloud describes this for R2](https://sftpcloud.io/docs/bring-your-storage/cloudflare-r2), [from €39 a month](https://sftpcloud.io/pricing). [Couchdrop](https://www.couchdrop.io/pricing) starts at $50, but doesn't name R2. Ask before paying |
| offer a web address, or only email | a small addition to the program |

**Never give DealerCenter, or a service in between, a token for the bucket with the ID photos.** Whoever has one can delete
them.

First look at the sample file as plain text, not in a spreadsheet:

- Everything with a comma in it must have quotes around it: prices and mileage, like `"$18,500"`, and texts such as the
  trim and the description.
- Every row must have as many cells as the header: none more, and none fewer, also for a car without a photo.
- The header line must not end with a comma. **If it does, stop before going live:** the import then needs one more check,
  that every row has the same number of cells.

Otherwise ask DealerCenter to change the export: the program skips such rows where it can tell, and rejects the file if
too few are left.

With the real sample file: set `companyId`, `leadEmail`, `feedPath` and every name in `fieldMap`. Add the sample,
without personal details, to `tests/fixtures` and to the feed's tests. Check that it has a header row, one dealer only,
and what separates the photo addresses: that goes into `photoSeparator`, such as `"|"` or `","`. After the first
import, open the dealer at `/admin`: the list of imports says how many rows were skipped and why, and how many cars
have no price, mileage or photo. Photos are shown as they come and aren't made smaller: below about 1,200 pixels wide
they look soft, and at several megabytes each they are slow on a phone.

**T7. The AI's judgment.** `pnpm check:replies` without `--yes` only prints the number of calls: 253. With the real key
they cost an estimated $2 to $5 at [$4 per million tokens in and $20
out](https://platform.claude.com/docs/en/about-claude/pricing):

```bash
( read -rs "ANTHROPIC_API_KEY?Paste the key: "; export ANTHROPIC_API_KEY; pnpm check:replies --yes )
```

Every "Bad line approved" has to be looked at before the launch. A few good replies rejected are harmless: those
shoppers get the standard reply. In the Claude Console, set a [monthly
limit](https://platform.claude.com/docs/en/api/rate-limits) well above what you expect. When it is reached, or the
credit runs out, shoppers get the standard reply.

Then see how long whole replies take. The same command with `--whole` in front of `--yes` writes 46 replies the way a
lead would, for an estimated $1 to $2:

```bash
( read -rs "ANTHROPIC_API_KEY?Paste the key: "; export ANTHROPIC_API_KEY; pnpm check:replies --whole --yes )
```

It gives the time of each call, the share of standard replies, and why they were sent. Claude stops writing after 10
seconds and reviewing after 6. The first call of each kind is listed apart, because Claude may have to prepare the
shape of the answer then, and again after some time without one. If the first calls are much slower than the others, or
close to those limits, the first shopper after a quiet night gets the standard reply: tell Claude, which can then have
the program ask once in a while. More than one standard reply in ten needs a look before the launch.

**T8. First deployment.**

1. Complete `src/dealers/<slug>.ts`: nothing left as `TODO_FROM_OWNER`, and the dealer has confirmed everything marked
   "OWNER REVIEW". In `about` and `faq`, write `{hours}`, `{phone}`, `{address}` and `{dealerName}`, and the website
   puts in the dealer's own. The header shows the dealer's name as text; `brand.logoUrl` isn't used yet, so a real logo needs a small change to the program. Both of these are
   optional: `brand.accent` (a color for the main buttons, which are black without it; the build refuses one that is too light to see) and the video below.

   **A video for the home page** (`heroVideo`). Ask the dealer for 10 to 20 seconds of their lot or a car, filmed
   sideways and held still, without people who can be recognized. The site shows it in black and white, without sound,
   again and again. It needs an `mp4` (H.264, 1080p, no sound track, under about 6 MB), a `still` (a picture from it),
   and can have a smaller `webm` and a `credit` line. Each is an `https://` address, or a path like
   `/dealers/<slug>/lot.mp4` for a file in `public/`. Without a video the newest car's photo is there.
2. Put the real domain first in `domains`, with `www.` if the old website's address ends up with it, and without if not
   (T12). Put the test address `<slug>.<platform domain>` second. An address that isn't listed there answers 404,
   `*.vercel.app` too.
3. Run `pnpm test`, `pnpm test:e2e`, `pnpm lint`, `pnpm tsc --noEmit`, and `pnpm build` without any switch. The build
   must pass now.
4. In Vercel, [add](https://vercel.com/docs/domains/working-with-domains/add-a-domain) `app.<platform domain>` and
   `<slug>.<platform domain>`. The owner enters the records.
5. Push to `main`. Then look at the [cron jobs' log](https://vercel.com/docs/cron-jobs/manage-cron-jobs): the retry job
   must answer 200 every minute. The cars appear after the first import, at the next full third hour in UTC (0, 3, 6 and
   so on).
6. `https://app.<platform domain>/api/health` must answer 200 within a few minutes.
7. Now the owner makes their own login (T9) and opens `/admin`. One notice is normal there: "Waiting for the first run",
   until the daily clean-up has run for the first time, at 9:00 UTC. The headline says "Not everything has started yet"
   until then. "Checking your address" is normal too: within minutes the owner gets the email "Alerts now go to this
   address", and about an hour later the notice is gone. If the email doesn't come, look in the spam folder first.
   Anything else needs a look.
8. Tell the dealer that three tests are coming: each one sends them an email and goes to DealerCenter. Leave the website
   alone for a quarter of an hour, then open a car and send a form. Do it three times. The first
   connection to the database is the slow one, and the program waits only a few seconds for it. If a page fails or a form
   asks to be sent again, look for database timeouts in Vercel's log, and solve that before the test leads. Then wait an
   hour before step 12, or use another email address there: more than five forms an hour with one address are "Held".
9. Set up the firewall (T11).

The jobs need the Pro plan: on Hobby they run [once a day at most](https://vercel.com/docs/cron-jobs/usage-and-pricing).
Vercel calls Cron Jobs [legacy](https://vercel.com/docs/cron-jobs) and points to
[Schedules](https://vercel.com/docs/schedules), which are in beta and may start a job a minute or more late. Stay with
Cron Jobs for the launch, and read both pages again on launch day. If they have changed, follow [the guide for
moving](https://vercel.com/docs/schedules/migrate-from-cron-jobs).

**T9. Logins.** The owner's first, then one for each person at the dealer, who types the password themselves. Without
the dealer next to this Mac, set a long random password, hand it over by phone, and repeat the command later with one of
their own. Use the direct address:

```bash
( read -rs "DATABASE_URL?Paste the address, then press Enter: "; export DATABASE_URL; pnpm user <email> --owner )
( read -rs "DATABASE_URL?Paste the address, then press Enter: "; export DATABASE_URL; pnpm user <email> --dealer <slug> )
```

At the first login they set up an authenticator app. Until then the password alone is enough to do that, so have them
sign in right away. If somebody's phone and recovery codes are gone: for a dealer, "Reset second step" on the dealer's
page; for the owner, the same command with `pnpm reset-code <email>`.

**T10. The alarm.** At UptimeRobot, a monitor of type HTTP(s) for `https://app.<platform domain>/api/health`, every 5
minutes, to an address that isn't at the platform domain. Anything but 200 is an alarm.

**T11. Firewall.** In Vercel under Firewall, add [a rate
limit](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting): method POST, by IP address, 20 in 60 seconds,
for every path except those that start with `/api/cron` or `/api/webhooks`. Begin with the action "Log". After two days,
if it caught no real visitor, change it to 429. It costs from $0.50 per million requests. The program's own limits for
forms and logins work without it ([README](../../README.md#held-leads)).

**T12. The dealer's domain.**

1. In step 14: collect the old website's addresses from its `/sitemap.xml`, its menu and a Google search for
   `site:<domain>`. Enter them in `redirects`, old path to new path, such as `"/inventory.aspx": "/"`. Copy each old
   one exactly as the browser's address bar shows it, signs like `%20` included, but from the first `/` after the
   domain and without what follows a `?`. Upper and lower case and a slash at the end don't matter. The build refuses
   full addresses, the same old address twice, and old addresses that lead to each other in a circle. Try each one at
   the test address.
2. In step 14: read the screenshot of the DNS settings, and write the owner a list of the lines to change.
   - An **MX** line that names the domain itself, or another name whose line changes, would take the dealer's email along.
     Give the mail server a name of its own first, with whoever runs that email.
   - **AAAA** lines for the domain or `www` would still lead part of the visitors to the old website. They are on the list
     too: to be deleted, and put back for an undo.
3. One address is the main one, and the other leads to it. Keep what the old website does: open it without `www.` and see
   where you end up. Browsers remember that for long, so the opposite would send returning visitors in a circle. Enter the
   main one first in `domains`, and let [the other redirect to it](https://vercel.com/docs/domains/working-with-domains/deploying-and-redirecting)
   in Vercel.
4. Add the domain and `www.` in Vercel, and enter the [records it
   shows](https://vercel.com/docs/domains/working-with-domains/add-a-domain): an A record, and a CNAME for `www`. Don't
   change the nameservers: that would move the email records too.
5. The website tells browsers to open the domain only with `https://` for a year. After an undo the old website must
   therefore still work with `https://`. Browsers remember our redirects too.

**T13. Later changes.** Run `pnpm db:deploy` before the deployment that needs new tables. Before changing senders or
recipients of emails, wait for 0 under "Not finished".

## Part 4: providers

Read on December 16, 2026. Prices are before tax and can change.

| Need | Recommended | Plan and price | Why |
| --- | --- | --- | --- |
| Host | [Vercel](https://vercel.com/pricing) | **Pro**, $20 a month, with $20 of use included | made for this kind of program; the free plan can't run a job every minute, and [isn't for business](https://vercel.com/legal/terms) |
| Database | [Neon](https://neon.com/pricing) | **Launch**, by use: estimated $20 a month | in Oregon like the host; the free plan's 100 hours would run out, as the website never sleeps |
| Private files | [Cloudflare R2](https://developers.cloudflare.com/r2/pricing/) | by use: 10 GB free, then about 2 cents per GB a month | private at first, and keeps no old versions |
| Email | [Resend](https://resend.com/pricing) | **Pro**, $20 a month | the program is built for it; the free plan stops at 100 emails a day, which is 33 leads |
| AI replies | [Claude Console](https://platform.claude.com/docs/en/about-claude/pricing) | credit, from $5: estimated a few cents per lead | the program is built for it. A Claude subscription isn't the same as this credit |
| Alarm | [UptimeRobot](https://uptimerobot.com/pricing/) | Free | checks every 5 minutes, and allows business use |
| Copy of the program | [GitHub](https://github.com/pricing) | Free | Vercel takes new versions from there |

Not checked: how these companies' contracts fit a dealer's duties for credit applications. That is a question for the
lawyer.
