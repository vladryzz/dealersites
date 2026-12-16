-- CreateEnum
CREATE TYPE "HoldReason" AS ENUM ('SAME_EMAIL', 'SAME_VISITOR', 'DEALER_HOUR', 'DEALER_DAY', 'HIDDEN_FIELD', 'NO_TOKEN', 'TOO_FAST', 'TOO_OLD');

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "heldNoticeId" TEXT,
ADD COLUMN     "heldReason" "HoldReason",
ADD COLUMN     "visitorKey" TEXT;

-- CreateTable
CREATE TABLE "HeldNotice" (
    "id" TEXT NOT NULL,
    "dealerSlug" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "subject" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastTriedAt" TIMESTAMP(3) NOT NULL,
    "nextAttemptAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "HeldNotice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HeldNotice_dealerSlug_createdAt_idx" ON "HeldNotice"("dealerSlug", "createdAt");

-- CreateIndex
CREATE INDEX "Lead_dealerSlug_heldReason_idx" ON "Lead"("dealerSlug", "heldReason");

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_heldNoticeId_fkey" FOREIGN KEY ("heldNoticeId") REFERENCES "HeldNotice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

