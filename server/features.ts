import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { bindStaff,verifyStaffIdentity } from './auth';
import { schedulerConfigured } from './managed-scheduler';
import { PDFDocument } from 'pdf-lib';
import type { PoolClient } from 'pg';
import { transaction } from './db';
import { member,envelope,audit,details,documentOrder,type Principal } from './workflow';
import { hash,newToken,verifier } from './crypto';
import { fail } from './errors';
import { logoAddress } from './pictures';
import { recipientInput,type Field } from '../lib/model';
import { parseCsv,csvRow } from '../lib/csv';
import { mailProblems,queueMail,queueSigning,seal,unseal,publicOrigin,safeWebhookUrl,mailConfigured } from './automation';
import { checkPublicVerificationCapacity, publicVerificationKind } from './public-verification-mail';
const uid=z.uuid(),role=z.enum(['admin','sender','read-only']);
const email=z.email().max(200).transform(v=>v.toLowerCase()).refine(v=>process.env.NODE_ENV==='production'||v.endsWith('.test'),'This test workspace accepts only addresses that end with .test.');
export async function admin(c:PoolClient,p:Principal){const m=await member(c,p);if(m.role!=='admin')fail(403,'ADMIN_REQUIRED','Only company administrators can do this.');return m;}
export async function consumeLimit(key:string,max=60){const count=await transaction(async c=>(await c.query("INSERT INTO request_limits(key) VALUES($1) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN request_limits.window_start<clock_timestamp()-interval '1 minute' THEN 1 ELSE request_limits.count+1 END,window_start=CASE WHEN request_limits.window_start<clock_timestamp()-interval '1 minute' THEN clock_timestamp() ELSE request_limits.window_start END RETURNING count",[hash(key)])).rows[0].count);if(count>max)fail(429,'RATE_LIMIT','Too many requests. Wait one minute and retry.');}
export async function contactList(p:Principal){return transaction(async c=>{await member(c,p);return (await c.query('SELECT * FROM contacts WHERE company_id=$1 ORDER BY name LIMIT 5000',[p.companyId])).rows;});}
export async function contactSave(p:Principal,input:unknown){const v=z.object({id:uid.optional(),name:z.string().trim().min(1).max(100),email}).parse(input);return transaction(async c=>{await member(c,p,true);const q=v.id?await c.query('UPDATE contacts SET name=$3,email=$4 WHERE id=$1 AND company_id=$2 RETURNING *',[v.id,p.companyId,v.name,v.email]):await c.query('INSERT INTO contacts(company_id,name,email) VALUES($1,$2,$3) ON CONFLICT(company_id,email) DO NOTHING RETURNING *',[p.companyId,v.name,v.email]);if(!q.rowCount)fail(409,'CONTACT_CONFLICT','Another contact has this email address already.');await audit(c,{company_id:p.companyId},p,'contact_saved',{id:q.rows[0].id});return q.rows[0];});}
export async function contactDelete(p:Principal,contactId:string){return transaction(async c=>{await member(c,p,true);if(!(await c.query('DELETE FROM contacts WHERE id=$1 AND company_id=$2 RETURNING id',[uid.parse(contactId),p.companyId])).rowCount)fail(404,'NOT_FOUND','Contact not found.');await audit(c,{company_id:p.companyId},p,'contact_deleted',{id:contactId});return {deleted:true};});}
export async function importContacts(p:Principal,csv:string){let rows:string[][];try{rows=parseCsv(csv.replace(/^\uFEFF/,''));}catch(e){fail(400,'CSV_INVALID',(e as Error).message);}if(rows[0]?.join(',').toLowerCase()!=='name,email')fail(400,'CSV_HEADER','CSV header must be name,email.');return transaction(async c=>{await member(c,p,true);const errors:{row:number;error:string}[]=[];let imported=0;const seen=new Set<string>();for(let i=1;i<rows.length;i++){const row=rows[i];const parsed=z.object({name:z.string().trim().min(1).max(100),email}).safeParse({name:row[0],email:row[1]});if(row.length!==2||!parsed.success){errors.push({row:i+1,error:'Invalid name/email or column count'});continue;}const v=parsed.data;if(seen.has(v.email)){errors.push({row:i+1,error:'Duplicate in CSV'});continue;}seen.add(v.email);const q=await c.query('INSERT INTO contacts(company_id,name,email) VALUES($1,$2,$3) ON CONFLICT(company_id,email) DO NOTHING',[p.companyId,v.name,v.email]);if(q.rowCount)imported++;else errors.push({row:i+1,error:'Email already exists'});}await audit(c,{company_id:p.companyId},p,'contacts_imported',{imported,errors:errors.length});return {imported,errors};});}
function developmentPath(token:string,kind:string,address:string){return process.env.NODE_ENV!=='production'&&process.env.DEV_VERIFICATION_LINKS==='1'&&address.endsWith('.test')?{path:`/${kind}/${token}`}:{}};
export async function inviteStaff(p:Principal,input:unknown){
 const v=z.object({email,role}).parse(input);
 await consumeLimit(`invites:${p.companyId}`,10);
 return transaction(async c=>{
  await c.query("SELECT id FROM companies WHERE id=$1 FOR NO KEY UPDATE",[p.companyId]);
  await admin(c,p);
  const known=(await c.query('SELECT m.active FROM memberships m JOIN "user" u ON u.id=m.user_id WHERE m.company_id=$1 AND lower(u.email)=$2',[p.companyId,v.email])).rows[0];
  if(known)fail(409,'MEMBERSHIP_EXISTS',known.active?`${v.email} is already a member of this workspace.`:`${v.email} was a member before. Choose Reactivate next to their name instead.`);
  await c.query("UPDATE action_tokens SET used_at=clock_timestamp(),ended='replaced' WHERE company_id=$1 AND email=$2 AND kind='invite' AND used_at IS NULL",[p.companyId,v.email]);
  const token=newToken();
  const t=(await c.query("INSERT INTO action_tokens(company_id,kind,email,user_id,role,token_hash,expires_at) VALUES($1,'invite',$2,$3,$4,$5,clock_timestamp()+interval '7 days') RETURNING id",[p.companyId,v.email,p.userId,v.role,hash(token)])).rows[0];
  const actionUrl=`${publicOrigin()}/invite/${token}`;
  const {company,inviter}=(await c.query(`SELECT coalesce(nullif(s.brand_name,''),c.name) AS company,u.name AS inviter FROM companies c LEFT JOIN company_settings s ON s.company_id=c.id JOIN "user" u ON u.id=$2 WHERE c.id=$1`,[p.companyId,p.userId])).rows[0];
  await queueMail(c,{companyId:p.companyId,kind:'staff_invite',key:`invite:${t.id}`,email:v.email,subject:'You are invited to Neander E-Signatures',
    text:`${inviter} invites you to the workspace of ${company}, to send and manage documents for signature. Accept your invitation within 7 days: ${actionUrl}`,
    actionUrl,actionTokenId:t.id});
  await audit(c,{company_id:p.companyId},p,'staff_invited',{email:v.email,role:v.role});
  return {queued:true,id:t.id as string,message:mailConfigured()?`Invitation queued for ${v.email}.`:`The invitation for ${v.email} is ready. Email delivery is off, so copy the link and send it only to that person.`,...developmentPath(token,'invite',v.email)};
 });
}
export async function invitationList(p:Principal){return transaction(async c=>{await admin(c,p);
 return (await c.query(`SELECT t.id,t.email,t.role,t.created_at,t.expires_at,t.expires_at<=clock_timestamp() AS expired,u.name AS invited_by FROM action_tokens t LEFT JOIN "user" u ON u.id=t.user_id
   WHERE t.company_id=$1 AND t.kind='invite' AND t.used_at IS NULL ORDER BY t.created_at DESC,t.id LIMIT 500`,[p.companyId])).rows;
});}
async function openInvitation(c:PoolClient,p:Principal,id:string){
 await c.query("SELECT id FROM companies WHERE id=$1 FOR NO KEY UPDATE",[p.companyId]);
 await admin(c,p);
 const t=(await c.query("SELECT id,email,expires_at<=clock_timestamp() AS expired FROM action_tokens WHERE id=$1 AND company_id=$2 AND kind='invite' AND used_at IS NULL FOR UPDATE",[uid.parse(id),p.companyId])).rows[0];
 if(!t)fail(409,'INVITE_CLOSED','This invitation is no longer waiting. Reload the page to see the current list.');
 return t as {id:string;email:string;expired:boolean};
}
export async function cancelInvitation(p:Principal,id:string){return transaction(async c=>{
 const t=await openInvitation(c,p,id);
 await c.query("UPDATE action_tokens SET used_at=clock_timestamp(),ended='cancelled' WHERE id=$1",[t.id]);
 await audit(c,{company_id:p.companyId},p,'staff_invite_cancelled',{email:t.email});
 return {cancelled:true};
});}
// The link itself is only stored encrypted, in its delivery job. It goes to the caller and nowhere else.
export async function invitationLink(p:Principal,id:string){return transaction(async c=>{
 const t=await openInvitation(c,p,id);
 if(t.expired)fail(409,'INVITE_EXPIRED','This invitation has expired. Choose Resend to make a new link.');
 const job=(await c.query('SELECT payload FROM delivery_jobs WHERE company_id=$1 AND event_key=$2',[p.companyId,`invite:${t.id}`])).rows[0];
 if(!job)fail(409,'LINK_UNAVAILABLE','This link can’t be read any more. Choose Resend to make a new one.');
 await audit(c,{company_id:p.companyId},p,'staff_invite_link_copied',{email:t.email});
 return {url:unseal<{actionUrl:string}>(job.payload).actionUrl};
});}
const closedInvitation:Record<string,[string,string]>={
 accepted:['INVITE_USED','This invitation was already used. Sign in with the email address it was sent to.'],
 replaced:['INVITE_REPLACED','A newer invitation replaced this one. Use the link you received last.'],
 cancelled:['INVITE_CANCELLED','This invitation was cancelled. Ask the person who invited you for a new one.'],
 access_changed:['INVITE_CANCELLED','This invitation was cancelled. Ask the person who invited you for a new one.'],
 expired:['INVITE_EXPIRED','This invitation has expired. Ask the person who invited you for a new one.'],
 ended:['TOKEN_INVALID','This invitation was already used or replaced. Sign in, or ask the person who invited you for a new one.'],
};
async function refuseClosedInvitation(c:PoolClient,digest:string){
 const t=(await c.query("SELECT used_at,ended,expires_at<=clock_timestamp() AS expired FROM action_tokens WHERE token_hash=$1 AND kind='invite'",[digest])).rows[0];
 if(!t)fail(404,'TOKEN_INVALID','This invitation link isn’t valid. Check that you copied all of it.');
 if(!t.used_at&&!t.expired)return;
 const [code,message]=closedInvitation[t.used_at?t.ended??'ended':'expired'];fail(410,code,message);
}
/** Lets the page say that a link is closed before the person fills anything in. */
export async function checkInvitation(input:unknown){
 const {token}=z.object({token:z.string().max(200)}).parse(input),digest=hash(token);
 await consumeLimit(`invite-check:${digest}`,30);
 return transaction(async c=>{
  await refuseClosedInvitation(c,digest);
  // Whose workspace it is, so that nobody joins the wrong one.
  const company=(await c.query(`SELECT coalesce(nullif(s.brand_name,''),c.name) AS name,${logoAddress} AS logo FROM action_tokens t JOIN companies c ON c.id=t.company_id LEFT JOIN company_settings s ON s.company_id=c.id WHERE t.token_hash=$1`,[digest])).rows[0] as {name:string;logo:string|null};
  return {open:true,company};
 });
}
export async function redeemInvitation(input:unknown){
 const v=z.object({
  token:z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  name:z.string().trim().min(1).max(100),
  idToken:z.string().min(1).max(8192),
 }).parse(input);
 const digest=hash(v.token);
 await consumeLimit(`redeem:${digest}`,10);
 const identity=await verifyStaffIdentity(v.idToken);
 return transaction(async c=>{
  // Lock the workspace before its invitation or membership rows, then check token validity.
  const company=(await c.query(`SELECT id FROM companies WHERE id=(
    SELECT company_id FROM action_tokens WHERE token_hash=$1 AND kind='invite'
    AND used_at IS NULL AND expires_at>clock_timestamp()
  ) FOR NO KEY UPDATE`,[digest])).rows[0];
  if(!company){await refuseClosedInvitation(c,digest);fail(410,"TOKEN_INVALID","This invitation expired or was already used.");}
  const token=(await c.query("SELECT * FROM action_tokens WHERE token_hash=$1 AND company_id=$2 AND kind='invite' AND used_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE",[digest,company.id])).rows[0];
  if(!token){await refuseClosedInvitation(c,digest);fail(410,"TOKEN_INVALID","This invitation expired or was already used.");}
  if(token.email!==identity.email)fail(403,"INVITED_EMAIL_REQUIRED","This invitation was sent to another email address. Use the address that received it.");
  if(!(await c.query("SELECT 1 FROM memberships WHERE company_id=$1 AND user_id=$2 AND role='admin' AND active FOR SHARE",[token.company_id,token.user_id])).rowCount){
    fail(410,"INVITE_REVOKED","The inviting administrator no longer has access.");
  }
  const user=await bindStaff(c,identity,v.name);
  const membership=await c.query('INSERT INTO memberships(company_id,user_id,role) VALUES($1,$2,$3) ON CONFLICT(company_id,user_id) DO NOTHING',[token.company_id,user.id,token.role]);
  if(!membership.rowCount)fail(409,"MEMBERSHIP_EXISTS","A membership already exists. Ask a company administrator to change your access.");
  await c.query("UPDATE action_tokens SET used_at=clock_timestamp(),ended='accepted' WHERE id=$1",[token.id]);
  await audit(c,{company_id:token.company_id},{userId:user.id},'invite_accepted');
  return {identity,user};
 });
}
export async function colleagues(p:Principal){return transaction(async c=>{await member(c,p);return (await c.query('SELECT u.id,u.name,u.email,m.role FROM memberships m JOIN "user" u ON u.id=m.user_id WHERE m.company_id=$1 AND m.active=true ORDER BY u.name',[p.companyId])).rows;});}
export async function templateAccess(c:PoolClient,p:Principal,templateId:string,write=false,lock=true){const m=await member(c,p,write,lock),t=(await c.query(`SELECT * FROM templates WHERE id=$1 AND company_id=$2 AND deleted_at IS NULL${lock?' FOR UPDATE':''}`,[uid.parse(templateId),p.companyId])).rows[0];if(!t||(m.role!=='admin'&&t.owner_id!==p.userId&&(write||!(await c.query('SELECT 1 FROM template_shares WHERE template_id=$1 AND user_id=$2',[templateId,p.userId])).rowCount)))fail(404,'NOT_FOUND','Template not found.');return t;}
// A template uses the files of the envelope it was made from, so it is away for as long as that envelope is deleted.
export async function templateList(p:Principal){return transaction(async c=>{
 const m=await member(c,p);
 return (await c.query(`SELECT t.id,t.name,t.roles,t.owner_id,t.source_envelope_id,t.created_at,manages.yes AS can_manage,
   CASE WHEN manages.yes THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',u.id,'name',u.name) ORDER BY u.name,u.id),'[]'::jsonb) FROM template_shares s JOIN "user" u ON u.id=s.user_id WHERE s.template_id=t.id) ELSE '[]'::jsonb END AS shares,
   EXISTS(SELECT 1 FROM published_signing_links k WHERE k.template_id=t.id AND k.active) AS published
  FROM templates t CROSS JOIN LATERAL (SELECT $3='admin' OR ($3='sender' AND t.owner_id=$2) AS yes) manages
  WHERE t.company_id=$1 AND t.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM envelope_lifecycle l WHERE l.envelope_id=t.source_envelope_id AND l.deleted_at IS NOT NULL)
   AND ($3='admin' OR t.owner_id=$2 OR EXISTS(SELECT 1 FROM template_shares s WHERE s.template_id=t.id AND s.user_id=$2)) ORDER BY t.created_at DESC,t.id`,[p.companyId,p.userId,m.role])).rows;
});}
export async function renameTemplate(p:Principal,input:unknown){
 const v=z.object({templateId:uid,name:z.string().trim().min(1).max(120)}).parse(input);
 return transaction(async c=>{
  const t=await templateAccess(c,p,v.templateId,true);
  await c.query('UPDATE templates SET name=$2 WHERE id=$1',[t.id,v.name]);await audit(c,{company_id:p.companyId},p,'template_renamed',{templateId:t.id,from:t.name,to:v.name});
  return {saved:true};
 });
}
/** Takes a template out of use. Envelopes that were made from it stay as they are. */
export async function deleteTemplate(p:Principal,input:unknown){
 const v=z.object({templateId:uid}).parse(input);
 return transaction(async c=>{
  // The same order of locks as publishing a signing link: company, link, template.
  await c.query('SELECT id FROM companies WHERE id=$1 FOR NO KEY UPDATE',[p.companyId]);
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`publish-signing:${p.companyId}:${v.templateId}`]);
  const link=(await c.query('SELECT id,active FROM published_signing_links WHERE company_id=$1 AND template_id=$2 FOR UPDATE',[p.companyId,v.templateId])).rows[0];
  const t=await templateAccess(c,p,v.templateId,true);
  if(link?.active)fail(409,'TEMPLATE_PUBLISHED','People can still sign through a public link of this template. An administrator has to disable that link first.');
  await c.query('UPDATE templates SET deleted_at=clock_timestamp() WHERE id=$1',[t.id]);await c.query('DELETE FROM template_shares WHERE template_id=$1',[t.id]);
  await audit(c,{company_id:p.companyId},p,'template_deleted',{templateId:t.id,name:t.name});
  return {deleted:true};
 });
}
export async function saveTemplate(p:Principal,input:unknown){const v=z.object({envelopeId:uid,name:z.string().trim().min(1).max(120),roles:z.array(z.object({recipientId:uid,name:z.string().trim().min(1).max(60)})).min(1).max(10)}).parse(input);return transaction(async c=>{const e=await envelope(c,p,v.envelopeId,true);if(new Set(v.roles.map(r=>r.name.toLowerCase())).size!==v.roles.length)fail(400,'ROLES_INVALID','Role names must be unique.');const rs=(await c.query('SELECT id,routing_order FROM recipients WHERE envelope_id=$1',[e.id])).rows;if(rs.length!==v.roles.length||rs.some(r=>!v.roles.some(v=>v.recipientId===r.id)))fail(400,'ROLES_INVALID','Name every recipient role exactly once.');if(!e.fields.length)fail(400,'TEMPLATE_EMPTY','Save documents and fields before creating a template.');const documents=(await c.query('SELECT id FROM documents WHERE envelope_id=$1 ORDER BY '+documentOrder,[e.id])).rows;const snapshot={fields:e.fields,routing:e.routing,documents:documents.map(d=>d.id),roles:v.roles.map(r=>({...r,order:rs.find(x=>x.id===r.recipientId).routing_order}))};const t=(await c.query('INSERT INTO templates(company_id,owner_id,name,source_envelope_id,roles,snapshot) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,name,roles',[p.companyId,p.userId,v.name,e.id,JSON.stringify(snapshot.roles),JSON.stringify(snapshot)])).rows[0];await audit(c,e,p,'template_created',{templateId:t.id});return t;});}
type DraftSnapshot={routing:string;documents:string[];fields:Field[];note?:string;subject?:string};
type DraftAssignment={roleId:string;order:number;name:string;email:string;accessCode?:string};

