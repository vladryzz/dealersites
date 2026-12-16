"use client";

import { Eye, EyeOff, IdCard } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { SCAN_FILES } from "@/credit/scan-headers";
import { type CreditAppDetails, HOUSING, TIME, WORK_STATUS } from "@/credit/schema";
import { viewCreditApp } from "@/credit/view";
import { formatMiles } from "@/inventory/format";
import { buttonClass } from "../button";
import { Facts, type Fact } from "./Facts";

const TELL_US = "Please tell the company that runs your website.";
const PROBLEMS: Record<string, string> = {
  missing: "There is nothing to open here any more.",
  deleted: "This was deleted a moment ago. Applications are kept for 90 days.",
  unreadable: `This can't be decrypted, and trying again won't help. ${TELL_US}`,
  unavailable: "The ID scan can't be loaded right now. Please try again in a few minutes.",
  failed: "This couldn't be opened right now. Please try again in a minute.",
};
const problemOf = (state: string) => PROBLEMS[state] ?? PROBLEMS.failed;

type Scan = { url: string } | { downloaded: true };
type Part<T> = { open?: T; problem?: string; isLoading?: boolean };

/**
 * The decrypted details exist only in this component's memory, after the button was pressed. They are
 * gone when it is closed or the page is left, also from the copy that browsers keep for "Back".
 */
