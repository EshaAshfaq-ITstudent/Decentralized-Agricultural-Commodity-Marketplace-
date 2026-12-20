-- CreateEnum
CREATE TYPE "MovementKind" AS ENUM ('DEPOSIT', 'WITHDRAWAL');

-- CreateEnum
CREATE TYPE "ShipmentStatus" AS ENUM ('ASSIGNED', 'COLLECTED', 'IN_TRANSIT', 'DELIVERED', 'ACCEPTED', 'DISPUTED');

-- CreateTable
CREATE TABLE "InventoryLot" (
    "id" TEXT NOT NULL,
    "lotRef" TEXT NOT NULL,
    "commodity" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "depositor" TEXT NOT NULL,
    "quantityKg" INTEGER NOT NULL,
    "availableKg" INTEGER NOT NULL,
    "receiptId" TEXT,
    "receiptTx" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InventoryLot_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InventoryLot_quantity_check" CHECK ("quantityKg" > 0 AND "availableKg" >= 0 AND "availableKg" <= "quantityKg")
);

-- CreateTable
CREATE TABLE "InventoryMovement" (
    "id" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "kind" "MovementKind" NOT NULL,
    "quantityKg" INTEGER NOT NULL,
    "actor" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InventoryMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shipment" (
    "id" TEXT NOT NULL,
    "chainShipmentId" TEXT NOT NULL,
    "orderRef" TEXT NOT NULL,
    "lotRef" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "buyer" TEXT NOT NULL,
    "carrier" TEXT NOT NULL,
    "custodian" TEXT,
    "status" "ShipmentStatus" NOT NULL DEFAULT 'ASSIGNED',
    "proofHash" TEXT,
    "createdTx" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Shipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustodyEvent" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "detail" TEXT,
    "actor" TEXT NOT NULL,
    "counterparty" TEXT,
    "ref" TEXT,
    "transactionHash" TEXT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustodyEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShipmentEvidence" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "uploadedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "transactionHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InventoryLot_lotRef_key" ON "InventoryLot"("lotRef");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryLot_receiptTx_key" ON "InventoryLot"("receiptTx");

-- CreateIndex
CREATE INDEX "InventoryLot_depositor_createdAt_idx" ON "InventoryLot"("depositor", "createdAt");

-- CreateIndex
CREATE INDEX "InventoryMovement_lotId_createdAt_idx" ON "InventoryMovement"("lotId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_orderRef_key" ON "Shipment"("orderRef");

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_createdTx_key" ON "Shipment"("createdTx");

-- CreateIndex
CREATE INDEX "Shipment_lotRef_idx" ON "Shipment"("lotRef");

-- CreateIndex
CREATE INDEX "Shipment_buyer_idx" ON "Shipment"("buyer");

-- CreateIndex
CREATE INDEX "Shipment_carrier_idx" ON "Shipment"("carrier");

-- CreateIndex
CREATE UNIQUE INDEX "CustodyEvent_transactionHash_logIndex_key" ON "CustodyEvent"("transactionHash", "logIndex");

-- CreateIndex
CREATE INDEX "CustodyEvent_shipmentId_createdAt_idx" ON "CustodyEvent"("shipmentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ShipmentEvidence_shipmentId_hash_key" ON "ShipmentEvidence"("shipmentId", "hash");

-- CreateIndex
CREATE INDEX "AuditLog_entity_entityId_createdAt_idx" ON "AuditLog"("entity", "entityId", "createdAt");

-- AddForeignKey
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "InventoryLot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustodyEvent" ADD CONSTRAINT "CustodyEvent_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentEvidence" ADD CONSTRAINT "ShipmentEvidence_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
