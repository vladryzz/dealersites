# Local Search Implementation Plan

**Goal:** The dealer's website can be found for used cars in Portland and Vancouver, and shows reviews, figures and answers.

**Spec:** `docs/superpowers/specs/2026-12-16-local-search-design.md`

**Architecture:** New optional settings in the dealer's config. One route, `/used-cars/[page]`, for types and nearby cities. Home page sections are made on the server; one small client hook starts their motion.

## Global Constraints
- Nothing that the dealer hasn't confirmed is shown as theirs. Samples never in production.
- Black and white look, `prefers-reduced-motion` respected, readable without JavaScript.
- `src/middleware.ts` and `prisma/` stay untouched: the website switch is being built there.

## Review Focus
1. A dealer with no reviews, figures or nearby city: no empty section or heading → Task 3
2. A type sells out: its page still answers, but is `noindex` and out of the sitemap → Task 2
3. An opening month less than a year ago: no "0 years" → Task 1
4. JavaScript off, or reduced motion: final numbers and all reviews visible → Task 3
5. An unknown `/used-cars/x`: 404 with the dealer's own page → Task 2

### Task 1: Settings and labels
- `schema.ts`: `nearby?: {slug, city, state, way}[]`, `openedIn?: "YYYY-MM"`, `carsSold?: number`, `reviews?: {url, rating?: {value, count, asOf}, picks: {text, author, when}[]}`
- `src/dealers/proof.ts`: `yearsOpen(openedIn, timeZone, now?): number`, `chooseProof(dealer): Proof | null`
- `json-ld.ts`: `dealerJsonLd` gains `areaServed`, `foundingDate`, `sameAs`; new `carListJsonLd(vehicles, dealer)`
- Tests in `tests/proof.test.ts`
### Task 2: Pages
- `src/inventory/landing.ts`: `TYPE_PAGES`, `landingPaths(dealer, counts)`; `src/app/(site)/used-cars/[page]/page.tsx`; `sitemap.ts`
- Browser tests in `e2e/search.spec.ts`
### Task 3: Home page
- `Proof`, `CountUp`, `HomeQuestions`, `FaqList`, `BrowseLinks`; home title and description
- Browser tests in `e2e/search.spec.ts`
### Task 4: `docs/onboarding/google.md`, the questions to A&A, README, `.env.example`
