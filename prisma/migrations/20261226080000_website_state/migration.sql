-- CreateEnum
CREATE TYPE "WebsiteState" AS ENUM ('ACTIVE', 'PAYMENT_DUE', 'PAUSED');

-- AlterEnum
ALTER TYPE "OwnerActionKind" ADD VALUE 'SET_WEBSITE_STATE';

-- AlterTable
ALTER TABLE "OwnerAction" ADD COLUMN     "websiteState" "WebsiteState";

-- CreateTable
CREATE TABLE "DealerAccount" (
    "dealerSlug" TEXT NOT NULL,
    "websiteState" "WebsiteState" NOT NULL DEFAULT 'ACTIVE',
    "since" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DealerAccount_pkey" PRIMARY KEY ("dealerSlug")
);
