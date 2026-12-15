# Dealer Sites — Plan 1: A&A Motor PDX Launch

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship A&A Motor PDX's site on a multi-dealer codebase: live DealerCenter inventory, lead forms, a reply to every lead within 30 seconds, ADF delivery to DealerCenter, an encrypted credit application, a dealer portal and an owner admin.

**Architecture:** One Next.js App Router app. The dealer is resolved from the request host and its config lives in a typed file per dealer (`src/dealers/<slug>.ts`). Postgres (via Prisma) holds vehicles, leads, credit apps and users. A lead is saved first. Processing then starts right after the response (`after()`), and a once-a-minute cron retries any step that didn't finish. Inventory is imported by cron from the CSV feed DealerCenter delivers into a storage bucket.

**Tech Stack:** Next.js 15 (App Router, TypeScript, server actions), Tailwind CSS, Prisma + Postgres, Zod, Vitest, Playwright, `@anthropic-ai/sdk`, Resend (email), S3-compatible private bucket (feeds + ID scans), `iron-session` + `bcryptjs` (auth), Vercel (hosting, crons, custom domains).

**Spec:** `docs/superpowers/specs/2026-12-14-dealer-sites-design.md`

**Out of this plan (Plan 2):** SMS replies/alerts (A2P 10DLC), monthly dealer email reports, tooling to onboard more dealers. Build the `smsEnabled` flag into dealer config now (always `false`) so Plan 2 only adds the sender.

## Global Constraints

- Every lead gets a shopper reply **within 30 seconds** of submit, measured `lead.createdAt → lead.replySentAt`.
- Claude call: model `claude-opus-5-5`, `output_config: { effort: "low" }`, request timeout **10_000 ms**, `maxRetries: 0`. Any failure, timeout, refusal or guard rejection means sending the dealer's template reply instead.
- Email is required on every lead form; phone is optional.
- SSN, DOB, driver's license number and ID images are **never** put in email, ADF, logs or error messages. They're encrypted at rest (AES-256-GCM, key from `PII_ENCRYPTION_KEY`) and purged **90 days** after submit.
- Every credit-app view writes an access-log row (user, credit app, timestamp).
- A dealer user can see only rows whose `dealerSlug` matches their own. An owner sees all.
- An unknown host returns 404. It must never fall back to some dealer.
- Reply rules: the only dollar amount allowed is the vehicle's listed price; no APR, rate, payment or "%"; no promise of availability beyond "currently listed"; signed as the dealership with its phone and address.
- Inventory sync runs every 3 hours. A feed with 0 rows, or under 50% of the currently listed count, is rejected, and existing inventory stays as is.
- Look: clean, photo-forward, generous whitespace, one accent color from dealer config. Use the `design-taste:design-taste` skill when building UI.

## Review Focus

