import { spawnSync } from "node:child_process";
import path from "node:path";
import { afterAll, beforeEach, expect, test } from "vitest";
import { passwordMatches } from "@/auth/password";
import { prisma } from "@/db/client";
import { resetDb } from "./helpers/db";

// The password must not show in a real terminal, so this runs the script in one. Node can't open a
// terminal by itself; Python can.

const ROOT = path.join(import.meta.dirname, "..");
/** Types each answer as soon as a prompt appears, then prints everything the terminal showed. */
const TERMINAL = `
import os, pty, sys
answers = sys.argv[1].split("|")
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[2], sys.argv[2:])
shown = b""
while True:
    try:
        data = os.read(fd, 4096)
    except OSError:
        break
    if not data:
        break
    shown += data
    if answers and shown.endswith(b": "):
        os.write(fd, answers.pop(0).encode() + b"\\r")
sys.stdout.buffer.write(shown)
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
`;
const hasPython = spawnSync("python3", ["--version"]).status === 0;

function createUser(args: string[], answers: string[]) {
  const command = [path.join(ROOT, "node_modules/.bin/tsx"), path.join(ROOT, "scripts/create-user.ts"), ...args];
  const { status, stdout, stderr } = spawnSync("python3", ["-c", TERMINAL, answers.join("|"), ...command], { encoding: "utf8", timeout: 30_000 });
  return { status, output: stdout + stderr };
}

beforeEach(() => resetDb());
afterAll(() => prisma.$disconnect());

test.skipIf(!hasPython)("create-user never shows the password, whether it saves the user or not", { timeout: 60_000 }, async () => {
  const typed = ["amber-lantern-31", "amber-lantern-32"];
  const mismatch = createUser(["new@example.com", "--owner"], typed);
  expect(mismatch.status).toBe(1);
  expect(mismatch.output).toContain("different");
  expect(await prisma.user.count()).toBe(0);

  const saved = createUser(["new@example.com", "--owner"], [typed[0], typed[0]]);
  expect(saved.output).toContain("Created the owner.");
  expect(saved.status).toBe(0);
  const user = await prisma.user.findUniqueOrThrow({ where: { email: "new@example.com" } });
  expect(await passwordMatches(typed[0], user.passwordHash)).toBe(true);

  for (const { output } of [mismatch, saved]) {
    expect(output).toContain("The same again: ");
    expect(output).not.toMatch(/amber|lantern/);
  }
});

test("a password in the command is refused and not repeated", () => {
  const result = spawnSync(path.join(ROOT, "node_modules/.bin/tsx"), [path.join(ROOT, "scripts/create-user.ts"), "new@example.com", "--password=amber-lantern-31"], { encoding: "utf8" });
  expect(result.status).toBe(1);
  expect(result.stdout + result.stderr).toContain("Usage");
  expect(result.stdout + result.stderr).not.toContain("amber");
});
