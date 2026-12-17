import { ChevronLeft, Mail, Phone } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { requireUser } from "@/auth/session";
import { buttonClass } from "@/components/button";
import { CreditApplication } from "@/components/portal/CreditApplication";
import { DeleteLead } from "@/components/portal/DeleteLead";
import { Facts, type Fact } from "@/components/portal/Facts";
import { Openings } from "@/components/portal/Openings";
import { PAGE_TITLE, SECTION_TITLE, Shell } from "@/components/portal/Shell";
import { Status } from "@/components/portal/Status";
import { getDealer } from "@/dealers";
import { telHref } from "@/dealers/format";
import type { Lead } from "@/generated/prisma/client";
import { formatMiles, formatPrice, vehicleTitle } from "@/inventory/format";
import { messageForDealer, oneLine, tradeDetails } from "@/leads/details";
import { formatDay, formatTime, LEAD_TYPES } from "@/portal/format";
import { HOLD_REASONS } from "@/portal/held";
import { getLead } from "@/portal/leads";
import { stepStates } from "@/portal/status";

/** Not the person's name: it would stay in the browser's history. */
export const metadata: Metadata = { title: "Lead" };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line py-6">
      <h2 className={SECTION_TITLE}>{title}</h2>
      {children}
    </section>
  );
}

