# A switch for each dealer's website

**Why:** dealers rent their website by the month. The owner wants to stay in control, so that a dealer can't get access and then stop paying. Today the only way to switch a dealer off is to change the code.

## Goals
- The owner sets each dealer's website to **Active**, **Payment due** or **Paused** on that dealer's page, without a developer. It works within a minute, in both directions.
- Nothing is lost: cars, leads, logins and settings stay, and the car list is up to date when the website comes back.

| State | Shoppers | The dealer, signed in |
|---|---|---|
| Active | the website | their leads |
| Payment due | the website, with no sign of it | their leads, with a notice on top |
| Paused | one plain page, no forms, no phone | the leads they had, with a notice; no new ones come |

## Not goals
- Taking payments, reminders by email, or pausing by itself. The owner decides each time. Stripe can come later and set the same switch.
- Deleting a dealer's data, or handing over leads when a dealer leaves.

## Approaches considered
1. **A field in the dealer's settings file:** simple, but each change needs a developer and a new release.
2. **A state in the database, changed on the owner's page, and checked before any page of the website is made.** Chosen: one check covers every page and form.
3. **Taking the domain away at the host:** works without code, but shoppers see an error, and it is easy to get wrong.

## Decisions
1. A dealer without a state is active, so nothing changes for anybody on the day this goes online.
2. **If the database can't be asked, the last known state counts, and otherwise the website is open.** A fault of ours must never close a paying dealer's website.
3. The paused page answers with the status 503 and asks search engines to come back later. A pause of more than a few days can still cost the website its place in Google, and the owner is told that before pausing.
4. The dealer keeps reading the leads and credit applications they had. These are their customers, and the dealer may have legal duties towards them. Applications are still deleted after 90 days.
5. Leads sent before the pause are still answered, and DealerCenter's file is still read.
6. Pausing asks first. Every change is noted: who, when, and to what.
7. The notices say who to contact, from a new optional setting, `PLATFORM_CONTACT` (an email address or a phone number for dealers). Without it they say "Please contact us".
8. Amounts and due dates stay out of the website. The notice only says that a payment is late.
