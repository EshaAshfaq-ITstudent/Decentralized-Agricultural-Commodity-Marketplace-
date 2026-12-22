-- CreateEnum
CREATE TYPE "ListingStatus" AS ENUM ('ACTIVE', 'RESERVED', 'SOLD', 'CANCELLED');

-- CreateTable
CREATE TABLE "CommodityBatch" (
    "id" TEXT NOT NULL,
    "lotRef" TEXT NOT NULL,
    "batchCode" TEXT NOT NULL,
    "seller" TEXT NOT NULL,
    "crop" TEXT NOT NULL,
    "quantityKg" INTEGER NOT NULL,
    "grade" INTEGER NOT NULL,
    "location" TEXT NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "certificateHash" TEXT,
    "registerTx" TEXT NOT NULL,
    "verifyTx" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CommodityBatch_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CommodityBatch_quantity_check" CHECK ("quantityKg" > 0),
    CONSTRAINT "CommodityBatch_grade_check" CHECK ("grade" >= 1 AND "grade" <= 5)
);

-- CreateTable
CREATE TABLE "Listing" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "seller" TEXT NOT NULL,
    "pricePerKg" INTEGER NOT NULL,
    "status" "ListingStatus" NOT NULL DEFAULT 'ACTIVE',
    "reservedBy" TEXT,
    "reservedAt" TIMESTAMP(3),
    "listedTx" TEXT NOT NULL,
    "reserveTx" TEXT,
    "cancelTx" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Listing_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Listing_price_check" CHECK ("pricePerKg" > 0)
);

-- CreateTable
CREATE TABLE "PriceRecord" (
    "id" TEXT NOT NULL,
    "crop" TEXT NOT NULL,
    "market" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "price" DOUBLE PRECISION NOT NULL,
    "simulated" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "PriceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CommodityBatch_lotRef_key" ON "CommodityBatch"("lotRef");

-- CreateIndex
CREATE UNIQUE INDEX "CommodityBatch_batchCode_key" ON "CommodityBatch"("batchCode");

-- CreateIndex
CREATE UNIQUE INDEX "CommodityBatch_registerTx_key" ON "CommodityBatch"("registerTx");

-- CreateIndex
CREATE UNIQUE INDEX "CommodityBatch_verifyTx_key" ON "CommodityBatch"("verifyTx");

-- CreateIndex
CREATE INDEX "CommodityBatch_seller_createdAt_idx" ON "CommodityBatch"("seller", "createdAt");

-- CreateIndex
CREATE INDEX "CommodityBatch_crop_grade_idx" ON "CommodityBatch"("crop", "grade");

-- CreateIndex
CREATE INDEX "Listing_status_pricePerKg_idx" ON "Listing"("status", "pricePerKg");

-- CreateIndex
CREATE INDEX "Listing_seller_createdAt_idx" ON "Listing"("seller", "createdAt");

-- CreateIndex
CREATE INDEX "Listing_batchId_idx" ON "Listing"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "PriceRecord_crop_market_date_key" ON "PriceRecord"("crop", "market", "date");

-- CreateIndex
CREATE INDEX "PriceRecord_crop_market_date_idx" ON "PriceRecord"("crop", "market", "date");

-- AddForeignKey
ALTER TABLE "Listing" ADD CONSTRAINT "Listing_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CommodityBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
