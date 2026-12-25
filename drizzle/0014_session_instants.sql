-- Legacy timestamps have no recoverable timezone. Leave existing sessions untouched;
-- require a fresh managed login rather than guessing their authentication instant.
ALTER TABLE "session" ADD COLUMN "authenticated_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "valid_until" timestamp with time zone;
