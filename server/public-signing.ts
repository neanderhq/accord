import { createHmac, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { mailConfigured, publicOrigin, queueMail } from "./automation";
import { hash, newToken } from "./crypto";
import { getPool, transaction } from "./db";
import { AppError, fail } from "./errors";
import { consumeLimit, copyTemplateDraft } from "./features";
import { checkPublicVerificationCapacity, publicVerificationKind } from "./public-verification-mail";
import { deliveryStatus, externalRecipient, singleSignerTemplate } from "./template-send";
import { audit, freezeDraft, member, type Principal } from "./workflow";

type Publication = {
  id:string; company_id:string; owner_id:string; template_id:string;
  template_fingerprint:string; title:string; active:boolean;
};
type Visitor = Pick<Principal,"ip"|"ua">;
const redemptionLimits = {
  copiedBytes: 64 * 1024 * 1024,
  companyBytes: 256 * 1024 * 1024,
  mailboxClaims: 3,
};
const storageOverrides = z.record(z.uuid(), z.number().int().min(1).max(4 * 1024 * 1024 * 1024));

function companyStorageLimit(companyId: string) {
  const overrides = process.env.ACCORD_PUBLIC_SIGNING_QUOTA_BYTES;
  if (overrides) {
    try {
      const parsed = storageOverrides.safeParse(JSON.parse(overrides));
      if (parsed.success) {
        const canonicalId = companyId.toLowerCase();
        const matching = Object.entries(parsed.data).filter(([id]) => id.toLowerCase() === canonicalId);
        if (matching.length) return Math.min(...matching.map(([, bytes]) => bytes));
      }
    } catch {
      // An invalid optional override leaves the default limit in force.
    }
  }
  return redemptionLimits.companyBytes;
}
const idInput=z.uuid();
const tokenInput=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const maxPendingTitleLookups = 2;
const maxWaitingTitleLookups = 4;
const maxWaitingAnonymousTitles = 2;
const maxAnonymousTitleReaders = 4;
const maxPendingPublicationProbes = 3;
const maxWaitingPublicationProbes = 4;
const maxActivePublicLookups = 4;
const knownPublicationLimit = 256;
const knownPublicationAge = 5 * 60_000;
const knownPublicationIds = new Map<string, number>();
let activePublicationProbes = 0;
let pendingTitleLookups = 0;
let anonymousTitleLookup = false;
const outstandingTitleClients = new Set<string>();
const anonymousTitles = new Map<string, { readers: number; result: Promise<{ title: string }> }>();
const waitingTitleLookups = new Map<string, { anonymous: boolean; admit: () => void }>();
const waitingPublicationProbes = new Set<() => void>();
const publishInput=z.discriminatedUnion("action",[
  z.object({action:z.literal("publish"),templateId:idInput,title:z.string().trim().min(1).max(120)}),
  z.object({action:z.literal("disable"),linkId:idInput}),
]);

async function requireAdmin(c:PoolClient,p:Principal,lock=true) {
  if((await member(c,p,false,lock)).role!=="admin")fail(403,"ADMIN_REQUIRED","Only administrators can manage signing links.");
}

function signingTitleHint(id: string) {
  const secret=process.env.BETTER_AUTH_SECRET;
  if(!secret||secret.length<32)return;
  return createHmac('sha256',secret).update('accord:public-signing-title:'+id).digest('base64url');
}

function validTitleHint(id: string, supplied: string | null) {
  if(!supplied||!tokenInput.safeParse(supplied).success)return false;
  const expected=signingTitleHint(id);
  return Boolean(expected&&timingSafeEqual(Buffer.from(expected),Buffer.from(supplied)));
}

async function list(c:PoolClient,companyId:string) {
  const {rows}=await c.query<Publication & {template_name:string;publisher_active:boolean}>(
    `SELECT l.id,l.template_id,l.title,l.active,t.name AS template_name,
      coalesce(m.active AND m.role='admin',false) AS publisher_active
      FROM published_signing_links l JOIN templates t ON t.id=l.template_id
      LEFT JOIN memberships m ON m.company_id=l.company_id AND m.user_id=l.owner_id
      WHERE l.company_id=$1 AND t.deleted_at IS NULL ORDER BY l.created_at DESC,l.id`,[companyId],
  );
  return rows.map(link=>({...link,titleHint:link.active&&link.publisher_active?signingTitleHint(link.id):undefined}));
}
export async function listPublications(p:Principal) {
  return transaction(async c=>{await requireAdmin(c,p);return list(c,p.companyId);});
}
async function cancelPending(c:PoolClient,linkId:string) {
  await c.query("UPDATE signing_link_claims SET cancelled_at=clock_timestamp() WHERE link_id=$1 AND used_at IS NULL AND cancelled_at IS NULL",[linkId]);
}
// A visitor has to confirm an email address first, which only a development copy can do without email.
const testVerification=()=>process.env.NODE_ENV!=="production"&&process.env.TEAM_ESIGN_DEV_DATABASE==="1"&&process.env.DEV_VERIFICATION_LINKS==="1";
export const verificationPossible=()=>testVerification()||mailConfigured();
export async function managePublication(p:Principal,input:unknown) {
  const v=publishInput.parse(input);
  if(v.action==="publish"&&!verificationPossible())fail(409,"EMAIL_OFF","A signing link needs email, because visitors confirm their address first. Publish it once email is turned on.");
  const publications=await transaction(async c=>{
    // Match team administration's company-first order when changing publisher authority.
    // Allow foreign-key checks for new delivery jobs while the company row is locked.
    await c.query("SELECT id FROM companies WHERE id=$1 FOR NO KEY UPDATE",[p.companyId]);
    await requireAdmin(c,p);
    if(v.action==="disable"){
      const changed=(await c.query("UPDATE published_signing_links SET active=false WHERE id=$1 AND company_id=$2 RETURNING id",[v.linkId,p.companyId])).rows[0];
      if(!changed)fail(404,"NOT_FOUND","Signing link not found.");
      await cancelPending(c,changed.id);
      await audit(c,{company_id:p.companyId},p,"signing_link_disabled",{linkId:changed.id});
    }else{
      // A link may not exist yet. Serialize publishes before taking the link and template locks.
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`publish-signing:${p.companyId}:${v.templateId}`]);
      const existing=(await c.query<Publication>("SELECT * FROM published_signing_links WHERE company_id=$1 AND template_id=$2 FOR UPDATE",[p.companyId,v.templateId])).rows[0];
      const template=await singleSignerTemplate(c,p,v.templateId);
      if(existing?.active&&existing.owner_id===p.userId&&existing.title===v.title&&existing.template_fingerprint===template.fingerprint)return list(c,p.companyId);
      const values=[p.companyId,p.userId,template.id,template.fingerprint,v.title];
      const saved=(await c.query(
        `INSERT INTO published_signing_links(company_id,owner_id,template_id,template_fingerprint,title)
         VALUES($1,$2,$3,$4,$5) ON CONFLICT(template_id) DO UPDATE SET
         owner_id=excluded.owner_id,template_fingerprint=excluded.template_fingerprint,title=excluded.title,active=true RETURNING id`,values,
      )).rows[0];
      await cancelPending(c,saved.id);
      await audit(c,{company_id:p.companyId},p,"signing_link_published",{linkId:saved.id,templateId:template.id});
    }
    return list(c,p.companyId);
  });
  if(v.action==='disable')knownPublicationIds.delete(v.linkId.toLowerCase());
  else {
    const published=publications.find(link=>link.template_id===v.templateId&&link.active);
    if(published)rememberPublication(published.id);
  }
  return publications;
}

