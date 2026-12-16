/**
 * What may be logged about an error: its short code or type, never its message. Messages of the
 * database and storage libraries can quote the values they were given.
 */
export function errorCode(error: unknown): string {
  const { code, name } = (error ?? {}) as { code?: unknown; name?: unknown };
  const short = [code, name].find((value) => typeof value === "string" && /^\w{1,40}$/.test(value));
  return (short as string) ?? "unknown";
}
