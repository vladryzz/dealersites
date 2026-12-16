/** The answer to whoever waited too long for a place. Nothing was started. */
export const TOO_BUSY = Symbol("too busy");
/** The answer if the work took too long. It may still end, well or not. */
export const TOO_LATE = Symbol("too late");

type Line = { running: number; first: (() => void)[]; others: (() => void)[] };
const lines = new Map<string, Line>();

type Terms = {
  /** So many run at the same time under this name. */
  places: number;
  patienceMs: number;
  /** After this long the place is free again, whatever the work is still waiting for. */
  workMs: number;
  /** Goes before everybody who isn't. */
  isFirst: boolean;
};

/**
 * Waits for a place under this name on this server, then runs. Whoever waits here holds no database
 * connection, so a long line under one name takes nothing from the others.
 */
export async function inTurn<T>(
  name: string,
  { places, patienceMs, workMs, isFirst }: Terms,
  run: () => Promise<T>,
): Promise<T | typeof TOO_BUSY | typeof TOO_LATE> {
  const line = lines.get(name) ?? { running: 0, first: [], others: [] };
  lines.set(name, line);
  if (line.running < places) line.running++;
  else if (!(await isCalled(isFirst ? line.first : line.others, patienceMs))) return TOO_BUSY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const isLate = new Promise<typeof TOO_LATE>((resolve) => {
    timer = setTimeout(() => resolve(TOO_LATE), workMs);
  });
  try {
    // The race also takes care of an error that comes after the time is up.
    return await Promise.race([run(), isLate]);
  } finally {
    clearTimeout(timer);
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