1. **Claude slow or down.** The shopper still gets the template reply inside 30s → Task 7 test `falls back to template when Claude exceeds timeout`, Task 8 test `meets 30s SLA with hung Claude`.
2. **Double-submitted form** (double click, back+resubmit). One lead, one reply → Task 6 test `same idempotency key creates one lead`, Task 8 test `processLead twice sends one reply`.
3. **Car sold between viewing and inquiring.** The reply doesn't say it's available → Task 7 test `sold vehicle reply offers similar cars, no availability claim`.
4. **Broken or partial DealerCenter feed.** Inventory isn't wiped → Task 3 tests `rejects empty feed` and `rejects feed under half of listed count`.
5. **Cross-dealer access** (dealer B opens dealer A's lead URL; an unknown host). 404 → Task 1 test `unknown host resolves to null`, Task 10 test `dealer cannot open another dealer's lead`.

---

## File Structure

```
src/
  dealers/schema.ts           DealerConfig zod schema + type
  dealers/aamotorpdx.ts       A&A config
  dealers/index.ts            registry, resolveDealer(host)
  middleware.ts               host → dealer header, per-dealer redirects
  db/client.ts                Prisma client
  inventory/feed.ts           parseFeed(csv, fieldMap) → VehicleInput[]
  inventory/import.ts         importInventory(dealerSlug, rows) → ImportResult
  inventory/query.ts          listVehicles(), getVehicle()
  leads/schema.ts             zod schemas per lead type
  leads/submit.ts             submitLead server action
  leads/reply.ts              writeReply(), templateReply(), guardReply()
  leads/adf.ts                buildAdf()
  leads/email.ts              sendEmail() (Resend) + test transport
  leads/process.ts            processLead()
  credit/crypto.ts            encryptPII(), decryptPII()
  credit/submit.ts            submitCreditApp server action
  credit/storage.ts           private bucket put/getSignedUrl
  auth/session.ts             login, requireUser(role)
  app/(site)/...              public pages
  app/portal/...              dealer portal
  app/admin/...               owner admin
  app/api/cron/...            import-inventory, retry-leads, purge-pii
prisma/schema.prisma
tests/fixtures/dealercenter-sample.csv
```

---

### Task 1: Scaffold, dealer config, host resolution

**Files:**
- Create: project scaffold (`pnpm create next-app` with TS, Tailwind, App Router, `src/`), `vitest.config.ts`, `src/dealers/schema.ts`, `src/dealers/aamotorpdx.ts`, `src/dealers/index.ts`, `src/middleware.ts`, `.env.example`
- Test: `tests/dealers.test.ts`

**Interfaces:**
- Produces: `type DealerConfig` (zod-inferred) with fields `slug, name, domains: string[], dealercenter: { companyId: string; leadEmail: string; feedPath: string; fieldMap: Record<string,string> }, notifyEmails: string[], phone, address: { street, city, state, zip }, geo?: {lat,lng}, hours: { day: string; open?: string; close?: string }[], brand: { logoUrl, accent: string /* hex */ }, tagline, about: string, faq: {q,a}[], sendingDomain?: string, redirects: Record<string,string>, replyTemplate: { subject: string; body: string }, smsEnabled: false`.
- Produces: `resolveDealer(host: string): DealerConfig | null`, `getDealer(slug: string): DealerConfig` (throws when unknown).
- Produces: middleware sets request header `x-dealer-slug`; pages read it via `currentDealer(): DealerConfig` (in `src/dealers/index.ts`, uses `headers()`; calls `notFound()` when missing).

- [ ] **Step 1:** `git init`, scaffold Next.js, add Vitest; `.env.example` lists `DATABASE_URL, ANTHROPIC_API_KEY, RESEND_API_KEY, PII_ENCRYPTION_KEY, SESSION_SECRET, S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY, CRON_SECRET, PLATFORM_SENDING_DOMAIN`.
- [ ] **Step 2: Write failing tests**

```ts
test("resolves A&A by its domain and www", () => {
  expect(resolveDealer("aamotorpdx.com")?.slug).toBe("aamotorpdx");
  expect(resolveDealer("www.aamotorpdx.com")?.slug).toBe("aamotorpdx");
});
test("resolves dev host <slug>.localhost:3000", () => {
  expect(resolveDealer("aamotorpdx.localhost:3000")?.slug).toBe("aamotorpdx");
});
test("unknown host resolves to null", () => {
  expect(resolveDealer("evil.example.com")).toBeNull();
});
test("every registered dealer config passes the schema", () => {
  for (const d of allDealers()) expect(() => DealerConfigSchema.parse(d)).not.toThrow();
});
```

- [ ] **Step 3: Run** `pnpm vitest run tests/dealers.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 4: Implement** the schema, registry and middleware. A&A values: name `A&A MOTOR PDX`, street `5713 SE 82nd Ave`, city `Portland`, state `OR`, zip `97266`, phone `(503) 386-2867`, hours Mon–Fri 10:00–18:00, Sat 10:00–15:00, Sun closed. Leave `companyId`, `leadEmail`, the domain and `fieldMap` as clearly marked `TODO_FROM_OWNER` strings, and make the schema reject them only when `NODE_ENV=production`. Middleware returns 404 for an unknown host, and issues a 301 when the path is in `dealer.redirects`.
- [ ] **Step 5: Run** the tests. Expected: PASS.
- [ ] **Step 6: Commit** `feat: scaffold, dealer config, host resolution`.

### Task 2: Database schema

**Files:**
- Create: `prisma/schema.prisma`, `src/db/client.ts`, `tests/helpers/db.ts`, `docker-compose.yml` (Postgres 16 for dev and test)
- Test: `tests/db.test.ts`

**Interfaces:**
- Produces models:
  - `Vehicle { id, dealerSlug, vin, stockNumber, year Int, make, model, trim?, price Int /* whole dollars */, mileage Int, bodyType BodyType(CAR|TRUCK|SUV|VAN|OTHER), drivetrain?, transmission?, fuel?, exteriorColor?, description?, photos String[], status VehicleStatus(LISTED|SOLD), firstSeenAt, lastSeenAt, soldAt? ; @@unique([dealerSlug, vin]) }`
  - `Lead { id, dealerSlug, type LeadType(VEHICLE|FINANCE|TRADE|CONTACT), idempotencyKey @unique, vehicleId?, firstName, lastName, email, phone?, message?, smsConsent Boolean, tradeInfo Json?, createdAt, replyStatus StepStatus, replySource ReplySource?(AI|TEMPLATE), replySentAt?, adfStatus StepStatus, dealerAlertStatus StepStatus, attempts Int @default(0), lastError? }` where `StepStatus = PENDING|SENT|FAILED`
  - `CreditApp { id, leadId @unique, encrypted String /* base64 AES-GCM payload */, idScanKey?, purgeAfter DateTime, purgedAt? }`
  - `CreditAppAccess { id, creditAppId, userId, at }`
  - `User { id, email @unique, passwordHash, role Role(OWNER|DEALER), dealerSlug? }`
  - `ImportRun { id, dealerSlug, startedAt, finishedAt?, ok Boolean, rows Int, added Int, updated Int, sold Int, error? }`
- Produces: `resetDb()` test helper that truncates all tables.

- [ ] **Step 1: Write failing test** `unique (dealerSlug, vin) rejects duplicate vehicle`: inserting the same `(aamotorpdx, VIN1)` twice throws a Prisma `P2002` error.
- [ ] **Step 2: Run** and confirm it fails.
- [ ] **Step 3: Write the schema**, then run `prisma migrate dev --name init`.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `feat: database schema`.

### Task 3: Inventory import from DealerCenter feed

**Files:**
- Create: `src/inventory/feed.ts`, `src/inventory/import.ts`, `src/app/api/cron/import-inventory/route.ts`, `tests/fixtures/dealercenter-sample.csv` (12 rows: assumed DealerCenter columns `VIN, StockNumber, Year, Make, Model, Trim, Price, Mileage, BodyStyle, Drivetrain, Transmission, FuelType, ExteriorColor, Description, PhotoURLs` (pipe-separated). Replace these when the real export sample arrives.)
- Test: `tests/inventory.test.ts`

**Interfaces:**
- Consumes: `DealerConfig.dealercenter.fieldMap` (our field name → feed column), `feedPath`.
- Produces: `parseFeed(csv: string, fieldMap: Record<string,string>): { rows: VehicleInput[]; skipped: { line: number; reason: string }[] }`, `importInventory(dealerSlug: string, rows: VehicleInput[]): Promise<ImportResult>` where `ImportResult = { ok: boolean; added: number; updated: number; sold: number; error?: string }`. Also `mapBodyType(raw: string): BodyType`.

- [ ] **Step 1: Write failing tests**

```ts
test("parses sample feed into 12 vehicles", ...)            // rows.length === 12, rows[0].price is a number, photos is an array
test("skips row with missing VIN, keeps the rest", ...)       // skipped[0].reason === "missing VIN"
test("maps body styles", () => {
  expect(mapBodyType("Pickup")).toBe("TRUCK");
  expect(mapBodyType("Sport Utility")).toBe("SUV");
  expect(mapBodyType("Cargo Van")).toBe("VAN");
  expect(mapBodyType("Sedan")).toBe("CAR");
});
test("import adds new, updates changed price, marks missing as SOLD", ...) // second import without VIN3: VIN3.status === "SOLD", soldAt set
test("relisted VIN returns to LISTED", ...)
test("rejects empty feed", ...)                     // ok false, nothing marked sold
test("rejects feed under half of listed count", ...) // 10 listed, feed of 4 → ok false, still 10 listed
test("only touches the importing dealer's vehicles", ...)
```

- [ ] **Step 2: Run** and confirm they fail.
- [ ] **Step 3: Implement.** Use `csv-parse/sync`. Strip `$` and `,` from price and mileage. Run the import in a single transaction. Record an `ImportRun` row every time, including when the feed is rejected. The cron route checks `Authorization: Bearer ${CRON_SECRET}`, then reads `feedPath` from the bucket for each dealer.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat: DealerCenter inventory import`.

### Task 4: Public site — layout, home, inventory, vehicle page

**Files:**
- Create: `src/inventory/query.ts`, `src/app/(site)/layout.tsx`, `src/app/(site)/page.tsx`, `src/app/(site)/cars/[slug]/page.tsx`, `src/components/{Header,Footer,VehicleCard,InventoryGrid,VisitBlock}.tsx`, `src/app/sitemap.ts`, `src/app/robots.ts`
- Test: `tests/inventory-query.test.ts`, `e2e/site.spec.ts`

**Interfaces:**
- Produces: `listVehicles(dealerSlug, { type?: BodyType | "SOLD"; sort?: "newest"|"price"|"miles" }): Promise<Vehicle[]>`, `countsByType(dealerSlug): Promise<Record<BodyType|"ALL"|"SOLD", number>>`, `getVehicle(dealerSlug, slug): Promise<Vehicle|null>`, `vehicleSlug(v): string` = `${year}-${make}-${model}-${vin last 6}` lowercased and hyphenated.
- Sold vehicles: shown under the "Sold" tab for 14 days after `soldAt`, then hidden.

- [ ] **Step 1: Write failing tests:** `default list excludes SOLD`, `sort price ascending`, `sort miles ascending`, `newest sorts by firstSeenAt desc`, `getVehicle for another dealer's VIN returns null`, `sold older than 14 days not in SOLD tab`.
- [ ] **Step 2: Run** and confirm they fail. **Step 3: Implement** the queries. **Step 4: Run** and confirm they pass.
- [ ] **Step 5: Build the pages.** Nav: Cars, Financing, Sell your car, Visit, About, FAQ. A top bar shows the address and a tap-to-call phone link. Home: H1 `Used cars, trucks and SUVs in {city}, {state}`, a hero using the newest vehicle's first photo, then the type tabs with counts, the sort control and the grid. Vehicle page: photo gallery, specs, price, a "Check availability" form (Task 6), and JSON-LD `Car` plus `AutoDealer`. Pages are server-rendered with `revalidate = 300`.
- [ ] **Step 6: Write the e2e test** `home shows listed cars and vehicle page loads`. Seed with the fixture, open `aamotorpdx.localhost:3000`, click the first card, and check that the price is visible. **Run** `pnpm playwright test e2e/site.spec.ts`. Expected: PASS.
- [ ] **Step 7: Commit** `feat: public site and inventory pages`.

### Task 5: Content pages

**Files:**
- Create: `src/app/(site)/{visit,about,faq,contact}/page.tsx`
- Test: extend `e2e/site.spec.ts`

- [ ] **Step 1: Write the e2e test** `content pages render dealer facts`. `/visit` shows `5713 SE 82nd Ave` and the Saturday hours. `/faq` shows every FAQ entry from config.
- [ ] **Step 2: Implement** the pages from `DealerConfig`. Visit includes a directions link (`https://maps.google.com/?q=<encoded address>`). `/contact` hosts the contact form (Task 6).
- [ ] **Step 3: Run** and confirm the tests pass. **Step 4: Commit** `feat: content pages`.

### Task 6: Lead capture (vehicle, trade, contact)

**Files:**
- Create: `src/leads/schema.ts`, `src/leads/submit.ts`, `src/components/forms/{AvailabilityForm,TradeForm,ContactForm}.tsx`, `src/app/(site)/sell/page.tsx`
- Test: `tests/leads-submit.test.ts`

**Interfaces:**
- Consumes: `currentDealer()`, `getVehicle()`.
- Produces: `submitLead(input: LeadInput): Promise<{ ok: true; leadId: string } | { ok: false; errors: Record<string,string> }>`, where `LeadInput = { type: "VEHICLE"|"TRADE"|"CONTACT"; idempotencyKey: string /* uuid from a hidden field */; firstName; lastName; email; phone?; message?; smsConsent: boolean; vehicleId?; trade?: { year, make, model, mileage, vin? }; website?: string /* honeypot */ }`. On success it calls `after(() => processLead(leadId))` (Task 8).
- SMS consent checkbox: unchecked by default. Its label reads "Text me about this vehicle. Message and data rates may apply. Reply STOP to opt out." and links to `/texting-terms`.

- [ ] **Step 1: Write failing tests**

```ts
test("rejects lead without email", ...)                  // errors.email
test("same idempotency key creates one lead", ...)        // two submits → 1 row, same leadId returned
test("honeypot filled → ok true, no lead stored", ...)
test("vehicleId from another dealer is dropped", ...)     // lead.vehicleId === null
test("new lead starts with all steps PENDING", ...)
```

- [ ] **Step 2: Run** and confirm they fail. **Step 3: Implement**, using an upsert on `idempotencyKey`. **Step 4: Run** and confirm they pass.
- [ ] **Step 5: Build** the forms (client components that post to the server action and show a confirmation: "Thanks, {firstName}. Check your email, we just replied."). Add `/texting-terms` and `/privacy` pages.
- [ ] **Step 6: Commit** `feat: lead capture forms`.

### Task 7: Reply writer (Claude + template + guard)

**Files:**
- Create: `src/leads/reply.ts`, `src/leads/claude.ts`
- Test: `tests/reply.test.ts`

**Interfaces:**
- Produces: `writeReply(ctx: ReplyContext, opts?: { timeoutMs?: number; client?: ClaudeLike }): Promise<{ subject: string; text: string; source: "AI"|"TEMPLATE" }>`, where `ReplyContext = { dealer: DealerConfig; lead: Lead; vehicle: Vehicle | null; similar: Vehicle[] /* up to 3 listed vehicles of the same bodyType near the price */ }`.
- Produces: `templateReply(ctx): { subject; text }`, which fills `{firstName}, {vehicle}, {dealerName}, {phone}, {address}, {hours}` into `dealer.replyTemplate`.
- Produces: `guardReply(text: string, ctx): { ok: true } | { ok: false; reason: string }`.
- `src/leads/claude.ts`: `createClaude(): ClaudeLike` wraps `new Anthropic({ timeout: 10_000, maxRetries: 0 })`. The call uses `client.beta.messages.create({ model: "claude-opus-5-5", max_tokens: 1024, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default", output_config: { effort: "low", format: <json schema {subject, text}> }, system, messages })`. Check `stop_reason` and treat `"refusal"` as a failure.

- [ ] **Step 1: Write failing tests** (with a fake `ClaudeLike`)

```ts
test("uses AI reply when Claude returns valid JSON", ...)                // source "AI"
test("falls back to template when Claude exceeds timeout", ...)         // fake hangs 15s; timeoutMs 10_000 → source "TEMPLATE", resolves < 11s (fake timers)
test("falls back to template on refusal", ...)
test("guard rejects dollar amount other than listed price", () => {
  expect(guardReply("It's $18,995 or $350/mo", ctxPrice18995).ok).toBe(false);
  expect(guardReply("Listed at $18,995.", ctxPrice18995).ok).toBe(true);
});
test("guard rejects APR, rate, % and 'guaranteed approval'", ...)
test("guard requires dealer phone in text", ...)
test("sold vehicle reply offers similar cars, no availability claim", ...) // vehicle.status SOLD → prompt says sold; guard rejects "still available"
test("finance lead reply never mentions SSN or credit decision", ...)
```

- [ ] **Step 2: Run** and confirm they fail.
- [ ] **Step 3: Implement.** The system prompt states the reply rules from Global Constraints, a length of 60–120 words, plain text, a first-name greeting, one clear next step (call or visit with hours), and a sign-off with dealer name, phone and address. The user message is JSON of the lead (no PII beyond name and message), the vehicle and the similar list. Run `guardReply` on the AI output; if it fails, use the template.
- [ ] **Step 4: Run** and confirm they pass. **Step 5: Commit** `feat: lead reply writer`.

### Task 8: Lead pipeline — ADF, email, processLead, retries

**Files:**
- Create: `src/leads/adf.ts`, `src/leads/email.ts`, `src/leads/process.ts`, `src/app/api/cron/retry-leads/route.ts`, `vercel.json` (crons)
- Test: `tests/adf.test.ts`, `tests/process.test.ts`

**Interfaces:**
- Consumes: `writeReply` (Task 7), `Lead`, `getDealer`.
- Produces: `buildAdf(lead: Lead, vehicle: Vehicle|null, dealer: DealerConfig): string` (ADF 1.0 XML).
- Produces: `sendEmail(msg: { from: string; to: string[]; replyTo?: string; subject: string; text: string }): Promise<{ id: string }>`, plus `setEmailTransport(fake)` for tests.
- Produces: `processLead(leadId: string, deps?: { claude?: ClaudeLike }): Promise<void>`. Steps run in order: **reply → ADF → dealer alert**. Each step is skipped if already `SENT`. The step's status is persisted, `attempts` is incremented, and `lastError` holds the message only (never PII).
- From address: `"{dealer.name} <sales@{sendingDomain ?? PLATFORM_SENDING_DOMAIN}>"`, reply-to `dealer.notifyEmails[0]`.
- Dealer alert: subject `New {type} lead: {first} {last} — {vehicle or "General"}`. The body has the full contact info and message, the reply that was sent, and for FINANCE leads a portal link instead of credit data.
- Retry cron (every minute): leads with any non-SENT step, `createdAt` older than 45s and `attempts < 6` → `processLead`. Once `attempts` reaches 6, set the step to `FAILED` (it shows in admin).
- `vercel.json` crons: `/api/cron/retry-leads` `* * * * *`, `/api/cron/import-inventory` `0 */3 * * *`, `/api/cron/purge-pii` `0 9 * * *`.

- [ ] **Step 1: Write failing tests**

```ts
// adf
test("ADF has prospect, customer name/email/phone, vehicle VIN/year/make/model, provider", ...)
test("ADF escapes & < > in message", ...)
test("finance ADF contains 'Credit application received' and no ssn/dob", ...) // also scan for 9-digit runs
// process
test("sends reply, ADF to dealercenter.leadEmail, alert to notifyEmails", ...)
test("processLead twice sends one reply", ...)
test("ADF failure does not block reply; retry later sends ADF only", ...)
test("meets 30s SLA with hung Claude", ...)            // fake Claude hangs; replySentAt - createdAt < 30_000 (fake timers)
test("marks FAILED after 6 attempts", ...)
```

- [ ] **Step 2: Run** and confirm they fail. **Step 3: Implement.** **Step 4: Run** and confirm they pass.
- [ ] **Step 5: Manual check.** With a real `ANTHROPIC_API_KEY` and Resend in test mode, submit an availability form locally and confirm the reply email arrives in under 30s. Record the observed time in the PR description.
- [ ] **Step 6: Commit** `feat: lead processing pipeline`.

### Task 9: Credit application (encrypted)

**Files:**
- Create: `src/credit/crypto.ts`, `src/credit/storage.ts`, `src/credit/schema.ts`, `src/credit/submit.ts`, `src/app/(site)/finance/page.tsx`, `src/components/forms/CreditApp/*.tsx`, `src/app/api/cron/purge-pii/route.ts`
- Test: `tests/credit.test.ts`

**Interfaces:**
- Produces: `encryptPII(obj: unknown): string`, `decryptPII<T>(payload: string): T` (AES-256-GCM, random 12-byte IV, payload `base64(iv|tag|ciphertext)`).
- Produces: `submitCreditApp(input: CreditAppInput): Promise<{ ok: true; leadId } | { ok: false; errors }>`. It creates a `Lead{type: FINANCE}` with name, email and phone in the clear, plus a `CreditApp` holding the encrypted remainder and `purgeAfter = now + 90 days`, then calls `after(() => processLead(leadId))`.
- `CreditAppInput` steps (same order as the reference): **You** first, last, phone, email, dob · **Home** street, city, state, zip, housing (RENT|MORTGAGE|OWN|FAMILY), timeAtAddress (LT1|1TO2|2TO5|GT5) · **ID (optional)** idScan file?, licenseState?, licenseNumber?, licenseExpires?, noLicense? · **Work** workStatus (EMPLOYED|SELF_EMPLOYED|RETIRED|OTHER), timeAtJob (same buckets), employer?, monthlyIncome · **Credit check** downPayment, ssn · **Review** trade-in (optional year/make/model/mileage), plus a required authorization checkbox reading "I authorize {dealer.name} and its lenders to check my credit and verify my employment, and accept the Privacy Policy."
- ID scans go to the private bucket key `id-scans/{dealerSlug}/{creditAppId}`, encrypted with `encryptPII` before upload. Max 10 MB, JPEG/PNG/HEIC/PDF only.

- [ ] **Step 1: Write failing tests**

```ts
test("encrypt/decrypt round-trips; ciphertext lacks plaintext", ...)
test("tampered payload throws", ...)
test("submit stores ssn/dob only inside encrypted blob", ...) // raw SQL dump of all tables has no ssn/dob string
test("rejects invalid ssn format and under-18 dob", ...)
test("requires authorization checkbox", ...)
test("purge clears encrypted blob and deletes ID scan after purgeAfter", ...)
```

- [ ] **Step 2: Run** and confirm they fail. **Step 3: Implement**, with a multi-step client form that keeps state in memory only (no localStorage) and has a progress indicator and a review screen. **Step 4: Run** and confirm they pass.
- [ ] **Step 5: Commit** `feat: encrypted credit application`.

### Task 10: Auth, dealer portal, owner admin

**Files:**
- Create: `src/auth/session.ts`, `src/app/login/page.tsx`, `src/app/portal/{page.tsx,leads/[id]/page.tsx}`, `src/app/admin/{page.tsx,dealers/[slug]/page.tsx}`, `scripts/create-user.ts`
- Test: `tests/auth.test.ts`, `e2e/portal.spec.ts`

**Interfaces:**
- Produces: `login(email, password): Promise<boolean>`, `requireUser(role?: "OWNER"|"DEALER"): Promise<User>` (redirects to `/login`), `canSeeDealer(user, dealerSlug): boolean`.
- Portal and admin live on a platform host (`app.<PLATFORM_SENDING_DOMAIN>`), not on dealer domains. Middleware allows `/login`, `/portal` and `/admin` only on that host.
- Portal (dealer): a newest-first leads table (time, type, name, vehicle, reply time in seconds, ADF/alert status), and a lead detail page. For FINANCE leads, a "View credit application" button decrypts the application, writes a `CreditAppAccess` row and renders it, including a signed ID-scan URL that expires in 5 minutes.
- Admin (owner): a dealers table (leads last 30 days, median reply seconds, % within 30s, last import ok/time, FAILED steps count). Each dealer page shows the same lead table plus `ImportRun` history.

- [ ] **Step 1: Write failing tests:** `wrong password fails`, `dealer cannot open another dealer's lead` (404), `owner can open any lead`, `viewing credit app writes access row`, `portal routes 404 on dealer domain`.
- [ ] **Step 2: Run** and confirm they fail. **Step 3: Implement**, with sessions via `iron-session` (`SESSION_SECRET`, httpOnly, secure, 8h) and bcrypt cost 12. **Step 4: Run** and confirm they pass.
- [ ] **Step 5: E2E** `dealer logs in and sees their lead with reply time`. **Run** and confirm it passes.
- [ ] **Step 6: Commit** `feat: dealer portal and owner admin`.

### Task 11: Launch readiness for A&A

**Files:**
- Create: `docs/onboarding/aamotorpdx.md`, `docs/onboarding/checklist.md`

- [ ] **Step 1: Write the onboarding checklist.**
  1. Ask DealerCenter to send the company's inventory feed to our SFTP→bucket path, and to confirm the ADF lead email.
  2. Fill in `companyId`, `leadEmail` and `fieldMap` from the real sample, and rerun the Task 3 tests with that sample added as a fixture.
  3. Add Resend DNS records (SPF/DKIM/DMARC) for the dealer's domain, or set `sendingDomain` to empty to use the platform domain.
  4. Add the domain in Vercel and cut DNS over.
  5. Crawl the old site and fill in `redirects`.
  6. Create the dealer user with `scripts/create-user.ts`.
  7. Submit a test lead of each type and confirm the reply arrives in under 30s, the ADF shows up in DealerCenter and the alert reaches the dealer.
- [ ] **Step 2: Run the full suite:** `pnpm vitest run && pnpm playwright test`. Expected: all PASS.
- [ ] **Step 3: Run** `pnpm build`. Expected: no type errors.
- [ ] **Step 4: Commit** `docs: A&A onboarding checklist`.
