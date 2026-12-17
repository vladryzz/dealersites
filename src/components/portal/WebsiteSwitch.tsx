"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { WebsiteState } from "@/generated/prisma/client";
import { Confirm, useConfirmState, type ConfirmState } from "./Confirm";
import { WebsiteStatus } from "./Status";
import { SECTION_TITLE } from "./styles";
import { SubmitButton } from "./SubmitButton";

type Action = (previous: ConfirmState) => Promise<ConfirmState>;

/** A button for a state that needs no question. */
function SetState({ action, label, onResult }: { action: Action; label: string; onResult: (hasWorked: boolean) => void }) {
  const [{ problem }, run] = useConfirmState(action, onResult);
  return (
    <form action={run} className="max-sm:w-full">
      <SubmitButton busy="Saving…" variant="quiet" className="max-sm:w-full">{label}</SubmitButton>
      <div role="alert">{problem && <p className="mt-2 text-bad">{problem}</p>}</div>
    </form>
  );
}

/** For the owner: whether a dealer's website is active, with a payment due or paused, and the buttons for the other two. */
export function WebsiteSwitch({ actions, state, since, isNew }: {
  /** What sets each state. Bound on the server: with a bind() in here, a form sent before the scripts run never gets an answer. */
  actions: Record<WebsiteState, Action>;
  /** Null if it can't be read now. Then every button is there. */
  state: WebsiteState | null;
  /** In words, for example "today, 9:41 AM". None if it never changed. */
  since?: string;
  /** Changed so lately that the website may not know it yet. */
  isNew: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [firstState] = useState(state);
  // Counts the changes after which the page still says the same, as when the state can't be read.
  const [saves, setSaves] = useState(0);
  const [hasWorked, setHasWorked] = useState<boolean>();
  const onResult = useCallback((worked: boolean) => {
    setHasWorked(worked);
    if (worked) setSaves((count) => count + 1);
  }, []);
  const now = `${state} ${saves}`;
  const shown = useRef(now);
  useEffect(() => {
    if (shown.current === now) return;
    shown.current = now;
    // The button that was pressed is gone, and the keyboard would start at the top of the page again.
    if (document.activeElement === document.body) heading.current?.focus();
  }, [now]);
  return (
    <section className="mt-8">
      <h2 ref={heading} tabIndex={-1} className={`${SECTION_TITLE} outline-none`}>Website</h2>
      {/* Stays in place while its words change, so that screen readers say them. */}
      <p role="status" className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-2 tabular-nums">
        <WebsiteStatus state={state} />
        {since && <span>Since {since}</span>}
        {/* A known state says it by itself. If it was known before, only a change that worked has made the page anew. */}
        {state === null && (hasWorked ?? firstState !== null) && <span>Saved.</span>}
        {isNew && <span className="basis-full">This can take up to a minute.</span>}
      </p>
      {/* A change starts without an old problem or an open question. As wide as the question, which so gets a row of its own. */}
      <div key={now} className="mt-5 flex max-w-2xl flex-wrap items-start gap-3">
        {state !== "ACTIVE" && <SetState action={actions.ACTIVE} label={state === "PAUSED" ? "Turn back on" : "Set to active"} onResult={onResult} />}
        {state !== "PAYMENT_DUE" && <SetState action={actions.PAYMENT_DUE} label="Set to payment due" onResult={onResult} />}
        {state !== "PAUSED" && (
          <Confirm
            action={actions.PAUSED}
            label="Pause website"
            title="Pause this website?"
            yes="Pause website"
            busy="Pausing…"
            no="Keep it on"
            onResult={onResult}
          >
            <p>
              Shoppers see a plain page that says the website is unavailable, and no new leads come in. Nothing is deleted, and you can turn it
              back on at any time. A pause of more than a few days can cost the website its place in Google.
            </p>
          </Confirm>
        )}
      </div>
    </section>
  );
}
