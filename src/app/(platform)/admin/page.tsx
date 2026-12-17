import type { Metadata } from "next";
import Link from "next/link";
import type { ComponentProps } from "react";
import { requireUser } from "@/auth/session";
import { ImportStatus } from "@/components/portal/ImportStatus";
import { PeopleTable } from "@/components/portal/PeopleTable";
import { PAGE_TITLE, SECTION_TITLE, Shell } from "@/components/portal/Shell";
import { Status, WebsiteStatus } from "@/components/portal/Status";
import { BODY, CELL, CELL_LABEL, HEAD, HEAD_CELL, ROW_LINK, TABLE } from "@/components/portal/table";
import { Warning } from "@/components/portal/Warning";
import { webhookKey } from "@/leads/webhook";
import { dealerOverview, FIGURE_DAYS } from "@/portal/figures";
import { formatDuration, formatTimeWithin } from "@/portal/format";
import { listPeople } from "@/portal/people";
import { jobStates, type JobState } from "@/watch/jobs";
import { lastTimes } from "@/watch/last-time";
import { ownerAddresses } from "@/watch/owner-address";
import { ownerAddressCheck } from "@/watch/owner-alert";
import { siteTroubles } from "@/watch/site";
import { dealerOf, JOB_WORDS } from "@/watch/troubles";
import { undelivered, undeliveredWords } from "@/watch/undelivered";

export const metadata: Metadata = { title: "Dealers" };

const DAY_MS = 24 * 60 * 60_000;
const NO_DATA = <span className="text-ink-2">No data</span>;

/** Short, as it is large on a phone too. `forAll`: how many things are wrong that concern every dealer. `isNew`: a job has yet to run for the first time. */
function headline(dealers: number, forAll: number, isNew: boolean): string {
  if (dealers === 0 && forAll === 0) return isNew ? "Not everything has started yet" : "All dealers are running fine";
  const all = dealers + forAll;
  return `${all} ${forAll > 0 ? "thing" : "dealer"}${all === 1 ? " needs" : "s need"} attention`;
}

/** "3, 1 in last 24 h", or only the second part if that is all of them. */
const withNew = (all: number, fresh: number) => `${all > fresh ? `${all}, ` : ""}${fresh} in last 24 h`;

type Card = ComponentProps<typeof Warning>;

/** What concerns every dealer, above the table. The quiet ones need nobody. */
async function warningsFor(now: Date, jobs: JobState[], timeZone: string): Promise<{ urgent: Card[]; quiet: Card[] }> {
  const urgent: Card[] = [];
  const quiet: Card[] = [];
  const time = (date: Date) => formatTimeWithin(date, timeZone, now);
  const isLive = process.env.NODE_ENV === "production";
  const owners = ownerAddresses();
  if (isLive && owners.length === 0) {
    urgent.push({
      label: "Alerts are off",
      what: "Nobody gets an email when something breaks.",
      todo: "Ask whoever looks after the website to enter your email address as OWNER_ALERT_EMAIL.",
    });
  }
  const problem = owners.length > 0 ? await undelivered("owner", now) : null;
  if (problem) urgent.push({ note: `Since ${time(problem.since)}`, ...undeliveredWords(problem.problem, "owner", owners.length) });
  const check = owners.length > 0 && !problem ? await ownerAddressCheck(now) : null;
  if (check) quiet.push(checkCard(check, time));
  if (isLive && !webhookKey()) {
    urgent.push({
      label: "Reports are off",
      what: "We don't hear about emails that come back, so they look as if they had arrived.",
      todo: "Ask whoever looks after the website to enter the webhook's signing secret from your Resend account as RESEND_WEBHOOK_SECRET.",
    });
  } else if (isLive) {
    const times = await lastTimes();
    const refused = times.get("report-refused");
    const real = times.get("report-accepted");
    if (refused && now.getTime() - refused.getTime() < DAY_MS) quiet.push(real && real > refused ? STRANGER : maybeWrongSecret(real && time(real)));
  }
  for (const { name, state, lastSuccess } of jobs) {
    if (state !== "stopped") continue;
    const { what, todo } = JOB_WORDS[name];
    urgent.push({ label: "Stopped", note: lastSuccess ? `Last worked: ${time(lastSuccess)}` : "Never worked", what, todo });
  }
  for (const { key, words } of await siteTroubles(now)) {
    const dealer = dealerOf(key);
    const isAboutPeople = /^all:owner-openings$|:wrong-codes:/.test(key);
    urgent.push({ label: isAboutPeople ? "Check this" : "Not working", what: dealer ? `${dealer.name}: ${words.what}` : words.what, todo: words.todo });
  }
  const unborn = jobs.filter(({ state }) => state === "new").map(({ name }) => JOB_WORDS[name].name);
  if (unborn.length > 0) {
    quiet.push({
      label: "Waiting for the first run",
      tone: "waiting",
      what: unborn.length === 1 ? "One scheduled job hasn't run yet." : "Some scheduled jobs haven't run yet.",
      todo: `${new Intl.ListFormat("en-US").format(unborn).replace(/^./, (first) => first.toUpperCase())}. That is normal until a day after the website was set up. If this stays, ask whoever looks after the website to check the scheduled jobs in Vercel.`,
    });
  }
  return { urgent, quiet };
}

