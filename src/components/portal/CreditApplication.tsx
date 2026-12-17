"use client";

import { Eye, EyeOff, IdCard, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { SCAN_FILES } from "@/credit/scan-headers";
import type { ShownDetails } from "@/credit/open";
import { HOUSING, TIME, WORK_STATUS } from "@/credit/schema";
import { viewCreditApp, viewSsn } from "@/credit/view";
import { formatMiles } from "@/inventory/format";
import { buttonClass } from "../button";
import { Facts, type Fact } from "./Facts";
import { useIdle } from "./useIdle";

const TELL_US = "Please tell the company that runs your website.";
const PROBLEMS: Record<string, string> = {
  missing: "There is nothing to open here any more.",
  deleted: "This can't be opened any more. Applications are kept for 90 days.",
  unreadable: `This can't be decrypted, and trying again won't help. ${TELL_US}`,
  unavailable: "The ID scan can't be loaded right now. Please try again in a few minutes.",
  failed: "This couldn't be opened right now. Please try again in a minute.",
};
const problemOf = (state: string) => PROBLEMS[state] ?? PROBLEMS.failed;

const IDLE_MINUTES = 10;

/** A photo is shown. Any other file waits until somebody wants it on their computer after a warning. */
type Scan = { url: string } | { file: Blob; name: string } | { downloaded: true };
type Part<T> = { open?: T; problem?: string; isLoading?: boolean };

/**
 * The decrypted details exist only in this component's memory, after the button was pressed. They are
 * gone when it is closed, the page is left or nobody has touched it for IDLE_MINUTES, also from the copy
 * that browsers keep for "Back". What is still loading then is dropped when it arrives.
 */
export function CreditApplication({ leadId, hasScan, timeZone }: { leadId: string; hasScan: boolean; timeZone: string }) {
  const [details, setDetails] = useState<Part<ShownDetails>>({});
  const [scan, setScan] = useState<Part<Scan>>({});
  const heading = useRef<HTMLHeadingElement>(null);
  const [isIdle, setIsIdle] = useState(false);
  const scanUrl = useRef<string>(undefined);
  /** Everything that is loading belongs to it. Aborted when the application is closed. */
  const opening = useRef<AbortController>(undefined);

  const forget = useCallback(() => {
    opening.current?.abort();
    opening.current = undefined;
    if (scanUrl.current) URL.revokeObjectURL(scanUrl.current);
    scanUrl.current = undefined;
  }, []);
  const close = useCallback(() => {
    forget();
    setDetails({});
    setScan({});
    setIsIdle(false);
  }, [forget]);
  function startOpening(): AbortSignal {
    setIsIdle(false);
    opening.current ??= new AbortController();
    return opening.current.signal;
  }
  useEffect(() => {
    const onLeave = () => flushSync(close);
    window.addEventListener("pagehide", onLeave);
    return () => {
      window.removeEventListener("pagehide", onLeave);
      forget();
    };
  }, [close, forget]);
  useEffect(() => {
    if (details.open) heading.current?.focus();
  }, [details.open]);

  async function openDetails() {
    if (details.isLoading) return; // a double click would be logged as two openings
    const signal = startOpening();
    setDetails({ isLoading: true });
    const result = await viewCreditApp(leadId).catch(() => ({ state: "failed" as const }));
    if (signal.aborted) return;
    if (result.state === "signed-out") return window.location.reload();
    setDetails(result.state === "open" ? { open: result.details } : { problem: problemOf(result.state) });
  }

  async function openScan() {
    if (scan.isLoading) return;
    const signal = startOpening();
    setScan({ isLoading: true });
    try {
      const response = await fetch(`/portal/leads/${leadId}/id-scan`, { method: "POST", cache: "no-store", signal });
      if (response.status === 401) return window.location.reload();
      if (!response.ok) {
        const { state } = await response.json();
        return setScan({ problem: problemOf(state) });
      }
      const blob = await response.blob();
      if (signal.aborted) return;
      if (response.headers.get("content-disposition")?.startsWith("inline")) {
        const url = URL.createObjectURL(blob);
        scanUrl.current = url;
        return setScan({ open: { url } });
      }
      const [, name = "id-scan"] = /filename="([\w.-]+)"/.exec(SCAN_FILES[blob.type as keyof typeof SCAN_FILES] ?? "") ?? [];
      setScan({ open: { file: blob, name } });
    } catch {
      if (!signal.aborted) setScan({ problem: problemOf("failed") });
    }
  }

  function download(file: Blob, name: string) {
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setScan({ open: { downloaded: true } });
  }

  const isOpen = Boolean(details.open || (scan.open && !("downloaded" in scan.open)));
  useIdle(isOpen, IDLE_MINUTES * 60_000, () => {
    close();
    setIsIdle(true);
  });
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
        {isOpen && (
          <button type="button" onClick={close} className={`${buttonClass("quiet")} cursor-pointer max-sm:w-full`}>
            Close application
          </button>
        )}
      </div>

      <p role="status" className="text-ink-2 not-empty:mt-4">
        {isIdle && `Closed after ${IDLE_MINUTES} minutes without activity.`}
        {scan.open &&
          "downloaded" in scan.open &&
          "The ID scan was downloaded. Please delete the file when you no longer need it."}
      </p>
      <div role="alert">
        {[details.problem, scan.problem].filter(Boolean).map((problem) => (
          <p key={problem} className="mt-4 rounded-lg border border-bad px-3.5 py-3 text-bad">
            {problem}
          </p>
        ))}
      </div>

      {scan.open && "url" in scan.open && (
        <div className="step-in mt-6">
          {/* eslint-disable-next-line @next/next/no-img-element -- in memory only; it must not reach an image service */}
          <img src={scan.open.url} alt="ID scan" className="max-h-[70vh] w-full rounded-lg bg-well object-contain" />
        </div>
      )}

      {scan.open && "file" in scan.open && <DownloadWarning name={scan.open.name} onDownload={download.bind(null, scan.open.file, scan.open.name)} onCancel={() => setScan({})} />}

      {details.open && (
        <div className="step-in mt-6">
          <h3 ref={heading} tabIndex={-1} className="sr-only">
            Application details
          </h3>
          <Details details={details.open} timeZone={timeZone} leadId={leadId} />
        </div>
      )}
    </div>
  );
}

