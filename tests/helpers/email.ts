import { EmailFailure, type EmailMessage, type EmailTransport } from "@/leads/email";

/**
 * Stands in for the email provider, idempotency keys included: a key it has seen gets its first
 * answer again without a second delivery, and is refused if the email differs.
 */
export class FakeProvider {
  /** Every call, also the ones that delivered nothing. */
  requests: EmailMessage[] = [];
  /** What really went out. */
  delivered: EmailMessage[] = [];
  /** Runs before an email is accepted, to throw or to hang. */
  before: (message: EmailMessage) => unknown = () => {};
  /** Runs after it is accepted, to lose the answer. */
  after: (message: EmailMessage) => unknown = () => {};

  send: EmailTransport = async (message) => {
    this.requests.push(message);
    await this.before(message);
    const earlier = this.delivered.find((sent) => sent.idempotencyKey === message.idempotencyKey);
    if (earlier && JSON.stringify(earlier) !== JSON.stringify(message)) {
      throw new EmailFailure("resend_409_key_reused", { mayHaveGone: true });
    }
    if (!earlier) this.delivered.push(message);
    await this.after(message);
    return { id: `id-${message.idempotencyKey}` };
  };

  /** What was delivered so far, in order: "adf" for a lead, "notice" for an email to the owner. */
  get steps(): string[] {
    return this.delivered.map(stepOf);
  }
  step(name: string): EmailMessage {
    const message = this.delivered.find((sent) => stepOf(sent) === name);
    if (!message) throw new Error(`No ${name} was delivered`);
    return message;
  }
}

export const stepOf = (message: EmailMessage) => message.idempotencyKey.split("/").at(-1)!;
export const hang = () => new Promise<never>(() => {});
