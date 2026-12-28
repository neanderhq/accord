import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authConfiguration, bindStaff, verifyStaffIdentity } from "./auth";
import { getPool, transaction } from "./db";
import { fail } from "./errors";
import { consumeLimit } from "./features";
import { publisherEmail } from "./publisher";

const emailInput = z.string().trim().toLowerCase().email().max(254);
const setupInput=z.object({
  action:z.literal("claim"),
  company:z.string().trim().min(1).max(100),
  name:z.string().trim().min(1).max(100),
  email:emailInput,
  code:z.string().min(1).max(2048),
  password:z.string().min(12).max(128),
});
const requestInput = z.object({ action: z.literal("request-link"), email: emailInput });
const existingCompany = "SELECT 1 FROM companies WHERE id<>'aaca0000-0000-4000-8000-000000000001' LIMIT 1";

export const companyExists=async()=>!!(await getPool().query(existingCompany)).rowCount;
// Nobody could sign in yet. People may already use the sample company, so it counts here.
export const nobodyYet=async()=>!(await getPool().query(`(${existingCompany}) UNION ALL (SELECT 1 FROM staff_identities LIMIT 1)`)).rowCount;

async function identityRequest(action: string, input: Record<string, unknown>) {
  const { apiKey, tenantId, emulatorUrl } = authConfiguration();
  const authority = emulatorUrl ? emulatorUrl + "/identitytoolkit.googleapis.com" : "https://identitytoolkit.googleapis.com";
  try {
    return await fetch(`${authority}/v1/accounts:${action}?key=${encodeURIComponent(apiKey)}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...input, tenantId }), redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    fail(503, "AUTH_PROVIDER_UNAVAILABLE", "Managed sign-in is temporarily unavailable. Try again.");
  }
}

async function verifiedToken(action: string, input: Record<string, unknown>) {
  const response = await identityRequest(action, input);
  if (response.status >= 500) fail(503, "AUTH_PROVIDER_UNAVAILABLE", "Managed sign-in is temporarily unavailable. Try again.");
  if (!response.ok) fail(401, "INVALID_IDENTITY", "The sign-in link is invalid or expired. Request a new link.");
  const data = await response.json();
  if (typeof data?.idToken !== "string") fail(503, "AUTH_PROVIDER_UNAVAILABLE", "Managed sign-in is temporarily unavailable. Try again.");
  return data.idToken as string;
}

export async function setupCompany(input:unknown,meta:{ip?:string;ua?:string}={}){
  const value = z.discriminatedUnion("action", [requestInput, setupInput]).parse(input);
  if (value.action === "request-link") {
    await consumeLimit("first-company-link", 5);
    if (await companyExists()) fail(409, "SETUP_COMPLETE", "A company already exists. Ask an administrator for an invitation.");
    if (value.email === await publisherEmail()) {
      const next = new URL("/login?entry=setup", process.env.BETTER_AUTH_URL);
      const result = await identityRequest("sendOobCode", {
        requestType: "EMAIL_SIGNIN", email: value.email, continueUrl: next.href, canHandleCodeInApp: true,
      });
      if (!result.ok) fail(503, "AUTH_PROVIDER_UNAVAILABLE", "Sign-in links are temporarily unavailable.");
    }
    return { requested: true } as const;
  }
  await consumeLimit("first-company-setup",5);
  if (value.email !== await publisherEmail()) fail(403, "PUBLISHER_MISMATCH", "Use the email address you published with in Neander.");
  const token = await verifiedToken("signInWithEmailLink", { email: value.email, oobCode: value.code });
  const linked = await verifyStaffIdentity(token);
  if (linked.email !== value.email) fail(403, "PUBLISHER_MISMATCH", "Use the email address you published with in Neander.");
  return transaction(async c=>{
    await c.query("LOCK TABLE companies IN SHARE ROW EXCLUSIVE MODE");
    // The historical template sample is separate and does not consume a real company claim.
    if((await c.query(existingCompany)).rowCount){
      fail(409,"SETUP_COMPLETE","A company already exists. Ask an administrator for an invitation.");
    }
    await verifiedToken("update", { idToken: token, password: value.password, returnSecureToken: true });
    const identity = await verifyStaffIdentity(await verifiedToken("signInWithPassword", {
      email: value.email, password: value.password, returnSecureToken: true,
    }));
    if (identity.uid !== linked.uid || identity.email !== linked.email) fail(403, "PUBLISHER_MISMATCH", "Sign in again to finish setup.");
    const companyId=randomUUID();
    const user=await bindStaff(c,identity,value.name);
    await c.query("INSERT INTO companies(id,name) VALUES($1,$2)",[companyId,value.company]);
    await c.query("INSERT INTO memberships(company_id,user_id,role) VALUES($1,$2,'admin')",[companyId,user.id]);
    await c.query("INSERT INTO audit_events(company_id,actor,event,ip,ua,data) VALUES($1,$2,'first_workspace_created',$3,$4,'{}'::jsonb)",
      [companyId,user.id,meta.ip??null,meta.ua??null]);
    return {identity,user};
  });
}
