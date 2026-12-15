-- CreateEnum
CREATE TYPE "BodyType" AS ENUM ('CAR', 'TRUCK', 'SUV', 'VAN', 'OTHER');

-- CreateEnum
CREATE TYPE "VehicleStatus" AS ENUM ('LISTED', 'SOLD');

-- CreateEnum
CREATE TYPE "LeadType" AS ENUM ('VEHICLE', 'FINANCE', 'TRADE', 'CONTACT');

-- CreateEnum
CREATE TYPE "StepStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "ReplySource" AS ENUM ('AI', 'TEMPLATE');

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('OWNER', 'DEALER');

-- CreateTable
CREATE TABLE "Vehicle" (
    "id" TEXT NOT NULL,
    "dealerSlug" TEXT NOT NULL,
    "vin" TEXT NOT NULL,
    "stockNumber" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "make" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "trim" TEXT,
    "price" INTEGER NOT NULL,
    "mileage" INTEGER NOT NULL,
    "bodyType" "BodyType" NOT NULL,
    "drivetrain" TEXT,
    "transmission" TEXT,
    "fuel" TEXT,
    "exteriorColor" TEXT,
    "description" TEXT,
    "photos" TEXT[],
    "status" "VehicleStatus" NOT NULL DEFAULT 'LISTED',
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "soldAt" TIMESTAMP(3),

    CONSTRAINT "Vehicle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lead" (
    "id" TEXT NOT NULL,
    "dealerSlug" TEXT NOT NULL,
    "type" "LeadType" NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "vehicleId" TEXT,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "message" TEXT,
    "smsConsent" BOOLEAN NOT NULL DEFAULT false,
    "tradeInfo" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "replyStatus" "StepStatus" NOT NULL DEFAULT 'PENDING',
    "replySource" "ReplySource",
    "replySentAt" TIMESTAMP(3),
    "adfStatus" "StepStatus" NOT NULL DEFAULT 'PENDING',
    "dealerAlertStatus" "StepStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreditApp" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "encrypted" TEXT NOT NULL,
    "idScanKey" TEXT,
    "purgeAfter" TIMESTAMP(3) NOT NULL,
    "purgedAt" TIMESTAMP(3),

    CONSTRAINT "CreditApp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreditAppAccess" (
    "id" TEXT NOT NULL,
    "creditAppId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditAppAccess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "dealerSlug" TEXT,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportRun" (
    "id" TEXT NOT NULL,
    "dealerSlug" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "ok" BOOLEAN NOT NULL,
    "rows" INTEGER NOT NULL,
    "added" INTEGER NOT NULL,
    "updated" INTEGER NOT NULL,
    "sold" INTEGER NOT NULL,
    "error" TEXT,

    CONSTRAINT "ImportRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Vehicle_dealerSlug_status_idx" ON "Vehicle"("dealerSlug", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Vehicle_dealerSlug_vin_key" ON "Vehicle"("dealerSlug", "vin");

-- CreateIndex
CREATE UNIQUE INDEX "Lead_idempotencyKey_key" ON "Lead"("idempotencyKey");

-- CreateIndex
CREATE INDEX "Lead_dealerSlug_createdAt_idx" ON "Lead"("dealerSlug", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CreditApp_leadId_key" ON "CreditApp"("leadId");

-- CreateIndex
CREATE INDEX "CreditAppAccess_creditAppId_idx" ON "CreditAppAccess"("creditAppId");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditApp" ADD CONSTRAINT "CreditApp_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditAppAccess" ADD CONSTRAINT "CreditAppAccess_creditAppId_fkey" FOREIGN KEY ("creditAppId") REFERENCES "CreditApp"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditAppAccess" ADD CONSTRAINT "CreditAppAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
