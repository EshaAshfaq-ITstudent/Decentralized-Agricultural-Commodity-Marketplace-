ALTER TYPE "InspectionStatus" ADD VALUE 'REJECTED';

ALTER TABLE "Inspection"
  ADD COLUMN "remarks" TEXT,
  ADD COLUMN "evidence" BYTEA,
  ADD COLUMN "evidenceMime" TEXT,
  ADD COLUMN "prediction" JSONB;
