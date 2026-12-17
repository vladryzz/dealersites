# Website Switch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner can set each dealer's website to active, payment due or paused on their own page.

**Architecture:** One row per dealer in a new table holds the state. The middleware reads it, with a short memory per server, and answers for a paused dealer before any page or form action runs. The owner's and the dealer's pages read it directly.

**Tech Stack:** Next.js 15.5 (middleware on the Node.js runtime), Prisma 7 + Postgres, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-website-switch-design.md`

## Global Constraints

- A dealer without a row is `ACTIVE`.
- If the database can't be asked, the last known state counts, otherwise the website is open. The question never holds a page up for more than 1 second.
- A change works within a minute on every server.
- Paused answers have the status 503, `Retry-After: 86400` and `Cache-Control: no-store`, and no script, form or phone number.
- Only an owner can change a state. Every change writes an `OwnerAction`.
- The purge, the retries, the import, the portal and the admin never depend on the state.
- An unknown host still returns 404.
- Migrations only add, so the version that is running keeps working.
- UI follows `design-taste:design-taste` and the black and white look; words are short and in sentence case.

## Review Focus

1. The database is slow or away: an active dealer's website must open as before → Task 1.
2. A shopper has a form open when the pause starts: no lead is saved, and they get a clear answer with nothing typed lost → Task 2.
3. An address with a trailing slash, an old address that redirects, `www.`, `/favicon.ico`, `/api/form-token`, `/share.png` while paused → Task 2.
4. Two owners press different buttons at once, or one presses twice: the page shows what is true → Task 3.
5. A dealer who is paused tries to change the state by calling the action → Task 3.

---

### Task 1: The state, and how it is read

**Files:**
- Modify: `prisma/schema.prisma`; create one migration `20261226080000_website_state`
- Create: `src/dealers/website-state.ts`
- Test: `tests/website-state.test.ts`

**Interfaces:**
- Produces: `enum WebsiteState { ACTIVE PAYMENT_DUE PAUSED }`; `model DealerAccount { dealerSlug String @id, websiteState WebsiteState @default(ACTIVE), since DateTime @default(now()) }`; `OwnerActionKind` gains `SET_WEBSITE_STATE`; `OwnerAction` gains `websiteState WebsiteState?`
- Produces: `readAccount(slug: string): Promise<{ state: WebsiteState; since: Date | null }>` (always asks the database; for the owner's and dealer's pages)
- Produces: `isPaused(slug: string, now?: number): Promise<boolean>` (for the middleware; remembers an answer for 15 seconds; never throws)

- [ ] **Step 1: Write the failing tests**
  - `a dealer without a row is active`: `readAccount("aamotorpdx")` equals `{ state: "ACTIVE", since: null }`
  - `only PAUSED is paused`: false for `ACTIVE` and `PAYMENT_DUE`, true for `PAUSED`
  - `a change is seen after 15 seconds`: same answer at 14_999 ms with one query in all, the new one at 15_001 ms
  - `one dealer's state says nothing about another's`
  - `a database that fails or hangs leaves the website as it was last known`: true stays true, false stays false, never asked before gives false; each within 1_200 ms, and logged as a short code without the error's text
  - `many requests at once ask the database once`
- [ ] **Step 2: Run** `pnpm exec vitest run tests/website-state.test.ts`. Expected: FAIL, module not found
- [ ] **Step 3: Add the schema and the migration, then implement both functions.** `isPaused` keeps `{ paused, askedAt, pending }` per slug and races the query against 1 second. After a failure it waits 5 seconds before it asks again.
- [ ] **Step 4: Run the tests again.** Expected: PASS. Run the whole migration history on an empty database; expected: no difference from the schema
- [ ] **Step 5: Commit** `feat: a state for each dealer's website`

### Task 2: The paused website

**Files:**
- Modify: `src/middleware.ts` (async, `runtime: "nodejs"` in `config`), `tests/dealers.test.ts` and `tests/csp.test.ts` (await it)
- Create: `src/dealers/paused-page.ts`
- Test: `tests/paused.test.ts`, `e2e/switch.spec.ts`

**Interfaces:**
- Consumes: `isPaused(slug)` from Task 1
- Produces: `pausedPage(dealer: DealerConfig): string`, a whole HTML page with its own styles: the dealer's name, "This website is currently unavailable." and "Please check back later."; every inserted text is escaped

- [ ] **Step 1: Prove the runtime first.** Set `runtime: "nodejs"`, call `isPaused` in the middleware, run `pnpm exec next build` and open a page of the build. Expected: 200, and the build names the middleware as Node.js. If the database client can't be bundled there, stop and report: the check then moves into an internal route that the middleware asks.
- [ ] **Step 2: Write the failing tests** for the order in the middleware: cron, platform host, unknown host, paused, redirect, the rest
  - `every page, form action and route of a paused dealer answers 503`: GET and POST on `/`, `/finance`, `/cars/x`, an old address that redirects, `/api/form-token`, `/share.png`, `/sitemap.xml`, with the headers above
  - `its icon and robots.txt still answer`, so that search engines don't read the pause as a ban
  - `payment due changes nothing for shoppers`
  - `the portal, the admin and the scheduled jobs never ask`: `isPaused` is not called
  - `an unknown host is 404 also when a dealer is paused`
  - `the page has no script, form or phone number, and escapes the name`
