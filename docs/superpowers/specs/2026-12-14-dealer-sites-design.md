# Dealer Sites — Design

Date: 2026-12-14
Status: builder check done; awaiting owner approval

## Intent

A website product the owner rents to car dealers (independent used-car
dealers running DealerCenter as their DMS/CRM). Each dealer gets a clean,
trustworthy-looking site that:

1. shows their live inventory, pulled from DealerCenter, and
2. captures leads and makes sure **every lead gets a reply within 30
   seconds**, while also landing in the dealer's DealerCenter CRM.

Why: dealers lose shoppers who don't hear back fast. Fast, personal replies
plus a polished site is the value the owner is renting out. The owner also
needs to be able to show each dealer what they're getting (leads delivered,
response times).

## Goals

- One codebase serving many dealers (multi-tenant). Onboarding a new dealer
  is configuration, not code: domain, name, logo, colors, address, hours,
  phone, DealerCenter connection details, notification contacts.
- Public dealer site: Home, Inventory (search/filter), Vehicle detail
  (photos, price, specs, CTAs), Financing (pre-approval form), About,
  Contact. Fast, mobile-first, SEO-friendly (per-vehicle pages indexable,
  structured data for vehicles and the dealership).
- Inventory sync from DealerCenter several times a day; sold cars drop off,
  new cars appear, without manual work.
- Lead pipeline. Every form submission:
  - is stored in our database first (never lost),
  - is sent to DealerCenter as an ADF/XML lead,
  - notifies the dealer (email; SMS optional per dealer),
  - gets an automatic reply to the shopper **within 30 seconds**,
    personalized to the vehicle and question, signed as the dealership.
- Owner admin: list of dealers, each dealer's leads, reply status and
  reply time, inventory sync status/errors.

## Non-goals (v1)

- Two-way conversations / AI chat that keeps negotiating with the shopper.
  v1 sends one instant first reply; humans take it from there.
- Self-serve dealer signup and billing. The owner onboards dealers by hand
  and bills outside the system.
- Dealer-editable CMS. Content changes go through the owner.
- Integrations with DMSs other than DealerCenter.

## Anti-goals (failure even if it "works")

- A lead is lost, or silently not delivered to DealerCenter or the dealer.
- The auto-reply says something false: wrong price, promises availability
  of a sold car, quotes financing terms, makes commitments the dealer
  didn't make.
- Texting a shopper who didn't consent (TCPA exposure for the owner and
  dealer).
- Sites that look templated/spammy — they must look like a real, local,
  trustworthy dealership.
- One dealer's data or leads showing on another dealer's site.

## Constraints

- **DealerCenter integration is via standard feeds, not an open API**
  (to be confirmed with DealerCenter's partner/integration team before
  build):
  - Inventory: DealerCenter exports an inventory feed (typically CSV over
    FTP/SFTP, plus photo URLs) to a website provider on a schedule.
  - Leads: DealerCenter accepts ADF/XML leads, normally by email to a
    dealer-specific lead address.
  The build must not depend on anything beyond these until confirmed.
- **30-second reply SLA**, measured from form submit to reply sent.
- SMS replies only with explicit consent checkbox on the form (unchecked
  by default, clear disclosure language). Email reply is the default.
- Email deliverability: replies must come from a properly authenticated
  sending domain (SPF/DKIM/DMARC) per dealer or a shared sending domain
  with the dealer's name, with reply-to routed to the dealer.

## Approaches considered

1. **Custom multi-tenant web app (chosen).** One Next.js app; tenant
   resolved by hostname; Postgres for dealers, vehicles, leads; background
   jobs for inventory import and lead processing. Full control over look,
   speed, and the 30-second pipeline. More to build up front, cheapest to
   run per dealer and the only option that makes the reply pipeline ours.
2. **WordPress/Webflow per dealer + automation tool (Zapier/Make) for
   leads.** Faster first site, but each dealer is a separate site to
   maintain, inventory sync is fragile, and the 30-second reply depends on
   third-party automation timing and pricing. Doesn't scale as a rental
   business.
3. **White-label an existing dealer website platform.** Least building, but
   the look and the lead-reply behavior — the things being sold — belong
   to someone else, and margins are thin.

