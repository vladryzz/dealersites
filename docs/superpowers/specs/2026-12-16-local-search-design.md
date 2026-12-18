# Found in local search and in AI answers

Approved by the user on 2026-12-16: "yeah that makes sense, i want the reviews shown off somewhere in the page, as well as q&a for seo. also show years of experience and cars sold somewhere with nice animations".

**Why:** people near Portland and Vancouver, WA who look for a used car, in Google or by asking an AI tool, should find the dealer and call or stop by.

## Goals
- The pages say in plain text what is sold, where, and for whom: Portland, and Vancouver, WA.
- Each type of car that is in stock has a page of its own, and so does each nearby city in the settings.
- The home page shows customers' reviews, years in business, cars sold, and questions with answers.
- Everything is a setting per dealer.

## Not goals, and what would make it a failure
- No claim that the dealer is "the best". The word is only in a question.
- **No invented review, number or year.** Without the dealer's own, that part isn't there.
- No copies of a page for every suburb, no text only for search engines, no promise of a rank.
- No `llms.txt`: AI tools read the pages themselves, and those are open to them.

## Approaches considered for reviews
1. **Live from Google:** always current, but needs a paid key, may not be stored, and Google picks the five.
2. **Chosen by the dealer, in the settings, with a link to all of them.** Chosen: no cost, nothing that can fail. The rating carries its month.
3. **A widget from a review service:** monthly cost, and foreign scripts on the page.

## Decisions
1. **Reviews are never presented as all of them.** The link to every review always stands beside them. Public reviews of A&A are mixed, so hiding that would mislead.
2. Reviews get no rating label for search engines: Google doesn't show stars for what a business publishes about itself.
3. Years in business are counted from the opening month, so the number is right every year. Cars sold is the dealer's own number, shown with "+".
4. The numbers are in the page as it arrives, so search engines and people without JavaScript see them. They count up once, when they scroll into sight, never with reduced motion.
5. A type without cars keeps its page but is kept out of search results, the sitemap and the links.
6. The test copy can show samples (`SAMPLE_PROOF=1`), marked as samples on the page. Never in production.
