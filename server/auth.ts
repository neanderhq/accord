import { randomBytes, randomUUID } from "node:crypto";
import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getAuth as firebaseAuth } from "firebase-admin/auth";
import type { PoolClient } from "pg";
import { hash } from "./crypto";
import { getPool, transaction } from "./db";
import { fail } from "./errors";

type Identity={uid:string;tenant:string;email:string;authTime:number};
type AppUser={id:string;name:string;email:string};

export function authConfiguration() {
  const apiKey=process.env.NEANDER_AUTH_API_KEY,authDomain=process.env.NEANDER_AUTH_DOMAIN;
  const projectId=process.env.NEANDER_AUTH_PROJECT_ID,tenantId=process.env.NEANDER_AUTH_TENANT_ID;
  if(!apiKey||!authDomain||!projectId||!tenantId)fail(503,"AUTH_SETUP_REQUIRED","Neander managed sign-in is still being prepared.");
  let emulatorUrl:string|undefined;
  if(process.env.FIREBASE_AUTH_EMULATOR_HOST){
    const origin=new URL(process.env.BETTER_AUTH_URL??"");
    const emulator=new URL(process.env.ACCORD_TEST_AUTH_EMULATOR_URL??"");
    if(!projectId.startsWith("demo-")||[origin,emulator].some(url=>url.protocol!=="http:"||!["127.0.0.1","localhost"].includes(url.hostname))){
      fail(503,"AUTH_SETUP_REQUIRED","The authentication emulator requires isolated loopback configuration.");
    }
    emulatorUrl=emulator.origin;
  }
  return {apiKey,authDomain,projectId,tenantId,emulatorUrl};
}

export function tenantAuth(){
  const {projectId,tenantId}=authConfiguration();
  const name=`accord-${projectId}`;
  const app=getApps().find(value=>value.name===name)??initializeApp({projectId,credential:applicationDefault()},name);
  return firebaseAuth(app).tenantManager().authForTenant(tenantId);
}

export async function verifyStaffIdentity(idToken:string):Promise<Identity>{
  const {tenantId}=authConfiguration();
  let claims;
  try{claims=await tenantAuth().verifyIdToken(idToken,true);}
  catch(error){
    const code=(error as {code?:string}).code;
    if(code&&["auth/argument-error","auth/invalid-id-token","auth/id-token-expired","auth/id-token-revoked","auth/user-disabled","auth/user-not-found","auth/mismatching-tenant-id","auth/tenant-id-mismatch"].includes(code)){
      fail(401,"INVALID_IDENTITY","Sign in again with your workspace identity.");
    }
    fail(503,"AUTH_PROVIDER_UNAVAILABLE","Managed sign-in is temporarily unavailable. Try again.");
  }
  if(claims.firebase.tenant!==tenantId)fail(403,"TENANT_MISMATCH","This sign-in belongs to another environment.");
  if(!claims.auth_time||Math.abs(Date.now()/1000-claims.auth_time)>300)fail(401,"IDENTITY_STALE","Sign in again to continue.");
  if(!claims.email_verified||!claims.email)fail(403,"EMAIL_VERIFICATION_REQUIRED","Verify your email before continuing.");
  return {uid:claims.uid,tenant:tenantId,email:claims.email.trim().toLowerCase(),authTime:claims.auth_time};
}

// The provider proves the mailbox and stable tenant UID. This table maps that
// UID to the original Accord user ID so existing business records retain ownership.
export async function bindStaff(c:PoolClient,identity:Identity,name?:string):Promise<AppUser>{
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`accord-staff:${identity.email}`]);
  const byIdentity=(await c.query<AppUser>(`SELECT u.id,u.name,u.email FROM "user" u
    JOIN staff_identities s ON s.user_id=u.id WHERE s.tenant_id=$1 AND s.provider_uid=$2`,[identity.tenant,identity.uid])).rows[0];
  if(byIdentity){
    if(byIdentity.email.toLowerCase()!==identity.email)fail(403,"IDENTITY_CHANGED","Ask a company administrator to review this account’s new email address.");
    return byIdentity;
  }
  let profile=(await c.query<AppUser>('SELECT id,name,email FROM "user" WHERE lower(email)=$1 FOR UPDATE',[identity.email])).rows[0];
  if(!profile&&name){
    profile=(await c.query<AppUser>('INSERT INTO "user"(id,name,email,email_verified) VALUES($1,$2,$3,true) RETURNING id,name,email',
      [randomUUID(),name,identity.email])).rows[0];
  }
  if(!profile)fail(403,"MEMBERSHIP_REQUIRED","Set up the first company or accept your company invitation before signing in.");
  const attached=await c.query("INSERT INTO staff_identities(user_id,tenant_id,provider_uid) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
    [profile.id,identity.tenant,identity.uid]);
  if(!attached.rowCount)fail(403,"IDENTITY_CONFLICT","A different managed identity is already linked to this account.");
  return profile;
}

