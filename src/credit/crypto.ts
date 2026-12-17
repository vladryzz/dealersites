import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

// AES-256-GCM. A payload is "<id of the key>:<base64(iv | tag | ciphertext)>". One without an id is from before
// keys had one. Neither a key nor what was encrypted may ever appear in an error, because errors end up in logs.

const CIPHER = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Exactly 32 bytes in plain base64, or null. */
function readKey(text: string): Buffer | null {
  const key = Buffer.from(text, "base64");
  // Node skips what is not base64, so compare what it read with what is there.
  return key.length === KEY_BYTES && key.toString("base64") === text ? key : null;
}

/** The key from PII_ENCRYPTION_KEY, or an error. Everything new is encrypted with this one. */
function encryptionKey(): Buffer {
  const key = readKey(process.env.PII_ENCRYPTION_KEY ?? "");
  if (!key) throw new Error("PII_ENCRYPTION_KEY must be 32 random bytes in base64");
  return key;
}

const derived = (key: Buffer, use: string) => Buffer.from(hkdfSync("sha256", key, "", use, KEY_BYTES));

/** Eight characters that tell keys apart and say nothing about them. */
const idOf = (key: Buffer) => derived(key, "key id").toString("hex").slice(0, 8);

/** The id of the key that new payloads get. */
export const currentKeyId = () => idOf(encryptionKey());

/** The id of the key that a payload was encrypted with, or null for one without. */
export const keyIdOf = (payload: string) => /^([0-9a-f]{8}):/.exec(payload)?.[1] ?? null;

/** Whether applications can be encrypted. If not, none may be accepted. */
export const isPiiKeyReady = () => readKey(process.env.PII_ENCRYPTION_KEY ?? "") !== null;

/** Keys that nothing new is encrypted with, from PII_ENCRYPTION_KEY_OLD. They are there until `pnpm rotate-key` is done. */
const oldKeys = () => (process.env.PII_ENCRYPTION_KEY_OLD ?? "").split(",").flatMap((text) => readKey(text.trim()) ?? []);

/**
 * What a payload is and whose. It is checked on decryption, so a payload that was copied to another
 * application, dealer or purpose doesn't open there.
 */
export type PiiContext =
  | { kind: "credit-app" | "id-scan"; dealerSlug: string; creditAppId: string }
  | { kind: "totp"; userId: string }
  | { kind: "key-check" };

const boundTo = (context: PiiContext) => {
  const { kind } = context;
  if (kind === "key-check") return Buffer.from(JSON.stringify([kind]));
  return Buffer.from(JSON.stringify(kind === "totp" ? [kind, context.userId] : [kind, context.dealerSlug, context.creditAppId]));
};

/** Protects nothing. Only so that the portal's login works in development without any settings. */
const DEVELOPMENT_KEY = Buffer.alloc(KEY_BYTES, "only for development");
const allowsDevelopmentKey = ({ kind }: PiiContext) => kind === "totp" && process.env.NODE_ENV !== "production";

export function encryptPII(obj: unknown, context: PiiContext): string {
  const key = !process.env.PII_ENCRYPTION_KEY && allowsDevelopmentKey(context) ? DEVELOPMENT_KEY : encryptionKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(CIPHER, key, iv).setAAD(boundTo(context));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(obj), "utf8"), cipher.final()]);
  return `${idOf(key)}:${Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64")}`;
}

/** The payload was changed, or belongs to another key or context. */
export class DecryptError extends Error {
  constructor(readonly code: "undecryptable" | "unknown_key" = "undecryptable") {
    super("Could not decrypt");
  }
}

/** What `encryptPII` was given. Throws if the payload was changed, or belongs to a key we don't have or another context. */
export function decryptPII<T>(payload: string, context: PiiContext): T {
  const keys = [...(isPiiKeyReady() || !allowsDevelopmentKey(context) ? [encryptionKey()] : []), ...oldKeys()];
  if (allowsDevelopmentKey(context)) keys.push(DEVELOPMENT_KEY);
  const id = keyIdOf(payload);
  // Without an id each key is tried: a wrong one always fails.
  const candidates = id ? keys.filter((key) => idOf(key) === id) : keys;
  if (candidates.length === 0) throw new DecryptError("unknown_key");
  const bytes = Buffer.from(id ? payload.slice(id.length + 1) : payload, "base64");
  for (const key of candidates) {
    try {
      const decipher = createDecipheriv(CIPHER, key, bytes.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
      decipher.setAAD(boundTo(context)).setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      const text = Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
      return JSON.parse(text.toString("utf8")) as T;
    } catch {
      // Not passed on: a JSON error quotes the text it could not read.
    }
  }
  throw new DecryptError();
}

/**
 * A fingerprint of something sensitive that may be stored. A plain hash of an application could be
 * guessed one Social Security number at a time; this one can't be without the encryption key.
 */
export function keyedHash(text: string): string {
  return createHmac("sha256", derived(encryptionKey(), "credit application fingerprint")).update(text).digest("hex");
}
