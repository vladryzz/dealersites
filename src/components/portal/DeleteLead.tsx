"use client";

import { deleteApplicationEarly, deleteLead } from "@/portal/owner-actions";
import { Confirm } from "./Confirm";
import { SECTION_TITLE } from "./styles";

/** For the owner: when a shopper asks to have their data deleted. */
export function DeleteLead({ leadId, hasApplication }: { leadId: string; hasApplication: boolean }) {
  const copies = "Copies in emails, in DealerCenter and in database backups stay. Ask the dealer to delete theirs. Backups run out by themselves.";
  return (
    <section className="mt-8 border-t border-line py-6">
      <h2 className={SECTION_TITLE}>Delete</h2>
      <p className="mt-1 max-w-2xl text-pretty text-ink-2">
        For a shopper who asks for it. First make sure that it is them, and that the dealer doesn&apos;t have to keep the records.
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        {hasApplication && (
          <Confirm
            action={deleteApplicationEarly.bind(null, leadId)}
            label="Delete the credit application"
            title="Delete this credit application for good?"
            yes="Yes, delete the application"
            busy="Deleting…"
            no="Keep it"
          >
            <p>The details, the Social Security number and the ID scan are deleted now. Name, email, phone and the car that was chosen for it, if any, stay. This can&apos;t be undone.</p>
          </Confirm>
        )}
        <Confirm
          action={deleteLead.bind(null, leadId)}
          label={hasApplication ? "Delete everything" : "Delete this lead"}
          title="Delete everything about this lead for good?"
          yes="Yes, delete everything"
          busy="Deleting…"
          no="Keep it"
        >
          <p>
            Name, email, phone and message are deleted now{hasApplication && ", and the credit application with them"}. Emails that haven&apos;t
            gone out yet won&apos;t. This can&apos;t be undone.
          </p>
          <p>{copies}</p>
        </Confirm>
      </div>
    </section>
  );
}