function closed():never {
  return fail(410,"SIGNING_LINK_CLOSED","This signing link is unavailable. Ask the sender for an active link.");
}
function invalid():never {
  return fail(410,"VERIFICATION_INVALID","This verification link expired, was used, or was withdrawn. Request a new email from the signing page.");
}

async function currentPublication(c:PoolClient,id:string,visitor:Visitor,lock=true) {
  const link=(await c.query<Publication>(`SELECT * FROM published_signing_links WHERE id=$1${lock?" FOR UPDATE":""}`,[id])).rows[0];
  if(!link?.active)closed();
  const p={userId:link.owner_id,companyId:link.company_id,...visitor};
  try {
    await requireAdmin(c,p,lock);
    const template=await singleSignerTemplate(c,p,link.template_id,lock);
    if(link.template_fingerprint!==template.fingerprint)closed();
    return {link,p,template};
  }catch(err){
    if(err instanceof AppError)closed();
    throw err;
  }
}

function rememberPublication(id: string) {
  knownPublicationIds.delete(id);
  knownPublicationIds.set(id,Date.now()+knownPublicationAge);
  if(knownPublicationIds.size>knownPublicationLimit) {
    const oldest=knownPublicationIds.keys().next().value;
    if(oldest!==undefined)knownPublicationIds.delete(oldest);
  }
}