function replyTitle({ replyStatus, replyProblem }: Pick<Lead, "replyStatus" | "replyProblem">): string {
  if (replyProblem && replyProblem !== "COMPLAINED") return "The reply that didn't arrive";
  return replyStatus === "SENT" ? "The reply we sent" : "The reply they may have received";
}

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const found = await getLead(user, (await params).id);
  if (!found) notFound();
  const { lead, application } = found;
  const { vehicle } = lead;
  const { timeZone, notifyEmails } = getDealer(lead.dealerSlug);

  const now = new Date();
  const steps = stepStates(lead, now, notifyEmails.length);
  const columns = "grid gap-x-16 lg:grid-cols-[7fr_4fr]";
  const isHeld = lead.heldReason !== null;
  const isTrouble = steps.some(({ tone }) => tone === "failed" || tone === "late");
  const trade = tradeDetails(lead);
  const message = messageForDealer(lead);
  const phone = lead.phone && oneLine(lead.phone);
  const hasApplication = application?.state === "stored";
  // One accent per screen: the application if there is one to open, or else the quickest way to answer.
  const call = buttonClass(hasApplication ? "quiet" : "primary");
  const email = buttonClass(hasApplication || phone ? "quiet" : "primary");
  const carFacts: Fact[] = vehicle
    ? [
        ["Price", formatPrice(vehicle.price) ?? "Call for price"],
        ["Mileage", formatMiles(vehicle.mileage)],
        ["Stock number", vehicle.stockNumber],
        ["VIN", vehicle.vin],
        ...(vehicle.status === "SOLD" ? ([["Status", "Marked as sold"]] as Fact[]) : []),
      ]
    : [];

  return (
    <Shell user={user}>
      <Link
        href={user.role === "OWNER" ? `/admin/dealers/${lead.dealerSlug}` : "/portal"}
        prefetch={false}
        className="-mt-3 -ml-2 inline-flex min-h-11 items-center gap-1 rounded-lg pr-3 pl-1 font-medium text-ink-2 transition-colors hover:bg-well hover:text-ink"
      >
        <ChevronLeft aria-hidden className="size-5" strokeWidth={1.5} />
        Leads
      </Link>
      <h1 className={`${PAGE_TITLE} mt-2`}>{oneLine(`${lead.firstName} ${lead.lastName}`)}</h1>
      <p className="mt-1 text-ink-2">
        {LEAD_TYPES[lead.type]}, {formatTime(lead.createdAt, timeZone, now).replace(/^(Today|Yesterday)/, (day) => day.toLowerCase())}
      </p>
      {lead.heldReason && (
        <div className={`mt-5 ${columns}`}>
          <section aria-label="Held" className="rounded-xl border border-line bg-surface p-5 sm:p-6">
            <Status tone="held" label="Held" />
            <p className="mt-3 font-medium">{HOLD_REASONS[lead.heldReason]}</p>
            <p className="mt-1 text-ink-2">
              We sent nothing: no reply to the shopper, nothing to DealerCenter. If it looks real, contact the shopper yourself and enter
              the lead in DealerCenter.
            </p>
          </section>
        </div>
      )}
      <div className="mt-5 flex flex-wrap gap-3">
        {phone && (
          <a href={telHref(phone)} className={`${call} gap-2.5 tabular-nums max-sm:w-full`}>
            <Phone aria-hidden className="size-4.5 shrink-0" strokeWidth={1.5} />
            Call {phone}
          </a>
        )}
        <a href={`mailto:${encodeURIComponent(lead.email).replace("%40", "@")}`} className={`${email} h-auto min-h-12 gap-2.5 py-2 max-sm:w-full`}>
          <Mail aria-hidden className="size-4.5 shrink-0" strokeWidth={1.5} />
          <span className="min-w-0 wrap-anywhere">Email {oneLine(lead.firstName)}</span>
        </a>
      </div>
      <p className="mt-3 wrap-anywhere">{lead.email}</p>
      <p className="mt-1 text-ink-2">{lead.smsConsent ? "Agreed to texts." : "Didn't agree to texts."}{!phone && " Gave no phone number."}</p>

      <div className={`mt-8 ${columns}`}>
        <div className="min-w-0">
          {application && (
            <section className="mb-8 rounded-xl border border-line bg-surface p-5 sm:p-6">
              <h2 className={SECTION_TITLE}>Credit application</h2>
              {application.state === "stored" ? (
                <>
                  <p className="mt-1 text-ink-2">
                    Stored encrypted until {formatDay(application.deleteAt, timeZone)}, then deleted. Every opening is recorded.
                  </p>
                  <CreditApplication leadId={lead.id} hasScan={application.scan === "stored"} timeZone={timeZone} />
                </>
              ) : (
                <p className="mt-1 text-ink-2">
                  {application.deletedEarlyAt
                    ? `The company that runs this website deleted the details on ${formatDay(application.deletedEarlyAt, timeZone)}, before the 90 days were over.`
                    : application.state === "expired"
                      ? "Applications are kept for 90 days. This one can't be opened any more and is being deleted."
                      : "The details were deleted, as they are for every application after 90 days."}
                  {application.state === "deleted" && application.scan === "deleting" && " The ID scan is still being deleted and can't be opened any more."}
                </p>
              )}
              <Openings openings={application.openings} all={application.allOpenings} timeZone={timeZone} now={now} />
            </section>
          )}
          {message && (
            <Section title="Message">
              <p className="mt-2 max-w-prose whitespace-pre-wrap wrap-anywhere">{message}</p>
            </Section>
          )}
          {vehicle && (
            <Section title={oneLine(vehicleTitle(vehicle))}>
              <Facts facts={carFacts} />
            </Section>
          )}
          {trade && (
            <Section title={`Wants to sell or trade in a ${oneLine(`${trade.year} ${trade.make} ${trade.model}`)}`}>
              <Facts facts={[["Mileage", formatMiles(trade.mileage) ?? "0 miles"], ["VIN", trade.vin]]} />
            </Section>
          )}
          {lead.replyText && (lead.replyStatus === "SENT" || lead.replyUnclear) && (
            <Section title={replyTitle(lead)}>
              {lead.replySentAt && <p className="mt-1 text-ink-2">{formatTime(lead.replySentAt, timeZone, now)}</p>}
              <div className="mt-3 rounded-lg bg-well p-4 sm:p-5">
                <p className="font-medium wrap-anywhere">{lead.replySubject}</p>
                <p className="mt-2 max-w-prose whitespace-pre-wrap wrap-anywhere">{lead.replyText}</p>
              </div>
            </Section>
          )}
        </div>
        {!isHeld && (
          <aside className={isTrouble ? "max-lg:order-first" : undefined}>
            <Section title="What happened">
              <ol className="mt-3 space-y-4">
                {steps.map((step) => (
                  <li key={step.name}>
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                      <span className="font-medium">{step.name}</span>
                      <Status {...step} />
                    </div>
                    {step.tone !== "done" && <p className="mt-1 text-ink-2">{step.detail}</p>}
                  </li>
                ))}
              </ol>
              {user.role === "OWNER" && lead.lastError && <p className="mt-4 text-sm text-ink-2 wrap-anywhere">Last error: {lead.lastError}</p>}
            </Section>
          </aside>
        )}
      </div>
      {user.role === "OWNER" && <DeleteLead leadId={lead.id} hasApplication={hasApplication} />}
    </Shell>
  );
}
