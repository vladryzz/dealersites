-- CreateEnum
CREATE TYPE "AccessPart" AS ENUM ('DETAILS', 'ID_SCAN');

-- AlterTable
ALTER TABLE "CreditAppAccess" ADD COLUMN     "part" "AccessPart" NOT NULL DEFAULT 'DETAILS';

-- CreateTable
CREATE TABLE "LoginAttempt" (
    "id" TEXT NOT NULL,
    "accountKey" TEXT NOT NULL,
    "addressKey" TEXT NOT NULL,
    "browserKey" TEXT,
    "at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LoginAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LoginAttempt_accountKey_at_idx" ON "LoginAttempt"("accountKey", "at");

-- CreateIndex
CREATE INDEX "LoginAttempt_addressKey_at_idx" ON "LoginAttempt"("addressKey", "at");

-- CreateIndex
CREATE INDEX "LoginAttempt_at_idx" ON "LoginAttempt"("at");
