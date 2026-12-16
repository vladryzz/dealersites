import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { inTurn, TOO_BUSY, TOO_LATE } from "@/leads/turns";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const terms = (patienceMs = 1000, isFirst = false, places = 1) => ({ places, patienceMs, isFirst, workMs: 5000 });
const taking = (ms: number, log: string[], name: string) => async () => {
  log.push(`${name} starts`);
  await new Promise((resolve) => setTimeout(resolve, ms));
  log.push(`${name} ends`);
  return name;
};

test("one after the other under one name, independent under another", async () => {
  const log: string[] = [];
  const all = Promise.all([
    inTurn("a", terms(), taking(10, log, "first")),
    inTurn("a", terms(), taking(10, log, "second")),
    inTurn("b", terms(), taking(5, log, "other")),
  ]);
  await vi.runAllTimersAsync();
  expect(await all).toEqual(["first", "second", "other"]);
  expect(log).toEqual(["first starts", "other starts", "other ends", "first ends", "second starts", "second ends"]);
});

test("gives up after its patience, without running, and the line goes on", async () => {
  const log: string[] = [];
  const first = inTurn("a", terms(), taking(3000, log, "first"));
  const second = inTurn("a", terms(), taking(1, log, "second"));
  const third = inTurn("a", terms(5000), taking(1, log, "third"));
  await vi.advanceTimersByTimeAsync(1000);
  expect(await second).toBe(TOO_BUSY);
  await vi.runAllTimersAsync();
  expect(await Promise.all([first, third])).toEqual(["first", "third"]);
  expect(log).not.toContain("second starts");
});

test("work that never ends gives its place back after its time", async () => {
  const stuck = inTurn("a", terms(), () => new Promise<never>(() => {}));
  const next = inTurn("a", terms(6000), async () => "next");
  await vi.advanceTimersByTimeAsync(4999);
  expect(await Promise.race([stuck, "still waiting"])).toBe("still waiting");
  await vi.advanceTimersByTimeAsync(1);
  expect(await stuck).toBe(TOO_LATE);
  expect(await next).toBe("next");
});

test("work that fails after its time disturbs nobody", async () => {
  const late = inTurn("a", terms(), () => new Promise<never>((_, reject) => setTimeout(() => reject(new Error("x")), 6000)));
  await vi.advanceTimersByTimeAsync(5000);
  expect(await late).toBe(TOO_LATE);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await inTurn("a", terms(), async () => "next")).toBe("next");
});

test("an error frees the turn", async () => {
  const failing = inTurn("a", terms(), async () => {
    throw new Error("x");
  });
  await expect(failing).rejects.toThrow("x");
  expect(await inTurn("a", terms(), async () => "next")).toBe("next");
});

test("the first go before the others, and as many run together as there are places", async () => {
  const log: string[] = [];
  const all = [
    inTurn("a", terms(1000, false, 2), taking(10, log, "one")),
    inTurn("a", terms(1000, false, 2), taking(10, log, "two")),
    inTurn("a", terms(1000, false, 2), taking(10, log, "spam")),
    inTurn("a", terms(1000, true, 2), taking(10, log, "real")),
  ];
  await vi.runAllTimersAsync();
  await Promise.all(all);
  expect(log.filter((line) => line.endsWith("starts"))).toEqual(["one starts", "two starts", "real starts", "spam starts"]);
  expect(log.slice(0, 2)).toEqual(["one starts", "two starts"]);
});
