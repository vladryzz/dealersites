import { errorCode } from "@/credit/error-code";
import { prisma } from "@/db/client";
import type { JobRun } from "@/generated/prisma/client";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * The scheduled jobs of vercel.json, and after how long without a success one counts as stopped: its own
 * interval, and time for a late start or a missed run.
 */
export const JOB_LIMITS_MS = {
  "retry-leads": 5 * MINUTE_MS,
  "import-inventory": 3.5 * HOUR_MS,
  "purge-pii": 26 * HOUR_MS,
};
export type JobName = keyof typeof JOB_LIMITS_MS;
export const JOB_NAMES = Object.keys(JOB_LIMITS_MS) as JobName[];

/**
 * A full run of the retry job takes almost 5 minutes, and the one before it may have ended as late. Until
 * this, such a run counts as working if it got ahead a moment ago: no lead or email takes it longer than that.
 */
const LONG_RUN_MS = 10 * MINUTE_MS;
const AHEAD_MS = 1.5 * MINUTE_MS;

/** Notes that a job did its work. Never throws: if it can't be noted, the job counts as not done. */
export async function recordSuccess(name: JobName): Promise<void> {
  const lastSuccessAt = new Date();
  try {
    await prisma.jobRun.upsert({ where: { name }, create: { name, firstSuccessAt: lastSuccessAt, lastSuccessAt }, update: { lastSuccessAt }, select: { name: true } });
  } catch (error) {
    console.error("Job's success not noted", { job: name, code: errorCode(error) });
  }
}

/** Notes that a run got ahead. That is no success, and it doesn't revive a job that counts as stopped. Never throws. */
export async function noteProgress(name: JobName): Promise<void> {
  await prisma.jobRun.updateMany({ where: { name }, data: { progressAt: new Date() } }).catch((error) => {
    console.error("Job's progress not noted", { job: name, code: errorCode(error) });
  });
}

type Times = Pick<JobRun, "lastSuccessAt" | "progressAt">;

/** Whether a job that has worked before hasn't succeeded in its normal time. */
export function isOverdue(name: JobName, { lastSuccessAt, progressAt }: Times, now: Date): boolean {
  const age = now.getTime() - lastSuccessAt.getTime();
  const isLongRun = name === "retry-leads" && age <= LONG_RUN_MS && progressAt !== null && now.getTime() - progressAt.getTime() <= AHEAD_MS;
  return age > JOB_LIMITS_MS[name] && !isLongRun;
}

export type JobState = {
  name: JobName;
  /** "new": it has never worked, and it isn't late with that yet. */
  state: "ok" | "new" | "stopped";
  lastSuccess: Date | null;
  /** If it is stopped: since when. */
  since: Date | null;
};

/**
 * How the jobs are doing. One that has never worked is expected from the first success of any job, so a
 * website that was set up but isn't running yet causes no alarm.
 */
export async function jobStates(now = new Date()): Promise<JobState[]> {
  const rows = await prisma.jobRun.findMany();
  const started = rows.length > 0 ? new Date(Math.min(...rows.map(({ firstSuccessAt }) => firstSuccessAt.getTime()))) : null;
  return JOB_NAMES.map((name) => {
    const row = rows.find((found) => found.name === name);
    if (row) return { name, state: isOverdue(name, row, now) ? "stopped" : "ok", lastSuccess: row.lastSuccessAt, since: row.lastSuccessAt };
    const isLate = started !== null && now.getTime() - started.getTime() > JOB_LIMITS_MS[name];
    return { name, state: isLate ? "stopped" : "new", lastSuccess: null, since: started };
  });
}