function hasRecentPublication(id: string) {
  const expires=knownPublicationIds.get(id);
  if(expires===undefined)return false;
  if(expires>Date.now())return true;
  knownPublicationIds.delete(id);
  return false;
}

function databaseLookupAvailable() {
  return activePublicationProbes + pendingTitleLookups < maxActivePublicLookups;
}

function titleLookupAvailable(anonymous: boolean) {
  return databaseLookupAvailable() && pendingTitleLookups < maxPendingTitleLookups && (!anonymous || !anonymousTitleLookup);
}

function publicationProbeAvailable() {
  return activePublicationProbes<maxPendingPublicationProbes && databaseLookupAvailable();
}

function admitWaitingLookups() {
  const nextTitle=[...waitingTitleLookups].find(([key,waiter])=>!outstandingTitleClients.has(key)&&titleLookupAvailable(waiter.anonymous));
  nextTitle?.[1].admit();
  if(publicationProbeAvailable())waitingPublicationProbes.values().next().value?.();
}

async function acquirePublicationProbe():Promise<(() => void)|undefined> {
  const admit=()=>{
    activePublicationProbes++;
    return ()=>{activePublicationProbes--;admitWaitingLookups();};
  };
  if(!waitingPublicationProbes.size&&publicationProbeAvailable())return admit();
  if(waitingPublicationProbes.size>=maxWaitingPublicationProbes)return;
  return new Promise(resolve=>{
    const next=()=>{
      clearTimeout(timeout);
      waitingPublicationProbes.delete(next);
      resolve(admit());
    };
    const timeout=setTimeout(()=>{
      waitingPublicationProbes.delete(next);
      resolve(undefined);
    },300);
    waitingPublicationProbes.add(next);
  });
}

async function acquireTitleLookup(key: string, anonymous: boolean): Promise<(() => void) | undefined> {
  const alreadyActive=outstandingTitleClients.has(key);
  if (waitingTitleLookups.has(key) || (alreadyActive && !anonymous)) return;
  const admit = () => {
    outstandingTitleClients.add(key);
    pendingTitleLookups++;
    if (anonymous) anonymousTitleLookup = true;
    return () => {
      outstandingTitleClients.delete(key);
      pendingTitleLookups--;
      if (anonymous) anonymousTitleLookup = false;
      admitWaitingLookups();
    };
  };

  if (!alreadyActive && titleLookupAvailable(anonymous)) return admit();
  if (waitingTitleLookups.size >= maxWaitingTitleLookups) return;
  if (anonymous && [...waitingTitleLookups.values()].filter(waiter => waiter.anonymous).length >= maxWaitingAnonymousTitles) return;

  return new Promise(resolve => {
    const timeout = setTimeout(() => {
      waitingTitleLookups.delete(key);
      resolve(undefined);
    }, 300);
    waitingTitleLookups.set(key, { anonymous, admit: () => {
      clearTimeout(timeout);
      waitingTitleLookups.delete(key);
      resolve(admit());
    } });
  });
}

async function readSigningTitle(id: string, visitor: Visitor, hasHint: boolean, closeBatch?: () => void) {
  // Admission hints skip the public probe, while every title still checks current authorization.
  if (!visitor.ip && !hasRecentPublication(id) && !hasHint) {
    const releaseProbe=await acquirePublicationProbe();
    if(!releaseProbe)fail(503,"SIGNING_BUSY","Signing links are busy. Try again shortly.");
    try {
      const candidate = await getPool().query("SELECT id FROM published_signing_links WHERE id=$1 AND active", [id]);
      if (!candidate.rowCount) closed();
    } finally {
      releaseProbe();
    }
  }
  const release = await acquireTitleLookup(visitor.ip ? `ip:${visitor.ip}` : `link:${id}`, !visitor.ip);
  if (!release) fail(503,"SIGNING_BUSY","Signing links are busy. Try again shortly.");
  try {
    // New anonymous readers need a fresh preflight once this snapshot can start.
    closeBatch?.();
    if(visitor.ip) await consumeLimit(`public-signing-page:${visitor.ip}`,60);
    const result=await transaction(async c=>{
      await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
      return {title:(await currentPublication(c,id,visitor,false)).link.title};
    });
    rememberPublication(id);
    return result;
  } catch(error) {
    if(error instanceof AppError && error.code==='SIGNING_LINK_CLOSED')knownPublicationIds.delete(id);
    throw error;
  } finally {
    release();
  }
}

