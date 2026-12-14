-- CreateEnum
CREATE TYPE "EligibleReservationStatus" AS ENUM ('CREATED', 'PICKED_UP', 'CANCELLED', 'EXPIRED', 'REFUSED');

-- AlterTable
ALTER TABLE "eligible_reservations" ADD COLUMN "status" "EligibleReservationStatus" NOT NULL DEFAULT 'CREATED';

-- Preserve existing picked-up reservations when migrating from pickedUp boolean
UPDATE "eligible_reservations" SET "status" = 'PICKED_UP' WHERE "pickedUp" = true;

-- CreateIndex
CREATE INDEX "eligible_reservations_customerId_shopId_status_idx" ON "eligible_reservations"("customerId", "shopId", "status");
