-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "adfText" TEXT,
ADD COLUMN     "alertSubject" TEXT,
ADD COLUMN     "alertText" TEXT,
ADD COLUMN     "nextAttemptAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "replySubject" TEXT,
ADD COLUMN     "replyText" TEXT;

-- CreateIndex
CREATE INDEX "Lead_nextAttemptAt_idx" ON "Lead"("nextAttemptAt");
