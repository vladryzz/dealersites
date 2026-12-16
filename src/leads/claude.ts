import Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";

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

/** Uses ANTHROPIC_API_KEY only. Without the check, the SDK would look for a sign-in on this machine. */
export function createClaude(): ClaudeLike {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new ClaudeFailure("missing_key");
  // Logging stays off even if ANTHROPIC_LOG is set: the SDK's debug log would hold shopper messages.
  return new Anthropic({ apiKey, timeout: 10_000, maxRetries: 0, logLevel: "off" });
}

export type Question<T> = {
  system: string;
  /** Sent as JSON, so nothing in it can pass for an instruction of ours. */
  data: unknown;
  /** The answer's shape, as the JSON schema sent to Claude and as the check on what comes back. */
  jsonSchema: Record<string, unknown>;
  answer: z.ZodType<T>;
};

async function request<T>(client: ClaudeLike, question: Question<T>, signal: AbortSignal): Promise<T> {
  const response = await client.beta.messages.create(
    {
      model: "claude-opus-5-5",
      // Thinking is always on for this model and counts toward the limit.
      max_tokens: 4096,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: question.jsonSchema } },
      system: question.system,
      messages: [{ role: "user", content: JSON.stringify(question.data) }],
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
  const answer = question.answer.safeParse(value);
  if (!answer.success) throw new ClaudeFailure("wrong_shape");
  return answer.data;
}

/** Asks Claude one question. Fails with a ClaudeFailure, at the latest after `timeoutMs`. */
export async function askClaude<T>(client: ClaudeLike, question: Question<T>, timeoutMs: number): Promise<T> {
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
    return await Promise.race([request(client, question, controller.signal), timeout]);
  } catch (error) {
    if (error instanceof ClaudeFailure) throw error;
    if (error instanceof Anthropic.APIConnectionTimeoutError) throw new ClaudeFailure("timeout");
    if (error instanceof Anthropic.APIError && error.status) throw new ClaudeFailure(`api_${error.status}`);
    throw new ClaudeFailure("api_error");
  } finally {
    clearTimeout(timer);
  }
}
