# DealerCenter-only Leads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each lead causes one email, to DealerCenter. Only the owner hears of trouble.

**Architecture:** `STEP_FIELDS` and `STEPS` shrink to `adf`, so the retry, bounce and watch code that loops over them follows. The reply and alert modules go. Notices about held leads go to the owner's address; a lead that failed is already one of the owner's troubles.

**Tech Stack:** Next.js 15, Prisma/Postgres, Vitest, Playwright, Resend.

**Spec:** `docs/superpowers/specs/2026-12-17-dealercenter-only-design.md`

## Global Constraints

- No email ever holds a Social Security number, birth date, income or address from an application.
- No migration: the columns `reply*`, `dealerAlertStatus` and `alert*` stay in the database, unused.
- The working tree has other unfinished work. Change only what this plan needs, and commit nothing unasked.
- Node is at `~/.local/node/bin`.

## Review Focus

- A lead saved before this change with a reply pending: it must finish once its ADF is sent.
- `RESEND_WEBHOOK` reports with the tag of an old reply: ignored, no crash.
- The held notice itself bounces: it goes to the owner, so `/admin` and `/api/health` count it like an alert that bounced.
- No `OWNER_ALERT_EMAIL`: no held notice is written, the leads stay marked as not told about, and nothing goes to the dealer. `/admin` warns in production.
- No platform domain: the ADF of a credit application says "dealer portal" without a broken link.
- A shopper whose form was held must not read that the dealership has it in its system.

### Task 1: One step per lead

**Files:** Modify `src/leads/{process,delivery,retry,bounce,adf,email,held-notice,notice}.ts`; create `src/leads/platform-url.ts`; delete `src/leads/{alert,reply,claude,guard,review,whole-replies}.ts`, `scripts/check-replies.ts` and their tests. Tests: `tests/{process,adf,webhook,held-leads,email}.test.ts`.

**Produces:** `STEP_FIELDS = { adf }`; `platformUrl(path)` from `./platform-url`; `processLead(leadId: string)`.

- [ ] Tests first: a processed VEHICLE, TRADE, CONTACT and FINANCE lead each sends exactly one email, `to` the dealer's `leadEmail`, and ends with `adfStatus: "SENT"`, `nextAttemptAt: null`; the FINANCE ADF's comments hold `https://app.<domain>/portal/leads/<id>` and none of the application; a held notice goes to `OWNER_ALERT_EMAIL`. See them fail.
- [ ] Implement, and see them pass.

### Task 2: What the owner and the portal show

**Files:** Modify `src/watch/{attention,troubles,proof,undelivered,owner-alert}.ts`, `src/portal/{status,figures,leads}.ts`, `src/components/portal/{LeadTable,LeadList}.tsx`, the `admin`, `admin/dealers/[slug]` and `portal/leads/[id]` pages. Tests: `tests/{owner-alert,portal,portal-figures}.test.ts`.

**Produces:** `stepStates(lead, now): StepState[]` with the one entry "Lead to DealerCenter"; `undelivered(now, options)`.

- [ ] Tests first: `stepStates` has one entry; a lead with `replyStatus: "PENDING"` and `adfStatus: "SENT"` is not late; `leadFigures` has no reply figures. See them fail.
- [ ] Implement, and see them pass.

### Task 3: Dealer settings and words

**Files:** Modify `src/dealers/{schema,aamotorpdx}.ts` (drop `notifyEmails`, `replyTemplate`), the forms and their confirmations, `finance`, `sell`, `privacy` and `texting-terms` pages, `README.md`, `.env.example`, `docs/onboarding/*`. Tests: `tests/dealers.test.ts`, `e2e/{leads,finance,portal,site}.spec.ts`.

- [ ] The confirmation reads "Thanks, <name>. We got your request." and the dealership "will get back to you". No page says "reply by email", "Claude" or "Anthropic".
- [ ] The message to DealerCenter asks for an official way to receive the whole application, which plan it needs, and how automatic replies are turned on.

### Task 4: Check

- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:e2e`, then send a form in the browser and read the one email in `.emails/`.
