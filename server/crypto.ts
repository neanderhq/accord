import { randomBytes, createHash, createHmac, scryptSync, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { fail } from "./errors";

export type RecipientLinkKind = "sign" | "complete";

export function recipientLinkSecret() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) fail(503, "SECRET_REQUIRED", "Configure the stable authentication secret before opening private links.");
  return secret;
}

function recipientLinkTag(kind: RecipientLinkKind, nonce: Buffer, secret: string) {
  return createHmac("sha256", secret).update(`accord:recipient-link:v1:${kind}:`).update(nonce).digest().subarray(0, 16);
}

// Keep the existing 43-character URL format. The tag admits the request to
// lookup only; the stored credential and all authorization checks still apply.
export function newRecipientLink(kind: RecipientLinkKind) {
  const nonce = randomBytes(16);
  return Buffer.concat([nonce, recipientLinkTag(kind, nonce, recipientLinkSecret())]).toString("base64url");
}

// Tell the compatibility trigger this exact digest already has an admission tag.
// The setting is transaction-local, so older workers still index untagged writes.
export async function recipientLinkDigest(c: PoolClient, token: string) {
  const digest = hash(token);
  await c.query("SELECT set_config('accord.tagged_recipient_digest', $1, true)", [digest]);
  return digest;
}

export function hasRecipientLinkTag(kind: RecipientLinkKind, token: string, secret: string) {
  const bytes = Buffer.from(token, "base64url");
  return bytes.length === 32 && bytes.toString("base64url") === token &&
    timingSafeEqual(bytes.subarray(16), recipientLinkTag(kind, bytes.subarray(0, 16), secret));
}
export const hash = (v: string | Uint8Array) => createHash("sha256").update(v).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");
export function verifier(code: string) { const salt = randomBytes(16).toString("hex"); return salt + ":" + scryptSync(code, salt, 32).toString("hex"); }
export function verifyCode(code: string, value: string) { const [salt, h] = value.split(":"); if (!/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(value) || code.length > 64) return false; return timingSafeEqual(scryptSync(code, salt, 32), Buffer.from(h, "hex")); }
