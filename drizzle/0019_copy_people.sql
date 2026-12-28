-- Several people can get a copy without signing: when the envelope is sent, when everyone has signed, or both times.
ALTER TABLE "completion_copies" ADD COLUMN "id" uuid DEFAULT gen_random_uuid() NOT NULL;
--> statement-breakpoint
-- Emails that were queued before name the copy by its envelope.
UPDATE "completion_copies" SET "id"="envelope_id";
--> statement-breakpoint
ALTER TABLE "completion_copies" DROP CONSTRAINT "completion_copies_pkey";
--> statement-breakpoint
ALTER TABLE "completion_copies" ADD CONSTRAINT "completion_copies_pkey" PRIMARY KEY ("id");
--> statement-breakpoint
ALTER TABLE "completion_copies" ADD COLUMN "name" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "completion_copies" ADD COLUMN "position" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "completion_copies" ADD COLUMN "gets" text DEFAULT 'signed' NOT NULL;
--> statement-breakpoint
ALTER TABLE "completion_copies" ADD CONSTRAINT "completion_copies_gets" CHECK ("gets" IN ('sent','signed','both'));
--> statement-breakpoint
ALTER TABLE "completion_copies" ADD COLUMN "sent_token_hash" text;
--> statement-breakpoint
ALTER TABLE "completion_copies" ADD CONSTRAINT "completion_copies_sent_token_hash_unique" UNIQUE ("sent_token_hash");
--> statement-breakpoint
CREATE INDEX "completion_copies_envelope" ON "completion_copies" ("envelope_id");
