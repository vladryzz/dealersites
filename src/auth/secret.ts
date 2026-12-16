import { createHmac } from "node:crypto";

const MIN_LENGTH = 32;
const DEVELOPMENT_SECRET = "only for development, protects nothing";

/** SESSION_SECRET with its use added, so that what was made for one use is worthless for another. */
export function secretFor(use: "session" | "browser" | "login-attempts"): string {
  const secret = process.env.SESSION_SECRET ?? "";
  const isProduction = process.env.NODE_ENV === "production";
  if (isProduction && secret.length < MIN_LENGTH) {
    throw new Error(`SESSION_SECRET must be at least ${MIN_LENGTH} characters long`);
  }
  return createHmac("sha256", secret || DEVELOPMENT_SECRET).update(use).digest("hex");
}
