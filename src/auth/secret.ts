import { createHmac } from "node:crypto";

const MIN_LENGTH = 32;
const DEVELOPMENT_SECRET = "only for development, protects nothing";

/** For code that must go on without it. Only production insists on a real one. */
export const hasSecret = () => process.env.NODE_ENV !== "production" || (process.env.SESSION_SECRET ?? "").length >= MIN_LENGTH;

/** SESSION_SECRET with its use added, so that what was made for one use is worthless for another. */
export function secretFor(use: "session" | "login" | "browser" | "login-attempts" | "form-token" | "form-visitor"): string {
  if (!hasSecret()) throw new Error(`SESSION_SECRET must be at least ${MIN_LENGTH} characters long`);
  return createHmac("sha256", process.env.SESSION_SECRET || DEVELOPMENT_SECRET).update(use).digest("hex");
}