export function CreditApplication({ leadId, hasScan, timeZone }: { leadId: string; hasScan: boolean; timeZone: string }) {
  const [details, setDetails] = useState<Part<CreditAppDetails>>({});
  const [scan, setScan] = useState<Part<Scan>>({});
  const heading = useRef<HTMLHeadingElement>(null);
  const scanUrl = useRef<string>(undefined);

  function close() {
    if (scanUrl.current) URL.revokeObjectURL(scanUrl.current);
    scanUrl.current = undefined;
    setDetails({});
    setScan({});
  }
  useEffect(() => {
    const onLeave = () => flushSync(close);
    window.addEventListener("pagehide", onLeave);
    return () => {
      window.removeEventListener("pagehide", onLeave);
      if (scanUrl.current) URL.revokeObjectURL(scanUrl.current);
    };
  }, []);
  useEffect(() => {
    if (details.open) heading.current?.focus();
  }, [details.open]);

  async function openDetails() {
    if (details.isLoading) return; // a double click would be logged as two openings
    setDetails({ isLoading: true });
    const result = await viewCreditApp(leadId).catch(() => ({ state: "failed" as const }));
    if (result.state === "signed-out") return window.location.reload();
    setDetails(result.state === "open" ? { open: result.details } : { problem: problemOf(result.state) });
  }

  async function openScan() {
    if (scan.isLoading) return;
    setScan({ isLoading: true });
    try {
      const response = await fetch(`/portal/leads/${leadId}/id-scan`, { method: "POST", cache: "no-store" });
      if (response.status === 401) return window.location.reload();
      if (!response.ok) {
        const { state } = await response.json();
        return setScan({ problem: problemOf(state) });
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const [, name] = /filename="([\w.-]+)"/.exec(SCAN_FILES[blob.type as keyof typeof SCAN_FILES] ?? "") ?? [];
      if (response.headers.get("content-disposition")?.startsWith("inline")) {
        scanUrl.current = url;
        return setScan({ open: { url } });
      }
      const link = document.createElement("a");
      link.href = url;
      link.download = name ?? "id-scan";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setScan({ open: { downloaded: true } });
    } catch {
      setScan({ problem: problemOf("failed") });
    }
  }

  const isBusy = details.isLoading || scan.isLoading;
  const isOpen = Boolean(details.open || (scan.open && "url" in scan.open));
  return (
    <div>
      <div className="mt-4 flex flex-wrap gap-3">
        {!details.open && (
          <button
            type="button"
            onClick={openDetails}
            aria-disabled={details.isLoading || undefined}
            className={`${buttonClass("primary")} cursor-pointer aria-disabled:cursor-default aria-disabled:opacity-70 max-sm:w-full`}
          >
            {details.isLoading ? "Opening…" : "View credit application"}
          </button>
        )}
        {hasScan && !scan.open && (
          <button
            type="button"
            onClick={openScan}
            aria-disabled={scan.isLoading || undefined}
            className={`${buttonClass("quiet")} cursor-pointer gap-2.5 aria-disabled:cursor-default aria-disabled:opacity-70 max-sm:w-full`}
          >
            <IdCard aria-hidden className="size-4.5" strokeWidth={1.5} />
            {scan.isLoading ? "Opening…" : "View ID scan"}
          </button>
        )}
        {isOpen && !isBusy && (
          <button type="button" onClick={close} className={`${buttonClass("quiet")} cursor-pointer max-sm:w-full`}>
            Close application
          </button>
        )}
      </div>

      <div role="alert">
        {[details.problem, scan.problem].filter(Boolean).map((problem) => (
          <p key={problem} className="mt-4 rounded-lg border border-bad px-3.5 py-3 text-bad">
            {problem}
          </p>
        ))}
      </div>

      {scan.open && (
        <div className="step-in mt-6">
          {"url" in scan.open ? (
            // eslint-disable-next-line @next/next/no-img-element -- in memory only; it must not reach an image service
            <img src={scan.open.url} alt="ID scan" className="max-h-[70vh] w-full rounded-lg bg-well object-contain" />
          ) : (
            <p role="status">
              The ID scan was downloaded, because browsers can&apos;t show this kind of file safely here. Please delete the file
              when you no longer need it.
            </p>
          )}
        </div>
      )}

      {details.open && (
        <div className="step-in mt-6">
          <h3 ref={heading} tabIndex={-1} className="sr-only">
            Application details
          </h3>
          <Details details={details.open} timeZone={timeZone} />
        </div>
      )}
    </div>
  );
}

/** "1984-07-23" -> "07/23/1984" */
const usDate = (date: string | undefined) => date?.replace(/^(\d{4})-(\d\d)-(\d\d)$/, "$2/$3/$1");
const dollars = (amount: number) => `$${amount.toLocaleString("en-US", { minimumFractionDigits: amount % 1 ? 2 : 0 })}`;

function Details({ details, timeZone }: { details: CreditAppDetails; timeZone: string }) {
  const { trade, authorization } = details;
  const hasJob = details.workStatus === "EMPLOYED" || details.workStatus === "SELF_EMPLOYED";
  const agreedAt = new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(new Date(authorization.agreedAt));
  const groups: [title: string, facts: Fact[]][] = [
    ["Credit check", [["Social Security number", <Ssn key="ssn" ssn={details.ssn} />], ["Date of birth", usDate(details.dob)], ["Down payment", dollars(details.downPayment)]]],
    [
      "Home",
      [
        ["Address", `${details.street}, ${details.city}, ${details.state} ${details.zip}`],
        ["Housing", HOUSING[details.housing]],
        ["Time there", TIME[details.timeAtAddress]],
      ],
    ],
    [
      "Driver's license",
      details.noLicense
        ? [["License", "Says they don't have one"]]
        : [["Number", details.licenseNumber], ["State", details.licenseState], ["Expires", usDate(details.licenseExpires)]],
    ],
    [
      "Work",
      [
        ["Work status", WORK_STATUS[details.workStatus]],
        ...(hasJob
          ? ([[details.workStatus === "SELF_EMPLOYED" ? "Business" : "Employer", details.employer], ["Time there", details.timeAtJob && TIME[details.timeAtJob]]] as Fact[])
          : []),
        ["Monthly income", `${dollars(details.monthlyIncome)} before taxes`],
      ],
    ],
    ...(trade
      ? ([["Trade-in", [["Car", `${trade.year} ${trade.make} ${trade.model}`], ["Mileage", formatMiles(trade.mileage) ?? "0 miles"]]]] as [string, Fact[]][])
      : []),
    ["Authorization", [["Agreed to", authorization.text], ["When", agreedAt]]],
  ];
  return groups.map(([title, facts]) => (
    <section key={title} className="border-t border-line py-4 last:pb-0">
      <h4 className="font-semibold">{title}</h4>
      <Facts facts={facts} />
    </section>
  ));
}

/** The last four digits until somebody asks for all of them. */
function Ssn({ ssn }: { ssn: string }) {
  const [isShown, setIsShown] = useState(false);
  const Icon = isShown ? EyeOff : Eye;
  return (
    <span className="flex flex-wrap items-center gap-x-5">
      {isShown ? ssn : `•••-••-${ssn.slice(-4)}`}
      <button
        type="button"
        onClick={() => setIsShown(!isShown)}
        aria-label={`${isShown ? "Hide" : "Show"} Social Security number`}
        className="-ml-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 font-medium text-ink-2 transition-colors hover:bg-well hover:text-ink sm:-my-2.5"
      >
        <Icon aria-hidden className="size-4.5" strokeWidth={1.5} />
        {isShown ? "Hide" : "Show"}
      </button>
    </span>
  );
}
