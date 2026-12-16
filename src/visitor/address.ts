import { isIP, isIPv6 } from "node:net";
import { headers } from "next/headers";

/**
 * The address the request came from, or null if that isn't known. Vercel writes its own header, also
 * with a proxy in front: https://vercel.com/docs/headers/request-headers. Elsewhere a visitor could
 * forge that one, so there it isn't read.
 */
export async function visitorAddress(): Promise<string | null> {
  const name = process.env.VERCEL ? "x-vercel-forwarded-for" : "x-forwarded-for";
  const address = (await headers()).get(name)?.split(",")[0].trim() ?? "";
  if (isIP(address)) return address;
  console.warn("Request without a visitor's address", { code: "no_address" });
  return null;
}

/** One visitor with IPv6 has at least a /64, its first four groups. A customer can have a /48, the first three. */
export function networks(address: string): { visitor: string; customer: string | null } {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped || !isIPv6(address)) return { visitor: mapped?.[1] ?? address, customer: null };
  const [start, end] = address.split("%")[0].split("::");
  const groups = start ? start.split(":") : [];
  const rest = end ? end.split(":") : [];
  if (end !== undefined) groups.push(...Array(8 - groups.length - rest.length).fill("0"), ...rest);
  const first = (count: number) => groups.slice(0, count).map((group) => parseInt(group, 16).toString(16)).join(":");
  return { visitor: first(4), customer: first(3) };
}