const lifetime=8*60*60;
const cookieName=()=>`accord.${authConfiguration().tenantId}.session`;
function cookieValue(headers:Headers){
  const raw=headers.get("cookie");
  if(!raw)return null;
  const prefix=`${cookieName()}=`;
  const token=raw.split(";").map(value=>value.trim()).find(value=>value.startsWith(prefix))?.slice(prefix.length);
  return token&&/^[A-Za-z0-9_-]{43}$/.test(token)?token:null;
}
function cookie(token:string,age:number){
  const secure=process.env.BETTER_AUTH_URL?.startsWith("https:")?"; Secure":"";
  return `${cookieName()}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`;
}

export async function issueStaffSession(identity:Identity,user?:AppUser){
  const token=randomBytes(32).toString("base64url"),digest=hash(token);
  await transaction(async c=>{
    const profile=user??await bindStaff(c,identity);
    if(!(await c.query("SELECT 1 FROM memberships WHERE user_id=$1 AND active FOR SHARE",[profile.id])).rowCount){
      fail(403,"MEMBERSHIP_REQUIRED","An active company membership is required.");
    }
    await c.query(`INSERT INTO session(id,token,user_id,created_at,updated_at,expires_at,authenticated_at,valid_until)
      VALUES($1,$1,$2,to_timestamp($3),clock_timestamp(),clock_timestamp()+$4*interval '1 second',
        to_timestamp($3),clock_timestamp()+$4*interval '1 second')`,[digest,profile.id,identity.authTime,lifetime]);
  });
  return cookie(token,lifetime);
}

export async function revokeStaffSession(headers:Headers){
  const token=cookieValue(headers);
  if(token)await getPool().query("DELETE FROM session WHERE id=$1",[hash(token)]);
  return cookie("",0);
}

/** Ends every session of one person, here and at the provider. */
export async function endStaffSessions(identity:Identity){
  const bound=(await getPool().query<{user_id:string}>("SELECT user_id FROM staff_identities WHERE tenant_id=$1 AND provider_uid=$2",[identity.tenant,identity.uid])).rows[0];
  if(!bound)fail(403,"MEMBERSHIP_REQUIRED","An active company membership is required.");
  await tenantAuth().revokeRefreshTokens(identity.uid);
  await getPool().query("DELETE FROM session WHERE user_id=$1",[bound.user_id]);
}

async function getSession({headers}:{headers:Headers}){
  const token=cookieValue(headers);
  if(!token)return null;
  const {tenantId}=authConfiguration();
  const row=(await getPool().query<AppUser&{provider_uid:string;authenticated_at:Date}>(`
    SELECT u.id,u.name,u.email,i.provider_uid,s.authenticated_at FROM session s
    JOIN "user" u ON u.id=s.user_id JOIN staff_identities i ON i.user_id=u.id
    WHERE s.id=$1 AND s.authenticated_at IS NOT NULL AND s.valid_until>clock_timestamp() AND i.tenant_id=$2`,[hash(token),tenantId])).rows[0];
  if(!row)return null;
  try{
    const identity=await tenantAuth().getUser(row.provider_uid);
    const minimum=Date.parse(identity.tokensValidAfterTime??"");
    if(identity.disabled||!identity.emailVerified||identity.email?.toLowerCase()!==row.email.toLowerCase()||row.authenticated_at.getTime()<minimum)return null;
    return {user:{id:row.id,name:row.name,email:row.email}};
  }catch(error){
    if((error as {code?:string}).code==="auth/user-not-found")return null;
    fail(503,"AUTH_PROVIDER_UNAVAILABLE","Managed sign-in is temporarily unavailable. Try again.");
  }
}

export function getAuth(){return {api:{getSession}};}