/** "1984-07-23" -> "07/23/1984" */
const usDate = (date: string | undefined) => date?.replace(/^(\d{4})-(\d\d)-(\d\d)$/, "$2/$3/$1");
const dollars = (amount: number) => `$${amount.toLocaleString("en-US", { minimumFractionDigits: amount % 1 ? 2 : 0 })}`;

/** A stranger's file that browsers can't safely show in a page. */
function DownloadWarning({ name, onDownload, onCancel }: { name: string; onDownload: () => void; onCancel: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="step-in mt-6 rounded-lg bg-well p-4 sm:p-5">
      <h3 ref={heading} tabIndex={-1} className="flex items-center gap-2 font-semibold outline-none">
        <TriangleAlert aria-hidden className="size-4.5 shrink-0 text-warn" strokeWidth={1.5} />
        This is a file from a stranger
      </h3>
      <p className="mt-2 max-w-prose text-pretty text-ink-2">
        The ID scan is a {name.endsWith(".pdf") ? "PDF" : "HEIC photo"}, which we can&apos;t show here. We haven&apos;t checked it for viruses. Open it only on an
        up-to-date computer, don&apos;t click any links in it, and delete it afterwards. If you don&apos;t expect this application, ask for a
        photo instead.
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" onClick={onDownload} className={`${buttonClass("quiet")} cursor-pointer max-sm:w-full`}>Download it anyway</button>
        <button type="button" onClick={onCancel} className={`${buttonClass("quiet")} cursor-pointer max-sm:w-full`}>Don&apos;t download</button>
      </div>
    </div>
  );
}

function Details({ details, timeZone, leadId }: { details: ShownDetails; timeZone: string; leadId: string }) {
  const { trade, authorization } = details;
  const hasJob = details.workStatus === "EMPLOYED" || details.workStatus === "SELF_EMPLOYED";
  const agreedAt = new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(new Date(authorization.agreedAt));
  const groups: [title: string, facts: Fact[]][] = [
    ["Credit check", [["Social Security number", <Ssn key="ssn" leadId={leadId} last4={details.ssnLast4} />], ["Date of birth", usDate(details.dob)], ["Down payment", dollars(details.downPayment)]]],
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

/**
 * The last four digits. The whole number isn't in the page until somebody asks for it, which is recorded each time, and
 * it is gone again once it is hidden or the application is closed.
 */
function Ssn({ leadId, last4 }: { leadId: string; last4: string }) {
  const [whole, setWhole] = useState<Part<string>>({});
  const Icon = whole.open ? EyeOff : Eye;

  async function toggle() {
    if (whole.isLoading) return;
    if (whole.open) return setWhole({});
    setWhole({ isLoading: true });
    const result = await viewSsn(leadId).catch(() => ({ state: "failed" as const }));
    if (result.state === "signed-out") return window.location.reload();
    setWhole(result.state === "open" ? { open: result.ssn } : { problem: problemOf(result.state) });
  }

  return (
    <>
      <span className="flex flex-wrap items-center gap-x-5">
        {whole.open ?? `•••-••-${last4}`}
        <button
          type="button"
          onClick={toggle}
          aria-disabled={whole.isLoading || undefined}
          aria-label={`${whole.open ? "Hide" : "Show"} Social Security number`}
          className="-ml-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 font-medium text-ink-2 transition-colors hover:bg-well hover:text-ink aria-disabled:opacity-70 sm:-my-2.5"
        >
          <Icon aria-hidden className="size-4.5" strokeWidth={1.5} />
          {whole.isLoading ? "Opening…" : whole.open ? "Hide" : "Show"}
        </button>
      </span>
      <span role="alert" className="block text-bad not-empty:mt-1">{whole.problem}</span>
    </>
  );
}
