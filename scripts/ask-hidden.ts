import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

/** Asks in the terminal without showing what is typed. */
export async function askHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY) throw new Error("Run this in a terminal: it has to ask for the password.");
  // readline repeats what is typed on its output, which leads nowhere here.
  const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
  const terminal = createInterface({ input: process.stdin, output: nowhere, terminal: true, historySize: 0 });
  // Only now: before this, the terminal itself still shows what is typed.
  process.stdout.write(question);
  const cancelled = new Promise<never>((_resolve, reject) => {
    terminal.on("SIGINT", () => reject(new Error("Cancelled. Nothing was saved.")));
    terminal.on("close", () => reject(new Error("Cancelled. Nothing was saved.")));
  });
  try {
    return await Promise.race([terminal.question(""), cancelled]);
  } finally {
    terminal.close();
    process.stdout.write("\n");
  }
}
