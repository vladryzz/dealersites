// Every number that decides whether a form is sent on, held or refused. Every form triggers an email to
// the address typed into it, so without limits a script could write to strangers in the dealer's name.
// A held lead is saved and shown to the dealer, but nothing is sent for it.

const HOUR_MS = 60 * 60 * 1000;

/** Counted per dealer over all saved leads, the held ones included. The 6th lead is the first held one, and so on. */
export const LEAD_LIMITS = {
  /** One mailbox: without "+tag", in lowercase. */
  email: { withinMs: HOUR_MS, heldFrom: 6, refusedFrom: 21 },
  /** One visitor's address, or a /64 of IPv6. */
  visitor: { withinMs: HOUR_MS, heldFrom: 11, refusedFrom: 31 },
  dealerHour: { withinMs: HOUR_MS, heldFrom: 41, refusedFrom: 501 },
  dealerDay: { withinMs: 24 * HOUR_MS, heldFrom: 201, refusedFrom: 1001 },
};

/** A form that was sent sooner or later than this after it was opened is held. */
export const FORM_OPEN_MS = { min: 2_000, max: 24 * HOUR_MS };

/** A dealer gets at most one email about held leads in this time. */
export const HELD_NOTICE_EVERY_MS = HOUR_MS;
