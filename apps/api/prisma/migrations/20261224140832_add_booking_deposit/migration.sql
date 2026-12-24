-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "deposit_amount" INTEGER NOT NULL DEFAULT 0;

-- ---------------------------------------------------------------------------
-- Written by hand, see the first migration.
-- ---------------------------------------------------------------------------

-- Before deposits existed, online customers paid the full amount through VNPay
UPDATE "bookings" SET deposit_amount = total_amount WHERE source = 'ONLINE';

ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_deposit_valid"
    CHECK (deposit_amount >= 0 AND deposit_amount <= total_amount),
  -- ONLINE bookings always have a deposit, WALK_IN and BLOCK never do
  ADD CONSTRAINT "bookings_deposit_online_only"
    CHECK ((source = 'ONLINE') = (deposit_amount > 0));

-- A price of 0 is no longer allowed: there would be no deposit to pay
ALTER TABLE "price_rules"
  DROP CONSTRAINT "price_rules_price_valid",
  ADD CONSTRAINT "price_rules_price_valid"
    CHECK (price_per_hour > 0 AND price_per_hour % 2 = 0);
