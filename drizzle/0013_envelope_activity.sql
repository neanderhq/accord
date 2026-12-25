CREATE INDEX audit_envelope_activity ON audit_events (envelope_id, created_at DESC, id DESC);
