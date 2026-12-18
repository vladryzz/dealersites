# DealerCenter as the only back end for leads

Date: 2026-12-17
Status: approved by the owner in conversation. Replaces the parts of `2026-12-14-dealer-sites-design.md` about the
30-second reply, the dealer's alert email and the AI reply.

## Intent

Everything a shopper sends has to arrive in DealerCenter. DealerCenter answers shoppers, tells the dealer's people and
follows up. The owner doesn't want to run any of that mail.

## What the owner decided

- Inquiries and credit applications go to DealerCenter, and DealerCenter sends the emails.
- The credit application keeps our own design. DealerCenter's hosted form is not embedded.

## Design

- **One email per lead:** the ADF to the dealer's lead address at DealerCenter. No reply to the shopper from us, no AI,
  no alert to the dealer. It needs an email service (Resend) because that address is the only documented way in.
- **Safety net:** each lead is stored first, shown in the portal and retried as now. If it doesn't reach DealerCenter,
  the owner is told, and nobody else.
- **Suspected spam** is held as now and not sent. The owner is told instead of the dealer.
- **Credit application:** unchanged form, encryption, 90 days and login. DealerCenter gets name, email, phone, the car,
  "Credit application received" and a link to the application behind the login. Never the rest: email is no place for it.
- **Words on the site** promise no email from us, and the privacy page says what now happens.

## Open: the whole application in DealerCenter

No published way for another company's website was found. One vendor (Autoclick) says it does this, for dealers with
certain DealerCenter plans, so there may be a partner route. The message to DealerCenter asks. Once there is an official
way, it is a step of its own, sent encrypted from server to server.

## Approaches considered

1. **ADF for leads, our own form, the link to the portal (chosen).** Works with what is documented.
2. **DealerCenter's hosted form in a frame.** Whole application arrives, but the look is theirs. Owner declined.
3. **Filling in DealerCenter's form from our server, or an unofficial API.** Breaks without notice, and hands Social
   Security numbers or the dealer's login to a way DealerCenter hasn't approved. Not done.

## Risks

- Without automatic replies turned on in DealerCenter nobody answers the shopper at once. Checked before launch.
- We see only that DealerCenter's mailbox took the email, not that a lead was made of it.

## Non-goals

Dropping the unused columns of the database (`reply*`, `alert*`): a later migration. Texts. A new look.
