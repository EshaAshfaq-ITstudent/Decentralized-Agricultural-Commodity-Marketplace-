CREATE TYPE "RiskReview" AS ENUM ('PENDING', 'CLEARED', 'ESCALATED');

CREATE TABLE "PaymentEvent" (
  "id" TEXT NOT NULL,
  "chainId" INTEGER NOT NULL,
  "transactionHash" TEXT NOT NULL,
  "logIndex" INTEGER NOT NULL,
  "contract" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "actor" TEXT NOT NULL,
  "amount" TEXT,
  "blockNumber" INTEGER NOT NULL,
  "args" JSONB NOT NULL,
  "recordedBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DisputeEvidence" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "uploader" TEXT NOT NULL,
  "hash" TEXT NOT NULL,
  "mime" TEXT NOT NULL,
  "content" BYTEA NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DisputeEvidence_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "RiskAssessment" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "requestedBy" TEXT NOT NULL,
  "features" JSONB NOT NULL,
  "status" TEXT NOT NULL,
  "riskScore" DOUBLE PRECISION,
  "flagged" BOOLEAN,
  "modelVersion" TEXT,
  "reasons" JSONB NOT NULL,
  "review" "RiskReview" NOT NULL DEFAULT 'PENDING',
  "reviewedBy" TEXT,
  "reviewNote" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RiskAssessment_pkey" PRIMARY KEY ("id")
);

-- AuditLog already exists (Member 4 migration); only add the column Member 3 needs.
ALTER TABLE "AuditLog" ADD COLUMN "detail" JSONB;

CREATE UNIQUE INDEX "PaymentEvent_chainId_transactionHash_logIndex_key" ON "PaymentEvent"("chainId", "transactionHash", "logIndex");
CREATE INDEX "PaymentEvent_orderId_blockNumber_logIndex_idx" ON "PaymentEvent"("orderId", "blockNumber", "logIndex");
CREATE UNIQUE INDEX "DisputeEvidence_orderId_hash_key" ON "DisputeEvidence"("orderId", "hash");
CREATE INDEX "DisputeEvidence_orderId_createdAt_idx" ON "DisputeEvidence"("orderId", "createdAt");
CREATE INDEX "RiskAssessment_review_createdAt_idx" ON "RiskAssessment"("review", "createdAt");
CREATE INDEX "RiskAssessment_orderId_idx" ON "RiskAssessment"("orderId");
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");
