-- Index first evidence lookups without rewriting existing audit records.
CREATE INDEX audit_first_signer_evidence ON audit_events
  (envelope_id, event, actor, (CASE WHEN event='document_accessed' THEN lower(data->>'documentId') ELSE '' END), created_at, id)
  WHERE event IN ('viewed','signing_accessed','document_accessed','consent','signed');
--> statement-breakpoint
CREATE INDEX audit_receipt_activity ON audit_events
  (envelope_id, (event IN ('sent','sent_verification_only')) DESC, created_at DESC, id DESC)
  WHERE event NOT IN ('viewed','signing_accessed','document_accessed','consent','signed') AND event<>'completed';
