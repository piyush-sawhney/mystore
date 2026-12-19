-- End of the actual service (excluding the cleanup/travel buffer) so receipts
-- can print "9:00 - 9:45" instead of the blocked span "9:00 - 10:00".
ALTER TABLE slot_bookings
    ADD COLUMN service_ends_at timestamptz;