/** What is happening with the owner's address while we don't know that alerts arrive there. */
function checkCard(check: NonNullable<Awaited<ReturnType<typeof ownerAddressCheck>>>, time: (date: Date) => string): Card {
  const label = "Checking your address";
  switch (check.state) {
    case "failed":
      return {
        label: "Your alerts may not arrive",
        tone: "failed",
        what: `Our last email to the address in OWNER_ALERT_EMAIL didn't arrive (${time(check.at)}). We send a test there once a day until one arrives.`,
        todo: "Check that the address is right and that its mailbox isn't full. In your Resend account, look for it under Suppressions and remove it there.",
      };
    case "sent":
      return {
        label,
        tone: "waiting",
        what: `We sent an email to the address in OWNER_ALERT_EMAIL (${time(check.at)}), to see whether alerts arrive there.`,
        todo: "Look for it, also in your spam folder. This goes away about an hour after it was sent if it didn't come back.",
      };
    case "on-its-way":
      return { label, tone: "waiting", what: "An email to the address in OWNER_ALERT_EMAIL is on its way, to see whether alerts arrive there.", todo: "Look for it in a few minutes, also in your spam folder." };
    case "unwritten":
      return {
        label,
        tone: "waiting",
        what: "No email has gone to the address in OWNER_ALERT_EMAIL yet. The next scheduled job sends one, mostly within a minute.",
        todo: "If this stays, ask whoever looks after the website to check the scheduled jobs in Vercel.",
      };
  }
}

const REFUSED = "In the last 24 hours we refused reports about emails because their signature was wrong.";
const STRANGER: Card = {
  label: "Reports refused",
  tone: "none",
  what: REFUSED,
  todo: "There is nothing to do: a real report from Resend has arrived since. Somebody else is trying the address, and can't do any harm.",
};
/** `lastReal`: when one with the right signature last came. */
const maybeWrongSecret = (lastReal?: string): Card => ({
  label: "Reports refused",
  tone: "held",
  what: REFUSED,
  todo:
    `It can be a stranger, who can't do any harm. ${lastReal ? `The last real report came ${lastReal}, and none since` : "No real report has come in so far"}. ` +
    "That is normal when no email came back. If one did, ask whoever looks after the website to compare the signing secret here with the one in your Resend account.",
});

