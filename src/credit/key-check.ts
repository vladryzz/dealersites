import { prisma } from "@/db/client";
import { decryptPII, DecryptError, encryptPII, isPiiKeyReady } from "./crypto";

// One known text is stored encrypted. If it doesn't open any more, PII_ENCRYPTION_KEY is a wrong one, and that shows
// before anybody needs an application.

const ID = "pii";
const CONTEXT = { kind: "key-check" } as const;
const TEXT = "The encryption key is the right one.";

/** The check value for the current key. `pnpm rotate-key` replaces it once everything else is encrypted with a new one. */
export const keyCheck = () => ({ id: ID, payload: encryptPII(TEXT, CONTEXT) });

/** The first valid key that is ever asked about becomes the right one. */
export async function keyState(): Promise<"ok" | "missing" | "wrong"> {
  if (!isPiiKeyReady()) return "missing";
  const stored = await prisma.keyCheck.findUnique({ where: { id: ID } });
  if (!stored) {
    // Another server may be just as fast. The next check goes by whichever was first.
    await prisma.keyCheck.createMany({ data: [keyCheck()], skipDuplicates: true });
    return "ok";
  }
  try {
    return decryptPII(stored.payload, CONTEXT) === TEXT ? "ok" : "wrong";
  } catch (error) {
    if (error instanceof DecryptError) return "wrong";
    throw error;
  }
}
