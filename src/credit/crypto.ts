import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

// AES-256-GCM. A payload is base64(iv | tag | ciphertext). Neither the key nor what was encrypted may
// ever appear in an error, because errors end up in logs.

const CIPHER = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** The key from PII_ENCRYPTION_KEY: exactly 32 bytes in plain base64, or an error. */
function encryptionKey(): Buffer {
  const text = process.env.PII_ENCRYPTION_KEY ?? "";
  const key = Buffer.from(text, "base64");
  // Node skips what is not base64, so compare what it read with what is there.
  if (key.length !== KEY_BYTES || key.toString("base64") !== text) {
    throw new Error("PII_ENCRYPTION_KEY must be 32 random bytes in base64");
  }
  return key;
}

/** Whether applications can be encrypted. If not, none may be accepted. */
export function isPiiKeyReady(): boolean {
  try {
    encryptionKey();
    return true;
  } catch {
    return false;
  }
}

/**
 * What a payload is and whose. It is checked on decryption, so a payload that was copied to another
 * application, dealer or purpose doesn't open there.
 */
export type PiiContext = { kind: "credit-app" | "id-scan"; dealerSlug: string; creditAppId: string };

const boundTo = ({ kind, dealerSlug, creditAppId }: PiiContext) => Buffer.from(JSON.stringify([kind, dealerSlug, creditAppId]));

export function encryptPII(obj: unknown, context: PiiContext): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(CIPHER, encryptionKey(), iv).setAAD(boundTo(context));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(obj), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

/** The payload was changed, or belongs to another key or context. */
export class DecryptError extends Error {
  readonly code = "undecryptable";
}

/** What `encryptPII` was given. Throws if the payload was changed, or belongs to another key or context. */
export function decryptPII<T>(payload: string, context: PiiContext): T {
  const key = encryptionKey();
  try {
    const bytes = Buffer.from(payload, "base64");
    const tag = bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const decipher = createDecipheriv(CIPHER, key, bytes.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAAD(boundTo(context)).setAuthTag(tag);
    const text = Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
    return JSON.parse(text.toString("utf8")) as T;
  } catch {
    // Not passed on: a JSON error quotes the text it could not read.
    throw new DecryptError("Could not decrypt");
  }
}

/**
 * A fingerprint of something sensitive that may be stored. A plain hash of an application could be
 * guessed one Social Security number at a time; this one can't be without the encryption key.
 */
export function keyedHash(text: string): string {
  const key = hkdfSync("sha256", encryptionKey(), "", "credit application fingerprint", KEY_BYTES);
  return createHmac("sha256", Buffer.from(key)).update(text).digest("hex");
}
