import { createHmac } from "node:crypto";
import { hasRecipientLinkTag, recipientLinkSecret, type RecipientLinkKind } from "./crypto";
import { getPool } from "./db";
import { fail } from "./errors";

const windowMs = 60_000;
const unknownBuckets = Array.from({ length: 10 }, () => ({ resetsAt: 0, count: 0 }));
const unknownLimit = 120;

// Unknown credentials never allocate database rows. Each worker needs only
// ten counters, regardless of how many distinct credentials it receives.
export function allowUnknownRecipientLink(token: string, secret: string) {
  const shard = createHmac("sha256", secret).update("accord:public-link-lookup:" + token).digest().readUInt32BE(0);
  const bucket = unknownBuckets[shard % unknownBuckets.length];
  const now = Date.now();
  if (now >= bucket.resetsAt) {
    bucket.resetsAt = now + windowMs;
    bucket.count = 0;
  }
  if (bucket.count >= unknownLimit) return false;
  bucket.count++;
  return true;
}

type RecipientDigests = Record<RecipientLinkKind, Set<string>>;
let nextRefresh = 0;
let refresh: Promise<RecipientDigests> | undefined;
let lastSnapshot: RecipientDigests | undefined;

async function loadRecipientDigests(): Promise<RecipientDigests> {
  const digests: RecipientDigests = { sign: new Set(), complete: new Set() };
  const { rows } = await getPool().query<{ kind: RecipientLinkKind; digest: string }>(`
    SELECT 'sign' AS kind, token_hash AS digest FROM recipients WHERE token_hash IS NOT NULL
    UNION ALL
    SELECT 'complete', token_hash FROM completion_links WHERE expires_at > statement_timestamp()
    UNION ALL
    SELECT 'complete', token_hash FROM completion_copies
      WHERE token_hash IS NOT NULL AND revoked_at IS NULL AND expires_at > statement_timestamp()
  `);
  for (const row of rows) digests[row.kind].add(row.digest);
  return digests;
}

// Old URLs carry no verifiable tag. Refresh one shared digest snapshot per
// worker per window, including on failure. No query takes a request's token.
// An older snapshot is safe during a failed refresh because access is still
// checked against the current credential tables.
function recipientDigests() {
  if (!refresh || performance.now() >= nextRefresh) {
    nextRefresh = Infinity;
    refresh = loadRecipientDigests().then(digests => {
      lastSnapshot = digests;
      return digests;
    }).catch(() => {
      if (lastSnapshot) return lastSnapshot;
      fail(503, "LINK_LOOKUP_UNAVAILABLE", "Private links are temporarily unavailable. Try again shortly.");
    }).finally(() => {
      nextRefresh = performance.now() + windowMs;
    });
  }
  return refresh;
}

export async function admitUnattributedRecipientLink(kind: RecipientLinkKind, token: string, digest: string) {
  const secret = recipientLinkSecret();
  if (hasRecipientLinkTag(kind, token, secret) || (await recipientDigests())[kind].has(digest)) return true;
  if (!allowUnknownRecipientLink(token, secret)) {
    fail(429, "RATE_LIMIT", "Too many requests. Wait one minute before trying again.");
  }
  return false;
}
