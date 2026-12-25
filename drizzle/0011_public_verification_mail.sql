CREATE INDEX "public_verification_mail_created" ON "delivery_jobs" ("created_at")
  WHERE "kind"='signing_start_verification';
--> statement-breakpoint
CREATE INDEX "public_verification_mail_pending" ON "delivery_jobs" ("id")
  WHERE "kind"='signing_start_verification' AND "attempts"<5
    AND "status" IN ('pending','retry','not_configured','disabled','waiting','processing');
