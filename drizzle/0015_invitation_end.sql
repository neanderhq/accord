-- Why an invitation can no longer be used. Empty for invitations that ended before this column existed.
ALTER TABLE "action_tokens" ADD COLUMN "ended" text;
--> statement-breakpoint
ALTER TABLE "action_tokens" ADD CONSTRAINT "action_token_ended" CHECK ("ended" IN ('accepted','replaced','cancelled','access_changed'));
