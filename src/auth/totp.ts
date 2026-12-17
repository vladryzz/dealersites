import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Codes from an authenticator app: RFC 6238 with what every app takes for granted, SHA-1, six digits and 30 seconds.

const STEP_SECONDS = 30;
const DIGITS = 6;
/** One step before and after, for clocks that are a little off and people who type slowly. */
const STEPS_AROUND = 1;
/** As long as a SHA-1 hash, which RFC 4226 recommends. */
const SECRET_BYTES = 20;

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32(bytes: Uint8Array): string {
  const bits = [...bytes].map((byte) => byte.toString(2).padStart(8, "0")).join("");
  return (bits.match(/.{1,5}/g) ?? []).map((five) => BASE32[parseInt(five.padEnd(5, "0"), 2)]).join("");
}

export function fromBase32(text: string): Buffer {
  const bits = [...text].map((char) => BASE32.indexOf(char).toString(2).padStart(5, "0")).join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
}

/** A new key for an app, in the form that people can also type. */
export const newSecret = () => base32(randomBytes(SECRET_BYTES));

export const stepAt = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS);

/** The code for one step of 30 seconds (RFC 4226, section 5.3). */
export function codeAt(secret: Buffer, step: number, digits = DIGITS): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac("sha1", secret).update(counter).digest();
  const offset = hash[hash.length - 1] & 0x0f;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
}

/** The step that a typed code is right for, or null. "123 456" counts as well: apps show codes in two groups. */
export function matchingStep(secret: string, typed: string, now = Date.now()): number | null {
  const code = typed.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return null;
  const key = fromBase32(secret);
  let found: number | null = null;
  for (let step = stepAt(now) - STEPS_AROUND; step <= stepAt(now) + STEPS_AROUND; step++) {
    if (timingSafeEqual(Buffer.from(codeAt(key, step)), Buffer.from(code))) found = step;
  }
  return found;
}

/** What the QR code says. Apps show the issuer and the account. */
export const setupUri = (secret: string, email: string) =>
  `otpauth://totp/${encodeURIComponent(`Dealer portal:${email}`)}?secret=${secret}&issuer=${encodeURIComponent("Dealer portal")}`;

const RECOVERY_CODES = 10;

/** Ten codes like "k7fq-x2mn-4hpa-tz6b": 80 random bits, so a plain hash of one can't be guessed. */
export const newRecoveryCodes = () =>
  Array.from({ length: RECOVERY_CODES }, () => base32(randomBytes(10)).toLowerCase().match(/.{4}/g)!.join("-"));

/** Whatever the case, the dashes and the spaces. */
export const recoveryCodeHash = (userId: string, typed: string) =>
  createHash("sha256").update(`${userId}:${typed.toLowerCase().replace(/[^a-z\d]/g, "")}`).digest("hex");
