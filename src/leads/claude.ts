import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

type MessageParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

/** The one SDK call this site makes, so a test can stand in for it. */
export type ClaudeLike = {
  beta: {
    messages: {
      create(
        params: MessageParams,
        options?: { signal?: AbortSignal },
      ): Promise<Pick<Anthropic.Beta.Messages.BetaMessage, "stop_reason" | "content">>;
    };
  };
};

/** Why there is no usable answer, as a short code that is safe to log. */
export class ClaudeFailure extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

export const CLAUDE_TIMEOUT_MS = 10_000;

/** Uses ANTHROPIC_API_KEY only. Without the check, the SDK would look for a sign-in on this machine. */
export function createClaude(): ClaudeLike {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new ClaudeFailure("missing_key");
  // Logging stays off even if ANTHROPIC_LOG is set: the SDK's debug log would hold shopper messages.
  return new Anthropic({ apiKey, timeout: CLAUDE_TIMEOUT_MS, maxRetries: 0, logLevel: "off" });
}

const Email = z.object({ subject: z.string(), text: z.string() });

const EMAIL_FORMAT = {
  type: "json_schema" as const,
  schema: {
    type: "object",
    properties: { subject: { type: "string" }, text: { type: "string" } },
    required: ["subject", "text"],
    additionalProperties: false,
  },
};

async function requestEmail(client: ClaudeLike, prompt: { system: string; user: string }, signal: AbortSignal) {
  const response = await client.beta.messages.create(
    {
      model: "claude-opus-5-5",
      // Thinking is always on for this model and counts toward the limit.
      max_tokens: 4096,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: EMAIL_FORMAT },
      system: prompt.system,
      messages: [{ role: "user", content: prompt.user }],
    },
    { signal },
  );
  if (response.stop_reason !== "end_turn") throw new ClaudeFailure(response.stop_reason ?? "no_stop_reason");

  const json = response.content.map((block) => (block.type === "text" ? block.text : "")).join("");
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new ClaudeFailure("invalid_json");
  }
  const email = Email.safeParse(value);
  if (!email.success) throw new ClaudeFailure("wrong_shape");
  return email.data;
}

/** Asks Claude for an email. Fails with a ClaudeFailure, at the latest after `timeoutMs`. */
export async function askForEmail(client: ClaudeLike, prompt: { system: string; user: string }, timeoutMs: number) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Raced as well as aborted, because a hung client may ignore the signal.
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new ClaudeFailure("timeout"));
      controller.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([requestEmail(client, prompt, controller.signal), timeout]);
  } catch (error) {
    if (error instanceof ClaudeFailure) throw error;
    if (error instanceof Anthropic.APIConnectionTimeoutError) throw new ClaudeFailure("timeout");
    if (error instanceof Anthropic.APIError && error.status) throw new ClaudeFailure(`api_${error.status}`);
    throw new ClaudeFailure("api_error");
  } finally {
    clearTimeout(timer);
  }
}