export async function publicSigningPage(input:string,visitor:Visitor,titleHint:string|null=null) {
  const id=idInput.parse(input).toLowerCase();
  if(visitor.ip)return readSigningTitle(id,visitor,false);
  const hasHint=validTitleHint(id,titleHint);
  const batch=hasHint?`published:${id}`:id;
  const active=anonymousTitles.get(batch);
  if(active){
    if(active.readers>=maxAnonymousTitleReaders)fail(503,"SIGNING_BUSY","Signing links are busy. Try again shortly.");
    active.readers++;
    try {return await active.result;}
    finally {active.readers--;}
  }
  const closeBatch=()=>{if(anonymousTitles.get(batch)===entry)anonymousTitles.delete(batch);};
  const entry={readers:1,result:readSigningTitle(id,visitor,hasHint,closeBatch)};
  anonymousTitles.set(batch,entry);
  try {return await entry.result;}
  finally {closeBatch();}
}
export async function requestSigningVerification(input:string,body:unknown,visitor:Visitor) {
  const id=idInput.parse(input);
  const v=externalRecipient.extend({retryReceipt:idInput.optional()}).parse(body);
  const synthetic=testVerification();
  if(visitor.ip)await consumeLimit(`public-signing-ip:${visitor.ip}`,15);
  await consumeLimit(`public-signing-link:${id}`,30);
  await consumeLimit(`public-signing-email:${id}:${v.email}`,3);
  return transaction(async c=>{
    const {link}=await currentPublication(c,id,visitor);
    if(!synthetic&&!mailConfigured()){
      fail(503,"VERIFICATION_DELIVERY_UNAVAILABLE","Verification email is unavailable. Try again later or contact the sender.");
    }
    const pending=(await c.query(
      `SELECT a.id,j.status FROM signing_link_claims a LEFT JOIN delivery_jobs j
       ON j.event_key='signing-start:'||a.id
       WHERE a.link_id=$1 AND a.email=$2 AND a.used_at IS NULL AND a.cancelled_at IS NULL
         AND a.expires_at>clock_timestamp()`,[id,v.email],
    )).rows[0];
    if(pending&&(pending.id!==v.retryReceipt||pending.status!=="failed"))return {status:synthetic?"verification_only":"pending"};
    await checkPublicVerificationCapacity(c,link.company_id);
    if(pending){
      await c.query("UPDATE signing_link_claims SET cancelled_at=clock_timestamp() WHERE id=$1",[pending.id]);
    }
    const token=newToken(),digest=hash(token);
    const claim=(await c.query(
      `INSERT INTO signing_link_claims(link_id,name,email,token_hash,expires_at)
        VALUES($1,$2,$3,$4,clock_timestamp()+interval '15 minutes') RETURNING id`,[id,v.name,v.email,digest],
    )).rows[0];
    const actionUrl=`${publicOrigin()}/start/verify/${token}`;
    await queueMail(c,{companyId:link.company_id,kind:publicVerificationKind,
      key:`signing-start:${claim.id}`,email:v.email,tokenHash:digest,signingClaimId:claim.id,
      subject:"Verify your email to start signing",
      text:`Confirm your email within 15 minutes: ${actionUrl}`,actionUrl});
    return {status:synthetic?"verification_only":"pending",receipt:claim.id as string};
  });
}

export async function signingVerificationStatus(input:string,visitor:Visitor) {
  const id=idInput.parse(input);
  if(visitor.ip)await consumeLimit(`public-signing-status-ip:${visitor.ip}`,60);
  await consumeLimit(`public-signing-status:${id}`,20);
  const row=await transaction(async c=>(await c.query(
    `SELECT a.used_at,a.cancelled_at,a.expires_at<=clock_timestamp() AS expired,j.status
      FROM signing_link_claims a LEFT JOIN delivery_jobs j ON j.event_key='signing-start:'||a.id
      WHERE a.id=$1`,[id],
  )).rows[0]);
  if(!row||row.cancelled_at||row.expired)invalid();
  if(row.used_at)return {status:"used"};
  return {status:deliveryStatus(row.status)};
}

