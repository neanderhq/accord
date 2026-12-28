-- A readable PDF about a completed envelope, stored beside the signed files and the receipt.
ALTER TABLE "outputs" DROP CONSTRAINT "output_kind";
--> statement-breakpoint
ALTER TABLE "outputs" ADD CONSTRAINT "output_kind" CHECK ("kind" IN ('signed_pdf','receipt','certificate'));
--> statement-breakpoint
ALTER TABLE "outputs" DROP CONSTRAINT "output_reference";
--> statement-breakpoint
ALTER TABLE "outputs" ADD CONSTRAINT "output_reference" CHECK (("kind" IN ('receipt','certificate') AND "document_id" IS NULL) OR ("kind"='signed_pdf' AND "document_id" IS NOT NULL));
--> statement-breakpoint
CREATE UNIQUE INDEX "output_certificate" ON "outputs" ("envelope_id") WHERE "kind"='certificate';
--> statement-breakpoint
-- How many pages it has, so that it can be shown like a document.
ALTER TABLE "outputs" ADD COLUMN "pages" integer;
