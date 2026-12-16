import type { Role } from "@/generated/prisma/client";

export const startPage = (role: Role) => (role === "OWNER" ? "/admin" : "/portal");

/** Only what our own pages look like: no host, no dots, no escapes. */
const OWN_PATH = /^\/(?:portal|admin)(?:\/[\w-]+)*(?:\?before=[\w-]+)?$/;

/** Where to go after the login: the page that was asked for if it is one of ours, or the start page. */
export function safeReturnPath(next: unknown, role: Role): string {
  const isOwn = typeof next === "string" && OWN_PATH.test(next);
  return isOwn && (role === "OWNER" || next.startsWith("/portal")) ? next : startPage(role);
}
