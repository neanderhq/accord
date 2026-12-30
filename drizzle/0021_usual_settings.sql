-- A person's own photo: a small JPEG. Without one their initials stand there.
CREATE TABLE "user_pictures" (
	"user_id" text PRIMARY KEY NOT NULL REFERENCES "user"("id") ON DELETE cascade,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL UNIQUE,
	"bytes" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_pictures_size" CHECK (octet_length("bytes") BETWEEN 1 AND 131072)
);
--> statement-breakpoint
-- The public address of the logo, for emails and pages without a sign-in. It is not the number of the company.
ALTER TABLE "company_settings" ADD COLUMN "logo_id" uuid DEFAULT gen_random_uuid() NOT NULL;
--> statement-breakpoint
ALTER TABLE "company_settings" ADD CONSTRAINT "company_settings_logo_id_unique" UNIQUE("logo_id");
--> statement-breakpoint
-- Which emails about their own envelopes a person wants. Everybody starts with all of them, as before.
ALTER TABLE "memberships" ADD COLUMN "email_signed" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "email_finished" boolean DEFAULT true NOT NULL;
