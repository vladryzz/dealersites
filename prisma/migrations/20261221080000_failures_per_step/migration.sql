-- AlterEnum
ALTER TYPE "DeliveryProblem" ADD VALUE 'BOUNCED_OTHER' BEFORE 'FAILED';

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "adfFailedAt" TIMESTAMP(3),
ADD COLUMN     "adfSentAt" TIMESTAMP(3),
ADD COLUMN     "alertFailedAt" TIMESTAMP(3),
ADD COLUMN     "alertSentAt" TIMESTAMP(3),
ADD COLUMN     "replyFailedAt" TIMESTAMP(3);

-- One time for all steps becomes one for each step that failed. When the others were sent isn't known.
UPDATE "Lead" SET
  "replyFailedAt" = CASE WHEN "replyStatus" = 'FAILED' OR "replyProblem" IS NOT NULL THEN "failedAt" END,
  "adfFailedAt" = CASE WHEN "adfStatus" = 'FAILED' OR "adfProblem" IS NOT NULL THEN "failedAt" END,
  "alertFailedAt" = CASE WHEN "dealerAlertStatus" = 'FAILED' OR "alertProblem" IS NOT NULL THEN "failedAt" END
WHERE "failedAt" IS NOT NULL;

-- DropIndex
DROP INDEX "Lead_dealerSlug_failedAt_idx";

-- AlterTable
ALTER TABLE "Lead" DROP COLUMN "failedAt";

-- AlterTable
ALTER TABLE "Notice" ADD COLUMN     "failedAt" TIMESTAMP(3),
ADD COLUMN     "problem" "DeliveryProblem";

-- Those that were given up.
UPDATE "Notice" SET "failedAt" = "lastTriedAt" WHERE "sentAt" IS NULL AND "nextAttemptAt" IS NULL;

-- The migration before this one wrote a success for each job that never was. A job that works writes its own at its next run.
DELETE FROM "JobRun";

-- AlterTable
ALTER TABLE "JobRun" ADD COLUMN     "firstSuccessAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "progressAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Trouble" ADD COLUMN     "count" INTEGER,
ADD COLUMN     "toldCount" INTEGER;

-- Counted by ten minutes instead of by hour. The rows that are there keep their time.
ALTER TABLE "RefusedForms" RENAME COLUMN "hour" TO "startsAt";

-- CreateTable
CREATE TABLE "LastTime" (
    "what" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LastTime_pkey" PRIMARY KEY ("what")
);

-- CreateIndex
CREATE INDEX "Lead_dealerSlug_replyFailedAt_idx" ON "Lead"("dealerSlug", "replyFailedAt");

-- CreateIndex
CREATE INDEX "Lead_dealerSlug_adfFailedAt_idx" ON "Lead"("dealerSlug", "adfFailedAt");

-- CreateIndex
CREATE INDEX "Lead_dealerSlug_alertFailedAt_idx" ON "Lead"("dealerSlug", "alertFailedAt");

-- CreateIndex
CREATE INDEX "Notice_kind_createdAt_idx" ON "Notice"("kind", "createdAt");
