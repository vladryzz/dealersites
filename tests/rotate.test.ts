import { beforeEach, expect, test, vi } from "vitest";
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

test("everything opens with the new key alone afterwards, and a second run finds nothing to do", async () => {
  const { owner, key, details } = await withScan();
  const user = await prisma.user.create({ data: { email: "sam@example.com", passwordHash: "x", role: "OWNER" } });
  await prisma.user.update({ where: { id: user.id }, data: { totpSecret: encryptPII("APPKEY", { kind: "totp", userId: user.id }), totpSetUpAt: new Date() } });
  expect(await keyState()).toBe("ok");
  useNewKey();
  expect(await keyState()).toBe("ok");
  expect(await rotateKey()).toEqual({ applications: 1, scans: 1, apps: 1, failed: 0 });
  expect(await rotateKey()).toEqual({ applications: 0, scans: 0, apps: 0, failed: 0 });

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
  const output = await consoleOf(async () => expect(await rotateKey()).toEqual({ applications: 1, scans: 0, apps: 0, failed: 1 }));
  expect(output).toContain("NoSuchKey");
  expect((await prisma.creditApp.findFirstOrThrow()).idScanKey).toBe(key);
  expect(keyIdOf((await prisma.keyCheck.findFirstOrThrow()).payload)).not.toBe(currentKeyId());
  objects.set(key, stored);
  expect(await rotateKey()).toEqual({ applications: 0, scans: 1, apps: 0, failed: 0 });
  expect((await readIdScan((await prisma.creditApp.findFirstOrThrow()).idScanKey!, owner)).data.equals(SCAN)).toBe(true);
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
