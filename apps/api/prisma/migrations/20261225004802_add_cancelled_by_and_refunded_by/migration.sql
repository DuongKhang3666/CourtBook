-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "cancelled_by" UUID;

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "refunded_by" UUID;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_cancelled_by_fkey" FOREIGN KEY ("cancelled_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_refunded_by_fkey" FOREIGN KEY ("refunded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Written by hand, see the first migration.
-- ---------------------------------------------------------------------------

-- Rows from before this migration keep NULL: nobody wrote down who did it, and a guess would look
-- like a fact. So the checks go one way only: a name needs a time, a time may have no name.
ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_cancelled_by_valid"
    CHECK (cancelled_by IS NULL OR cancelled_at IS NOT NULL);

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_refunded_by_valid"
    CHECK (refunded_by IS NULL OR refunded_at IS NOT NULL);