export default async function AdminPage() {
  const user = await requireUser("OWNER");
  const now = new Date();
  const jobs = await jobStates(now);
  const dealers = await dealerOverview(now, jobs);
  const { urgent, quiet } = await warningsFor(now, jobs, dealers[0].dealer.timeZone);
  const owners = await listPeople({ role: "OWNER" }, now);
  const number = `${CELL} lg:text-right tabular-nums`;
  return (
    <Shell user={user}>
      <h1 className={PAGE_TITLE}>{headline(dealers.filter(({ needsAttention }) => needsAttention).length, urgent.length, jobs.some(({ state }) => state === "new"))}</h1>
      <p className="mt-1 max-w-3xl text-pretty text-ink-2">
        Leads of the last {FIGURE_DAYS} days. “Not finished” counts leads of any age, “Refused” counts forms of the last 24 hours. “Failed steps” counts
        emails that weren&apos;t sent, came back or were marked as spam.
      </p>
      {urgent.length + quiet.length > 0 && (
        <div className="mt-6 space-y-4">
          {[...urgent, ...quiet].map((card) => <Warning key={card.what} {...card} />)}
        </div>
      )}
      <table className={`${TABLE} mt-6`}>
        <thead className={HEAD}>
          <tr>
            <th scope="col" className={HEAD_CELL}>Dealer</th>
            {["Leads", "Held", "Refused", "Typical reply", "Answered in 30 s", "Failed steps", "Not finished"].map((name) => (
              <th key={name} scope="col" className={`${HEAD_CELL} text-right`}>{name}</th>
            ))}
            <th scope="col" className={HEAD_CELL}>Last inventory import</th>
          </tr>
        </thead>
        <tbody className={BODY}>
          {dealers.map((row) => (
            <tr
              key={row.dealer.slug}
              className="relative transition-colors hover:bg-well lg:align-baseline max-lg:grid max-lg:grid-cols-2 max-lg:gap-x-4 max-lg:gap-y-3 max-lg:py-4 max-lg:not-first:border-t max-lg:not-first:border-line"
            >
              <th scope="row" className={`${CELL} font-semibold max-lg:col-span-2`}>
                <Link href={`/admin/dealers/${row.dealer.slug}`} prefetch={false} className={ROW_LINK}>{row.dealer.name}</Link>
                {row.websiteState !== "ACTIVE" && <span className="ml-3 font-normal"><WebsiteStatus state={row.websiteState} /></span>}
                {row.noticeProblem && (
                  <span className="mt-2 block font-normal">
                    <Status tone="failed" label={undeliveredWords(row.noticeProblem.problem, "dealer", 1).label} />
                  </span>
                )}
                {row.failedApplications && (
                  <span className="mt-2 block font-normal">
                    <Status tone="failed" label={`Applications maybe not saved: ${row.failedApplications.count}`} />
                  </span>
                )}
                {row.unusualOpenings && (
                  <span className="mt-2 block font-normal">
                    <Status tone="failed" label={`One login opened ${row.unusualOpenings} applications`} />
                  </span>
                )}
                {row.overdueDeletions > 0 && (
                  <span className="mt-2 block font-normal">
                    <Status tone="failed" label={`Deletions overdue: ${row.overdueDeletions}`} />
                  </span>
                )}
                {row.templateNote && <span className="mt-2 block font-normal text-pretty text-ink-2">Replies: {row.templateNote}</span>}
              </th>
              <td className={number}>
                <span className={`${CELL_LABEL} block`}>Leads</span>
                {row.leads}
              </td>
              <td className={number}>
                <span className={`${CELL_LABEL} block`}>Held</span>
                {row.newHeldLeads === 0 ? row.heldLeads : <Status tone="held" label={withNew(row.heldLeads, row.newHeldLeads)} />}
              </td>
              <td className={number}>
                <span className={`${CELL_LABEL} block`}>Refused</span>
                {row.manyRefusals
                  ? <Status tone="failed" label={row.refusedForms.toLocaleString("en-US")} />
                  : row.refusedForms.toLocaleString("en-US")}
              </td>
              <td className={number}>
                <span className={`${CELL_LABEL} block`}>Typical reply</span>
                {row.medianReplyMs === null ? NO_DATA : formatDuration(row.medianReplyMs)}
                {row.claudePercent !== null && <span className="block text-ink-2">{row.claudePercent}% by Claude</span>}
              </td>
              <td className={number}>
                <span className={`${CELL_LABEL} block`}>Answered in 30 s</span>
                {row.withinPercent === null ? NO_DATA : `${row.withinPercent}%`}
              </td>
              <td className={number}>
                <span className={`${CELL_LABEL} block`}>Failed steps</span>
                {row.newFailedSteps > 0
                  ? <Status tone="failed" label={withNew(row.failedSteps, row.newFailedSteps)} />
                  : row.leads === 0 ? NO_DATA : row.failedSteps}
              </td>
              <td className={number}>
                <span className={`${CELL_LABEL} block`}>Not finished</span>
                {row.lateLeads === 0 ? 0 : <Status tone="late" label={String(row.lateLeads)} />}
              </td>
              <td className={`${CELL} max-lg:col-span-2`}>
                <span className={`${CELL_LABEL} block`}>Last inventory import</span>
                <ImportStatus overview={row} now={now} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2 className={`${SECTION_TITLE} mt-14 mb-2`}>Owners</h2>
      <p className="mb-2 max-w-3xl text-pretty text-ink-2">They can open every lead and credit application. A dealer&apos;s logins are on the dealer&apos;s page.</p>
      <PeopleTable people={owners} timeZone={dealers[0].dealer.timeZone} now={now} canReset={false} />
    </Shell>
  );
}
