-- AlterTable
ALTER TABLE "User" ADD COLUMN     "sessionVersion" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "adfUnclear" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "alertUnclear" BOOLEAN NOT NULL DEFAULT false;

-- Whether the failed emails of earlier leads arrived wasn't kept, so none of them is called unsent.
UPDATE "Lead" SET "adfUnclear" = true WHERE "adfStatus" = 'FAILED';
UPDATE "Lead" SET "alertUnclear" = true WHERE "dealerAlertStatus" = 'FAILED';

-- AlterTable
ALTER TABLE "LoginAttempt" ADD COLUMN     "networkKey" TEXT,
ALTER COLUMN "addressKey" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "LoginAttempt_networkKey_at_idx" ON "LoginAttempt"("networkKey", "at");

-- CreateIndex
CREATE INDEX "ImportRun_dealerSlug_startedAt_idx" ON "ImportRun"("dealerSlug", "startedAt");