export async function copyTemplateDraft(c:PoolClient,p:Principal,sourceEnvelopeId:string,title:string,snapshot:DraftSnapshot,assignments:DraftAssignment[]){
  // Lifecycle changes lock the envelope first. Read deletion state after acquiring that lock.
  const source=await c.query('SELECT id FROM envelopes WHERE id=$1 AND company_id=$2 FOR SHARE',[sourceEnvelopeId,p.companyId]);
  if(!source.rowCount||(await c.query('SELECT 1 FROM envelope_lifecycle WHERE envelope_id=$1 AND deleted_at IS NOT NULL',[sourceEnvelopeId])).rowCount){
    fail(409,'TEMPLATE_UNAVAILABLE','The template source is unavailable.');
  }
  return copyDraft(c,p,sourceEnvelopeId,title,snapshot,assignments);
}

async function copyDraft(c:PoolClient,p:Principal,sourceEnvelopeId:string,title:string,snapshot:DraftSnapshot,assignments:DraftAssignment[],predecessor?:string){
  const e=(await c.query('INSERT INTO envelopes(company_id,owner_id,title,routing,note,subject) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[p.companyId,p.userId,title,snapshot.routing,snapshot.note??'',snapshot.subject??''])).rows[0];
  const documentMap=new Map<string,string>(),recipientMap=new Map<string,string>();
  for(const documentId of snapshot.documents){
    const d=(await c.query('SELECT * FROM documents WHERE id=$1 AND envelope_id=$2',[documentId,sourceEnvelopeId])).rows[0];
    if(!d||hash(d.original)!==d.sha256||hash(d.signing)!==d.sha256)fail(409,'SOURCE_INVALID','Template source failed integrity verification.');
    const id=randomUUID();
    documentMap.set(d.id,id);
    await c.query('INSERT INTO documents(id,envelope_id,name,original,signing,sha256,size,geometry) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,e.id,d.name,d.original,d.signing,d.sha256,d.size,JSON.stringify(d.geometry)]);
    await c.query('INSERT INTO source_files(document_id,name,bytes,sha256,converted_sha256,converter) SELECT $1,name,bytes,sha256,converted_sha256,converter FROM source_files WHERE document_id=$2',[id,d.id]);
  }
  for(const r of assignments){
    const id=randomUUID();
    recipientMap.set(r.roleId,id);
    const v=recipientInput.parse({...r,id,order:r.order});
    await c.query('INSERT INTO recipients(id,envelope_id,name,email,routing_order,access_verifier) VALUES($1,$2,$3,$4,$5,$6)',[id,e.id,v.name,v.email,v.order,v.accessCode?verifier(v.accessCode):null]);
  }
  const fields=snapshot.fields.map(field=>{
    const documentId=documentMap.get(field.documentId),recipientId=recipientMap.get(field.recipientId);
    if(!documentId||!recipientId)fail(400,'TEMPLATE_INVALID','Template has an invalid field assignment.');
    return {...field,id:randomUUID(),documentId,recipientId};
  });
  e.fields=fields;e.document_order=[...documentMap.values()];
  await c.query('UPDATE envelopes SET fields=$2,document_order=$3 WHERE id=$1',[e.id,JSON.stringify(fields),e.document_order]);
  await c.query('INSERT INTO envelope_lifecycle(envelope_id,predecessor_id,reminder_days) VALUES($1,$2,coalesce((SELECT reminder_days FROM envelope_lifecycle WHERE envelope_id=$2),3))',[e.id,predecessor??null]);
  await audit(c,e,p,'draft_created',{
    predecessorId:predecessor??null,
    ...(predecessor?{reissueRecipientMap:Object.fromEntries(recipientMap)}:{}),
  });
  return details(c,e);
}
export async function useTemplate(p:Principal,input:unknown){const v=z.object({templateId:uid,title:z.string().trim().min(1).max(160),assignments:z.array(z.object({roleId:uid,name:z.string(),email:z.string(),accessCode:z.string().optional()})).min(1).max(10)}).parse(input);return transaction(async c=>{await member(c,p,true);const t=await templateAccess(c,p,v.templateId),roles=t.snapshot.roles;if(v.assignments.length!==roles.length||new Set(v.assignments.map(a=>a.roleId)).size!==roles.length||roles.some((r:any)=>!v.assignments.some(a=>a.roleId===r.recipientId)))fail(400,'ROLE_ASSIGNMENT','Assign every named role exactly once.');const e=await copyTemplateDraft(c,p,t.source_envelope_id,v.title,t.snapshot,v.assignments.map(a=>({...a,order:roles.find((r:any)=>r.recipientId===a.roleId).order})));await audit(c,{company_id:p.companyId,id:e.id},p,'template_used',{templateId:t.id});return e;});}
export async function shareTemplate(p:Principal,input:unknown){const v=z.object({templateId:uid,userId:z.string().min(1).max(100),remove:z.boolean().default(false)}).parse(input);return transaction(async c=>{const t=await templateAccess(c,p,v.templateId,true);if(!v.remove&&!(await c.query('SELECT 1 FROM memberships WHERE company_id=$1 AND user_id=$2 AND active=true FOR SHARE',[p.companyId,v.userId])).rowCount)fail(403,'MEMBERSHIP_REQUIRED','Share only with active colleagues.');if(v.remove)await c.query('DELETE FROM template_shares WHERE template_id=$1 AND user_id=$2',[t.id,v.userId]);else await c.query('INSERT INTO template_shares(template_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[t.id,v.userId]);await audit(c,{company_id:p.companyId},p,'template_shared',{templateId:t.id,userId:v.userId,removed:v.remove});return {shared:!v.remove};});}
export async function reissueEnvelope(p:Principal,input:unknown){const v=z.object({envelopeId:uid,reason:z.string().trim().min(3).max(500)}).parse(input);return transaction(async c=>{const e=await envelope(c,p,v.envelopeId,true);if(!['voided','declined','expired'].includes(e.state))fail(409,'VOID_FIRST','Only an envelope that was voided, declined or ran out of time can be copied to correct it.');const docs=(await c.query('SELECT id FROM documents WHERE envelope_id=$1 ORDER BY '+documentOrder,[e.id])).rows,rs=(await c.query('SELECT * FROM recipients WHERE envelope_id=$1 ORDER BY routing_order',[e.id])).rows;await c.query('UPDATE recipients SET token_hash=NULL WHERE envelope_id=$1 AND status<>\'signed\'',[e.id]);const next=await copyDraft(c,p,e.id,e.title,{documents:docs.map(d=>d.id),fields:e.fields,routing:e.routing,note:e.note,subject:e.subject},rs.map(r=>({roleId:r.id,name:r.name,email:r.email,order:r.routing_order})),e.id);await audit(c,e,p,'envelope_reissued',{replacementId:next.id,reason:v.reason});await audit(c,{company_id:p.companyId,id:next.id},p,'predecessor_linked',{predecessorId:e.id,reason:v.reason});return next;});}
const lockedText='The access code is locked after five wrong tries. Set a new one for this person.';
export async function rotateRecipient(p:Principal,input:unknown){const v=z.object({envelopeId:uid,recipientId:uid,reason:z.string().trim().min(3).max(500)}).parse(input);return transaction(async c=>{const e=await envelope(c,p,v.envelopeId,true);if(!['sent','viewed','part-signed'].includes(e.state))fail(409,'SIGNING_CLOSED','Signing is closed.');const r=(await c.query('SELECT * FROM recipients WHERE id=$1 AND envelope_id=$2 FOR UPDATE',[v.recipientId,e.id])).rows[0];if(!r||['signed','declined'].includes(r.status))fail(409,'RECIPIENT_UNAVAILABLE','This person has already answered.');if(r.attempts>=5)fail(409,'CODE_LOCKED',lockedText);await queueSigning(c,e,r,'link_reissue',randomUUID());await audit(c,e,p,'recipient_link_reissued',{recipientId:r.id,reason:v.reason});return {queued:true};});}
/** Fixes the name, address or access code of somebody who has not signed, or asks a colleague instead. Signatures already given stay. */
export async function correctRecipient(p:Principal,input:unknown){
 const v=z.object({envelopeId:uid,recipientId:uid,name:recipientInput.shape.name,email:z.string().trim().toLowerCase().pipe(recipientInput.shape.email),accessCode:recipientInput.shape.accessCode}).parse(input);
 return transaction(async c=>{
  const e=await envelope(c,p,v.envelopeId,true);
  if(!['sent','viewed','part-signed'].includes(e.state))fail(409,'SIGNING_CLOSED','Signing is closed, so the people can’t be changed any more.');
  const r=(await c.query('SELECT * FROM recipients WHERE id=$1 AND envelope_id=$2 FOR UPDATE',[v.recipientId,e.id])).rows[0];
  if(!r||['signed','declined'].includes(r.status))fail(409,'RECIPIENT_UNAVAILABLE',r?.status==='signed'?`${r.name} has already signed, so this can’t be changed.`:'This person can’t be changed any more.');
  if((await c.query('SELECT 1 FROM signing_link_claims WHERE envelope_id=$1',[e.id])).rowCount)fail(409,'STARTED_BY_SIGNER','This person confirmed their own email address to start signing, so it can’t be changed here.');
  const moved=v.email!==r.email.toLowerCase(),another=moved||v.name!==r.name;
  if(!another&&!v.accessCode)fail(400,'NOTHING_CHANGED','Change the name or the email address first.');
  if(r.attempts>=5&&!v.accessCode)fail(409,'CODE_LOCKED',lockedText);
  // A new address gets its own link, which ends the old one: emails still on their way to the old address are dropped.
  await c.query(`UPDATE recipients SET name=$2,email=$3,access_verifier=$4,attempts=$5,token_hash=CASE WHEN $6 THEN NULL ELSE token_hash END,
   status=CASE WHEN $7 THEN 'pending' ELSE status END,consent_at=CASE WHEN $7 THEN NULL ELSE consent_at END,reassigned_at=CASE WHEN $7 THEN clock_timestamp() ELSE reassigned_at END WHERE id=$1`,
   [r.id,v.name,moved?v.email:r.email,v.accessCode?verifier(v.accessCode):r.access_verifier,v.accessCode?0:r.attempts,moved,another]);
  if(moved)await queueSigning(c,e,{...r,name:v.name,email:v.email},'link_reissue',randomUUID());
  await audit(c,e,p,'recipient_corrected',{recipientId:r.id,from:{name:r.name,email:r.email},to:{name:v.name,email:moved?v.email:r.email},newAccessCode:!!v.accessCode});
  return {emailed:moved&&mailConfigured(),newLink:moved};
 });
}
async function signingRecipient(c:PoolClient,e:{id:string;company_id:string;state:string},recipientId:string){
 if(!['sent','viewed','part-signed'].includes(e.state))fail(409,'SIGNING_CLOSED','Signing is closed.');
 const r=(await c.query('SELECT id,status,token_hash,attempts FROM recipients WHERE id=$1 AND envelope_id=$2 FOR UPDATE',[recipientId,e.id])).rows[0];
 if(!r||['signed','declined'].includes(r.status))fail(409,'RECIPIENT_UNAVAILABLE','This person has already answered.');
 return {r,problem:(await mailProblems(c,e.company_id,e.id)).find(v=>v.recipient_id===r.id)};
}
async function currentSigningMail(c:PoolClient,envelopeId:string,r:{id:string;token_hash:string}){
 const jobs=(await c.query("SELECT payload FROM delivery_jobs WHERE envelope_id=$1 AND recipient_id=$2 AND kind IN ('signing_request','link_reissue') ORDER BY created_at DESC,id",[envelopeId,r.id])).rows;
 const current=jobs.map(j=>unseal<Parameters<typeof queueMail>[1]>(j.payload)).find(j=>j.tokenHash===r.token_hash);
 if(!current?.actionUrl)fail(409,'LINK_UNAVAILABLE','This link can’t be read any more. Choose Reissue this link, then copy it.');
 return {...current,actionUrl:current.actionUrl};
}
// Without a delivered email nobody receives their link, so the people who manage the envelope pass it on themselves.
export async function signingLink(p:Principal,input:unknown){const v=z.object({envelopeId:uid,recipientId:uid}).parse(input);return transaction(async c=>{
 const e=await envelope(c,p,v.envelopeId,true),{r,problem}=await signingRecipient(c,e,v.recipientId);
 if(mailConfigured()&&!problem)fail(409,'EMAIL_ON','Signing links are sent by email. Use Reissue this link if a recipient lost theirs.');
 const {actionUrl}=await currentSigningMail(c,e.id,r);
 await audit(c,e,p,'signing_link_copied',{recipientId:r.id});
 return {url:actionUrl};
});}
// Only ever on a person's request. The same link goes out, so an earlier email that arrives after all still works.
export async function sendAgain(p:Principal,input:unknown){const v=z.object({envelopeId:uid,recipientId:uid}).parse(input);return transaction(async c=>{
 const e=await envelope(c,p,v.envelopeId,true),{r,problem}=await signingRecipient(c,e,v.recipientId);
 if(!problem)fail(409,'EMAIL_ON_ITS_WAY','This email was sent or is still being sent. Reload the envelope to see the latest.');
 if(r.attempts>=5)fail(409,'CODE_LOCKED',lockedText);
 await queueMail(c,{...await currentSigningMail(c,e.id,r),kind:'signing_request',key:`again:${problem.id}`});
 await audit(c,e,p,'signing_email_queued_again',{recipientId:r.id});
 return {queued:true};
});}
export async function manualReminder(p:Principal,input:unknown){const v=z.object({envelopeId:uid,recipientId:uid}).parse(input);return transaction(async c=>{const e=await envelope(c,p,v.envelopeId,true);if(!['sent','viewed','part-signed'].includes(e.state))fail(409,'SIGNING_CLOSED','Signing is closed, so nobody is reminded any more.');const r=(await c.query('SELECT * FROM recipients WHERE envelope_id=$1 AND id=$2',[e.id,v.recipientId])).rows[0];if(!r||['signed','declined'].includes(r.status))fail(409,'RECIPIENT_UNAVAILABLE','This person has already answered.');
  if(r.attempts>=5)fail(409,'CODE_LOCKED',lockedText);
  if(e.routing==='sequential'&&(await c.query("SELECT 1 FROM recipients WHERE envelope_id=$1 AND routing_order<$2 AND status<>'signed'",[e.id,r.routing_order])).rowCount)fail(409,'WAITING_FOR_RECIPIENT',`It is not ${r.name}’s turn to sign yet.`);
  const j=(await c.query("SELECT * FROM delivery_jobs WHERE envelope_id=$1 AND recipient_id=$2 AND kind IN ('signing_request','link_reissue') ORDER BY created_at DESC LIMIT 1",[e.id,r.id])).rows[0];if(!j)fail(409,'LINK_UNAVAILABLE','Reissue this recipient link first.');const payload=unseal(j.payload),key=`manual:${r.id}:${Math.floor(Date.now()/3600000)}`;if((await c.query('SELECT 1 FROM delivery_jobs WHERE event_key=$1',[key])).rowCount)fail(429,'REMINDER_RATE_LIMITED','This person got a reminder within the last hour. Try again later.');await queueMail(c,{...payload,subject:`Reminder: ${String(payload.subject).replace(/^Reminder: /,'')}`,kind:'reminder',key});await audit(c,e,p,'reminder_queued',{recipientId:r.id});return {queued:true};});}
export async function lifecycle(p:Principal,input:unknown){const v=z.object({envelopeId:uid,action:z.enum(['archive','restore','delete','schedule']),reason:z.string().trim().max(500).default(''),reminderDays:z.number().int().min(0).max(30).optional(),retentionDays:z.number().int().min(1).max(3650).optional()}).parse(input);return transaction(async c=>{const e=await envelope(c,p,v.envelopeId,true);
  if(v.action==='delete'&&e.state==='draft'){
   // Nobody was asked to sign a draft, so the person who manages it may delete it without giving a reason.
   // Its templates would stop working, which only an administrator can decide, with a reason.
   const template=(await c.query('SELECT name FROM templates WHERE source_envelope_id=$1 AND deleted_at IS NULL LIMIT 1',[e.id])).rows[0];
   if(template&&!((await member(c,p)).role==='admin'&&v.reason.length>=3))fail(409,'DRAFT_IN_TEMPLATE',`The template “${template.name}” uses the files of this draft, so it can’t be deleted.`);
  }else if(v.action==='delete'){await admin(c,p);if(v.reason.length<3)fail(400,'REASON_REQUIRED','A deletion reason is required.');if(!['completed','declined','expired','voided'].includes(e.state))fail(409,'VOID_FIRST','People can still sign this envelope. Void it first.');}
  if(v.action==='archive'&&!['completed','declined','expired','voided'].includes(e.state))fail(409,'ACTIVE_ENVELOPE','Only a finished envelope can be archived. Void it first.');await c.query('INSERT INTO envelope_lifecycle(envelope_id) VALUES($1) ON CONFLICT DO NOTHING',[e.id]);if(v.action==='schedule')await c.query("UPDATE envelope_lifecycle SET reminder_days=coalesce($2,reminder_days),retention_at=CASE WHEN $3::int IS NULL THEN retention_at ELSE clock_timestamp()+$3*interval '1 day' END WHERE envelope_id=$1",[e.id,v.reminderDays??null,v.retentionDays??null]);else if(v.action==='restore'){
  // Keep the retention date. One that has passed starts again, or the next scheduler run would archive the envelope at once.
  const restarted=(await c.query("SELECT 1 FROM envelope_lifecycle WHERE envelope_id=$1 AND retention_at<=clock_timestamp()",[e.id])).rowCount===1;
  const {retention_at}=(await c.query("UPDATE envelope_lifecycle SET archived_at=NULL,deleted_at=NULL,retention_at=CASE WHEN $2 THEN clock_timestamp()+coalesce((SELECT retention_days FROM company_settings WHERE company_id=$3),365)*interval '1 day' ELSE retention_at END WHERE envelope_id=$1 RETURNING retention_at",[e.id,restarted,p.companyId])).rows[0];
  await audit(c,e,p,'envelope_restore',{reason:v.reason,retentionAt:retention_at});
  return {saved:true,retentionAt:retention_at as Date|null,restarted};
 }else await c.query(`UPDATE envelope_lifecycle SET ${v.action==='delete'?'deleted_at':'archived_at'}=clock_timestamp() WHERE envelope_id=$1`,[e.id]);await audit(c,e,p,`envelope_${v.action}`,{reason:v.reason,reminderDays:v.reminderDays,retentionDays:v.retentionDays});return {saved:true};});}
export async function settings(p:Principal){return transaction(async c=>{await admin(c,p);const s=(await c.query(`SELECT coalesce(nullif(s.brand_name,''),c.name) AS brand_name,coalesce(s.brand_color,'#2563eb') AS brand_color,${logoAddress} AS logo,coalesce(s.retention_days,365) AS retention_days,s.webhook_url,s.webhook_secret IS NOT NULL AS webhook_configured
  FROM companies c LEFT JOIN company_settings s ON s.company_id=c.id WHERE c.id=$1`,[p.companyId])).rows[0];return {...s,emailConfigured:mailConfigured(),emailFrom:mailConfigured()?process.env.NEANDER_EMAIL_FROM:null,emailDispatchEnabled:mailConfigured(),schedulerConfigured:schedulerConfigured(),webhookDispatchEnabled:process.env.NODE_ENV==='production'&&process.env.WEBHOOK_DISPATCH_ENABLED==='1'};});}
/** Saves the settings it gets. The others stay as they are, and a new workspace starts from its own name. */
export async function saveSettings(p:Principal,input:unknown){const v=z.object({brandName:z.string().trim().min(1).max(100).optional(),brandColor:z.string().regex(/^#[a-fA-F0-9]{6}$/).optional(),logo:z.string().max(180000).nullable().optional(),retentionDays:z.number().int().min(1).max(3650).optional(),webhookUrl:z.string().max(2000).nullable().optional(),webhookSecret:z.string().min(32).max(128).optional()}).parse(input);if(v.logo){if(!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v.logo))fail(400,'LOGO_INVALID','Use a PNG logo up to 128 KB and 512 × 512 pixels.');const bytes=Buffer.from(v.logo.split(',')[1],'base64');if(bytes.length>128*1024||bytes.length<24||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||bytes.readUInt32BE(16)>512||bytes.readUInt32BE(20)>512||bytes.readUInt32BE(16)<1||bytes.readUInt32BE(20)<1)fail(400,'LOGO_INVALID','Use a PNG up to 128 KB and 512 × 512 pixels.');try{await (await PDFDocument.create()).embedPng(bytes);}catch{fail(400,'LOGO_INVALID','This logo couldn’t be read. Choose another picture.');}}if(v.webhookUrl)try{safeWebhookUrl(v.webhookUrl);}catch{fail(400,'WEBHOOK_URL','Use a public HTTPS webhook URL on port 443.');}return transaction(async c=>{await admin(c,p);
  await c.query("INSERT INTO company_settings(company_id,brand_name,brand_color,retention_days) SELECT id,name,'#2563eb',365 FROM companies WHERE id=$1 ON CONFLICT(company_id) DO NOTHING",[p.companyId]);
  await c.query('UPDATE company_settings SET brand_name=coalesce($2,brand_name),brand_color=coalesce($3,brand_color),logo=CASE WHEN $4 THEN $5 ELSE logo END,retention_days=coalesce($6,retention_days),webhook_url=CASE WHEN $7 THEN $8 ELSE webhook_url END,webhook_secret=coalesce($9,webhook_secret) WHERE company_id=$1',
   [p.companyId,v.brandName??null,v.brandColor??null,v.logo!==undefined,v.logo??null,v.retentionDays??null,v.webhookUrl!==undefined,v.webhookUrl||null,v.webhookSecret?seal(v.webhookSecret):null]);
  if(v.webhookUrl&&!(await c.query('SELECT 1 FROM company_settings WHERE company_id=$1 AND webhook_secret IS NOT NULL',[p.companyId])).rowCount)fail(400,'WEBHOOK_SECRET','Provide a webhook secret of at least 32 characters.');await audit(c,{company_id:p.companyId},p,'settings_updated');return {saved:true};});}
// Scheduler run summaries cover all companies and belong to the operator path.
export async function deliveryLog(p:Principal){return transaction(async c=>{await admin(c,p);
 const mail=(await c.query(`SELECT j.id,j.envelope_id,e.title,r.name,j.kind,CASE WHEN j.status='pending' AND $2=false THEN 'not_configured' ELSE j.status END AS status,j.attempts,coalesce(j.last_error,CASE WHEN $2=false THEN 'Neander managed email is not provisioned' ELSE 'Not delivered yet' END) AS last_error,j.provider_id,j.created_at,j.payload
   FROM delivery_jobs j LEFT JOIN envelopes e ON e.id=j.envelope_id LEFT JOIN recipients r ON r.id=j.recipient_id WHERE j.company_id=$1 ORDER BY j.created_at DESC,j.id LIMIT 200`,[p.companyId,mailConfigured()])).rows
  // The address the email went to, which is not always the person’s address of today.
  .map(({payload,...job})=>{let email:string|null=null;try{email=unseal<{email:string}>(payload).email;}catch{/* Written with an earlier secret. */}return {...job,email};});
 return {mail,mailAttempts:(await c.query('SELECT a.* FROM delivery_attempts a JOIN delivery_jobs j ON j.id=a.job_id WHERE j.company_id=$1 ORDER BY a.created_at DESC LIMIT 200',[p.companyId])).rows,webhooks:(await c.query('SELECT w.id,w.event,w.envelope_id,e.title,w.status,w.attempts,w.last_error,w.created_at FROM webhook_events w LEFT JOIN envelopes e ON e.id=w.envelope_id WHERE w.company_id=$1 ORDER BY w.created_at DESC LIMIT 200',[p.companyId])).rows,webhookAttempts:(await c.query('SELECT a.* FROM webhook_attempts a JOIN webhook_events e ON e.id=a.event_id WHERE e.company_id=$1 ORDER BY a.created_at DESC LIMIT 200',[p.companyId])).rows,runs:[]};});}
export async function retryDelivery(p:Principal,input:unknown){
 const v=z.object({id:uid,kind:z.enum(['mail','webhook'])}).parse(input);
 return transaction(async c=>{
  await admin(c,p);
  if(v.kind==='mail'){
   const j=(await c.query('SELECT * FROM delivery_jobs WHERE id=$1 AND company_id=$2 FOR UPDATE',[v.id,p.companyId])).rows[0];
   if(!mailConfigured()&&j&&!j.attempts)fail(409,'EMAIL_OFF','This email goes out by itself once email is turned on.');
   if(!j||!['not_configured','disabled','retry','failed','waiting'].includes(j.status)||j.attempts>=5)fail(409,'RETRY_UNSAFE','This email may have arrived already, so it isn’t sent again.');
   if(j.kind===publicVerificationKind&&j.status==='failed')await checkPublicVerificationCapacity(c);
   await c.query("UPDATE delivery_jobs SET status='pending',next_at=clock_timestamp() WHERE id=$1",[j.id]);
  }else{
   const q=await c.query("UPDATE webhook_events SET status='pending',next_at=clock_timestamp() WHERE id=$1 AND company_id=$2 AND status IN ('retry','failed') AND attempts<5 RETURNING id",[v.id,p.companyId]);
   if(!q.rowCount)fail(409,'RETRY_UNSAFE','This event can’t be sent again.');
  }
  await audit(c,{company_id:p.companyId},p,'delivery_retry_requested',{id:v.id,kind:v.kind});
  return {queued:true};
 });
}
export async function revokeShare(p:Principal,envelopeId:string,userId:string){return transaction(async c=>{const e=await envelope(c,p,envelopeId,true);await c.query('DELETE FROM envelope_shares WHERE envelope_id=$1 AND user_id=$2',[e.id,userId]);await audit(c,e,p,'share_revoked',{userId});return {revoked:true};});}
export async function shareList(p:Principal,envelopeId:string){return transaction(async c=>{const e=await envelope(c,p,envelopeId);return (await c.query('SELECT s.user_id FROM envelope_shares s WHERE s.envelope_id=$1',[e.id])).rows;});}
