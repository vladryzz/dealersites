import { hasSecret } from "@/auth/secret";
import { keyState } from "@/credit/key-check";
import { isScanStorageSet } from "@/credit/storage";
import { unusualOpenings } from "./openings";
import { scanStorageBrokenSince } from "./storage-test";
import { openingWords, SITE_WORDS, wrongCodeWords, type SiteTrouble, type Trouble, type TroubleWords } from "./troubles";
import { loginsWithWrongCodes } from "./wrong-codes";

/** What is wrong for every dealer at once, besides the jobs, or about one login. Missing settings only matter in production. */
export async function siteTroubles(now: Date): Promise<Trouble[]> {
  const troubles: Trouble[] = [];
  const add = (kind: SiteTrouble, words: TroubleWords, since = now, count: number | null = null) =>
    troubles.push({ key: `all:${kind}`, since, count, words });
  const isLive = process.env.NODE_ENV === "production";

  const key = await keyState();
  if (key === "wrong") add("key-wrong", SITE_WORDS["key-wrong"]);
  if (key === "missing" && isLive) add("key-missing", SITE_WORDS["key-missing"]);
  const brokenSince = await scanStorageBrokenSince();
  if (brokenSince || (isLive && !isScanStorageSet())) add("scan-storage", SITE_WORDS["scan-storage"], brokenSince ?? now);
  if (!hasSecret()) add("session-secret", SITE_WORDS["session-secret"]);
  const openings = await unusualOpenings({ role: "OWNER" }, now);
  if (openings) add("owner-openings", openingWords(openings, "An owner's login"), now, openings);
  // One for each login, so that each is told once a day. A dealer's are told under the dealer's name.
  for (const login of await loginsWithWrongCodes(now)) {
    troubles.push({ key: `${login.dealerSlug ?? "all"}:wrong-codes:${login.userId}`, since: login.since, count: null, words: wrongCodeWords(login) });
  }
  return troubles;
}
