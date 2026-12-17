-- CreateEnum
CREATE TYPE "DeliveryProblem" AS ENUM ('BOUNCED', 'FAILED', 'SUPPRESSED', 'COMPLAINED');

-- CreateEnum
CREATE TYPE "NoticeKind" AS ENUM ('HELD', 'REPLY_PROBLEM', 'ADF_PROBLEM', 'OWNER');

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "adfEmailId" TEXT,
ADD COLUMN     "adfProblem" "DeliveryProblem",
ADD COLUMN     "alertEmailId" TEXT,
ADD COLUMN     "alertProblem" "DeliveryProblem",
ADD COLUMN     "failedAt" TIMESTAMP(3),
ADD COLUMN     "replyEmailId" TEXT,
ADD COLUMN     "replyProblem" "DeliveryProblem";

-- When earlier leads were given up wasn't kept. It was at most a few hours after they came in.
UPDATE "Lead" SET "failedAt" = "createdAt" WHERE "replyStatus" = 'FAILED' OR "adfStatus" = 'FAILED' OR "dealerAlertStatus" = 'FAILED';

-- The emails about held leads become one kind of notice. Renamed, so that every row and every lead's link to it stays.
ALTER TABLE "HeldNotice" RENAME TO "Notice";
ALTER TABLE "Notice" RENAME CONSTRAINT "HeldNotice_pkey" TO "Notice_pkey";
ALTER INDEX "HeldNotice_dealerSlug_createdAt_idx" RENAME TO "Notice_dealerSlug_createdAt_idx";
ALTER TABLE "Notice" ADD COLUMN     "emailId" TEXT,
ADD COLUMN     "kind" "NoticeKind" NOT NULL DEFAULT 'HELD',
ADD COLUMN     "leadId" TEXT,
ALTER COLUMN "dealerSlug" DROP NOT NULL;
ALTER TABLE "Notice" ALTER COLUMN "kind" DROP DEFAULT;

-- CreateTable
CREATE TABLE "JobRun" (
    "name" TEXT NOT NULL,
    "lastSuccessAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobRun_pkey" PRIMARY KEY ("name")
);

-- The jobs start counting now, or each would be called dead until its first run.
INSERT INTO "JobRun" ("name", "lastSuccessAt")
SELECT job, now() AT TIME ZONE 'UTC' FROM unnest(ARRAY['retry-leads', 'import-inventory', 'purge-pii']) AS job;

-- CreateTable
CREATE TABLE "Trouble" (
    "key" TEXT NOT NULL,
    "since" TIMESTAMP(3) NOT NULL,
    "isOn" BOOLEAN NOT NULL,
    "toldOn" BOOLEAN NOT NULL DEFAULT false,
    "toldAt" TIMESTAMP(3),
    "noticeId" TEXT,

    CONSTRAINT "Trouble_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "Trouble_noticeId_idx" ON "Trouble"("noticeId");

-- CreateIndex
CREATE INDEX "Lead_dealerSlug_failedAt_idx" ON "Lead"("dealerSlug", "failedAt");

-- CreateIndex
CREATE INDEX "Lead_replyEmailId_idx" ON "Lead"("replyEmailId");

-- CreateIndex
CREATE INDEX "Lead_adfEmailId_idx" ON "Lead"("adfEmailId");

-- CreateIndex
CREATE INDEX "Lead_alertEmailId_idx" ON "Lead"("alertEmailId");

-- CreateIndex
CREATE INDEX "Notice_nextAttemptAt_idx" ON "Notice"("nextAttemptAt");

-- CreateIndex
CREATE INDEX "Notice_emailId_idx" ON "Notice"("emailId");

-- CreateIndex
CREATE UNIQUE INDEX "Notice_leadId_kind_key" ON "Notice"("leadId", "kind");

-- AddForeignKey
ALTER TABLE "Notice" ADD CONSTRAINT "Notice_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
