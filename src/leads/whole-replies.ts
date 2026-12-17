import type { ClaudeLike } from "./claude";
import { writeReply, type ReplyContext } from "./reply";

// For `pnpm check:replies --whole`: the whole of writeReply, with every limit a real lead has.

type Call = { step: "write" | "review"; ms: number };

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const middle = (sorted: number[]) => sorted[Math.floor((sorted.length - 1) / 2)];

/** "write: 23 calls, typically 3.2 s, at most 7.9 s" */
function timesOf(step: Call["step"], calls: Call[]): string {
  const times = calls.filter((call) => call.step === step).map(({ ms }) => ms).sort((a, b) => a - b);
  return times.length === 0 ? `${step}: no calls` : `${step}: ${times.length} calls, typically ${seconds(middle(times))}, at most ${seconds(times.at(-1)!)}`;
}

/**
 * Writes a reply to each question, one after another. `onReply` gets a line per reply, and the summary comes back.
 * The first call of each kind is listed apart: Claude may have to prepare the shape of the answer then.
 */
export async function writeWhole(questions: { name: string; ctx: ReplyContext }[], client: ClaudeLike, onReply: (line: string) => void): Promise<string[]> {
  const all: Call[] = [];
  const reasons = new Map<string, number>();
  for (const { name, ctx } of questions) {
    const calls: Call[] = [];
    const timed: ClaudeLike = {
      beta: {
        messages: {
          create: async (...args) => {
            const call: Call = { step: calls.length === 0 ? "write" : "review", ms: 0 };
            calls.push(call);
            const started = performance.now();
            try {
              return await client.beta.messages.create(...args);
            } finally {
              call.ms = performance.now() - started;
            }
          },
        },
      },
    };
    const started = performance.now();
    const { source, reason } = await writeReply(ctx, { client: timed });
    const took = performance.now() - started;
    // A call that was given up may not have ended yet.
    for (const call of calls) call.ms ||= took;
    all.push(...calls);
    if (reason) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    onReply(`${source === "AI" ? "Claude" : `template (${reason})`}, ${seconds(took)} (${calls.map(({ step, ms }) => `${step} ${seconds(ms)}`).join(", ") || "no call"}): ${name}`);
  }
  const templates = [...reasons.values()].reduce((sum, count) => sum + count, 0);
  const firsts = (["write", "review"] as const).flatMap((kind) => all.find(({ step }) => step === kind) ?? []);
  const later = all.filter((call) => !firsts.includes(call));
  return [
    `${templates} of ${questions.length} replies were the template (${Math.round((100 * templates) / questions.length)}%).`,
    ...[...reasons].sort(([, a], [, b]) => b - a).map(([reason, count]) => `  ${reason}: ${count}`),
    `First calls: ${firsts.map(({ step, ms }) => `${step} ${seconds(ms)}`).join(", ") || "none"}`,
    `After that: ${timesOf("write", later)}`,
    `After that: ${timesOf("review", later)}`,
  ];
}
