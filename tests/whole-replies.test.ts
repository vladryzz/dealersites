import { afterEach, expect, test, vi } from "vitest";
import type { ClaudeLike } from "@/leads/claude";
import { REVIEW_PROMPT } from "@/leads/review";
import { writeWhole } from "@/leads/whole-replies";
import checks from "./fixtures/reply-checks.json";
import { email, listed } from "./helpers/reply";

afterEach(() => void vi.restoreAllMocks());

test("says how long each call took, how many replies were templates, and why", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  let writes = 0;
  const client: ClaudeLike = {
    beta: {
      messages: {
        create: async (params) => {
          const good = email(checks.good[0].body);
          const answer = params.system === REVIEW_PROMPT ? { ok: true, reason: "ok" } : ++writes === 2 ? { ...good, text: good.text.replace("$18,995", "$17,995") } : good;
          return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer), citations: null }] };
        },
      },
    },
  };
  const lines: string[] = [];
  const summary = await writeWhole(["one", "two", "three"].map((name) => ({ name, ctx: listed() })), client, (line) => lines.push(line));
  expect(lines).toEqual([
    expect.stringMatching(/^Claude, \d+\.\d s \(write \d+\.\d s, review \d+\.\d s\): one$/),
    expect.stringMatching(/^template \(guard_number\), \d+\.\d s \(write \d+\.\d s\): two$/),
    expect.stringMatching(/^Claude, .*: three$/),
  ]);
  expect(summary).toEqual([
    "1 of 3 replies were the template (33%).",
    "  guard_number: 1",
    expect.stringMatching(/^First calls: write \d+\.\d s, review \d+\.\d s$/),
    expect.stringMatching(/^After that: write: 2 calls, typically/),
    expect.stringMatching(/^After that: review: 1 calls, typically/),
  ]);
});
