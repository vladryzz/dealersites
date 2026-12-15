import { beforeEach, describe, expect, test } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/db/client";
import { assertTestDatabaseUrl, resetDb } from "./helpers/db";

const vehicle = {
  dealerSlug: "aamotorpdx",
  vin: "TESTVIN0000000001",
  stockNumber: "S1",
  year: 2020,
  make: "Honda",
  model: "Civic",
  price: 15000,
  mileage: 40000,
  bodyType: "CAR" as const,
};

beforeEach(resetDb);

describe("schema", () => {
  test("unique (dealerSlug, vin) rejects duplicate vehicle", async () => {
    await prisma.vehicle.create({ data: vehicle });
    const err = await prisma.vehicle.create({ data: vehicle }).catch((e) => e);
    expect(err).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect(err.code).toBe("P2002");
  });

  test("same VIN is allowed for a different dealer", async () => {
    await prisma.vehicle.create({ data: vehicle });
    await expect(
      prisma.vehicle.create({ data: { ...vehicle, dealerSlug: "other" } }),
    ).resolves.toBeTruthy();
  });

  test("new lead defaults: steps PENDING, attempts 0", async () => {
    const lead = await prisma.lead.create({
      data: {
        dealerSlug: "aamotorpdx",
        type: "CONTACT",
        idempotencyKey: "k1",
        firstName: "Test",
        lastName: "Person",
        email: "test@example.com",
      },
    });
    expect(lead).toMatchObject({
      replyStatus: "PENDING",
      adfStatus: "PENDING",
      dealerAlertStatus: "PENDING",
      attempts: 0,
      smsConsent: false,
      replySource: null,
    });
  });

  test("duplicate idempotencyKey is rejected", async () => {
    const data = {
      dealerSlug: "aamotorpdx",
      type: "CONTACT" as const,
      idempotencyKey: "dup",
      firstName: "Test",
      lastName: "Person",
      email: "test@example.com",
    };
    await prisma.lead.create({ data });
    await expect(prisma.lead.create({ data })).rejects.toMatchObject({ code: "P2002" });
  });

  test("a lead with a credit app cannot be deleted", async () => {
    const lead = await prisma.lead.create({
      data: {
        dealerSlug: "aamotorpdx",
        type: "FINANCE",
        idempotencyKey: "k2",
        firstName: "Test",
        lastName: "Person",
        email: "test@example.com",
      },
    });
    await prisma.creditApp.create({
      data: { leadId: lead.id, encrypted: "x", purgeAfter: new Date() },
    });
    await expect(prisma.lead.delete({ where: { id: lead.id } })).rejects.toMatchObject({
      code: "P2003",
    });
  });

  test("deleting a vehicle keeps its leads", async () => {
    const v = await prisma.vehicle.create({ data: vehicle });
    const lead = await prisma.lead.create({
      data: {
        dealerSlug: "aamotorpdx",
        type: "VEHICLE",
        idempotencyKey: "k3",
        vehicleId: v.id,
        firstName: "Test",
        lastName: "Person",
        email: "test@example.com",
      },
    });
    await prisma.vehicle.delete({ where: { id: v.id } });
    expect((await prisma.lead.findUnique({ where: { id: lead.id } }))?.vehicleId).toBeNull();
  });

  test("access-log rows block deleting the user or credit app", async () => {
    const user = await prisma.user.create({
      data: { email: "u@example.com", passwordHash: "x", role: "DEALER", dealerSlug: "aamotorpdx" },
    });
    const lead = await prisma.lead.create({
      data: {
        dealerSlug: "aamotorpdx",
        type: "FINANCE",
        idempotencyKey: "k4",
        firstName: "Test",
        lastName: "Person",
        email: "test@example.com",
      },
    });
    const app = await prisma.creditApp.create({
      data: { leadId: lead.id, encrypted: "x", purgeAfter: new Date() },
    });
    await prisma.creditAppAccess.create({ data: { creditAppId: app.id, userId: user.id } });
    await expect(prisma.user.delete({ where: { id: user.id } })).rejects.toMatchObject({ code: "P2003" });
    await expect(prisma.creditApp.delete({ where: { id: app.id } })).rejects.toMatchObject({ code: "P2003" });
  });
});

describe("resetDb safety", () => {
  test("accepts a local test database", () => {
    expect(() => assertTestDatabaseUrl("postgres://u:p@localhost:5432/dealersites_test")).not.toThrow();
    expect(() =>
      assertTestDatabaseUrl("postgres://u:p@127.0.0.1:51217/template1?application_name=dealersites_test"),
    ).not.toThrow();
  });

  test("refuses the development database", () => {
    expect(() =>
      assertTestDatabaseUrl("postgres://u:p@localhost:51214/template1?sslmode=disable"),
    ).toThrow(/refus/i);
    expect(() => assertTestDatabaseUrl("postgres://u:p@localhost:5432/dealersites")).toThrow(/refus/i);
  });

  test("refuses a remote host even if named test", () => {
    expect(() => assertTestDatabaseUrl("postgres://u:p@db.example.com:5432/app_test")).toThrow(/refus/i);
  });

  test("refuses a lookalike name", () => {
    expect(() => assertTestDatabaseUrl("postgres://u:p@localhost:5432/contest")).toThrow(/refus/i);
  });

  test("refuses a missing or malformed URL", () => {
    expect(() => assertTestDatabaseUrl(undefined)).toThrow(/refus/i);
    expect(() => assertTestDatabaseUrl("not a url")).toThrow(/refus/i);
  });

  test("resetDb refuses to run when DATABASE_URL is not the test database", async () => {
    const original = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "postgres://postgres:postgres@localhost:51214/template1";
    try {
      await expect(resetDb()).rejects.toThrow(/refus/i);
    } finally {
      process.env.DATABASE_URL = original;
    }
  });
});
