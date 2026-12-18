// Every number that decides whether a form is sent on, held or refused. Every form becomes a lead
// in DealerCenter, which may write to the address typed into it, so without limits a script could have strangers written
// to in the dealer's name. A held lead is saved and shown to the dealer, but nothing is sent for it.

const HOUR_MS = 60 * 60 * 1000;

/** Counted per dealer. The 6th lead is the first held one, and so on. */
export const LEAD_LIMITS = {
  /** One mailbox: without "+tag", in lowercase. All its leads count, the held ones included. */
  email: { withinMs: HOUR_MS, heldFrom: 6, refusedFrom: 21 },
  /** One visitor's address, or a /64 of IPv6. All its leads count. */
  visitor: { withinMs: HOUR_MS, heldFrom: 11, refusedFrom: 31 },
  /**
   * The whole dealer. `heldFrom` counts only leads that weren't held, so it limits what goes to
   * DealerCenter, and spam can't get real leads held. `refusedFrom` counts all leads, and refuses only a form that
   * would be held anyway.
   */
  dealerHour: { withinMs: HOUR_MS, heldFrom: 41, refusedFrom: 501 },
  dealerDay: { withinMs: 24 * HOUR_MS, heldFrom: 201, refusedFrom: 1001 },
};

/**
 * One dealer's forms use at most this many of a server's 10 database connections at a time: two to see
 * whether a form is refused, one to save it. So a flood on one dealer keeps no other dealer waiting.
 */
export const FORM_PLACES = { check: 2, save: 1 };

/**
 * How long a form takes at most, so that the visitor gets an answer within 10 seconds whatever the
 * database does: a wait for a place and then the work, once to check the form and once to save it.
 */
export const FORM_LIMITS_MS = {
  place: 1_500,
  check: 2_500,
  save: 4_000,
  /** Part of `save`: the wait for other servers. */
  lock: 2_000,
};

/** A form that was sent sooner or later than this after it was opened is held. */
export const FORM_OPEN_MS = { min: 2_000, max: 24 * HOUR_MS };

/** A dealer gets at most one email about held leads in this time. */
export const HELD_NOTICE_EVERY_MS = HOUR_MS;
