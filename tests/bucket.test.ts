import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const send = vi.fn();
const ctor = vi.fn();
vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: class {
    constructor(config: unknown) {
      ctor(config);
    }
    send = send;
  },
  GetObjectCommand: class {
    constructor(public input: unknown) {}
  },
  PutObjectCommand: class {
    constructor(public input: unknown) {}
  },
  DeleteObjectCommand: class {
    constructor(public input: unknown) {}
  },
}));

beforeEach(() => {
  vi.resetModules();
  send.mockReset();
  ctor.mockReset();
  vi.stubEnv("S3_ENDPOINT", "https://s3.example.com");
  vi.stubEnv("S3_BUCKET", "scans");
  vi.stubEnv("S3_FEED_BUCKET", "feeds");
  vi.stubEnv("S3_ACCESS_KEY", "AKIA-SECRET-ACCESS");
  vi.stubEnv("S3_SECRET_KEY", "very-secret-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("getObjectText", () => {
  test("reads an object as text from the bucket for ID scans", async () => {
    send.mockResolvedValue({ Body: { transformToString: async () => "a,b\n1,2\n" } });
    const { getObjectText } = await import("@/storage/bucket");
    expect(await getObjectText("id-scans/a/b")).toBe("a,b\n1,2\n");
    expect(send.mock.calls[0][0].input).toEqual({ Bucket: "scans", Key: "id-scans/a/b" });
    expect(ctor.mock.calls[0][0]).toMatchObject({ endpoint: "https://s3.example.com", forcePathStyle: true });
  });

  test("an object with no body is an error", async () => {
    send.mockResolvedValue({});
    const { getObjectText } = await import("@/storage/bucket");
    await expect(getObjectText("x")).rejects.toThrow(/empty/i);
  });

  test("missing configuration names the variable but never a credential value", async () => {
    vi.stubEnv("S3_SECRET_KEY", "");
    const { getObjectText } = await import("@/storage/bucket");
    const err = (await getObjectText("x").catch((e: unknown) => e)) as Error;
    expect(err.message).toContain("S3_SECRET_KEY");
    expect(err.message).not.toContain("AKIA-SECRET-ACCESS");
  });
});

describe("getFeedFile", () => {
  const changedAt = new Date("2026-12-16T10:00:00Z");

  test("reads a dealer's file from its own bucket, with the time it was last written", async () => {
    send.mockResolvedValue({ Body: { transformToString: async () => "a,b\n" }, LastModified: changedAt });
    const { getFeedFile } = await import("@/storage/bucket");
    expect(await getFeedFile("dealer/feed.csv")).toEqual({ text: "a,b\n", changedAt });
    expect(send.mock.calls[0][0].input).toEqual({ Bucket: "feeds", Key: "dealer/feed.csv" });
  });
  test("a storage that doesn't say when is no error", async () => {
    send.mockResolvedValue({ Body: { transformToString: async () => "a,b\n" } });
    const { getFeedFile } = await import("@/storage/bucket");
    expect((await getFeedFile("x")).changedAt).toBeNull();
  });
  test("without a bucket of its own it fails, and never looks among the ID scans", async () => {
    vi.stubEnv("S3_FEED_BUCKET", "");
    const { getFeedFile } = await import("@/storage/bucket");
    await expect(getFeedFile("x")).rejects.toThrow(/S3_FEED_BUCKET is not set/);
    expect(send).not.toHaveBeenCalled();
  });
});

test("putObjectText and deleteObject use the same bucket, each with a time limit", async () => {
  send.mockResolvedValue({});
  const { putObjectText, deleteObject } = await import("@/storage/bucket");
  await putObjectText("a/b", "text");
  await deleteObject("a/b");
  expect(send.mock.calls.map(([command]) => command.input)).toEqual([
    { Bucket: "scans", Key: "a/b", Body: "text", ContentType: "text/plain" },
    { Bucket: "scans", Key: "a/b" },
  ]);
  for (const [, options] of send.mock.calls) expect(options.abortSignal).toBeInstanceOf(AbortSignal);
});
