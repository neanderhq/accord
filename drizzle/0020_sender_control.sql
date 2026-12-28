-- The sender's own subject for the email that asks people to sign. Empty means the usual one. It is frozen on sending.
ALTER TABLE "envelopes" ADD COLUMN "subject" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "envelopes" ADD CONSTRAINT "envelope_subject" CHECK (length("subject")<=150);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION esign_freeze_envelope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.state <> 'draft' AND (NEW.title,NEW.routing,NEW.fields,NEW.company_id,NEW.expires_at,NEW.sent_at,NEW.note,NEW.subject,NEW.document_order) IS DISTINCT FROM (OLD.title,OLD.routing,OLD.fields,OLD.company_id,OLD.expires_at,OLD.sent_at,OLD.note,OLD.subject,OLD.document_order) THEN
  RAISE EXCEPTION 'Sent envelope content is frozen';
 END IF;
 IF OLD.state IN ('completed','declined','expired','voided') AND NEW.state IS DISTINCT FROM OLD.state THEN RAISE EXCEPTION 'Terminal envelope cannot reopen'; END IF;
 IF OLD.state='draft' AND NEW.state NOT IN ('draft','sent') THEN RAISE EXCEPTION 'Invalid draft transition'; END IF;
 IF OLD.state<>'draft' AND NEW.state='draft' THEN RAISE EXCEPTION 'Cannot return to draft'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- A deleted template leaves the list. Its row stays, because earlier bulk sends and signing links refer to it.
ALTER TABLE "templates" ADD COLUMN "deleted_at" timestamp with time zone;
--> statement-breakpoint
-- A person who has not answered can also get a new access code while everything else about them stays.
CREATE OR REPLACE FUNCTION esign_freeze_recipient() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_state text;
BEGIN
 SELECT state INTO current_state FROM envelopes WHERE id=CASE WHEN TG_OP='DELETE' THEN OLD.envelope_id ELSE NEW.envelope_id END;
 IF current_state IS DISTINCT FROM 'draft' THEN
  IF TG_OP='INSERT' OR TG_OP='DELETE' THEN RAISE EXCEPTION 'Sent recipient assignments are frozen'; END IF;
  IF (NEW.id,NEW.envelope_id,NEW.routing_order) IS DISTINCT FROM (OLD.id,OLD.envelope_id,OLD.routing_order) THEN RAISE EXCEPTION 'Sent recipient assignments are frozen'; END IF;
  IF (NEW.name,NEW.email,NEW.access_verifier,NEW.reassigned_at) IS DISTINCT FROM (OLD.name,OLD.email,OLD.access_verifier,OLD.reassigned_at) THEN
   IF current_state IS NULL OR current_state NOT IN ('sent','viewed','part-signed') OR OLD.status NOT IN ('pending','viewed')
    OR (OLD.access_verifier IS NOT NULL AND NEW.access_verifier IS NULL)
   THEN RAISE EXCEPTION 'Sent recipient assignments are frozen'; END IF;
   IF (NEW.name,NEW.email) IS NOT DISTINCT FROM (OLD.name,OLD.email) THEN
    -- Only the code is new: the same person goes on where they were.
    IF OLD.access_verifier IS NULL OR (NEW.reassigned_at,NEW.status,NEW.consent_at,NEW.token_hash) IS DISTINCT FROM (OLD.reassigned_at,OLD.status,OLD.consent_at,OLD.token_hash)
    THEN RAISE EXCEPTION 'Sent recipient assignments are frozen'; END IF;
   -- The next person starts afresh, on a link of their own when the address changes, and keeps the need for a code.
   ELSIF NEW.reassigned_at IS NULL OR NEW.reassigned_at<=coalesce(OLD.reassigned_at,'-infinity')
    OR NEW.status<>'pending' OR NEW.consent_at IS NOT NULL
    OR (NEW.email IS DISTINCT FROM OLD.email AND NEW.token_hash IS NOT DISTINCT FROM OLD.token_hash)
   THEN RAISE EXCEPTION 'Sent recipient assignments are frozen'; END IF;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
