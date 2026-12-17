-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "replyReason" TEXT;

-- AlterTable
ALTER TABLE "ImportRun" ADD COLUMN     "noMileage" INTEGER,
ADD COLUMN     "noPhoto" INTEGER,
ADD COLUMN     "noPrice" INTEGER,
ADD COLUMN     "skipped" INTEGER,
ADD COLUMN     "skippedRows" JSONB;