async function eligibleRedemption(c:PoolClient,digest:string) {
  const entry=(await c.query<{link_id:string;company_id:string;active:boolean;eligible:boolean}>(
    `SELECT a.link_id,l.company_id,l.active,
       a.used_at IS NULL AND a.cancelled_at IS NULL AND a.expires_at>clock_timestamp() AS eligible
     FROM signing_link_claims a JOIN published_signing_links l ON l.id=a.link_id
     WHERE a.token_hash=$1`,[digest],
  )).rows[0];
  if(!entry)invalid();
  if(!entry.active)closed();
  if(!entry.eligible)invalid();
  return entry;
}

export async function redeemSigningVerification(input:string,visitor:Visitor,limits?:typeof redemptionLimits) {
  const digest=hash(tokenInput.parse(input));
  if(visitor.ip)await consumeLimit(`public-signing-verify-ip:${visitor.ip}`,30);
  await consumeLimit(`public-signing-verify:${digest}`,8);
  return transaction(async c=>{
    await c.query("SET LOCAL lock_timeout = '750ms'");
    const entry=await eligibleRedemption(c,digest);
    // Take the company lock before the publication lock, matching publication management.
    await c.query("SELECT id FROM companies WHERE id=$1 FOR NO KEY UPDATE",[entry.company_id]);
    // Eligibility can change while waiting for the company lock.
    await eligibleRedemption(c,digest);
    const {link,p,template}=await currentPublication(c,entry.link_id,visitor);
    const { copiedBytes, companyBytes, mailboxClaims } = limits ?? {
      ...redemptionLimits, companyBytes: companyStorageLimit(link.company_id),
    };
    const claim=(await c.query(
      `SELECT id,name,email FROM signing_link_claims WHERE token_hash=$1 AND used_at IS NULL
        AND cancelled_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE`,[digest],
    )).rows[0];
    if(!claim)invalid();
    if(template.bytes>copiedBytes)fail(413,"SIGNING_COPY_LIMIT","This signing link exceeds the document size limit. Contact the sender.");
    const prior=(await c.query(
      `SELECT count(*) AS claims FROM signing_link_claims WHERE link_id=$1 AND email=$2 AND used_at IS NOT NULL`,
      [link.id,claim.email],
    )).rows[0];
    if(Number(prior.claims)>=mailboxClaims)fail(409,"SIGNING_CLAIM_LIMIT","This email has reached the claim limit for this signing link. Contact the sender.");
    const storage=(await c.query(
      `SELECT coalesce(sum(octet_length(d.original)+octet_length(d.signing)+coalesce(octet_length(s.bytes),0)),0) AS bytes
       FROM published_signing_links l JOIN signing_link_claims a ON a.link_id=l.id
       JOIN documents d ON d.envelope_id=a.envelope_id LEFT JOIN source_files s ON s.document_id=d.id
       WHERE l.company_id=$1 AND a.used_at IS NOT NULL`,[link.company_id],
    )).rows[0];
    if(Number(storage.bytes)+template.bytes>companyBytes)fail(409,"SIGNING_STORAGE_LIMIT","This signing link has reached its workspace storage limit. Contact the sender.");
    // The copied rows and used claim account for this reservation when the transaction commits.
    const e=await copyTemplateDraft(c,p,template.sourceEnvelopeId,link.title,template.snapshot,[{
      roleId:template.role.recipientId,order:template.role.order,name:claim.name,email:claim.email,
    }]);
    const token=newToken();
    await freezeDraft(c,p,e,7,{verifiedSignerToken:token});
    await c.query("UPDATE signing_link_claims SET used_at=clock_timestamp(),envelope_id=$2 WHERE id=$1",[claim.id,e.id]);
    await audit(c,e,{...visitor,userId:"self-service-signer"},"signing_link_verified",{linkId:link.id});
    return {path:`/sign/${token}`};
  }).catch((error: unknown)=>{
    if((error as {code?:string})?.code==="55P03") {
      fail(503,"SIGNING_BUSY","This signing link is busy. Wait a moment and try the same verification link again.");
    }
    throw error;
  });
}
