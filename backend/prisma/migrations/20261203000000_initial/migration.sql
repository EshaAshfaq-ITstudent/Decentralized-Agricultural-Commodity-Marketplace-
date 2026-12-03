-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "InspectionStatus" AS ENUM ('REQUESTED', 'APPROVED', 'CERTIFIED');

-- CreateTable
CREATE TABLE "Inspection" (
    "id" TEXT NOT NULL,
    "requester" TEXT NOT NULL,
    "lotRef" TEXT NOT NULL,
    "status" "InspectionStatus" NOT NULL DEFAULT 'REQUESTED',
    "inspector" TEXT,
    "reportHash" TEXT,
    "certificateId" TEXT,
    "transactionHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Inspection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Negotiation" (
    "id" TEXT NOT NULL,
    "opener" TEXT NOT NULL,
    "counterparty" TEXT NOT NULL,
    "auctionRef" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Negotiation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL,
    "negotiationId" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Inspection_transactionHash_key" ON "Inspection"("transactionHash");

-- CreateIndex
CREATE INDEX "Inspection_requester_createdAt_idx" ON "Inspection"("requester", "createdAt");

-- CreateIndex
CREATE INDEX "Negotiation_opener_createdAt_idx" ON "Negotiation"("opener", "createdAt");

-- CreateIndex
CREATE INDEX "Negotiation_counterparty_createdAt_idx" ON "Negotiation"("counterparty", "createdAt");

-- CreateIndex
CREATE INDEX "Message_negotiationId_createdAt_idx" ON "Message"("negotiationId", "createdAt");

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_negotiationId_fkey" FOREIGN KEY ("negotiationId") REFERENCES "Negotiation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

