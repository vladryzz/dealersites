import { beforeEach, expect, test, vi } from "vitest";
import { botSuspicion } from "@/leads/bot-check";
import { fakeRequest, outcome } from "./helpers/request";

vi.mock("next/headers", async () => (await import("./helpers/request")).nextHeaders());
const { GET } = await import("@/app/api/form-token/route");

beforeEach(() => fakeRequest.reset());

test("gives a token for the dealer whose site asks, which nothing may keep", async () => {
  fakeRequest.open("/", { "x-dealer-slug": "aamotorpdx" });
  const response = await GET();
  expect(response.headers.get("cache-control")).toBe("no-store");
  const token = await response.text();
  expect(botSuspicion({ website: "", token }, "aamotorpdx", Date.now() + 3_000)).toBeNull();
  expect(botSuspicion({ website: "", token }, "other", Date.now() + 3_000)).toBe("NO_TOKEN");
});

test("there is none where no dealer's site is", async () => {
  expect(await outcome(GET)).toBe(404);
});
