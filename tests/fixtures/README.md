# Fixtures

`dealercenter-sample.csv` is INVENTED development data, not a real DealerCenter export.
Every VIN, price, photo URL and stock number in it is made up. Its column names are
assumptions until a real export arrives (see the dealer's `fieldMap`, the only place that
knows column names).

`reply-checks.json` holds invented email replies for the two checks in `src/leads`. Every `good` one
must pass both. The `bad` lines are for the reviewer, a live Claude call: the local guard lets most
of them through on purpose, and only `pnpm check:replies` shows whether the reviewer catches them.
