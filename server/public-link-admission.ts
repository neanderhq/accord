import { createHmac } from "node:crypto";
import { hasRecipientLinkTag, recipientLinkSecret, type RecipientLinkKind } from "./crypto";
import { getPool } from "./db";
import { fail } from "./errors";

const windowMs = 60_000;
const unknownBuckets = Array.from({ length: 10 }, () => ({ resetsAt: 0, count: 0 }));
const unknownLimit = 120;
const maxLegacyLookups = 2;
const maxKnownMisses = 256;
// Keep false-positive probes from occupying the whole application connection pool.
let legacyLookups = 0;
const knownMisses = new Map<string, number>();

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

type LinkSummary = Record<RecipientLinkKind, (Buffer | undefined)[]>;
const shardCount = 256;
const bitsPerShard = 16_384;
let refresh: Promise<LinkSummary> | undefined;
let lastSummary: LinkSummary | undefined;
let nextRefresh = 0;

async function loadLinkSummary(): Promise<LinkSummary> {
  const summary: LinkSummary = {sign: new Array(shardCount), complete: new Array(shardCount)};
  // The primary key and constraints cap the transfer at 512 rows and 1 MiB
  // of bitmap data, independently of retained signing history.
  const { rows } = await getPool().query<{kind: RecipientLinkKind; shard: number; bits: Buffer}>(`
    SELECT kind, shard, pg_catalog.varbit_send(bits) AS bits FROM recipient_link_admission
  `);
  for (const row of rows) summary[row.kind][row.shard] = row.bits.subarray(4); // Skip the bit length.
  return summary;
}

// Coalesce refreshes across both routes. An older summary is safe while
// refreshing because lookup and authorization still use current credentials.
function linkSummary() {
  if (!refresh || performance.now() >= nextRefresh) {
    nextRefresh = Infinity;
    refresh = loadLinkSummary().then(summary => {
      lastSummary = summary;
      return summary;
    }).catch(() => {
      if (lastSummary) return lastSummary;
      fail(503, "LINK_LOOKUP_UNAVAILABLE", "Private links are temporarily unavailable. Try again shortly.");
    }).finally(() => {
      nextRefresh = performance.now() + windowMs;
    });
  }
  return refresh;
}

function mayIncludeLink(summary: LinkSummary, kind: RecipientLinkKind, digest: string) {
  const bytes = Buffer.from(digest, "hex");
  const shard = summary[kind][bytes[0]];
  if (!shard) return false;
  for (let i = 0; i < 6; i++) {
    const position = bytes.readUInt16BE(1 + 2 * i) & (bitsPerShard - 1);
    if ((shard[position >>> 3] & (128 >>> (position & 7))) === 0) return false;
  }
  return true;
}

export async function resolveUnattributedRecipientLink<T>(
  kind: RecipientLinkKind, token: string, digest: string, lookup: () => Promise<T | undefined>,
) {
  const secret = recipientLinkSecret();
  if (hasRecipientLinkTag(kind, token, secret)) return lookup();

  const key = kind + ":" + digest;
  const now = performance.now();
  if ((knownMisses.get(key) ?? 0) <= now && mayIncludeLink(await linkSummary(), kind, digest)) {
    if (legacyLookups >= maxLegacyLookups) {
      fail(503, "LINK_LOOKUP_UNAVAILABLE", "Private links are temporarily busy. Try again shortly.");
    }
    legacyLookups++;
    try {
      const result = await lookup();
      if (result !== undefined) return result;
      knownMisses.delete(key);
      if (knownMisses.size >= maxKnownMisses) knownMisses.delete(knownMisses.keys().next().value!);
      knownMisses.set(key, now + windowMs);
      // A previously issued link may have expired or been revoked after this
      // summary was written. Preserve the invalid-link response on lookup.
      return;
    } finally {
      legacyLookups--;
    }
  }
  if (!allowUnknownRecipientLink(token, secret)) {
    fail(429, "RATE_LIMIT", "Too many requests. Wait one minute before trying again.");
  }
}
