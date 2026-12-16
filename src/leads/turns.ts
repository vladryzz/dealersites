/** The answer to whoever waited too long. */
export const TOO_BUSY = Symbol("too busy");

type Line = { running: number; first: (() => void)[]; others: (() => void)[] };
const lines = new Map<string, Line>();

type Terms = {
  /** So many run at the same time under this name. */
  places: number;
  patienceMs: number;
  /** Goes before everybody who isn't. */
  isFirst: boolean;
};

/**
 * Waits for a place under this name on this server, then runs. Whoever waits here holds no database
 * connection, so a long line under one name takes nothing from the others.
 */
export async function inTurn<T>(name: string, { places, patienceMs, isFirst }: Terms, run: () => Promise<T>): Promise<T | typeof TOO_BUSY> {
  const line = lines.get(name) ?? { running: 0, first: [], others: [] };
  lines.set(name, line);
  if (line.running < places) line.running++;
  else if (!(await isCalled(isFirst ? line.first : line.others, patienceMs))) return TOO_BUSY;
  try {
    return await run();
  } finally {
    // Whoever comes next takes over this place.
    const next = line.first.shift() ?? line.others.shift();
    if (next) next();
    else if (--line.running === 0) lines.delete(name);
  }
}

const isCalled = (waiting: (() => void)[], patienceMs: number) =>
  new Promise<boolean>((resolve) => {
    const call = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      waiting.splice(waiting.indexOf(call), 1);
      resolve(false);
    }, patienceMs);
    waiting.push(call);
  });
