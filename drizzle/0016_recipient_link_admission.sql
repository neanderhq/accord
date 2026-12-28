-- Fixed-size membership summary. A match only permits a normal credential lookup.
-- Keep bits on removal: an obsolete match cannot authorize an obsolete credential.
CREATE TABLE recipient_link_admission (
  kind text NOT NULL CHECK (kind IN ('sign', 'complete')),
  shard smallint NOT NULL CHECK (shard BETWEEN 0 AND 255),
  bits bit(16384) NOT NULL,
  PRIMARY KEY (kind, shard)
);
--> statement-breakpoint
CREATE FUNCTION recipient_link_admission_shard(digest text) RETURNS smallint
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT get_byte(decode(digest, 'hex'), 0)::smallint
$$;
--> statement-breakpoint
CREATE FUNCTION recipient_link_admission_mask(digest text) RETURNS bit(16384)
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  bytes bytea := decode(digest, 'hex');
  bits bit(16384) := 0::bit(16384);
  position integer;
BEGIN
  FOR i IN 0..5 LOOP
    position := (get_byte(bytes, 1 + 2*i)*256 + get_byte(bytes, 2 + 2*i)) & 16383;
    bits := set_bit(bits, position, 1);
  END LOOP;
  RETURN bits;
END;
$$;
--> statement-breakpoint
-- Build the summary once during migration. Lock out old writers until the
-- triggers are installed so a link issued during rollout cannot be omitted.
LOCK TABLE recipients, completion_links, completion_copies IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
INSERT INTO recipient_link_admission (kind, shard, bits)
SELECT kind, recipient_link_admission_shard(digest), bit_or(recipient_link_admission_mask(digest))
FROM (
  SELECT 'sign' AS kind, token_hash AS digest FROM recipients WHERE token_hash IS NOT NULL
  UNION ALL
  SELECT 'complete', token_hash FROM completion_links WHERE expires_at > statement_timestamp()
  UNION ALL
  SELECT 'complete', token_hash FROM completion_copies
    WHERE token_hash IS NOT NULL AND revoked_at IS NULL AND expires_at > statement_timestamp()
) AS links
WHERE digest ~ '^[0-9a-f]{64}$'
GROUP BY kind, recipient_link_admission_shard(digest);
--> statement-breakpoint
CREATE FUNCTION record_recipient_link_admission() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.token_hash IS NULL OR NEW.token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.token_hash IS NOT DISTINCT FROM NEW.token_hash THEN
    RETURN NEW;
  END IF;
  IF NEW.token_hash = current_setting('accord.tagged_recipient_digest', true) THEN
    RETURN NEW;
  END IF;
  INSERT INTO recipient_link_admission (kind, shard, bits)
  VALUES (TG_ARGV[0], recipient_link_admission_shard(NEW.token_hash), recipient_link_admission_mask(NEW.token_hash))
  ON CONFLICT (kind, shard) DO UPDATE SET bits = recipient_link_admission.bits | EXCLUDED.bits;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER recipient_link_admission_sign
AFTER INSERT OR UPDATE OF token_hash ON recipients
FOR EACH ROW EXECUTE FUNCTION record_recipient_link_admission('sign');
--> statement-breakpoint
CREATE TRIGGER recipient_link_admission_complete
AFTER INSERT OR UPDATE OF token_hash ON completion_links
FOR EACH ROW EXECUTE FUNCTION record_recipient_link_admission('complete');
--> statement-breakpoint
CREATE TRIGGER recipient_link_admission_copy
AFTER INSERT OR UPDATE OF token_hash ON completion_copies
FOR EACH ROW EXECUTE FUNCTION record_recipient_link_admission('complete');
