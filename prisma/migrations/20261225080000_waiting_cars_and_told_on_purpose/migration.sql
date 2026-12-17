-- AlterTable
ALTER TABLE "ImportRun" ADD COLUMN     "waiting" INTEGER;

-- AlterTable
ALTER TABLE "Trouble" ADD COLUMN     "toldOnPurpose" BOOLEAN NOT NULL DEFAULT false;
