-- Existing first-access rows serve as coalescing records. Preserve all historical rows.
CREATE INDEX audit_recipient_receipt ON audit_events
  (envelope_id, actor, event, (CASE WHEN event='document_accessed' THEN lower(data->>'documentId') ELSE '' END), created_at, id)
  WHERE event IN ('viewed','consent','signed','signing_accessed','document_accessed');
--> statement-breakpoint
CREATE INDEX audit_receipt_activity ON audit_events
  (envelope_id, (event IN ('sent','sent_verification_only')) DESC, created_at DESC, id DESC)
  WHERE event NOT IN ('viewed','consent','signed','signing_accessed','document_accessed') AND event<>'completed';