- [ ] **Step 3: Implement, and run** `pnpm exec vitest run tests/paused.test.ts tests/dealers.test.ts tests/csp.test.ts`. Expected: PASS
- [ ] **Step 4: Browser tests** in `e2e/switch.spec.ts`
  - a paused website shows the plain page at 375 and 1440 px; after switching back, the cars are there again
  - a contact form and a financing application that were open when the pause began: no lead is saved, the entries stay on the screen, and the shopper reads the existing "We couldn't confirm" text with the phone number
- [ ] **Step 5: Run** `pnpm exec playwright test e2e/switch.spec.ts e2e/site.spec.ts`. Expected: PASS
- [ ] **Step 6: Commit** `feat: a paused dealer's website shows one plain page`

### Task 3: The owner's switch

**Files:**
- Modify: `src/portal/owner-actions.ts`, `src/app/(platform)/admin/dealers/[slug]/page.tsx`, `src/app/(platform)/admin/page.tsx`
- Create: `src/components/portal/WebsiteSwitch.tsx`
- Test: `tests/portal.test.ts`, `e2e/switch.spec.ts`

**Interfaces:**
- Consumes: `readAccount`, `WebsiteState` from Task 1; `Confirm`, `asOwner`
- Produces: `setWebsiteState(slug: string, state: WebsiteState): Promise<ConfirmState>`, a server action

- [ ] **Step 1: Write the failing tests**
  - `the owner sets a state`: the row, its `since`, and one `OwnerAction` with `websiteState`, owner and dealer
  - `the same state again changes nothing`: `since` stays, no second `OwnerAction`
  - `a dealer, or somebody signed out, can't`: "You aren't signed in any more. Load the page again.", no row
  - `an unknown dealer or a made-up state is refused`
- [ ] **Step 2: Run** `pnpm exec vitest run tests/portal.test.ts`. Expected: the new ones FAIL
- [ ] **Step 3: Implement the action**: the row and the `OwnerAction` in one transaction with the dealer's lock from `src/db/lock.ts`
- [ ] **Step 4: Build the section "Website"** above "Leads" on the dealer's page: the state with "since", and a button for each of the other two. Pausing goes through `Confirm`:
  - Title: "Pause this website?"
  - Text: "Shoppers see a plain page that says the website is unavailable, and no new leads come in. Nothing is deleted, and you can turn it back on at any time. A pause of more than a few days can cost the website its place in Google."
  - Buttons: "Pause website", "Pausing…", "Keep it on"
  - After each change: "This can take up to a minute."
  - On `/admin`, a status beside the dealer's name: "Payment due" or "Paused", nothing when active
- [ ] **Step 5: Browser test**: the owner pauses and turns back on, at 375 and 1440 px, in light and dark. Run the portal and switch specs. Expected: PASS
- [ ] **Step 6: Commit** `feat: the owner switches a dealer's website`

### Task 4: The dealer's notice, the docs, and the whole run

**Files:**
- Modify: `src/components/portal/Shell.tsx`, `.env.example`, `README.md`, `docs/onboarding/checklist.md`
- Test: `tests/portal.test.ts`, `e2e/switch.spec.ts`

**Interfaces:**
- Consumes: `readAccount` from Task 1; the environment variable `PLATFORM_CONTACT`

- [ ] **Step 1: Write the failing tests**
  - `payment due`: on every page of the dealer's portal, "Your payment is late." and "Please contact us at <PLATFORM_CONTACT> to keep your website on."
  - `paused`: "Your website is paused." and "Shoppers can't see it, and no new leads come in. Please contact us at <PLATFORM_CONTACT> to turn it back on."
  - without `PLATFORM_CONTACT`: "Please contact us to …"; active: no notice; an owner never sees it
  - `a paused dealer still opens the leads and credit applications they had`, and each opening is still logged
- [ ] **Step 2: Implement the notice in `Shell`**, as a `Warning` above the page. Run the tests. Expected: PASS
- [ ] **Step 3: Docs.** README: the three states, what goes on during a pause, what happens if the database is away. Checklist: a step "If a dealer stops paying" (payment due, then pause, then on again), and one in the test sheet: pause the test website on the real host, see the plain page within a minute, turn it back on. `.env.example`: `PLATFORM_CONTACT`
- [ ] **Step 4: Everything once**: `pnpm typecheck`, lint, `pnpm test`, `pnpm test:e2e`, build. Expected: all pass
- [ ] **Step 5: Commit** `feat: the dealer sees when a payment is late or the website is paused`
