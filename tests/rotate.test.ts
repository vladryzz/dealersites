import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "@/db/client";
import { TEST_KEY } from "./helpers/credit";
import { resetDb } from "./helpers/db";
import { makeApplication } from "./helpers/leads";
import { consoleOf } from "./helpers/request";

const { objects } = vi.hoisted(() => ({ objects: new Map<string, string>() }));
vi.mock("@/storage/bucket", () => ({
  putObjectText: async (key: string, text: string) => void objects.set(key, text),
  getObjectText: async (key: string) => {
    if (!objects.has(key)) throw Object.assign(new Error("no such key"), { name: "NoSuchKey" });
    return objects.get(key)!;
  },
  deleteObject: async (key: string) => void objects.delete(key),
}));

const { currentKeyId, decryptPII, encryptPII, keyIdOf } = await import("@/credit/crypto");
const { keyState } = await import("@/credit/key-check");
const { rotateKey } = await import("@/credit/rotate");
const { acceptLostKey, whatIsLost } = await import("@/credit/lost-key");
const { oneRunAtATime } = await import("@/db/run-lock");
const { readIdScan, storeIdScan } = await import("@/credit/storage");

const NEW_KEY = Buffer.alloc(32, 7).toString("base64");
const SCAN = Buffer.from("an invented scan");

function useNewKey() {
  vi.stubEnv("PII_ENCRYPTION_KEY", NEW_KEY);
  vi.stubEnv("PII_ENCRYPTION_KEY_OLD", TEST_KEY);
}
async function withScan() {
  const { creditApp, details } = await makeApplication();
  const owner = { dealerSlug: "aamotorpdx", creditAppId: creditApp.id };
  const key = `id-scans/aamotorpdx/${creditApp.id}`;
  await storeIdScan(key, owner, SCAN, "image/png");
  await prisma.creditApp.update({ where: { id: creditApp.id }, data: { idScanKey: key } });
  await prisma.idScanUpload.deleteMany();
  return { owner, key, details };
}

beforeEach(async () => {
  await resetDb();
  objects.clear();
  vi.stubEnv("ID_SCAN_STORAGE", "");
  vi.stubEnv("PII_ENCRYPTION_KEY", TEST_KEY);
  vi.stubEnv("PII_ENCRYPTION_KEY_OLD", "");
});

afterEach(() => void vi.unstubAllEnvs());

test("everything opens with the new key alone afterwards, and a second run finds nothing to do", async () => {
  const { owner, key, details } = await withScan();
  const user = await prisma.user.create({ data: { email: "sam@example.com", passwordHash: "x", role: "OWNER" } });
  await prisma.user.update({ where: { id: user.id }, data: { totpSecret: encryptPII("APPKEY", { kind: "totp", userId: user.id }), totpSetUpAt: new Date() } });
  expect(await keyState()).toBe("ok");
  useNewKey();
  expect(await keyState()).toBe("ok");
  expect(await rotateKey()).toEqual({ applications: 1, scans: 1, apps: 1, failed: 0, unreadable: 0 });
  expect(await rotateKey()).toEqual({ applications: 0, scans: 0, apps: 0, failed: 0, unreadable: 0 });

  vi.stubEnv("PII_ENCRYPTION_KEY_OLD", "");
  const app = await prisma.creditApp.findFirstOrThrow();
  expect(decryptPII(app.encrypted, { kind: "credit-app", ...owner })).toEqual(details);
  expect([...objects.keys()]).toEqual([app.idScanKey]);
  expect(app.idScanKey).not.toBe(key);
  expect((await readIdScan(app.idScanKey!, owner)).data.equals(SCAN)).toBe(true);
  const { totpSecret } = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  expect(decryptPII(totpSecret!, { kind: "totp", userId: user.id })).toBe("APPKEY");
  expect(await keyState()).toBe("ok");
  expect(await prisma.idScanUpload.count()).toBe(0);
});

test("what fails stays as it was, and the old key is still the right one", async () => {
  const { owner, key } = await withScan();
  await keyState();
  const stored = objects.get(key)!;
  objects.delete(key);
  useNewKey();
  const output = await consoleOf(async () => expect(await rotateKey()).toEqual({ applications: 1, scans: 0, apps: 0, failed: 1, unreadable: 0 }));
  expect(output).toContain("NoSuchKey");
  expect((await prisma.creditApp.findFirstOrThrow()).idScanKey).toBe(key);
  expect(keyIdOf((await prisma.keyCheck.findFirstOrThrow()).payload)).not.toBe(currentKeyId());
  objects.set(key, stored);
  expect(await rotateKey()).toEqual({ applications: 0, scans: 1, apps: 0, failed: 0, unreadable: 0 });
  expect((await readIdScan((await prisma.creditApp.findFirstOrThrow()).idScanKey!, owner)).data.equals(SCAN)).toBe(true);
});

test("two runs at once, one slower at every turn, leave the scan where its application looks for it", async () => {
  const { owner } = await withScan();
  useNewKey();
  await Promise.all([rotateKey(), consoleOf(() => rotateKey())]);
  const { idScanKey } = await prisma.creditApp.findFirstOrThrow();
  expect([...objects.keys()]).toEqual([idScanKey]);
  expect((await readIdScan(idScanKey!, owner)).data.equals(SCAN)).toBe(true);
});

