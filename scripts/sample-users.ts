import type { Role } from "@/generated/prisma/client";

// The two logins of the local copy. Worth nothing: they exist only in a local development database.

export const SAMPLE_PASSWORD = "development-only";
/** The key of their authenticator app. Add it to a real app by hand, or run `pnpm db:code` for the code of this moment. */
export const SAMPLE_APP_KEY = "DEVELOPMENTONLYDEVELOPMENTONLYAA";
export const SAMPLE_USERS: { email: string; role: Role; dealerSlug?: string }[] = [
  { email: "dealer@example.com", role: "DEALER", dealerSlug: "aamotorpdx" },
  { email: "owner@example.com", role: "OWNER" },
];
