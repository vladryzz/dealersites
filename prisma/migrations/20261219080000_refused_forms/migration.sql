-- CreateEnum
CREATE TYPE "RefusalRule" AS ENUM ('SAME_EMAIL', 'SAME_VISITOR', 'DEALER_HOUR', 'DEALER_DAY', 'BUSY');

-- CreateTable
CREATE TABLE "RefusedForms" (
    "dealerSlug" TEXT NOT NULL,
    "hour" TIMESTAMP(3) NOT NULL,
    "rule" "RefusalRule" NOT NULL,
    "forms" INTEGER NOT NULL,

    CONSTRAINT "RefusedForms_pkey" PRIMARY KEY ("dealerSlug","hour","rule")
);

-- CreateIndex
CREATE INDEX "Lead_visitorKey_createdAt_idx" ON "Lead"("visitorKey", "createdAt");