test("each run gives a scan a name of its own", async () => {
  const { key } = await withScan();
  const names = [];
  for (let i = 0; i < 2; i++) {
    const [[from, text]] = [...objects];
    vi.stubEnv("PII_ENCRYPTION_KEY", NEW_KEY);
    vi.stubEnv("PII_ENCRYPTION_KEY_OLD", TEST_KEY);
    await rotateKey();
    const [to] = [...objects.keys()];
    names.push(to);
    expect(to).toMatch(new RegExp(`^${key}\\.[0-9a-f]{16}\\.${currentKeyId()}$`));
    // As before the run.
    objects.clear();
    objects.set(from, text);
    await prisma.creditApp.updateMany({ data: { idScanKey: from } });
  }
  expect(names[0]).not.toBe(names[1]);
});

describe("one run at a time", () => {
  const client = (locked: boolean) => ({
    connect: vi.fn(async () => {}),
    query: vi.fn(async (text: string) => ({ rows: text.includes("pg_try_advisory_lock") ? [{ locked }] : [] })),
    end: vi.fn(async () => {}),
  });

  test("while another run has the lock nothing starts", async () => {
    const [taken, work] = [client(false), vi.fn()];
    await expect(oneRunAtATime("rotate-key", work, taken)).rejects.toThrow("already running");
    expect(work).not.toHaveBeenCalled();
    expect(taken.end).toHaveBeenCalled();
  });

  test("the lock is held until the work has ended, also if it fails", async () => {
    const free = client(true);
    const work = async () => {
      expect(free.end).not.toHaveBeenCalled();
      throw new Error("broken");
    };
    await expect(oneRunAtATime("rotate-key", work, free)).rejects.toThrow("broken");
    expect(free.end).toHaveBeenCalledTimes(1);
  });

  test("through a connection pool the lock would mean nothing, so that is refused", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://u:p@ep-x-pooler.us-west-2.aws.neon.tech/db");
    await expect(oneRunAtATime("rotate-key", vi.fn())).rejects.toThrow("direct address");
  });
});

describe("when every copy of the key is lost", () => {
  const withLogin = async (email: string) => {
    const { id } = await prisma.user.create({ data: { email, passwordHash: "x", role: "OWNER" } });
    const totpSecret = encryptPII("APPKEY", { kind: "totp", userId: id });
    await prisma.user.update({ where: { id }, data: { totpSecret, totpSetUpAt: new Date(), recoveryCodes: { create: { codeHash: "h" } } } });
    return id;
  };

  test("the new key is accepted: logins start over, what it can't open stays until its time is up", async () => {
    const { owner } = await withScan();
    const old = await withLogin("sam@example.com");
    await keyState();
    vi.stubEnv("PII_ENCRYPTION_KEY", NEW_KEY);
    expect(await keyState()).toBe("wrong");
    const { creditApp: later } = await makeApplication(); // came in under the new key
    const fresh = await withLogin("kim@example.com");

    expect(await whatIsLost()).toEqual({ applications: 1, scans: 1, logins: 1 });
    expect(await keyState()).toBe("wrong"); // asking changes nothing
    expect(await acceptLostKey()).toEqual({ applications: 1, scans: 1, logins: 1 });

    expect(await keyState()).toBe("ok");
    expect(await prisma.user.findUniqueOrThrow({ where: { id: old } })).toMatchObject({ totpSecret: null, totpSetUpAt: null, sessionVersion: 1 });
    expect(await prisma.recoveryCode.count({ where: { userId: old } })).toBe(0);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: fresh } })).totpSetUpAt).not.toBeNull();
    const { encrypted, idScanKey } = await prisma.creditApp.findUniqueOrThrow({ where: { id: owner.creditAppId } });
    expect(encrypted).not.toBe("");
    expect(objects.has(idScanKey!)).toBe(true);
    expect(keyIdOf((await prisma.creditApp.findUniqueOrThrow({ where: { id: later.id } })).encrypted)).toBe(currentKeyId());

    // A copy that turns up after all still helps, as long as the old data is there.
    vi.stubEnv("PII_ENCRYPTION_KEY_OLD", TEST_KEY);
    expect(await rotateKey()).toMatchObject({ applications: 1, scans: 1, failed: 0, unreadable: 0 });
  });

  test("a later change of the key isn't held up by what is lost", async () => {
    await withScan();
    await keyState();
    vi.stubEnv("PII_ENCRYPTION_KEY", NEW_KEY);
    await acceptLostKey();
    vi.stubEnv("PII_ENCRYPTION_KEY", Buffer.alloc(32, 9).toString("base64"));
    vi.stubEnv("PII_ENCRYPTION_KEY_OLD", NEW_KEY);
    expect(await rotateKey()).toEqual({ applications: 0, scans: 0, apps: 0, failed: 0, unreadable: 1 });
    vi.stubEnv("PII_ENCRYPTION_KEY_OLD", "");
    expect(await keyState()).toBe("ok");
  });

  test("is refused while the key that was used until now still works, and without a new one", async () => {
    const id = await withLogin("sam@example.com");
    await keyState();
    for (const use of [() => {}, useNewKey]) {
      use();
      for (const run of [whatIsLost, acceptLostKey]) await expect(run()).rejects.toThrow("still works");
    }
    vi.stubEnv("PII_ENCRYPTION_KEY", "");
    for (const run of [whatIsLost, acceptLostKey]) await expect(run()).rejects.toThrow("PII_ENCRYPTION_KEY is missing");
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).totpSetUpAt).not.toBeNull();
  });
});

test("a scan whose application is deleted meanwhile leaves nothing behind", async () => {
  const { owner, key } = await withScan();
  useNewKey();
  const transaction = prisma.$transaction.bind(prisma);
  vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (run: never) => {
    await prisma.creditApp.update({ where: { id: owner.creditAppId }, data: { encrypted: "", idScanKey: null } });
    objects.delete(key);
    return transaction(run);
  }) as never);
  await rotateKey();
  expect(objects.size).toBe(0);
  expect(await prisma.idScanUpload.count()).toBe(0);
});