Owner handed the "how" to the builder; approach 1 is the builder's
recommendation.

## Decided

- Multi-tenant, single codebase, per-dealer configuration.
- Site pages as listed in Goals.
- Inventory from DealerCenter feed, several times a day.
- Every lead → stored, ADF/XML to DealerCenter, dealer notified,
  shopper auto-replied.
- Reply within 30 seconds. Email by default; SMS only with consent.
- Owner admin page showing dealers and their leads.

## Builder's calls (correctable)

- **Stack:** Next.js (TypeScript) + Postgres, hosted on Vercel (or
  similar) with custom domains per dealer; email via a transactional
  provider (e.g. Resend/Postmark); SMS via Twilio; a job queue for lead
  processing and inventory import.
- **Reply writing:** Claude writes the reply from the lead, the vehicle
  record, and the dealer's facts (hours, address, phone), under strict
  rules (no prices other than the listed one, no financing terms, no
  availability promises beyond "it's currently listed"). If the model call
  fails or exceeds a time budget (~10s), a per-dealer template reply goes
  out instead, so the 30-second SLA holds regardless.
- **Lead processing** starts immediately on submit (not on a polling
  cron). Delivery to DealerCenter and the dealer is retried with backoff;
  failures surface in the admin.
- **DealerCenter connection is keyed by the dealer's DealerCenter Company
  ID** (owner's answer). It's stored in each dealer's config; onboarding
  includes asking DealerCenter to send that company's inventory feed to us.
- **Financing is a full credit application** (owner pointed to the
  reference form at aamotorpdx.sites.okreply.ai/finance): multi-step —
  you (name, phone, email, DOB), home (address, rent/own, time there),
  ID (optional scan/number), work (status, time, employer, monthly
  income), credit check (down payment, SSN), review with trade-in and
  credit-check authorization. Because it holds SSN/DOB/ID, it falls under
  the FTC Safeguards Rule: SSN, DOB and ID fields encrypted at rest, ID
  images in private storage, access logged, retention limit (e.g. 90
  days, then purged). **SSN/DOB never travel in email** — the ADF lead to
  DealerCenter and the dealer alert carry contact info plus "credit
  application received", and the dealer opens the full application
  through a secure dealer login. This adds a minimal per-dealer login
  (strictly scoped to that dealer's leads) to v1.
- **First dealer: A&A Motor PDX** (5713 SE 82nd Ave, Portland, OR). Build
  it end to end first, then the
  multi-dealer onboarding. Most dealers have existing sites and domains,
  so onboarding includes old-URL redirects and DNS cutover; reply email
  sends from the dealer's own domain when we can add DNS records,
  otherwise from a shared sending domain with the dealer's name.
- **Email required on every lead form** (phone optional). This guarantees
  every lead can get the 30-second reply even without SMS consent.
- **SMS built behind a per-dealer switch.** Launch on email; turn SMS on
  for a dealer once their A2P 10DLC carrier registration (business name,
  EIN) is approved. One Twilio number per dealer; STOP/HELP handled.
- **"Delivered to DealerCenter"** means the receiving mail server accepted
  the ADF email, with retries and bounce alerts. We can't confirm the CRM
  ingested it, so the dealer's notification email always carries the full
  lead too — a lead is never only in DealerCenter.
- **Showing dealers their value:** owner admin plus an automatic monthly
  email report per dealer (leads, average reply time, top vehicles).
  Dealer login exists only for viewing their own leads and credit apps.
- **Look:** clean, photo-forward, generous whitespace, real dealer photos
  and info; one accent color from the dealer's brand.

## Reference

- aamotorpdx.sites.okreply.ai is an example only (not the owner's
  platform, no code to reuse). Useful for page set (Cars, Financing, Sell
  your car, Visit, About, FAQ), inventory filters (type tabs, sort by
  newest/price/miles, sold badges) and the credit-app steps. Our design and
  code are our own.

## Left to the builder

- Exact schema, queue technology, and hosting details.
- Inventory feed field mapping (once a real DealerCenter export sample is
  in hand).
- Admin auth mechanism (single owner login is enough for v1).
- Visual design details within the "look" above.
