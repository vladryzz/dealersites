// Prints the code that the sample users of `pnpm db:seed` need right now: pnpm db:code
import { codeAt, fromBase32, stepAt } from "@/auth/totp";
import { SAMPLE_APP_KEY } from "./sample-users";

const now = Date.now();
console.log(`${codeAt(fromBase32(SAMPLE_APP_KEY), stepAt(now))} (good for ${30 - (Math.floor(now / 1000) % 30)} more seconds and half a minute after. Each code works once per user.)`);
