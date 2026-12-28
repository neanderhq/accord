-- A sender can fix the name or address of somebody who has not signed, or ask a colleague instead.
-- What the earlier person opened or agreed to never counts for the next one: only events since this moment do.
ALTER TABLE "recipients" ADD COLUMN "reassigned_at" timestamp with time zone;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION esign_freeze_recipient() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_state text;
BEGIN
 SELECT state INTO current_state FROM envelopes WHERE id=CASE WHEN TG_OP='DELETE' THEN OLD.envelope_id ELSE NEW.envelope_id END;
 IF current_state IS DISTINCT FROM 'draft' THEN
  IF TG_OP='INSERT' OR TG_OP='DELETE' THEN RAISE EXCEPTION 'Sent recipient assignments are frozen'; END IF;
  IF (NEW.id,NEW.envelope_id,NEW.routing_order) IS DISTINCT FROM (OLD.id,OLD.envelope_id,OLD.routing_order) THEN RAISE EXCEPTION 'Sent recipient assignments are frozen'; END IF;
  IF (NEW.name,NEW.email,NEW.access_verifier,NEW.reassigned_at) IS DISTINCT FROM (OLD.name,OLD.email,OLD.access_verifier,OLD.reassigned_at) THEN
   -- The next person starts afresh, on a link of their own when the address changes, and keeps the need for a code.
   IF current_state IS NULL OR current_state NOT IN ('sent','viewed','part-signed') OR OLD.status NOT IN ('pending','viewed')
    OR (NEW.name,NEW.email) IS NOT DISTINCT FROM (OLD.name,OLD.email)
    OR NEW.reassigned_at IS NULL OR NEW.reassigned_at<=coalesce(OLD.reassigned_at,'-infinity')
    OR NEW.status<>'pending' OR NEW.consent_at IS NOT NULL
    OR (NEW.email IS DISTINCT FROM OLD.email AND NEW.token_hash IS NOT DISTINCT FROM OLD.token_hash)
    OR (OLD.access_verifier IS NOT NULL AND NEW.access_verifier IS NULL)
   THEN RAISE EXCEPTION 'Sent recipient assignments are frozen'; END IF;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- Consent stays with the person who gave it: it is cleared only when somebody else takes over, which the guard above checks.
CREATE OR REPLACE FUNCTION esign_recipient_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status IN ('signed','declined') AND (NEW.status,NEW.values,NEW.consent_at,NEW.signed_at,NEW.submission_key,NEW.submission_hash) IS DISTINCT FROM (OLD.status,OLD.values,OLD.consent_at,OLD.signed_at,OLD.submission_key,OLD.submission_hash) THEN
  RAISE EXCEPTION 'Recipient evidence is immutable after submission';
 END IF;
 IF OLD.consent_at IS NOT NULL AND NEW.consent_at IS DISTINCT FROM OLD.consent_at AND NEW.reassigned_at IS NOT DISTINCT FROM OLD.reassigned_at THEN RAISE EXCEPTION 'Consent cannot be rewritten'; END IF;
 RETURN NEW;
END $$;
