import { createCipheriv,createDecipheriv,createHash,createHmac,randomBytes,timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import ipaddr from "ipaddr.js";
import type { PoolClient } from "pg";
import { transaction } from "./db";
import { hash,newToken } from "./crypto";
import { fail } from "./errors";
import { usualSubject } from "../lib/model";
import { renderEmail } from "./email-template";
import { authConfiguration } from "./auth";
import { mailConfigured, providerSend, attachmentBytes, maxMailBytes, type PdfAttachment } from "./managed-mail";
import { logoAddress } from "./pictures";
import { publicVerificationKind, publicVerificationPerTick } from "./public-verification-mail";
export { mailConfigured, providerSend } from "./managed-mail";

function key(){if(!process.env.BETTER_AUTH_SECRET||process.env.BETTER_AUTH_SECRET.length<32)fail(503,"SECRET_REQUIRED","Configure the stable authentication secret before queuing private links.");return createHash('sha256').update(process.env.BETTER_AUTH_SECRET).digest();}
export function seal(value:unknown){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(),iv),bytes=Buffer.concat([c.update(JSON.stringify(value)),c.final()]);return 'v1.'+Buffer.concat([iv,c.getAuthTag(),bytes]).toString('base64');}
export function unseal<T=any>(value:string):T{if(!value.startsWith('v1.'))throw new Error('Unsupported encrypted queue format');const b=Buffer.from(value.slice(3),'base64'),d=createDecipheriv('aes-256-gcm',key(),b.subarray(0,12));d.setAuthTag(b.subarray(12,28));return JSON.parse(Buffer.concat([d.update(b.subarray(28)),d.final()]).toString());}
export const escapeHtml=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function publicOrigin(){
 const url=new URL(process.env.BETTER_AUTH_URL??"http://localhost:3000");
 if(process.env.NODE_ENV==="production"&&url.protocol!=="https:"&&(!process.env.FIREBASE_AUTH_EMULATOR_HOST||!authConfiguration().emulatorUrl)){
   fail(503,"ORIGIN_REQUIRED","Neander’s HTTPS application origin is unavailable.");
 }
 return url.origin;
}
export async function queueMail(c:PoolClient,v:{companyId:string;envelopeId?:string;recipientId?:string;senderUserId?:string;statusEvent?:string;kind:string;key:string;email:string;subject:string;text:string;actionUrl?:string;tokenHash?:string;actionTokenId?:string;signingClaimId?:string;replyTo?:string}) {
 // Returns true only when a new job was queued (the event key dedupes repeats).
 return ((await c.query("INSERT INTO delivery_jobs(company_id,envelope_id,recipient_id,kind,event_key,payload,created_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()) ON CONFLICT(event_key) DO NOTHING",[v.companyId,v.envelopeId??null,v.recipientId??null,v.kind,v.key,seal(v)])).rowCount??0)>0;
}
export async function queueSigning(c:PoolClient,e:any,r:any,kind='signing_request',suffix='initial') {
 const token=newToken(),digest=hash(token);
 await c.query("UPDATE recipients SET token_hash=$2 WHERE id=$1",[r.id,digest]);
 const actionUrl=`${publicOrigin()}/sign/${token}`;
 const {name:sender,email:replyTo}=(await c.query('SELECT name,email FROM "user" WHERE id=$1',[e.owner_id])).rows[0];
 await queueMail(c,{companyId:e.company_id,envelopeId:e.id,recipientId:r.id,kind,replyTo,key:`${kind}:${e.id}:${r.id}:${suffix}`,
   email:r.email,subject:e.subject||usualSubject(e.title),text:`${sender} asks you to sign “${e.title}”.${e.note?`\n\nNote from ${sender}:\n${e.note}`:''}\n\n${actionUrl}`,actionUrl,tokenHash:digest});
}
export type MailProblem={id:string;recipient_id:string;envelope_id:string;status:'failed'|'uncertain'};
// People still asked to sign whose newest signing email failed or may not have arrived. An email that is
// still being tried is not a problem yet, and without a mail service nobody expects one.
export async function mailProblems(c:PoolClient,companyId:string,envelopeId:string|null=null):Promise<MailProblem[]> {
 if(!mailConfigured())return [];
 return (await c.query(`SELECT id,recipient_id,envelope_id,status FROM (
   SELECT DISTINCT ON (j.recipient_id) j.id,j.recipient_id,j.envelope_id,j.status
   FROM delivery_jobs j JOIN recipients r ON r.id=j.recipient_id JOIN envelopes e ON e.id=j.envelope_id
   WHERE j.company_id=$1 AND ($2::uuid IS NULL OR j.envelope_id=$2) AND j.kind IN ('signing_request','link_reissue','reminder')
     AND j.status<>'cancelled' AND r.status NOT IN ('signed','declined') AND e.state IN ('sent','viewed','part-signed')
   ORDER BY j.recipient_id,j.created_at DESC,j.id
 ) newest WHERE status IN ('failed','uncertain')`,[companyId,envelopeId])).rows;
}
type CopiedEnvelope={id:string;company_id:string;owner_id:string;title:string};
export const copyMailKey=(id:string,generation:number)=>`external-copy:${id}:${generation}`;
/** The signed PDFs, for people who only get a copy. The first time everyone who should have them, later one person with a new link. */
export async function queueCompletionCopies(c:PoolClient,e:Pick<CopiedEnvelope,"id"|"company_id"|"title">,only?:string) {
 const copies=(await c.query(`SELECT id FROM completion_copies WHERE envelope_id=$1 AND gets<>'sent'
   AND CASE WHEN $2::uuid IS NULL THEN generation=0 AND revoked_at IS NULL ELSE id=$2 END ORDER BY position,id FOR UPDATE`,[e.id,only??null])).rows;
 for(const {id} of copies) {
  const token=newToken(),digest=hash(token),actionUrl=`${publicOrigin()}/complete/${token}`;
  const copy=(await c.query(`UPDATE completion_copies SET generation=generation+1,token_hash=$2,
    expires_at=clock_timestamp()+interval '30 days',revoked_at=NULL,sent_token_hash=CASE WHEN $3 THEN NULL ELSE sent_token_hash END WHERE id=$1 RETURNING email,generation`,[id,digest,!!only])).rows[0];
  await queueMail(c,{companyId:e.company_id,envelopeId:e.id,kind:'external_completion_copy',key:copyMailKey(id,copy.generation),email:copy.email,tokenHash:digest,
    subject:`Completed documents: ${e.title}`,text:`The signed PDFs are ready. Download within 30 days: ${actionUrl}`,actionUrl});
 }
}
export const sentCopyMailKey=(id:string,digest:string)=>`sent-copy:${id}:${digest}`;
/** The documents as they were sent, for people who don’t sign them. */
export async function queueSentCopies(c:PoolClient,e:CopiedEnvelope,only?:string) {
 const copies=(await c.query(`SELECT id,email FROM completion_copies WHERE envelope_id=$1 AND gets<>'signed' AND ($2::uuid IS NULL OR id=$2) ORDER BY position,id FOR UPDATE`,[e.id,only??null])).rows;
 if(!copies.length)return;
 const {name:sender}=(await c.query('SELECT name FROM "user" WHERE id=$1',[e.owner_id])).rows[0];
 const names=(await c.query("SELECT name FROM recipients WHERE envelope_id=$1 ORDER BY routing_order,id",[e.id])).rows.map(r=>r.name as string);
 for(const {id,email} of copies) {
  const token=newToken(),digest=hash(token),actionUrl=`${publicOrigin()}/complete/${token}`;
  await c.query("UPDATE completion_copies SET sent_token_hash=$2,revoked_at=NULL WHERE id=$1",[id,digest]);
  await queueMail(c,{companyId:e.company_id,envelopeId:e.id,kind:'sent_copy',key:sentCopyMailKey(id,digest),email,tokenHash:digest,
    subject:`Copy for you: ${e.title}`,text:`${sender} sent “${e.title}” to ${new Intl.ListFormat("en").format(names)} to sign. This is your copy. You don’t have to do anything.\n\n${actionUrl}`,actionUrl});
 }
}
export type StatusNotificationOptions={completionPending?:boolean};
function completionMail(job:{kind:string},payload:{statusEvent?:string}){
 return ['completion_copy','external_completion_copy'].includes(job.kind)||(job.kind==='sender_notification'&&payload.statusEvent==='completed');
}
export async function completionAttachments(c:PoolClient,job:{envelope_id:string;company_id:string}):Promise<{attachments:PdfAttachment[]}|{error:string}>{
 // Require one saved final PDF per source document; never regenerate signed evidence.
 const {rows}=await c.query(`SELECT o.id,octet_length(o.bytes) AS size FROM documents d
   JOIN envelopes e ON e.id=d.envelope_id
   LEFT JOIN outputs o ON o.document_id=d.id AND o.envelope_id=e.id AND o.kind='signed_pdf'
   WHERE e.id=$1 AND e.company_id=$2 ORDER BY d.id`,[job.envelope_id,job.company_id]);
 if(!rows.length||rows.some(row=>!row.id))return {error:'Required signed PDFs are unavailable; completion email was not sent'};
 if(rows.reduce((total,row)=>total+attachmentBytes(row.size),0)>maxMailBytes)return {error:'Email exceeds the managed email size limit; required PDFs were not sent'};
 const files=(await c.query<{name:string;bytes:Buffer;sha256:string}>('SELECT name,bytes,sha256 FROM outputs WHERE envelope_id=$1 AND id=ANY($2::uuid[]) ORDER BY document_id',[job.envelope_id,rows.map(row=>row.id)])).rows;
 if(files.length!==rows.length||files.some(file=>hash(file.bytes)!==file.sha256))return {error:'Stored file verification failed; completion email was not sent'};
 return {attachments:files.map(({name,bytes})=>({name,bytes}))};
}
const statusEvents=['sent','sent_verification_only','viewed','signed','completed','declined','voided','expired'];
export async function queueStatus(c:PoolClient,e:any,event:string,eventId:string,options:StatusNotificationOptions={}) {
 if(!e.id||!statusEvents.includes(event))return;
 // Serialize repeated completion queuing with signing and link management.
 if(event==='completed')await c.query('SELECT id FROM envelopes WHERE id=$1 AND company_id=$2 FOR UPDATE',[e.id,e.company_id]);
 const recipients=event==='completed'?(await c.query('SELECT id,email FROM recipients WHERE envelope_id=$1',[e.id])).rows:[];
 const s=(await c.query('SELECT * FROM company_settings WHERE company_id=$1',[e.company_id])).rows[0];
 if(s?.webhook_url&&s.webhook_secret){const payload=JSON.stringify({id:eventId,type:event==='sent_verification_only'?'sent':event,envelopeId:e.id,companyId:e.company_id,occurredAt:new Date().toISOString()});await c.query('INSERT INTO webhook_events(id,company_id,envelope_id,event,payload,endpoint,secret) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',[eventId,e.company_id,e.id,event,payload,s.webhook_url,s.webhook_secret]);}
 if(['signed','completed','declined','voided','expired'].includes(event)&&!(event==='signed'&&options.completionPending)) {
  // Only with the emails they chose on their own account page.
  const owner=(await c.query<{id:string;email:string;wants:boolean}>(`SELECT u.id,u.email,CASE WHEN $3 THEN m.email_signed ELSE m.email_finished END AS wants FROM envelopes e
    JOIN memberships m ON m.company_id=e.company_id AND m.user_id=e.owner_id AND m.active
    JOIN "user" u ON u.id=m.user_id WHERE e.id=$1 AND e.company_id=$2`,[e.id,e.company_id,event==='signed'])).rows[0];
  if(owner?.wants&&!(event==='completed'&&recipients.some(r=>r.email.trim().toLowerCase()===owner.email.trim().toLowerCase()))){
   const actionUrl=`${publicOrigin()}/envelopes/${e.id}`;
   await queueMail(c,{companyId:e.company_id,envelopeId:e.id,senderUserId:owner.id,statusEvent:event,kind:'sender_notification',key:`notify:${eventId}`,email:owner.email,
     subject:`Envelope ${event}: ${e.title}`,
     text:`"${e.title}" is now ${event}. The activity record keeps every step. View the envelope: ${actionUrl}`,actionUrl});
  }
  // Everybody who was asked to sign learns that it is over. The reason stays with the sender.
  if(event==='voided'){
   const {name:sender}=(await c.query('SELECT name FROM "user" WHERE id=$1',[e.owner_id])).rows[0];
   for(const r of (await c.query(`SELECT r.id,r.email,r.status FROM recipients r WHERE r.envelope_id=$1 AND (
      EXISTS(SELECT 1 FROM delivery_jobs j WHERE j.recipient_id=r.id AND j.kind IN ('signing_request','link_reissue','reminder') AND j.status IN ('provider_accepted','uncertain'))
      OR EXISTS(SELECT 1 FROM signing_link_claims a WHERE a.envelope_id=r.envelope_id)) ORDER BY r.routing_order,r.id`,[e.id])).rows)
    if(r.email.trim().toLowerCase()!==owner?.email.trim().toLowerCase())await queueMail(c,{companyId:e.company_id,envelopeId:e.id,recipientId:r.id,kind:'signing_cancelled',key:`cancelled:${e.id}:${r.id}`,email:r.email,
     subject:`No signature needed: ${e.title}`,text:`${sender} cancelled “${e.title}”. ${r.status==='signed'?'Your signature is no longer used.':'You don’t have to sign it any more, and the link in the earlier email no longer works.'}`});
  }
 }
 if(event==='completed')for(const r of recipients){
  const token=newToken(),actionUrl=`${publicOrigin()}/complete/${token}`;
  const queued=await queueMail(c,{companyId:e.company_id,envelopeId:e.id,recipientId:r.id,kind:'completion_copy',key:`copy:${e.id}:${r.id}`,email:r.email,
    subject:`Completed documents: ${e.title}`,text:`Download your completed PDFs and receipt: ${actionUrl}`,actionUrl});
  if(queued)await c.query("INSERT INTO completion_links(recipient_id,token_hash,expires_at) VALUES($1,$2,clock_timestamp()+interval '30 days')",[r.id,hash(token)]);
 }
 if(event==='completed')await queueCompletionCopies(c,e);
}
// Check immediately before every transport call while holding the envelope lock.
// The same check runs for automatic and manual retries.
export async function deliveryEligibility(c:PoolClient,job:any,payload:any):Promise<'eligible'|'cancelled'|'waiting'> {
 if(completionMail(job,payload)&&!job.envelope_id)return 'cancelled';
 if(job.kind==='sender_notification'){
  if(!job.envelope_id||typeof payload.senderUserId!=='string'||!payload.senderUserId)return 'cancelled';
  // Use the same membership-before-envelope lock order as team reassignment.
  const membership=await c.query('SELECT 1 FROM memberships WHERE company_id=$1 AND user_id=$2 AND active FOR SHARE',
    [job.company_id,payload.senderUserId]);
  if(!membership.rowCount)return 'cancelled';
 }
 if(job.envelope_id){const e=(await c.query('SELECT e.*,l.deleted_at FROM envelopes e LEFT JOIN envelope_lifecycle l ON l.envelope_id=e.id WHERE e.id=$1 FOR UPDATE OF e',[job.envelope_id])).rows[0];if(!e||e.deleted_at)return 'cancelled';
  if(completionMail(job,payload)&&e.state!=='completed')return 'cancelled';
  if(job.kind==='sender_notification'){
   if(e.company_id!==job.company_id||e.owner_id!==payload.senderUserId)return 'cancelled';
   const owner=(await c.query<{email:string}>('SELECT email FROM "user" WHERE id=$1 FOR SHARE',[e.owner_id])).rows[0];
   if(!owner||owner.email!==payload.email)return 'cancelled';
  }
  if(['signing_request','reminder','link_reissue'].includes(job.kind)){
   const r=(await c.query('SELECT * FROM recipients WHERE id=$1 AND envelope_id=$2 FOR UPDATE',[job.recipient_id,e.id])).rows[0];
   const expired=e.expires_at&&new Date(e.expires_at).getTime()<=Date.now();
   if(!r||!['sent','viewed','part-signed'].includes(e.state)||expired||['signed','declined'].includes(r.status)||r.token_hash!==payload.tokenHash||r.attempts>=5)return 'cancelled';
   if(e.routing==='sequential'&&(await c.query("SELECT 1 FROM recipients WHERE envelope_id=$1 AND routing_order<$2 AND status<>'signed'",[e.id,r.routing_order])).rowCount)return 'waiting';
  }
  // One that waited overnight may leave on the day of another reminder.
  if(String(job.event_key).startsWith('scheduled:')&&(await c.query(`SELECT 1 FROM delivery_attempts a JOIN delivery_jobs j ON j.id=a.job_id
    WHERE j.recipient_id=$1 AND j.kind='reminder' AND j.id<>$2 AND a.status IN ('provider_accepted','uncertain') AND a.created_at>=${startOfDay}`,[job.recipient_id,job.id])).rowCount)return 'cancelled';
  if(job.kind==='completion_copy'&&e.state!=='completed'||job.kind==='signing_cancelled'&&e.state!=='voided')return 'cancelled';
  if(job.kind==='sent_copy'&&(!['sent','viewed','part-signed'].includes(e.state)||!(await c.query('SELECT 1 FROM completion_copies WHERE envelope_id=$1 AND sent_token_hash=$2 AND revoked_at IS NULL',[e.id,payload.tokenHash])).rowCount))return 'cancelled';
  if(job.kind==='external_completion_copy'){
   if(e.state!=='completed')return 'cancelled';
   const active=await c.query(`SELECT 1 FROM completion_copies WHERE envelope_id=$1 AND token_hash=$2
     AND revoked_at IS NULL AND expires_at>clock_timestamp()`,[e.id,payload.tokenHash]);
   if(!active.rowCount)return 'cancelled';
  }
 }
 if(job.kind===publicVerificationKind){
  const link=(await c.query(`SELECT l.id,l.owner_id FROM published_signing_links l
    JOIN signing_link_claims a ON a.link_id=l.id
    WHERE a.id=$1 AND a.token_hash=$2 AND l.company_id=$3 AND l.active
      AND a.used_at IS NULL AND a.cancelled_at IS NULL AND a.expires_at>clock_timestamp()
    FOR SHARE OF l`,[payload.signingClaimId,payload.tokenHash,job.company_id])).rows[0];
  if(!link||!(await c.query("SELECT 1 FROM memberships WHERE company_id=$1 AND user_id=$2 AND active AND role='admin' FOR SHARE",[job.company_id,link.owner_id])).rowCount)return 'cancelled';
 }
 if(payload.actionTokenId){const t=(await c.query('SELECT * FROM action_tokens WHERE id=$1 FOR UPDATE',[payload.actionTokenId])).rows[0];if(!t||t.used_at||new Date(t.expires_at).getTime()<=Date.now())return 'cancelled';if(t.kind==='invite'&&!(await c.query("SELECT 1 FROM memberships WHERE company_id=$1 AND user_id=$2 AND active=true AND role='admin'",[t.company_id,t.user_id])).rowCount)return 'cancelled';}
 return 'eligible';
}
export function signature(secret:string,timestamp:string,payload:string){return createHmac('sha256',secret).update(`${timestamp}.${payload}`).digest('hex');}
export function verifyWebhook(secret:string,timestamp:string,payload:string,digest:string,now=Date.now()) {
 if(!/^\d{10}$/.test(timestamp)||Math.abs(now/1000-Number(timestamp))>300||!/^[a-f0-9]{64}$/.test(digest))return false;
 return timingSafeEqual(Buffer.from(signature(secret,timestamp,payload),'hex'),Buffer.from(digest,'hex'));
}
export function safeWebhookUrl(raw:string){const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.hash||(u.port&&u.port!=='443')||u.hostname.length>253||u.hostname.toLowerCase()==='localhost')throw new Error('Webhook requires a public HTTPS endpoint on port 443');return u;}
export function publicAddress(address:string){try{return ipaddr.process(address).range()==='unicast';}catch{return false;}}
// Node 20+ connects with autoSelectFamily and calls lookup with {all:true}, expecting an array.
export function pinnedLookup(a:{address:string;family:number}){return (_host:string,opts:any,cb:any)=>opts?.all?cb(null,[{address:a.address,family:a.family}]):cb(null,a.address,a.family);}
export async function webhookSend(raw:string,body:string,headers:Record<string,string>):Promise<number> {
 const u=safeWebhookUrl(raw),addresses=await lookup(u.hostname,{all:true});if(!addresses.length||addresses.some(a=>!publicAddress(a.address)))throw new Error('Webhook DNS resolved to a private or reserved address');
 const address=addresses[0];
 // Pin the validated resolution to this request; no redirect or second DNS lookup.
 return new Promise((resolve,reject)=>{const req=request(u,{method:'POST',headers:{...headers,'content-type':'application/json','content-length':String(Buffer.byteLength(body))},lookup:pinnedLookup(address) as any},res=>{res.destroy();resolve(res.statusCode??500);});req.setTimeout(10000,()=>req.destroy(new Error('timeout')));req.on('error',reject);req.end(body);});
}
async function attempt(c:PoolClient,id:string,status:string,detail:string){await c.query('INSERT INTO delivery_attempts(job_id,status,detail) VALUES($1,$2,$3)',[id,status,detail]);}
// How many emails one run sends, and so how many reminders it queues: a new signing request never waits behind hundreds of them.
const mailClaimsPerTick=20;
const startOfDay="date_trunc('day',clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'";
async function scheduleJobs(c:PoolClient){
 const result={expired:0,archived:0,reminders:0,mail:0,webhooks:0};
 for(const e of (await c.query("SELECT * FROM envelopes WHERE state IN ('sent','viewed','part-signed') AND expires_at<=clock_timestamp() ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED")).rows){await c.query("UPDATE envelopes SET state='expired',version=version+1 WHERE id=$1",[e.id]);const a=(await c.query("INSERT INTO audit_events(company_id,envelope_id,actor,event) VALUES($1,$2,'scheduler','expired') RETURNING id",[e.company_id,e.id])).rows[0];await queueStatus(c,e,'expired',a.id);result.expired++;}
 for(const e of (await c.query("SELECT e.* FROM envelopes e JOIN envelope_lifecycle l ON l.envelope_id=e.id WHERE e.state IN ('completed','declined','expired','voided') AND l.retention_at<=clock_timestamp() AND l.archived_at IS NULL AND l.deleted_at IS NULL LIMIT 100 FOR UPDATE OF e SKIP LOCKED")).rows){await c.query('UPDATE envelope_lifecycle SET archived_at=clock_timestamp() WHERE envelope_id=$1',[e.id]);await c.query("INSERT INTO audit_events(company_id,envelope_id,actor,event) VALUES($1,$2,'scheduler','retention_archived')",[e.company_id,e.id]);result.archived++;}
 // Reminder jobs reuse the current encrypted link, never rotate it. The days count from the moment a person can sign, and
 // again from each reminder. Each run takes the people who have waited longest and have no reminder from today or still on
 // its way, so nobody is passed over however many are waiting.
 const candidates=(await c.query(`WITH latest AS (
    SELECT DISTINCT ON (j.recipient_id) j.recipient_id,e.routing,j.payload,j.created_at,min(j.created_at) OVER (PARTITION BY j.recipient_id) AS waiting_since
    FROM delivery_jobs j JOIN envelopes e ON e.id=j.envelope_id
    WHERE j.kind IN ('signing_request','link_reissue') AND e.state IN ('sent','viewed','part-signed') AND e.expires_at>clock_timestamp()
    ORDER BY j.recipient_id,j.created_at DESC
  ) SELECT r.id,latest.payload FROM latest JOIN recipients r ON r.id=latest.recipient_id LEFT JOIN envelope_lifecycle l ON l.envelope_id=r.envelope_id
  WHERE r.status NOT IN ('signed','declined') AND r.attempts<5 AND coalesce(l.reminder_days,3)>0
    AND NOT EXISTS (SELECT 1 FROM recipients earlier WHERE latest.routing='sequential' AND earlier.envelope_id=r.envelope_id AND earlier.routing_order<r.routing_order AND earlier.status<>'signed')
    AND greatest(latest.created_at,
      (SELECT max(earlier.signed_at) FROM recipients earlier WHERE latest.routing='sequential' AND earlier.envelope_id=r.envelope_id AND earlier.routing_order<r.routing_order),
      (SELECT max(sent.created_at) FROM delivery_jobs sent WHERE sent.recipient_id=r.id AND sent.kind='reminder' AND sent.status<>'cancelled')
    )<clock_timestamp()-coalesce(l.reminder_days,3)*interval '1 day'
    AND NOT EXISTS (SELECT 1 FROM delivery_jobs sent WHERE sent.recipient_id=r.id AND sent.kind='reminder'
      AND (sent.created_at>=${startOfDay} OR sent.status IN ('pending','processing','retry','not_configured','disabled','waiting')))
  ORDER BY latest.waiting_since,r.id LIMIT $1`,[mailClaimsPerTick])).rows;
 for(const j of candidates){const p=unseal(j.payload);if(await queueMail(c,{...p,subject:`Reminder: ${String(p.subject).replace(/^Reminder: /,'')}`,kind:'reminder',key:`scheduled:${j.id}:${new Date().toISOString().slice(0,10)}`}))result.reminders++;}
 await c.query(`DELETE FROM request_limits WHERE key IN (
   SELECT key FROM request_limits WHERE window_start<statement_timestamp()-interval '1 minute'
   ORDER BY window_start LIMIT 1000 FOR UPDATE SKIP LOCKED
 )`);
 return result;
}
export async function runJobs(transport?:Parameters<typeof providerSend>[1]){
 {
  // No session-level lock: with a transaction-pooling proxy (Neon pooler) a session advisory lock can stay held
  // on a pooled backend and block every later run. The periodic step takes a transaction-scoped lock (released
  // at COMMIT); delivery and webhook claims are already safe across runners (FOR UPDATE SKIP LOCKED + status).
  // Claims commit BEFORE transport. A crash never rolls an accepted send back
  // into pending. Stale processing mail requires operator reconciliation.
  await transaction(async c=>{await c.query("UPDATE delivery_jobs SET status='uncertain',last_error='Worker interrupted; reconcile with provider before any resend' WHERE status='processing' AND next_at<clock_timestamp()");await c.query("UPDATE webhook_events SET status=CASE WHEN attempts>=5 THEN 'failed' ELSE 'retry' END WHERE status='processing' AND next_at<clock_timestamp()");});
  const result=await transaction(async c=>(await c.query("SELECT pg_try_advisory_xact_lock(hashtext('team-esign-durable-tick')) AS locked")).rows[0].locked?scheduleJobs(c):{expired:0,archived:0,reminders:0,mail:0,webhooks:0});
  const privateMailSlots=mailClaimsPerTick-publicVerificationPerTick;
  let publicClaims=0;
  for(let i=0;i<mailClaimsPerTick;i++){
   // Give private mail its reserved slots first, then take the oldest due work within the public cap.
   const j=await transaction(async c=>(await c.query(
    `UPDATE delivery_jobs SET status='processing',next_at=clock_timestamp()+interval '10 minutes'
     WHERE id=(SELECT id FROM delivery_jobs
       WHERE status IN ('pending','retry','not_configured','disabled','waiting')
         AND attempts<5 AND next_at<=clock_timestamp() AND ($2 OR kind<>$1)
       ORDER BY ($3 AND kind=$1),created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING *`,
    [publicVerificationKind,publicClaims<publicVerificationPerTick,i-publicClaims<privateMailSlots],
   )).rows[0]);
   if(!j)break;
   if(j.kind===publicVerificationKind)publicClaims++;
   try{await transaction(async c=>{
    const p=unseal(j.payload),eligible=await deliveryEligibility(c,j,p);let r:{status:string;detail:string;providerId?:string};
    if(eligible!=='eligible')r={status:eligible,detail:eligible==='waiting'?'Waiting for earlier recipient':'Request no longer eligible'};
    else {
     const s=(await c.query(`SELECT s.brand_name,s.brand_color,${logoAddress} AS logo FROM company_settings s WHERE s.company_id=$1`,[j.company_id])).rows[0],company=(await c.query('SELECT name FROM companies WHERE id=$1',[j.company_id])).rows[0];
     const name=s?.brand_name||company.name,color=/^#[a-fA-F0-9]{6}$/.test(s?.brand_color??'')?s.brand_color:'#2563eb';
     const m=renderEmail({kind:j.kind,subject:p.subject,text:p.text,actionUrl:p.actionUrl,company:name,brandColor:color,logo:s?.logo&&publicOrigin()+s.logo});
     const files=completionMail(j,p)?await completionAttachments(c,j):{attachments:undefined};
     if('error' in files)r={status:'failed',detail:files.error};
     else {r=await providerSend({...p,text:m.text,html:m.html,attachments:files.attachments},transport);result.mail++;}
    }
    const count=['retry','failed','uncertain','provider_accepted'].includes(r.status)?1:0;
    if(r.status==='retry'&&j.attempts>=4)r.status='failed';
    await c.query("UPDATE delivery_jobs SET status=$2,last_error=$3,provider_id=$4,attempts=attempts+$5,next_at=clock_timestamp()+interval '5 minutes' WHERE id=$1",[j.id,r.status,r.detail,r.providerId??null,count]);await attempt(c,j.id,r.status,r.detail);
   });}catch{await transaction(async c=>{await c.query("UPDATE delivery_jobs SET status='uncertain',last_error='Worker could not finalize this delivery; reconcile before resend' WHERE id=$1",[j.id]);await attempt(c,j.id,'uncertain','Worker interrupted or encrypted payload unavailable');});}
  }
  if(process.env.WEBHOOK_DISPATCH_ENABLED==='1'&&process.env.NODE_ENV==='production')for(let i=0;i<10;i++){
   const e=await transaction(async c=>(await c.query("UPDATE webhook_events SET status='processing',attempts=attempts+1,next_at=clock_timestamp()+interval '10 minutes' WHERE id=(SELECT id FROM webhook_events WHERE status IN ('pending','retry') AND attempts<5 AND next_at<=clock_timestamp() ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *")).rows[0]);
   if(!e)break;const ts=String(Math.floor(Date.now()/1000));let status=e.attempts>=5?'failed':'retry',detail='Network failure or unsafe endpoint';
   try{const code=await webhookSend(e.endpoint,e.payload,{'x-esign-id':e.id,'x-esign-timestamp':ts,'x-esign-signature':signature(unseal<string>(e.secret),ts,e.payload)});status=code>=200&&code<300?'accepted':e.attempts>=5?'failed':'retry';detail=`HTTP ${code}`;}catch{}
   await transaction(async c=>{await c.query("UPDATE webhook_events SET status=$2,last_error=$3,next_at=clock_timestamp()+power(2,attempts)*interval '1 minute' WHERE id=$1",[e.id,status,detail]);await c.query('INSERT INTO webhook_attempts(event_id,status) VALUES($1,$2)',[e.id,`${status}: ${detail}`]);});result.webhooks++;
  }
  await transaction(c=>c.query('INSERT INTO job_runs(result) VALUES($1)',[JSON.stringify(result)]));return result;
 }
}
export function authenticateTick(req:Request){const secret=process.env.ACCORD_JOB_SECRET;if(!secret||secret.length<32)fail(503,'SCHEDULER_NOT_CONFIGURED','Neander managed job authentication is unavailable.');const value=req.headers.get('authorization')??'',expected=`Bearer ${secret}`;if(value.length!==expected.length||!timingSafeEqual(Buffer.from(value),Buffer.from(expected)))fail(401,'JOB_UNAUTHORIZED','Scheduler authentication failed.');}
