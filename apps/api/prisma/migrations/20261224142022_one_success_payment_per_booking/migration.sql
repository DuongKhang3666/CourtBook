-- Written by hand, see the first migration.

-- A booking is paid at most once. When a customer pays twice, the second payment becomes
-- REFUND_PENDING (section 6.2 of PROJECT_SPEC.md). FAILED and other attempts are not limited.
CREATE UNIQUE INDEX "payments_one_success_per_booking"
  ON "payments" ("booking_id") WHERE status = 'SUCCESS';
