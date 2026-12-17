-- CreateEnum
CREATE TYPE "LoginStep" AS ENUM ('PASSWORD', 'CODE', 'RECOVERY_CODE', 'SETUP');

-- CreateEnum
CREATE TYPE "OwnerActionKind" AS ENUM ('DELETED_APPLICATION', 'DELETED_LEAD', 'RESET_SECOND_STEP');

-- AlterEnum
ALTER TYPE "AccessPart" ADD VALUE 'SSN';

-- AlterTable
ALTER TABLE "CreditApp" ADD COLUMN     "deletedEarlyAt" TIMESTAMP(3),
ALTER COLUMN "leadId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "totpLastStep" INTEGER,
ADD COLUMN     "totpSecret" TEXT,
ADD COLUMN     "totpSetUpAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "RecoveryCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "RecoveryCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoginEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "step" "LoginStep" NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoginEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OwnerAction" (
    "id" TEXT NOT NULL,
    "kind" "OwnerActionKind" NOT NULL,
    "byUserId" TEXT NOT NULL,
    "dealerSlug" TEXT,
    "leadId" TEXT,
    "targetUserId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OwnerAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KeyCheck" (
    "id" TEXT NOT NULL,
    "payload" TEXT NOT NULL,

    CONSTRAINT "KeyCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FailedApplications" (
    "dealerSlug" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "code" TEXT NOT NULL,
    "forms" INTEGER NOT NULL,
    "lastAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FailedApplications_pkey" PRIMARY KEY ("dealerSlug","startsAt","code")
);

-- CreateIndex
CREATE UNIQUE INDEX "RecoveryCode_userId_codeHash_key" ON "RecoveryCode"("userId", "codeHash");

-- CreateIndex
CREATE INDEX "LoginEvent_userId_at_idx" ON "LoginEvent"("userId", "at");

-- CreateIndex
CREATE INDEX "LoginEvent_at_idx" ON "LoginEvent"("at");

-- CreateIndex
CREATE INDEX "OwnerAction_at_idx" ON "OwnerAction"("at");

-- CreateIndex
CREATE INDEX "CreditAppAccess_userId_at_idx" ON "CreditAppAccess"("userId", "at");

-- AddForeignKey
ALTER TABLE "RecoveryCode" ADD CONSTRAINT "RecoveryCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoginEvent" ADD CONSTRAINT "LoginEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
