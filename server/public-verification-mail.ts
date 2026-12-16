import type { PoolClient } from "pg";
import { fail } from "./errors";

export const publicVerificationKind = "signing_start_verification";
export const publicVerificationPerTick = 16;
const companyPerMinute = 10;
const pendingMaximum = 3 * publicVerificationPerTick;

function verificationDeliveryBusy(): never {
  fail(503, "VERIFICATION_DELIVERY_BUSY", "Verification email is busy. Try again later or contact the sender.");
}

export async function checkPublicVerificationCapacity(c: PoolClient, companyId?: string) {
  // Serialize admission through commit without holding a pool connection while waiting for another admission.
  const { rows: [admission] } = await c.query<{ locked: boolean }>(
    "SELECT pg_try_advisory_xact_lock(hashtext('accord-public-verification-mail')) AS locked",
  );
  if (!admission.locked) verificationDeliveryBusy();

  if (companyId) {
    const { rows: [recent] } = await c.query<{ deployment: number; company: number }>(
      `SELECT count(*)::int AS deployment, count(*) FILTER (WHERE company_id=$1)::int AS company
       FROM (SELECT company_id FROM delivery_jobs
         WHERE kind='signing_start_verification' AND created_at>=statement_timestamp()-interval '1 minute'
         LIMIT $2) AS recent`,
      [companyId, publicVerificationPerTick],
    );
    if (recent.deployment >= publicVerificationPerTick || recent.company >= companyPerMinute) {
      fail(429, "RATE_LIMIT", "Too many verification emails. Wait one minute and retry.");
    }
  }

  const pending = await c.query(
    `SELECT 1 FROM delivery_jobs WHERE kind='signing_start_verification' AND attempts<5
     AND status IN ('pending','retry','not_configured','disabled','waiting','processing')
     LIMIT $1`,
    [pendingMaximum],
  );
  if (pending.rows.length >= pendingMaximum) verificationDeliveryBusy();
}
