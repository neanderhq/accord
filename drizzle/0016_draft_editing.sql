-- A note to the people who sign, and the order the sender gave the files. Both are frozen on sending.
ALTER TABLE "envelopes" ADD COLUMN "note" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "envelopes" ADD CONSTRAINT "envelope_note" CHECK (length("note")<=500);
--> statement-breakpoint
-- Files that are not listed here follow the listed ones, oldest first.
ALTER TABLE "envelopes" ADD COLUMN "document_order" uuid[] DEFAULT '{}' NOT NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION esign_freeze_envelope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.state <> 'draft' AND (NEW.title,NEW.routing,NEW.fields,NEW.company_id,NEW.expires_at,NEW.sent_at,NEW.note,NEW.document_order) IS DISTINCT FROM (OLD.title,OLD.routing,OLD.fields,OLD.company_id,OLD.expires_at,OLD.sent_at,OLD.note,OLD.document_order) THEN
  RAISE EXCEPTION 'Sent envelope content is frozen';
 END IF;
 IF OLD.state IN ('completed','declined','expired','voided') AND NEW.state IS DISTINCT FROM OLD.state THEN RAISE EXCEPTION 'Terminal envelope cannot reopen'; END IF;
 IF OLD.state='draft' AND NEW.state NOT IN ('draft','sent') THEN RAISE EXCEPTION 'Invalid draft transition'; END IF;
 IF OLD.state<>'draft' AND NEW.state='draft' THEN RAISE EXCEPTION 'Cannot return to draft'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- A stored file still never changes. It can be removed only while its envelope is a draft.
DROP TRIGGER document_immutable ON documents;
--> statement-breakpoint
CREATE TRIGGER document_immutable BEFORE UPDATE OR TRUNCATE ON documents FOR EACH STATEMENT EXECUTE FUNCTION esign_immutable();
--> statement-breakpoint
DROP TRIGGER source_immutable ON source_files;
--> statement-breakpoint
CREATE TRIGGER source_immutable BEFORE UPDATE OR TRUNCATE ON source_files FOR EACH STATEMENT EXECUTE FUNCTION esign_immutable();
--> statement-breakpoint
CREATE FUNCTION esign_remove_draft_file() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE eid uuid;
BEGIN
 IF TG_TABLE_NAME='documents' THEN eid:=OLD.envelope_id; ELSE SELECT envelope_id INTO eid FROM documents WHERE id=OLD.document_id; END IF;
 -- The lock keeps the envelope from being sent while the file goes away.
 PERFORM 1 FROM envelopes WHERE id=eid AND state='draft' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Files can only be removed from drafts'; END IF;
 RETURN OLD;
END $$;
--> statement-breakpoint
CREATE TRIGGER draft_file_removal BEFORE DELETE ON documents FOR EACH ROW EXECUTE FUNCTION esign_remove_draft_file();
--> statement-breakpoint
CREATE TRIGGER draft_source_removal BEFORE DELETE ON source_files FOR EACH ROW EXECUTE FUNCTION esign_remove_draft_file();
