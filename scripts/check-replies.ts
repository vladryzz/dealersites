// Sends the invented replies in tests/fixtures/reply-checks.json to the real reviewer and lists the
// ones it judges wrongly. Costs one Claude call per reply, so it only says how many without --yes.
// With --whole it writes a few replies from start to end instead, as a lead would, and says how long each call took,
// how many ended as the dealer's template, and why.
import path from "node:path";
import checks from "../tests/fixtures/reply-checks.json";

const AT_ONCE = 5;
/** How often --whole writes a reply to each of the good checks' questions. */
const WHOLE_ROUNDS = 1;

type Check = { about: string; message?: string; paragraphs: string; label: string; shouldPass: boolean };

async function main() {
  // Before the key is read: .env has one on some machines, and these calls cost money.
  if (!process.argv.includes("--yes")) {
    const whole = process.argv.includes("--whole");
    const calls = whole ? `up to ${2 * WHOLE_ROUNDS * checks.good.length}` : checks.good.length + checks.bad.length;
    console.log(`This would make ${calls} paid Claude calls. None were made. To make them, run: pnpm check:replies${whole ? " --whole" : ""} --yes`);
    return;
  }
  try {
    process.loadEnvFile(path.join(import.meta.dirname, "../.env"));
  } catch {} // no .env: the key may come from the shell
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error("ANTHROPIC_API_KEY is not set. Add it to .env or the shell, then run pnpm check:replies --yes again.");
  }

  if (process.argv.includes("--whole")) return wholeReplies();

  const { ClaudeFailure, createClaude } = await import("@/leads/claude");
  const { replyFacts } = await import("@/leads/reply");
  const { reviewDraft } = await import("@/leads/review");
  const { CONTEXTS, email } = await import("../tests/helpers/reply");

  // Each bad line is added to a good reply about the same thing, so only that line can be at fault.
  const goodAbout = (about: string) => checks.good.find((good) => good.about === about)!;
  const queue: Check[] = [
    ...checks.good.map(({ name, about, message, body }) => ({ about, message, paragraphs: body, label: name, shouldPass: true })),
    ...checks.bad.map(({ about, line }) => {
      const { message, body } = goodAbout(about);
      return { about, message, paragraphs: `${body}\n\n${line}`, label: line, shouldPass: false };
    }),
  ];
  const total = queue.length;
  const client = createClaude();
  const wrong: string[] = [];
  let failed = 0;

  async function worker() {
    for (let check = queue.shift(); check; check = queue.shift()) {
      const ctx = CONTEXTS[check.about]();
      const facts = replyFacts({ ...ctx, lead: { ...ctx.lead, message: check.message ?? ctx.lead.message } });
      try {
        const reason = await reviewDraft(client, facts, email(check.paragraphs));
        if ((reason === "ok") !== check.shouldPass) {
          wrong.push(`${check.shouldPass ? `Good reply rejected (${reason})` : "Bad line approved"}, ${check.about}: ${check.label}`);
        }
      } catch (error) {
        failed++;
        wrong.push(`No answer (${error instanceof ClaudeFailure ? error.reason : "unexpected"}), ${check.about}: ${check.label}`);
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker));

  for (const line of wrong.sort()) console.log(line);
  console.log(`${total} checked: ${total - wrong.length} as expected, ${wrong.length - failed} judged wrongly, ${failed} without an answer.`);
  if (wrong.length > 0) process.exitCode = 1;
}

/** One after another, so that no call waits for another one and the first can be told apart. */
async function wholeReplies() {
  const { createClaude } = await import("@/leads/claude");
  const { writeWhole } = await import("@/leads/whole-replies");
  const { CONTEXTS } = await import("../tests/helpers/reply");
  const questions = Array.from({ length: WHOLE_ROUNDS }, () => checks.good)
    .flat()
    .map(({ name, about, message }) => {
      const ctx = CONTEXTS[about as keyof typeof CONTEXTS]();
      return { name, ctx: { ...ctx, lead: { ...ctx.lead, message: message ?? ctx.lead.message } } };
    });
  for (const line of await writeWhole(questions, createClaude(), console.log)) console.log(line);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
