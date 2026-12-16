import { randomUUID } from "node:crypto";
import { prisma } from "@/db/client";
import type { Prisma } from "@/generated/prisma/client";
import { encryptPII } from "@/credit/crypto";
import { parseCreditApp, type CreditAppDetails } from "@/credit/schema";
import { application } from "./credit";

/** A lead that was handled without trouble, 9 seconds after it came in. */
export function makeLead(extra: Partial<Prisma.LeadUncheckedCreateInput> = {}) {
  const createdAt = (extra.createdAt as Date | undefined) ?? new Date(Date.now() - 60 * 60 * 1000);
  return prisma.lead.create({
    data: {
      dealerSlug: "aamotorpdx",
      type: "CONTACT",
      idempotencyKey: randomUUID(),
      firstName: "Testy",
      lastName: "McSample",
      email: "testy@example.com",
      createdAt,
      replyStatus: "SENT",
      replySentAt: new Date(createdAt.getTime() + 9_000),
      adfStatus: "SENT",
      dealerAlertStatus: "SENT",
      attempts: 1,
      nextAttemptAt: null,
      ...extra,
    },
  });
}

const DAY = 24 * 60 * 60 * 1000;

/** A FINANCE lead with the invented application of helpers/credit.ts, encrypted as the site does it. */
export async function makeApplication({ lead = {}, app = {} }: {
  lead?: Partial<Prisma.LeadUncheckedCreateInput>;
  app?: Partial<Prisma.CreditAppUncheckedCreateInput>;
} = {}) {
  const input = application();
  const parsed = parseCreditApp(input, { today: "2026-12-15", authorization: input.authorization! });
  if ("errors" in parsed) throw new Error("The sample application is not valid");
  const details: CreditAppDetails = {
    ...parsed.details,
    authorization: { text: input.authorization!, agreedAt: "2026-12-15T18:30:00.000Z" },
  };
  const saved = await makeLead({ type: "FINANCE", ...lead });
  const id = randomUUID();
  const creditApp = await prisma.creditApp.create({
    data: {
      id,
      leadId: saved.id,
      encrypted: encryptPII(details, { kind: "credit-app", dealerSlug: saved.dealerSlug, creditAppId: id }),
      purgeAfter: new Date(Date.now() + 90 * DAY),
      ...app,
    },
  });
  return { lead: saved, creditApp, details };
}
