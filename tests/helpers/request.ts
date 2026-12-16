import { vi } from "vitest";

type SetCookie = { value: string; options: Record<string, unknown> };

/** Stands in for `next/headers`: the request a page, action or route sees, and the cookies it sets. */
export const fakeRequest = {
  headers: new Headers(),
  cookies: new Map<string, SetCookie>(),
  /** A request to the platform host, as the middleware passes it on. Cookies stay, as in a browser. */
  open(path: string, extra: Record<string, string> = {}) {
    this.headers = new Headers({ "x-platform-path": path, "x-forwarded-for": "203.0.113.10", ...extra });
  },
  reset() {
    this.cookies.clear();
    this.open("/portal");
  },
};

export const nextHeaders = () => ({
  headers: async () => fakeRequest.headers,
  cookies: async () => ({
    get: (name: string) => (fakeRequest.cookies.has(name) ? { name, value: fakeRequest.cookies.get(name)!.value } : undefined),
    set: (name: string, value: string, options: Record<string, unknown> = {}) => {
      if (options.maxAge === 0) fakeRequest.cookies.delete(name);
      else fakeRequest.cookies.set(name, { value, options });
    },
  }),
});

/** Where `run` sent the visitor: a path for a redirect, 404 for notFound(), or null if it just returned. */
export async function outcome(run: () => Promise<unknown>): Promise<string | 404 | null> {
  try {
    await run();
    return null;
  } catch (error) {
    const digest = String((error as { digest?: unknown }).digest ?? "");
    if (digest.startsWith("NEXT_REDIRECT;")) return digest.split(";")[2];
    if (digest === "NEXT_HTTP_ERROR_FALLBACK;404") return 404;
    throw error;
  }
}

/** Everything written to the console while `run` runs, errors inside objects included. */
export async function consoleOf(run: () => Promise<unknown>): Promise<string> {
  const { inspect } = await import("node:util");
  const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
  try {
    await run();
    return spies.flatMap((spy) => spy.mock.calls.flat().map((part) => inspect(part, { depth: null, maxStringLength: null }))).join("\n");
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}
