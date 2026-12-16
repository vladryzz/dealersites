import type { CreditApp } from "@/generated/prisma/client";

/** From this moment on an application and its scan stay closed, whether or not the purge has run yet. */
export const isExpired = ({ encrypted, purgeAfter }: Pick<CreditApp, "encrypted" | "purgeAfter">, now = Date.now()) =>
  encrypted === "" || purgeAfter.getTime() <= now;
