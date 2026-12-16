-- CreateTable
CREATE TABLE "IdScanUpload" (
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IdScanUpload_pkey" PRIMARY KEY ("key")
);
