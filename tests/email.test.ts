import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { EMAIL_TIMEOUT_MS, EmailFailure, fromAddress, sendEmail, setEmailTransport, type EmailMessage } from "@/leads/email";
import { getDealer } from "@/dealers";
import { PLACEHOLDER } from "@/dealers/schema";
import { hang } from "./helpers/email";

const message = (extra: Partial<EmailMessage> = {}): EmailMessage => ({
  from: "A&A MOTOR PDX <sales@mail.example.com>",
  to: ["testy@example.com"],
  replyTo: "dealer@example.com",
  subject: "About your message",
  text: "Hi there,\n\nThanks.",
  idempotencyKey: "lead/lead-1/reply",
  ...extra,
});
const failure = (m: EmailMessage) =>
  sendEmail(m).then(
    () => null,
    (error) => ({ reason: error.reason, retryNow: error.retryNow, mayHaveGone: error.mayHaveGone }),
  );
const refused = (reason: string) => ({ reason, retryNow: false, mayHaveGone: false });

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock.mockReset());
  vi.stubEnv("EMAIL_TRANSPORT", "");
  vi.stubEnv("RESEND_API_KEY", "test-key");
});
afterEach(() => {
  setEmailTransport(null);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("sending through Resend", () => {
  const respond = (status: number, body: unknown) => fetchMock.mockImplementation(async () => Response.json(body, { status }));

  test("posts the email with its idempotency key and returns the id", async () => {
    respond(200, { id: "email-1" });
    expect(await sendEmail(message())).toEqual({ id: "email-1" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init?.method).toBe("POST");
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe("Bearer test-key");
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("idempotency-key")).toBe("lead/lead-1/reply");
    expect(headers.get("user-agent")).toBeTruthy();
    expect(JSON.parse(String(init?.body))).toEqual({
      from: "A&A MOTOR PDX <sales@mail.example.com>",
      to: ["testy@example.com"],
      reply_to: "dealer@example.com",
      subject: "About your message",
      text: "Hi there,\n\nThanks.",
      // Comes back with whatever is reported about this email.
      tags: [{ name: "email", value: "lead-lead-1-reply" }],
    });
  });

  test.each([
    [422, "validation_error", { reason: "resend_422", retryNow: false, mayHaveGone: false }],
    [403, "validation_error", { reason: "resend_403", retryNow: false, mayHaveGone: false }],
    [429, "rate_limit_exceeded", { reason: "resend_429", retryNow: true, mayHaveGone: false }],
    [500, "application_error", { reason: "resend_500", retryNow: true, mayHaveGone: true }],
    [503, "service_unavailable", { reason: "resend_503", retryNow: true, mayHaveGone: true }],
    [409, "concurrent_idempotent_requests", { reason: "resend_409", retryNow: false, mayHaveGone: true }],
  ])("HTTP %i is a short code without the response's text", async (status, name, expected) => {
    respond(status, { name, message: "testy@example.com is bad" });
    expect(await failure(message())).toEqual(expected);
  });

  test("a network error is temporary", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed: secret"));
    expect(await failure(message())).toEqual({ reason: "network", retryNow: true, mayHaveGone: true });
  });

  test("a success without an id is not taken as sent", async () => {
    respond(200, {});
    expect(await failure(message())).toEqual({ reason: "bad_response", retryNow: false, mayHaveGone: true });
  });

  test("gives up on a hung provider after 8 seconds and cancels the request", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(hang);
    const result = failure(message());
    await vi.advanceTimersByTimeAsync(EMAIL_TIMEOUT_MS);
    expect(EMAIL_TIMEOUT_MS).toBe(8_000);
    expect(await result).toEqual({ reason: "timeout", retryNow: false, mayHaveGone: true });
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("checks before anything is sent", () => {
  test.each<[string, Partial<EmailMessage>]>([
    ["placeholder_address", { to: [PLACEHOLDER] }],
    ["placeholder_address", { to: ["dealer@example.com", PLACEHOLDER] }],
    ["invalid_address", { to: ["not-an-address"] }],
    ["invalid_address", { to: ["a@example.com, b@example.com"] }],
    ["no_recipient", { to: [] }],
    ["placeholder_address", { replyTo: PLACEHOLDER }],
    ["invalid_address", { from: "A&A MOTOR PDX" }],
    ["invalid_address", { from: "A&A MOTOR PDX <sales@>" }],
    ["line_break", { subject: "Hi\r\nBcc: x@example.com" }],
    ["line_break", { subject: "Hi\u2028there" }],
    ["line_break", { to: ["testy@example.com\nBcc: x@example.com"] }],
    ["line_break", { replyTo: "dealer@example.com\r\n" }],
    ["line_break", { from: "A&A\n <sales@mail.example.com>" }],
  ])("%s", async (reason, extra) => {
    expect(await failure(message(extra))).toEqual(refused(reason));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("without any transport it fails with a clear code", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    expect(await failure(message())).toEqual(refused("no_transport"));
  });

  test("an unknown EMAIL_TRANSPORT is refused instead of falling back to live email", async () => {
    vi.stubEnv("EMAIL_TRANSPORT", "flie");
    expect(await failure(message())).toEqual(refused("unknown_transport"));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("an unexpected transport error is a code too", async () => {
    setEmailTransport(async () => {
      throw new Error("testy@example.com secret");
    });
    expect(await failure(message())).toEqual({ reason: "transport_error", retryNow: false, mayHaveGone: true });
  });
});

describe("fromAddress", () => {
  const dealer = getDealer("aamotorpdx");
  test("uses the dealer's own domain, or the platform's", () => {
    vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com");
    expect(fromAddress(dealer)).toBe("A&A MOTOR PDX <sales@platform.example.com>");
    expect(fromAddress({ ...dealer, sendingDomain: "own.example.com" })).toBe("A&A MOTOR PDX <sales@own.example.com>");
  });
  test("quotes a name with punctuation", () => {
    vi.stubEnv("PLATFORM_SENDING_DOMAIN", "platform.example.com");
    expect(fromAddress({ ...dealer, name: 'Smith "Best" Motors, Inc.' })).toBe(
      '"Smith \\"Best\\" Motors, Inc." <sales@platform.example.com>',
    );
  });
  test("fails with a clear code when no domain is set", () => {
    vi.stubEnv("PLATFORM_SENDING_DOMAIN", "");
    expect(() => fromAddress(dealer)).toThrow(new EmailFailure("missing_sending_domain"));
  });
});

describe("the local file mailbox", () => {
  let folder: string;
  beforeEach(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), "dealersites-mail-"));
    vi.spyOn(process, "cwd").mockReturnValue(folder);
    vi.stubEnv("EMAIL_TRANSPORT", "file");
    vi.stubEnv("E2E_BUILD", "");
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(folder, { recursive: true });
  });

  test("writes each email to .emails, once per key, and never calls the provider", async () => {
    await sendEmail(message());
    await sendEmail(message({ text: "Other" }));
    await sendEmail(message({ idempotencyKey: "lead/lead-1/adf" }));
    const files = await readdir(path.join(folder, ".emails"));
    expect(files.sort()).toEqual(["lead-lead-1-adf.txt", "lead-lead-1-reply.txt"]);
    expect(await readFile(path.join(folder, ".emails/lead-lead-1-reply.txt"), "utf8")).toBe(
      "From: A&A MOTOR PDX <sales@mail.example.com>\nTo: testy@example.com\nReply-To: dealer@example.com\n" +
        "Subject: About your message\n\nHi there,\n\nThanks.\n",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each([
    { NODE_ENV: "production" },
    { NODE_ENV: "production", E2E_BUILD: "1", VERCEL: "1" },
    { NODE_ENV: "development", VERCEL: "1" },
  ])("refuses to run in production: %o", async (env) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    expect(await failure(message())).toEqual(refused("file_transport_in_production"));
    expect(await readdir(folder)).toEqual([]);
  });

  test("PLACEHOLDER_EMAIL stands in for a placeholder address only here", async () => {
    vi.stubEnv("PLACEHOLDER_EMAIL", "dealer@example.com");
    await sendEmail(message({ to: [PLACEHOLDER], replyTo: PLACEHOLDER }));
    const written = await readFile(path.join(folder, ".emails/lead-lead-1-reply.txt"), "utf8");
    expect(written).toContain("\nTo: dealer@example.com\nReply-To: dealer@example.com\n");

    vi.stubEnv("EMAIL_TRANSPORT", "");
    expect(await failure(message({ to: [PLACEHOLDER] }))).toEqual(refused("placeholder_address"));
  });
});
