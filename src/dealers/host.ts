/** A Host header as a plain lowercase name, without its port or a dot at the end. */
export const hostName = (host: string) => host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
