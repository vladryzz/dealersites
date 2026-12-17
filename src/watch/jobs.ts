import { errorCode } from "@/credit/error-code";
import { prisma } from "@/db/client";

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

/** Notes that a job did its work. Never throws: if it can't be noted, the job counts as not done. */
export async function recordSuccess(name: JobName): Promise<void> {
  const lastSuccessAt = new Date();
  try {
    await prisma.jobRun.upsert({ where: { name }, create: { name, lastSuccessAt }, update: { lastSuccessAt }, select: { name: true } });
  } catch (error) {
    console.error("Job's success not noted", { job: name, code: errorCode(error) });
  }
}

export type StoppedJob = { name: JobName; lastSuccess: Date | null };

export const isStopped = (name: JobName, lastSuccess: Date | null, now: Date) =>
  lastSuccess === null || now.getTime() - lastSuccess.getTime() > JOB_LIMITS_MS[name];

/** The jobs that haven't succeeded in their normal time. */
export async function stoppedJobs(now = new Date()): Promise<StoppedJob[]> {
  const rows = await prisma.jobRun.findMany();
  return JOB_NAMES.map((name) => ({ name, lastSuccess: rows.find((row) => row.name === name)?.lastSuccessAt ?? null })).filter(
    ({ name, lastSuccess }) => isStopped(name, lastSuccess, now),
  );
}
