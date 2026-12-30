import { mailProblems,queueStatus,queueSigning,queueSentCopies,mailConfigured,type StatusNotificationOptions } from "./automation";
import { convertDocx } from "./docx";
import { createHmac, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { transaction } from "./db";
import { fail, AppError } from "./errors";
import { hash, newToken, verifier, verifyCode } from "./crypto";
import { preparePdf, flatten } from "./pdf";
import { CERTIFICATE_NAME,certificatePdf,pageCount } from "./certificate";
import { checkFileName, titleFromFile } from "../lib/file-name";
import { senderTextProblem } from "../lib/signing";
import { bySender, CERTIFICATE_PAGE, copyInput, draftInput, recipientInput, fieldInside, terminal, CONSENT_STATEMENT, CONSENT_TEXT, isTodaySomewhere, validateValues, valuesInput, type CopyTime, type Field, type Geometry } from "../lib/model";
import type { ReissueCodeRequirement } from "../lib/ui-types";
import { logoAddress,peoplePictures } from "./pictures";

export type Principal = { userId: string; companyId: string; ip?: string; ua?: string };
export type Access = { token: string; code?: string; ip?: string; ua?: string };
type Envelope = { id:string;company_id:string;owner_id:string;title:string;state:string;version:number;routing:string;fields:Field[];expires_at:Date|null;sent_at:Date|null;completed_at:Date|null;folder:string;tags:string[];reason:string|null;note:string;subject:string;document_order:string[] };
type Recipient = { id:string;envelope_id:string;name:string;email:string;routing_order:number;status:string;access_verifier:string|null;attempts:number;consent_at:Date|null;values:Record<string,string|boolean>;submission_key:string|null;submission_hash:string|null };
const id = (v: string) => z.uuid().parse(v);
export async function member(c: PoolClient, p: Principal, write=false, lock=true) {
  id(p.companyId);
  const m=(await c.query(`SELECT * FROM memberships WHERE company_id=$1 AND user_id=$2 AND active=true${lock?" FOR SHARE":""}`,[p.companyId,p.userId])).rows[0];
  if(!m) fail(403,"MEMBERSHIP_REQUIRED","An active company membership is required.");
  if(write && !["admin","sender"].includes(m.role)) fail(403,"READ_ONLY","Your role can view envelopes but cannot change them.");
  return m;
}
export async function audit(c:PoolClient,e:{company_id:string;id?:string},p:{userId?:string;ip?:string;ua?:string},event:string,data:unknown={},notificationOptions:StatusNotificationOptions={}) {
  const {rows:[entry]}=await c.query<{id:string}>("INSERT INTO audit_events(company_id,envelope_id,actor,event,ip,ua,data) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",[e.company_id,e.id??null,p.userId??"recipient",event,p.ip??null,p.ua?.slice(0,512)??null,JSON.stringify(data)]);
  await queueStatus(c,e,event,entry.id,notificationOptions);
  return entry.id;
}
export async function expire(c:PoolClient,e:Envelope,p:{ip?:string;ua?:string}) {
  const expired=(await c.query("SELECT $1::timestamptz <= clock_timestamp() AS expired",[e.expires_at])).rows[0].expired;
  if(!terminal.includes(e.state) && e.state!=="draft" && expired) {
    await c.query("UPDATE envelopes SET state='expired',version=version+1 WHERE id=$1",[e.id]); e.state="expired";
    await audit(c,e,p,"expired");
  }
}
export async function envelope(c:PoolClient,p:Principal,envelopeId:string,write=false) {
  const m=await member(c,p,write);
  const e=(await c.query("SELECT * FROM envelopes WHERE id=$1 AND company_id=$2 FOR UPDATE",[id(envelopeId),p.companyId])).rows[0] as Envelope|undefined;
  if(!e) fail(404,"NOT_FOUND","Envelope not found.");
  const life=(await c.query("SELECT * FROM envelope_lifecycle WHERE envelope_id=$1",[e.id])).rows[0];
  if(life?.deleted_at && m.role!=="admin") fail(404,"NOT_FOUND","Envelope not found.");
  if(m.role!=="admin" && e.owner_id!==p.userId) {
    const shared=(await c.query("SELECT 1 FROM envelope_shares WHERE envelope_id=$1 AND user_id=$2",[e.id,p.userId])).rowCount;
    if(write || !shared) fail(404,"NOT_FOUND","Envelope not found.");
  }
  await expire(c,e,p); return e;
}
function draft(e:Envelope,version:number) { if(e.state!=="draft") fail(409,"FROZEN","This envelope was sent, so it can’t be changed. Void it to stop signing."); if(e.version!==version) fail(409,"VERSION_CONFLICT","This envelope was changed somewhere else. Reload the page to see it."); }
async function reissueCodeRequirements(c:PoolClient,e:Envelope) {
  // The predecessor's assignments and the creation audit are immutable.
  const {rows}=await c.query<ReissueCodeRequirement>(`
    SELECT r.id AS "originalRecipientId", r.name, r.routing_order AS "order",
           creation.data->'reissueRecipientMap'->>(r.id::text) AS "recipientId"
    FROM envelope_lifecycle l
    JOIN recipients r ON r.envelope_id=l.predecessor_id
    LEFT JOIN audit_events creation ON creation.envelope_id=l.envelope_id AND creation.event='draft_created'
    WHERE l.envelope_id=$1 AND r.access_verifier IS NOT NULL
    ORDER BY r.routing_order,r.id
  `,[e.id]);
  return rows;
}
const activityPageSize=50;
type ActivityRow={actor:string;event:string;data:Record<string,unknown>;created_at:Date};
type Someone={name:string|null;email:string|null};
/** Adds the names behind the ids. Someone who was corrected later keeps the name they had at that moment. */
async function named<T extends ActivityRow>(c:PoolClient,envelopeId:string,events:T[]) {
  const people=new Map((await c.query<Someone&{id:string}>("SELECT id::text,name,email FROM recipients WHERE envelope_id=$1 UNION ALL SELECT id::text,coalesce(nullif(name,''),email),email FROM completion_copies WHERE envelope_id=$1",[envelopeId])).rows.map(r=>[r.id,r]));
  const files=new Map((await c.query<{id:string;name:string}>("SELECT id::text,name FROM documents WHERE envelope_id=$1 UNION ALL SELECT id::text,CASE kind WHEN 'certificate' THEN 'Certificate of completion' WHEN 'receipt' THEN 'Completion receipt' ELSE name END FROM outputs WHERE envelope_id=$1",[envelopeId])).rows.map(r=>[r.id,r.name]));
  const changes=(await c.query<Someone&{at:Date;id:string}>("SELECT created_at AS at,data->>'recipientId' AS id,data->'from'->>'name' AS name,data->'from'->>'email' AS email FROM audit_events WHERE envelope_id=$1 AND event='recipient_corrected' ORDER BY created_at,id",[envelopeId])).rows;
  const other=(e:ActivityRow)=>e.data?.recipientId??e.data?.copyId??e.data?.userId??(e.event==="owner_reassigned"?e.data?.to:undefined);
  const staff=new Map((await c.query<{id:string;name:string}>('SELECT id,name FROM "user" WHERE id=ANY($1::text[])',[events.flatMap(e=>[e.actor,other(e)]).filter(id=>typeof id==="string")])).rows.map(u=>[u.id,u.name]));
  // Colleagues are named without their address, which this page has never shown.
  const who=(id:unknown,at:Date):Someone=>{
    if(typeof id!=="string")return {name:null,email:null};
    const then=changes.find(change=>change.id===id&&change.at>at),now=people.get(id);
    return {name:then?.name??now?.name??staff.get(id)??null,email:then?.email??now?.email??null};
  };
  return events.map(e=>{
    const actor=who(e.actor.replace(/^(recipient|copy|completion):/,""),e.created_at),about=who(other(e),e.created_at),file=[e.data?.documentId,e.data?.outputId,e.data?.id].find(id=>typeof id==="string");
    return {...e,actor_name:actor.name,actor_email:actor.email,about:about.name,about_email:about.email,file:files.get(String(file).toLowerCase())??null};
  });
}
async function activityPage(c:PoolClient,envelopeId:string,before:string|null=null) {
  // Resolve the cursor in PostgreSQL so the timestamp retains microsecond precision.
  const boundary=before===null?"":`AND (created_at,id) < (
    SELECT created_at,id FROM audit_events WHERE envelope_id=$1 AND id=$3
  )`;
  const params=before===null?[envelopeId,activityPageSize+1]:[envelopeId,activityPageSize+1,before];
  const {rows}=await c.query<{
    id:string;actor:string;event:string;ip:string|null;ua:string|null;data:Record<string,unknown>;created_at:Date;
  }>(`
    SELECT id,actor,event,ip,ua,data,created_at FROM audit_events
    WHERE envelope_id=$1 ${boundary}
    ORDER BY created_at DESC,id DESC LIMIT $2
  `,params);
  const events=await named(c,envelopeId,rows.slice(0,activityPageSize).reverse());
  return {events,nextActivityCursor:rows.length>activityPageSize?events[0].id:null};
}
export async function getEnvelopeActivity(p:Principal,envelopeId:string,before:string|null) {
  return transaction(async c=>{
    const e=await envelope(c,p,envelopeId);
    return activityPage(c,e.id,before===null?null:z.guid().parse(before));
  });
}
// The sender's order. Files added since, and envelopes from before the order was kept, go by age.
export const documentOrder="array_position((SELECT o.document_order FROM envelopes o WHERE o.id=documents.envelope_id),documents.id),created_at,id";
const outputOrder="array_position(ARRAY['signed_pdf','certificate','receipt'],kind),created_at,array_position((SELECT o.document_order FROM envelopes o WHERE o.id=outputs.envelope_id),outputs.document_id),id";
export const isOpen=(state:string)=>["sent","viewed","part-signed"].includes(state);
export async function details(c:PoolClient,e:Envelope) {
  const docs=(await c.query("SELECT id,name,sha256,size,geometry,EXISTS(SELECT 1 FROM source_files s WHERE s.document_id=documents.id) AS converted,coalesce((SELECT converter FROM source_files s WHERE s.document_id=documents.id),'') AS converter FROM documents WHERE envelope_id=$1 ORDER BY "+documentOrder,[e.id])).rows;
  const rs=(await c.query("SELECT id,name,email,routing_order,status,consent_at,signed_at,access_verifier IS NOT NULL AS has_access_code,access_verifier IS NOT NULL AND attempts>=5 AND signed_at IS NULL AS locked FROM recipients WHERE envelope_id=$1 ORDER BY routing_order,id",[e.id])).rows;
  if(isOpen(e.state))for(const problem of await mailProblems(c,e.company_id,e.id))Object.assign(rs.find(r=>r.id===problem.recipient_id)??{},{mail_problem:problem.status});
  const activity=await activityPage(c,e.id);
  const outs=(await c.query("SELECT id,document_id,name,kind,sha256,size,pages FROM outputs WHERE envelope_id=$1 ORDER BY "+outputOrder,[e.id])).rows;
  const deliveries=(await c.query("SELECT id,kind,status,attempts,last_error,created_at FROM outbox WHERE envelope_id=$1 ORDER BY created_at",[e.id])).rows;
  const lifecycle=(await c.query("SELECT * FROM envelope_lifecycle WHERE envelope_id=$1",[e.id])).rows[0]??null;
  const requirements=e.state==="draft"&&lifecycle?.predecessor_id?await reissueCodeRequirements(c,e):[];
  const copies=(await c.query(`SELECT ${copyColumns} FROM completion_copies WHERE envelope_id=$1 ORDER BY position,id`,[e.id])).rows;
  const claimed=isOpen(e.state)&&!!(await c.query("SELECT 1 FROM signing_link_claims WHERE envelope_id=$1",[e.id])).rowCount;
  const templates=(await c.query("SELECT name FROM templates WHERE source_envelope_id=$1 AND deleted_at IS NULL ORDER BY name,id",[e.id])).rows.map(t=>t.name);
  return {...e,lifecycle,copies,templates,started_by_signer:claimed,documents:docs,recipients:rs,...activity,outputs:outs,deliveries,
    ...(requirements.length?{reissueCodeRequirements:requirements}:{})};
}
export const envelopeReadFilter = `e.company_id=$1
  AND (l.deleted_at IS NULL OR $3='admin')
  AND ($3='admin' OR e.owner_id=$2 OR EXISTS(
    SELECT 1 FROM envelope_shares s WHERE s.envelope_id=e.id AND s.user_id=$2
  ))`;

export async function workspace(p:Principal) {return transaction(async c=>{
  const m=await member(c,p);
  const company=(await c.query(`SELECT c.id,coalesce(nullif(s.brand_name,''),c.name) AS name,${logoAddress} AS logo FROM companies c LEFT JOIN company_settings s ON s.company_id=c.id WHERE c.id=$1`,[p.companyId])).rows[0];
  const envelopes=(await c.query(`SELECT e.*,l.archived_at,l.deleted_at,u.name AS owner_name,(SELECT count(*)::int FROM documents d WHERE d.envelope_id=e.id) AS document_count,
    (SELECT jsonb_agg(jsonb_build_object('name',r.name,'email',r.email,'status',r.status) ORDER BY r.routing_order) FROM recipients r WHERE r.envelope_id=e.id) AS recipients,
    EXISTS(SELECT 1 FROM recipients r WHERE r.envelope_id=e.id AND r.attempts>=5 AND r.access_verifier IS NOT NULL AND r.status NOT IN ('signed','declined')) AS locked
    FROM envelopes e JOIN "user" u ON u.id=e.owner_id LEFT JOIN envelope_lifecycle l ON l.envelope_id=e.id
    WHERE ${envelopeReadFilter} ORDER BY e.created_at DESC`,[p.companyId,p.userId,m.role])).rows;
  // One certain failure outweighs an email that may have arrived.
  const problems=new Map<string,string>();
  for(const {envelope_id,status} of await mailProblems(c,p.companyId))if(problems.get(envelope_id)!=="failed")problems.set(envelope_id,status);
  for(const e of envelopes)if(problems.has(e.id))e.mail_problem=problems.get(e.id);
  for(const e of envelopes)if(!isOpen(e.state))delete e.locked;
  // The signed-in person's own details, for the user menu.
  const user=(await c.query('SELECT name,email FROM "user" WHERE id=$1',[p.userId])).rows[0];
  const {pictures}=(await c.query(`SELECT ${peoplePictures} AS pictures`,[p.companyId])).rows[0];
  return {company,role:m.role,userId:p.userId,user,pictures,envelopes,verificationOnly:!mailConfigured(),developmentLinks:process.env.NODE_ENV!=="production"&&process.env.DEV_VERIFICATION_LINKS==="1"};
});}
async function insertEnvelope(c:PoolClient,p:Principal,title:string) {
  const e=(await c.query("INSERT INTO envelopes(company_id,owner_id,title) VALUES($1,$2,$3) RETURNING *",[p.companyId,p.userId,title])).rows[0] as Envelope;
  await audit(c,e,p,"draft_created");return e;
}
export async function createEnvelope(p:Principal,title:string) {return transaction(async c=>{await member(c,p,true);return details(c,await insertEnvelope(c,p,z.string().trim().min(1).max(160).parse(title)));});}
export async function getEnvelope(p:Principal,envelopeId:string) {return transaction(async c=>details(c,await envelope(c,p,envelopeId)));}
/** Reads and prepares a file. `allowed` runs before a Word file is converted, which takes a while. */
async function readUpload(fileName:string,bytes:Buffer,allowed:()=>Promise<void>) {
  const checked=checkFileName(fileName);
  if(checked.problem!==undefined)fail(400,"FILE_INVALID",checked.problem);
  let name=checked.name;
  let source:Buffer|null=null;
  let converter="";
  if(name.toLowerCase().endsWith(".docx")){
    await allowed();
    source=Buffer.from(bytes);
    const converted=await convertDocx(source);bytes=converted.bytes;converter=converted.converter;
  } else if(!name.toLowerCase().endsWith(".pdf")) fail(400,"PDF_ONLY",`“${name}” is not a PDF or DOCX file.`);
  const sourceName=name; if(source)name=name.replace(/\.docx$/i,".pdf");
  const meta=await preparePdf(bytes,sourceName);
  // Like a converted DOCX, a prepared PDF is stored beside the file that was uploaded.
  if(meta.converter&&!source){source=bytes;converter=meta.converter;}
  return {name,sourceName,source,converter,meta};
}
async function addDocument(c:PoolClient,p:Principal,e:Envelope,{name,sourceName,source,converter,meta}:Awaited<ReturnType<typeof readUpload>>) {
  const total=(await c.query("SELECT count(*)::int AS n,coalesce(sum(size),0)::int AS bytes FROM documents WHERE envelope_id=$1",[e.id])).rows[0];
  if(total.n>=10 || total.bytes+meta.bytes.length>32*1024*1024) fail(400,"DOCUMENT_LIMIT","An envelope supports up to 10 PDFs and 32 MB total.");
  const d=(await c.query("INSERT INTO documents(envelope_id,name,original,signing,sha256,size,geometry) VALUES($1,$2,$3,$3,$4,$5,$6) RETURNING id",[e.id,name,meta.bytes,meta.sha256,meta.size,JSON.stringify(meta.geometry)])).rows[0];
  if(source)await c.query("INSERT INTO source_files(document_id,name,bytes,sha256,converted_sha256,converter) VALUES($1,$2,$3,$4,$5,$6)",[d.id,sourceName,source,hash(source),meta.sha256,converter]);
  await c.query("UPDATE envelopes SET version=version+1 WHERE id=$1",[e.id]);await audit(c,e,p,"document_added",{id:d.id,sha256:meta.sha256,size:meta.size,...(source?{uploadedSha256:hash(source)}:{})});e.version++;return details(c,e);
}
export async function uploadDocument(p:Principal,envelopeId:string,version:number,fileName:string,bytes:Buffer) {
  // The locks are released during conversion, so check again before storing the PDF.
  const file=await readUpload(fileName,bytes,()=>transaction(async c=>{draft(await envelope(c,p,envelopeId,true),version);}));
  return transaction(async c=>{const e=await envelope(c,p,envelopeId,true);draft(e,version);return addDocument(c,p,e,file);});
}
/** A new draft and its first file, together: a file that is refused leaves no empty draft behind. */
export async function createFromDocument(p:Principal,fileName:string,bytes:Buffer) {
  await transaction(async c=>{await member(c,p,true);});
  const file=await readUpload(fileName,bytes,async()=>{});
  return transaction(async c=>{await member(c,p,true);return addDocument(c,p,await insertEnvelope(c,p,titleFromFile(file.name)),file);});
}
async function validateDraft(c:PoolClient,e:Envelope,fields:Field[],recipients:{id:string;order:number}[],sending=false) {
  const docs=(await c.query("SELECT id,geometry FROM documents WHERE envelope_id=$1",[e.id])).rows as {id:string;geometry:Geometry[]}[];
  if(sending && (!docs.length || !recipients.length)) fail(400,"INCOMPLETE","Add at least one file and one person.");
  if(new Set(recipients.map(r=>r.id)).size!==recipients.length || new Set(fields.map(f=>f.id)).size!==fields.length) fail(400,"DUPLICATE_ID","Recipient and field identifiers must be unique.");
  if(e.routing==="sequential" && new Set(recipients.map(r=>r.order)).size!==recipients.length) fail(400,"ROUTING_INVALID","People who sign one after another each need their own place in the order.");
  for(const f of fields) {
    const doc=docs.find(d=>d.id===f.documentId), page=doc?.geometry[f.page];
    if(!page || !recipients.some(r=>r.id===f.recipientId) || !fieldInside(f,page)) fail(400,"FIELD_INVALID","Every field must fit its page and belong to a person in this envelope.");
  }
  if(sending && (recipients.some(r=>!fields.some(f=>f.recipientId===r.id&&f.required&&f.type==="signature")) || docs.some(d=>!fields.some(f=>f.documentId===d.id&&!bySender(f))))) fail(400,"FIELDS_REQUIRED","Place a signature for every person and at least one field on every file.");
  for(const f of sending?fields:[]) {
    const problem=senderTextProblem(f,docs.find(d=>d.id===f.documentId)!.geometry[f.page].rotation);
    if(problem) fail(400,"FIELDS_REQUIRED",`Check the text you filled in on page ${f.page+1}. ${problem}`);
  }
}
export async function saveDraft(p:Principal,envelopeId:string,input:unknown) {const v=draftInput.parse(input);return transaction(async c=>{
  const e=await envelope(c,p,envelopeId,true);draft(e,v.version);e.routing=v.routing;
  await validateDraft(c,e,v.fields,v.recipients);
  const previous=(await c.query("SELECT id,access_verifier FROM recipients WHERE envelope_id=$1",[e.id])).rows;
  await c.query("DELETE FROM recipients WHERE envelope_id=$1",[e.id]);
  // No code leaves the one that is set; null takes it away.
  for(const r of v.recipients) await c.query("INSERT INTO recipients(id,envelope_id,name,email,routing_order,access_verifier) VALUES($1,$2,$3,$4,$5,$6)",[r.id,e.id,r.name,r.email.toLowerCase(),r.order,r.accessCode ? verifier(r.accessCode) : r.accessCode===null ? null : previous.find(p=>p.id===r.id)?.access_verifier??null]);
  const note=v.note??e.note,subject=v.subject??e.subject,order=v.documentOrder??e.document_order;
  if(v.documentOrder){
    const kept=(await c.query<{id:string}>("SELECT id FROM documents WHERE envelope_id=$1",[e.id])).rows.map(d=>d.id);
    if(new Set(order).size!==order.length||order.length!==kept.length||order.some(d=>!kept.includes(d)))fail(400,"DOCUMENTS_INVALID","Reload the envelope: its files changed.");
  }
  if(v.reminderDays!==undefined)await c.query("INSERT INTO envelope_lifecycle(envelope_id,reminder_days) VALUES($1,$2) ON CONFLICT(envelope_id) DO UPDATE SET reminder_days=excluded.reminder_days",[e.id,v.reminderDays]);
  if(v.copies)await saveCopies(c,e,p,v.copies);
  await c.query("UPDATE envelopes SET title=$2,routing=$3,folder=$4,tags=$5,fields=$6,note=$7,document_order=$8,subject=$9,version=version+1 WHERE id=$1",[e.id,v.title,v.routing,v.folder,JSON.stringify(v.tags),JSON.stringify(v.fields),note,order,subject]);
  Object.assign(e,{title:v.title,routing:v.routing,folder:v.folder,tags:v.tags,fields:v.fields,note,subject,document_order:order,version:e.version+1});await audit(c,e,p,"draft_saved",{version:e.version});return details(c,e);
});}
/** Takes a file, and the fields on it, out of a draft. The file itself is deleted. */
export async function removeDocument(p:Principal,envelopeId:string,input:unknown) {const v=z.object({version:z.number().int().positive(),documentId:z.uuid()}).parse(input);return transaction(async c=>{
  const e=await envelope(c,p,envelopeId,true);draft(e,v.version);
  const d=(await c.query("SELECT id,name,sha256 FROM documents WHERE id=$1 AND envelope_id=$2",[v.documentId,e.id])).rows[0];
  if(!d) fail(404,"NOT_FOUND","File not found.");
  const used=(await c.query("SELECT name FROM templates WHERE source_envelope_id=$1 AND snapshot->'documents' ? $2 LIMIT 1",[e.id,d.id])).rows[0];
  if(used) fail(409,"DOCUMENT_IN_TEMPLATE",`The template “${used.name}” uses “${d.name}”, so it stays in this draft. Start a new envelope to send without it.`);
  await c.query("DELETE FROM source_files WHERE document_id=$1",[d.id]);
  await c.query("DELETE FROM documents WHERE id=$1",[d.id]);
  e.fields=e.fields.filter(f=>f.documentId!==d.id);e.document_order=e.document_order.filter(o=>o!==d.id);
  await c.query("UPDATE envelopes SET fields=$2,document_order=$3,version=version+1 WHERE id=$1",[e.id,JSON.stringify(e.fields),e.document_order]);
  await audit(c,e,p,"document_removed",{id:d.id,sha256:d.sha256});e.version++;return details(c,e);
});}
const copyColumns="id,name,email,gets";
type CopyPerson=z.infer<typeof copyInput>;
/** Who gets a copy without signing. It can change only while the envelope is a draft. */
async function saveCopies(c:PoolClient,e:Envelope,p:Principal,copies:CopyPerson[]) {
  const old=(await c.query<CopyPerson>(`SELECT ${copyColumns} FROM completion_copies WHERE envelope_id=$1 ORDER BY position,id`,[e.id])).rows;
  const plain=(list:CopyPerson[])=>JSON.stringify(list.map(({id,name,email,gets})=>[id,name,email,gets]));
  if(plain(old)===plain(copies))return;
  await c.query("DELETE FROM completion_copies WHERE envelope_id=$1",[e.id]);
  for(const [position,copy] of copies.entries())await c.query("INSERT INTO completion_copies(id,envelope_id,name,email,gets,position) VALUES($1,$2,$3,$4,$5,$6)",[copy.id,e.id,copy.name,copy.email,copy.gets,position]);
  if(old.length!==copies.length)await audit(c,e,p,copies.length?"completion_copy_configured":"completion_copy_removed",{people:copies.length});
}
const reissueCodeDecision=z.object({
  originalRecipientId:z.uuid(),
  recipientId:z.uuid().nullable(),
});
type ReissueCodeDecision=z.infer<typeof reissueCodeDecision>;

async function enforceReissueCodes(c:PoolClient,p:Principal,e:Envelope,recipients:Recipient[],decisions:ReissueCodeDecision[],reason?:string) {
  const requirements=await reissueCodeRequirements(c,e);
  const byOriginal=new Map(decisions.map(decision=>[decision.originalRecipientId,decision]));
  if(byOriginal.size!==decisions.length||decisions.some(d=>!requirements.some(r=>r.originalRecipientId===d.originalRecipientId))) {
    fail(400,"REISSUE_CODE_DECISION_INVALID","Choose one decision per inherited access-code requirement.");
  }
  const assigned=new Set<string>();
  const removed:ReissueCodeRequirement[]=[];
  for(const requirement of requirements) {
    const decision=byOriginal.get(requirement.originalRecipientId);
    if(decision?.recipientId===null) {
      if(!reason)fail(400,"REMOVAL_REASON_REQUIRED","Give a reason for removing the access-code requirement.");
      removed.push(requirement);
      continue;
    }
    // Only the creation audit can establish the successor assignment.
    const recipientId=requirement.recipientId;
    if(recipientId&&decision&&decision.recipientId!==recipientId) {
      fail(400,"REISSUE_CODE_DECISION_INVALID","Use the assigned replacement recipient for this access-code requirement.");
    }
    if(!recipientId||assigned.has(recipientId)||!recipients.some(r=>r.id===recipientId&&r.access_verifier)) {
      fail(409,"REPLACEMENT_CODE_REQUIRED","Set a replacement code for each protected assignment or explicitly remove its requirement.");
    }
    assigned.add(recipientId);
  }
  if(removed.length)await audit(c,e,p,"reissue_access_code_requirements_removed",{
    reason,assignments:removed.map(({originalRecipientId,recipientId})=>({originalRecipientId,recipientId})),
  });
}

export async function sendEnvelope(p:Principal,envelopeId:string,input:unknown) {
  const v=z.object({
    version:z.number().int().positive(),confirmed:z.literal(true),expiresInDays:z.number().int().min(1).max(30),
    reissueCodeDecisions:z.array(reissueCodeDecision).max(10).default([]),
    reissueCodeRemovalReason:z.string().trim().min(3).max(500).optional(),
  }).parse(input);
  return transaction(async c=>{
    const e=await envelope(c,p,envelopeId,true);
    draft(e,v.version);
    if((await c.query("SELECT 1 FROM envelope_lifecycle WHERE envelope_id=$1 AND deleted_at IS NOT NULL",[e.id])).rowCount) fail(409,"DELETED","This draft was deleted. Restore it before sending.");
    return freezeDraft(c,p,e,v.expiresInDays,{decisions:v.reissueCodeDecisions,removalReason:v.reissueCodeRemovalReason});
  });
}
export async function freezeDraft(c:PoolClient,p:Principal,e:Envelope,expiresInDays:number,options:{
  verifiedSignerToken?:string;decisions?:ReissueCodeDecision[];removalReason?:string;
}={}) {
  const {verifiedSignerToken,decisions=[],removalReason}=options;
  const rs=(await c.query("SELECT * FROM recipients WHERE envelope_id=$1",[e.id])).rows as Recipient[];
    const unreachable=rs.find(r=>!recipientInput.shape.name.safeParse(r.name).success||!recipientInput.shape.email.safeParse(r.email).success);
    if(unreachable) fail(400,"RECIPIENT_INVALID",`Enter a name and a full email address for ${unreachable.name||unreachable.email||"every person"}.`);
    if(process.env.NODE_ENV!=="production" && rs.some(r=>!r.email.endsWith(".test"))) fail(400,"SYNTHETIC_ONLY","This test workspace accepts only addresses that end with .test.");
    const copies=(await c.query<{name:string;email:string}>("SELECT name,email FROM completion_copies WHERE envelope_id=$1 ORDER BY position,id",[e.id])).rows;
    const wrong=copies.find(copy=>!recipientInput.shape.email.safeParse(copy.email).success);
    if(wrong) fail(400,"COPY_EMAIL_INVALID",`Enter a full email address for ${wrong.name||wrong.email||"everyone"} who gets a copy.`);
    const twice=copies.find((copy,index)=>copies.findIndex(other=>other.email===copy.email)!==index);
    if(twice) fail(400,"COPY_EMAIL_TWICE",`${twice.email} is listed twice under who gets a copy.`);
    await validateDraft(c,e,e.fields,rs.map(r=>({id:r.id,order:r.routing_order})),true);
    await enforceReissueCodes(c,p,e,rs,decisions,removalReason);
    await c.query("UPDATE envelopes SET state='sent',sent_at=clock_timestamp(),expires_at=clock_timestamp()+$2*interval '1 day',version=version+1 WHERE id=$1",[e.id,expiresInDays]);
    if(verifiedSignerToken){
      if(rs.length!==1)fail(409,"TEMPLATE_INVALID","A verified start requires one signer.");
      await c.query("UPDATE recipients SET token_hash=$2 WHERE id=$1",[rs[0].id,hash(verifiedSignerToken)]);
    }else{
      for(const r of rs)await queueSigning(c,e,r);
    }
    await queueSentCopies(c,e);
    await c.query("INSERT INTO envelope_lifecycle(envelope_id,retention_at) VALUES($1,clock_timestamp()+coalesce((SELECT retention_days FROM company_settings WHERE company_id=$2),365)*interval '1 day') ON CONFLICT(envelope_id) DO UPDATE SET retention_at=excluded.retention_at",[e.id,e.company_id]);
    if(verifiedSignerToken){
      await audit(c,e,p,"sent",{routing:e.routing,version:e.version+1,dispatch:false,delivery:"mailbox_verified"});
      return {id:e.id,state:"sent",version:e.version+1,message:"Ready for the verified signer."};
    }
    // The activity log is evidence: record whether signing links were really dispatched by email.
    const dispatch=mailConfigured();
    for(const r of rs) await c.query("INSERT INTO outbox(envelope_id,recipient_id,kind,event_key,payload) VALUES($1,$2,'signature_request',$3,$4)",[e.id,r.id,`send:${e.id}:${r.id}`,JSON.stringify({email:r.email,mode:dispatch?"email":"verification_only",dispatch})]);
    await audit(c,e,p,dispatch?"sent":"sent_verification_only",{routing:e.routing,version:e.version+1,dispatch});
    return {id:e.id,state:"sent",version:e.version+1,message:dispatch?"Sent. Signing emails are on their way.":"Ready for signing. No email was sent."};
}
export async function voidEnvelope(p:Principal,envelopeId:string,input:unknown) {const v=z.object({version:z.number().int(),reason:z.string().trim().min(3).max(500)}).parse(input);return transaction(async c=>{
  const e=await envelope(c,p,envelopeId,true);if(e.version!==v.version) fail(409,"VERSION_CONFLICT","This envelope was changed somewhere else. Reload it before you void it.");if(terminal.includes(e.state)||e.state==="draft") fail(409,"TERMINAL","This envelope is already closed, so there is nothing to void.");
  await c.query("UPDATE envelopes SET state='voided',reason=$2,version=version+1 WHERE id=$1",[e.id,v.reason]);await c.query("UPDATE recipients SET token_hash=NULL WHERE envelope_id=$1 AND status<>'signed'",[e.id]);await audit(c,e,p,"voided",{reason:v.reason});return {state:"voided"};
});}
export async function verificationLinks(p:Principal,envelopeId:string,kind:"sign"|"complete"="sign") {
  if(process.env.NODE_ENV==="production" || process.env.DEV_VERIFICATION_LINKS!=="1") fail(403,"DEV_ONLY","Verification links are disabled. Enable DEV_VERIFICATION_LINKS=1 only in isolated development.");
  const result=await transaction(async c=>{const e=await envelope(c,p,envelopeId,true);
    if(kind==="complete" ? e.state!=="completed" : terminal.includes(e.state)||e.state==="draft") return {error:new AppError(409,"LINK_UNAVAILABLE","This link type is unavailable for the envelope state.")};
    const rs=(await c.query("SELECT id,name,email,status FROM recipients WHERE envelope_id=$1 ORDER BY routing_order",[e.id])).rows;
    const links=[];
    for(const r of rs) {
      if(!r.email.endsWith(".test")) fail(403,"SYNTHETIC_ONLY","Verification links require synthetic .test recipients.");
      if(kind==="sign" && r.status==="signed") continue;
      const token=newToken();
      if(kind==="sign") await c.query("UPDATE recipients SET token_hash=$2 WHERE id=$1",[r.id,hash(token)]);
      else await c.query("INSERT INTO completion_links(recipient_id,token_hash,expires_at) VALUES($1,$2,clock_timestamp()+interval '7 days')",[r.id,hash(token)]);
      links.push({name:r.name,email:r.email,path:`/${kind==="sign"?"sign":"complete"}/${token}`});
    }
    await audit(c,e,p,"verification_links_rotated",{kind,recipientCount:links.length});return {links,warning:"Shown once. Previous signing links revoked. No email has been sent."};
  });
  if("error" in result) throw result.error;
  return result;
}
const publicLinkLimit=120;
const publicLinkFallbackBuckets=10;
function publicLinkSourceKey(a:Access):string {
  if(a.ip) return "public-link-source:"+hash(a.ip).slice(0,3);
  const secret=process.env.BETTER_AUTH_SECRET;
  if(!secret||secret.length<32) fail(503,"SECRET_REQUIRED","Configure the stable authentication secret before opening private links.");
  // Keep the aggregate fallback budget at 1,200 lookups per minute over a fixed set of buckets.
  const bucket=createHmac("sha256",secret).update("accord:public-link-lookup:"+a.token).digest().readUInt32BE(0)%publicLinkFallbackBuckets;
  return "public-link-fallback:"+bucket;
}
async function incrementLinkLimit(c:PoolClient,key:string):Promise<number> {
  const {rows}=await c.query(`INSERT INTO request_limits(key,window_start) VALUES($1,clock_timestamp())
    ON CONFLICT(key) DO UPDATE SET
      count=CASE WHEN request_limits.window_start<EXCLUDED.window_start-interval '1 minute' THEN 1 ELSE request_limits.count+1 END,
      window_start=CASE WHEN request_limits.window_start<EXCLUDED.window_start-interval '1 minute' THEN EXCLUDED.window_start ELSE request_limits.window_start END
    RETURNING count`,[key]);
  return rows[0].count;
}
// Resolve the link under a bounded lookup budget and commit counters before running signing actions.
async function resolvePublicLink<T>(a:Access,lookup:(c:PoolClient,digest:string)=>Promise<T|undefined>) {
  if(!/^[A-Za-z0-9_-]{43}$/.test(a.token)) fail(404,"LINK_INVALID","This link is invalid or unavailable.");
  const digest=hash(a.token);
  const sourceKey=publicLinkSourceKey(a);
  const result=await transaction(async c=>{
    if(await incrementLinkLimit(c,sourceKey)>publicLinkLimit) return {blocked:true};
    const record=await lookup(c,digest);
    if(record===undefined) return {blocked:false};
    const blocked=await incrementLinkLimit(c,"token:"+digest)>publicLinkLimit;
    return {blocked,record};
  });
  if(result.blocked) fail(429,"RATE_LIMIT","Too many requests. Wait one minute before trying again.");
  return {digest,record:result.record};
}
// Call with the recipient row locked and commit any failed attempt before returning the denial.
async function checkRecipientCode(c:PoolClient,e:Envelope,r:Pick<Recipient,"id"|"access_verifier"|"attempts">,a:Access,completion=false) {
  if(!r.access_verifier) return null;
  // Completion uses its own durable failures so it cannot lock the signing credential.
  const actor=`recipient:${r.id}`;
  const attempts=completion?(await c.query(`SELECT count(*)::int AS attempts FROM audit_events
    WHERE envelope_id=$1 AND actor=$2 AND event='code_failed' AND data->>'scope'='completion'`,[e.id,actor])).rows[0].attempts:r.attempts;
  if(attempts>=5) return new AppError(429,"CODE_LOCKED",completion
    ?"This is locked after five wrong access codes. Ask the sender for your completed files."
    :"This is locked after five wrong access codes. Ask the sender to set a new one for you.");
  if(!a.code) return new AppError(401,"CODE_REQUIRED","Enter the recipient access code.");
  if(verifyCode(a.code,r.access_verifier)) return null;
  if(!completion) await c.query("UPDATE recipients SET attempts=attempts+1 WHERE id=$1",[r.id]);
  const attempt=attempts+1;
  await audit(c,e,{...a,userId:actor},"code_failed",completion?{attempt,scope:"completion"}:{attempt});
  return attempt>=5
    ?new AppError(429,"CODE_LOCKED",`That code isn’t right, and this is now locked after five wrong ones. Ask the sender ${completion?"for your completed files":"to set a new one for you"}.`)
    :new AppError(401,"CODE_INVALID",`That code isn’t right. ${5-attempt===1?"One try is":`${5-attempt} tries are`} left.`);
}
async function signing<T>(a:Access,fn:(c:PoolClient,e:Envelope,r:Recipient)=>Promise<T>,duplicate?:{key:string;digest:string}) {
  const {digest,record:found}=await resolvePublicLink(a,async(c,digest)=>
    (await c.query<{envelope_id:string}>("SELECT envelope_id FROM recipients WHERE token_hash=$1",[digest])).rows[0]);
  if(!found) fail(404,"LINK_INVALID","This link is invalid or unavailable.");
  const result=await transaction(async c=>{
    // Always lock envelope before recipient: all recipient mutations share this order.
    const e=(await c.query("SELECT * FROM envelopes WHERE id=$1 FOR UPDATE",[found.envelope_id])).rows[0] as Envelope|undefined;
    const r=(await c.query("SELECT *,coalesce(reassigned_at>now(),false) AS changed_meanwhile FROM recipients WHERE token_hash=$1 AND envelope_id=$2 FOR UPDATE",[digest,found.envelope_id])).rows[0] as Recipient&{changed_meanwhile:boolean}|undefined;
    if(!e||!r) return {error:new AppError(404,"LINK_INVALID","This signing link was revoked.")};
    // This request waited while the sender changed the person, so it would be recorded as the earlier one's.
    if(r.changed_meanwhile) return {error:new AppError(409,"DETAILS_CHANGED","The sender just changed your details. Reload this page.")};
    await expire(c,e,a);
    if(terminal.includes(e.state)||e.state==="draft"||r.status==="signed"||r.status==="declined") {
      const exactRetry=duplicate && r.status==="signed" && r.submission_key===duplicate.key &&
        r.submission_hash===duplicate.digest && ["completed","part-signed"].includes(e.state);
      if(exactRetry && (!r.access_verifier || (a.code && verifyCode(a.code,r.access_verifier)))) {
        return {value:{state:e.state,idempotent:true} as T};
      }
      return {error:new AppError(410,"SIGNING_CLOSED","Signing is closed for this recipient or envelope.")};
    }
    const denied=await checkRecipientCode(c,e,r,a);
    if(denied) return {error:denied};
    if(e.routing==="sequential" && (await c.query("SELECT 1 FROM recipients WHERE envelope_id=$1 AND routing_order<$2 AND status<>'signed'",[e.id,r.routing_order])).rowCount) return {error:new AppError(409,"WAITING_FOR_RECIPIENT",`Somebody else signs first. ${mailConfigured()?"We will email you when you can sign.":"The sender will tell you when you can sign."}`)};
    return {value:await fn(c,e,r)};
  });
  if("error" in result) throw result.error;return result.value;
}
// Match the indexed predicates and document key in the audit migration.
const signerEvidence = "event IN ('viewed','signing_accessed','document_accessed','consent','signed')";
const documentKey = "(CASE WHEN event='document_accessed' THEN lower(data->>'documentId') ELSE '' END)";
const sendingEvent = "(event IN ('sent','sent_verification_only'))";

async function recordSigningAccess(c:PoolClient,e:Envelope,r:Recipient,a:Access,documentId?:string) {
  const actor=`recipient:${r.id}`;
  const event=documentId?"document_accessed":"signing_accessed";
  // signing() holds the envelope lock through commit, including the lookup and insert.
  const existing=await c.query(`SELECT 1 FROM audit_events WHERE envelope_id=$1 AND ${signerEvidence}
    AND event=$2 AND actor=$3 AND ${documentKey}=$4
    AND created_at>=coalesce((SELECT reassigned_at FROM recipients WHERE id=$5),'-infinity') LIMIT 1`,[e.id,event,actor,documentId??"",r.id]);
  if(!existing.rowCount) await audit(c,e,{...a,userId:actor},event,documentId?{documentId}:{});
}

export async function signingView(a:Access) {return signing(a,async(c,e,r)=>{
  if(r.status==="pending") {await c.query("UPDATE recipients SET status='viewed' WHERE id=$1",[r.id]);await c.query("UPDATE envelopes SET state=CASE WHEN state='sent' THEN 'viewed' ELSE state END WHERE id=$1",[e.id]);await audit(c,e,{...a,userId:`recipient:${r.id}`},"viewed");}
  await recordSigningAccess(c,e,r,a);
  const branding=(await c.query(`SELECT coalesce(nullif(s.brand_name,''),c.name) AS name,s.brand_color AS color,${logoAddress} AS logo FROM companies c LEFT JOIN company_settings s ON s.company_id=c.id WHERE c.id=$1`,[e.company_id])).rows[0];
  const source=(await c.query(`SELECT coalesce(nullif(s.brand_name,''),c.name) AS name,s.brand_color AS color,${logoAddress} AS logo FROM companies c LEFT JOIN company_settings s ON s.company_id=c.id WHERE c.id=$1`,[e.company_id])).rows[0]??{name:e.title,color:"#2563eb",logo:null};
  // Dates on the page follow this clock, not the signer's device.
  const {now}=(await c.query("SELECT clock_timestamp() AS now")).rows[0];
  const sender=(await c.query('SELECT name FROM "user" WHERE id=$1',[e.owner_id])).rows[0]?.name??null;
  return {branding:source,id:e.id,title:e.title,sender,note:e.note,state:e.state,now,expiresAt:e.expires_at,recipient:{id:r.id,name:r.name,email:r.email,consented:!!r.consent_at},fields:e.fields.filter(f=>f.recipientId===r.id||bySender(f)),documents:(await c.query("SELECT id,name,geometry FROM documents WHERE envelope_id=$1 ORDER BY "+documentOrder,[e.id])).rows};
});}
export async function consent(a:Access,statement?:unknown) {return signing(a,async(c,e,r)=>{
  if(!r.consent_at) {await c.query("UPDATE recipients SET consent_at=clock_timestamp() WHERE id=$1",[r.id]);await audit(c,e,{...a,userId:`recipient:${r.id}`},"consent",{textVersion:"electronic-consent-v2",text:CONSENT_TEXT,textSha256:hash(CONSENT_TEXT),typedSignature:true,...(statement===CONSENT_STATEMENT?{statement:CONSENT_STATEMENT}:{})});}return {consented:true};
});}
export async function signingDocument(a:Access,documentId:string) {return signing(a,async(c,e,r)=>{
  const d=(await c.query("SELECT id,name,signing AS bytes,sha256 FROM documents WHERE id=$1 AND envelope_id=$2",[id(documentId),e.id])).rows[0];
  if(!d) fail(404,"NOT_FOUND","Document not found.");
  if(hash(d.bytes)!==d.sha256) fail(500,"INTEGRITY_FAILED","Stored document hash verification failed.");
  await recordSigningAccess(c,e,r,a,d.id);
  return d;
});}
const receiptTime=z.union([z.date(),z.iso.datetime({offset:true})]);
const receiptHash=z.string().regex(/^[a-f0-9]{64}$/);
const receiptEvent=z.object({
  id:z.uuid(),actor:z.string(),event:z.string(),created_at:receiptTime,data:z.unknown().optional(),
});
const receiptEvidence=z.object({
  envelopeId:z.uuid(),title:z.string(),completedAt:receiptTime,routing:z.enum(["sequential","parallel"]),
  documents:z.array(z.object({
    documentId:z.uuid(),name:z.string(),originalSha256:receiptHash,completedSha256:receiptHash,
    completedBytes:z.number().int().positive(),
  })).min(1),
  recipients:z.array(z.object({
    id:z.uuid(),name:z.string(),email:z.string(),consent_at:receiptTime,signed_at:receiptTime,
  })).min(1),
  events:z.array(receiptEvent),
});
const storedReceipt=receiptEvidence.extend({format:z.literal("Accord evidence v1")});
const consentEvidence=z.object({
  textVersion:z.string(),text:z.string(),textSha256:receiptHash,typedSignature:z.boolean(),statement:z.string().optional(),
});
const accessEvidence=z.object({documentId:z.uuid()});
const signedEvidence=z.object({fields:z.array(z.uuid())});
type Receipt=z.input<typeof receiptEvidence>;
type ReceiptEvent=z.input<typeof receiptEvent>;
const additionalActivityLimit=64;
const additionalActivityBytes=2048;
function receiptBytes({envelopeId,title,completedAt,routing,documents,recipients,events}:Receipt,auditScope?:string) {
  return Buffer.from(JSON.stringify({
    format:"Accord evidence v1",envelopeId,title,completedAt,routing,documents,recipients,events,
    ...(auditScope?{auditScope}:{}),
    notice:"Evidence receipt generated by Neander E-Signatures. The SHA-256 digests identify the exact original and signed files; events record consent, signing and access with UTC timestamps. This receipt is not a qualified electronic signature certificate."
  },null,auditScope?undefined:2));
}
function projectReceipt(receipt:Receipt) {
  const recipientActors=new Set(receipt.recipients.map(({id})=>`recipient:${id}`));
  const events=receipt.events.flatMap<ReceiptEvent>(({id,actor,event,created_at,data})=>{
    if(!recipientActors.has(actor)) return [];
    const entry={id,actor,event,created_at};
    switch(event) {
      case "consent": return [{...entry,data:consentEvidence.parse(data)}];
      case "document_accessed": return [{...entry,data:accessEvidence.parse(data)}];
      case "signed": return [{...entry,data:signedEvidence.parse(data)}];
      case "viewed":
      case "signing_accessed":
      case "completed": return [entry];
      default: return [];
    }
  });
  return receiptBytes({...receipt,events});
}
function signerReceipt<T extends {bytes:Buffer;sha256:string}>(output:T,envelopeId:string):T|null {
  if(hash(output.bytes)!==output.sha256) return null;
  // Keep the staff evidence immutable and project it only for signer downloads.
  try {
    const receipt=storedReceipt.parse(JSON.parse(output.bytes.toString()));
    if(receipt.envelopeId!==envelopeId) return null;
    const bytes=projectReceipt(receipt);
    return {...output,bytes,sha256:hash(bytes)};
  } catch(error) {
    if(error instanceof SyntaxError||error instanceof z.ZodError) return null;
    throw error;
  }
}
function completionOutput<T extends {kind:string;bytes:Buffer;sha256:string}>(output:T,envelopeId:string) {
  const readable=output.kind==="receipt"?signerReceipt(output,envelopeId):hash(output.bytes)===output.sha256?output:null;
  if(!readable) fail(500,"INTEGRITY_FAILED","Stored file verification failed.");
  return readable;
}
async function receiptEvents(c:PoolClient,envelopeId:string,recipientIds:string[],documentIds:string[],completedEventId:string) {
  // Each of up to ten signers contributes four event keys and one per PDF (up to ten).
  // Look up the first row for each key so historical duplicates never enter the receipt.
  // What somebody did before the sender replaced them is not evidence for the person who signed.
  const {rows}=await c.query<ReceiptEvent>(`WITH evidence_keys(event,document_key) AS (
    VALUES ('viewed',''),('signing_accessed',''),('consent',''),('signed','')
    UNION ALL SELECT 'document_accessed', id FROM unnest($3::text[]) AS documents(id)
  ), activity AS MATERIALIZED (
    SELECT id,actor,event,ip,ua,data,created_at FROM audit_events
    WHERE envelope_id=$1 AND NOT (${signerEvidence}) AND event<>'completed'
    ORDER BY ${sendingEvent} DESC,created_at DESC,id DESC LIMIT $5
  )
  SELECT evidence.* FROM (SELECT 'recipient:'||id AS actor,coalesce(reassigned_at,'-infinity') AS since FROM recipients WHERE envelope_id=$1 AND id=ANY($2::uuid[])) signers
  CROSS JOIN evidence_keys k
  CROSS JOIN LATERAL (
    SELECT id,actor,event,ip,ua,data,created_at FROM audit_events
    WHERE envelope_id=$1 AND ${signerEvidence}
      AND event=k.event AND actor=signers.actor AND ${documentKey}=k.document_key AND created_at>=signers.since
    ORDER BY created_at,id LIMIT 1
  ) evidence
  UNION ALL
  SELECT id,actor,event,ip,ua,data,created_at FROM audit_events WHERE id=$4
  UNION ALL
  SELECT * FROM activity WHERE octet_length(row_to_json(activity)::text)<=$6
  ORDER BY created_at,id`,[envelopeId,recipientIds,documentIds,completedEventId,additionalActivityLimit,additionalActivityBytes]);
  return rows;
}

/** Stores the readable page about a completed envelope. Everything on it comes from the stored receipt or from what was frozen on sending. */
async function storeCertificate(c:PoolClient,e:Envelope,receipt:Receipt) {
  const codes=new Set((await c.query<{id:string}>("SELECT id FROM recipients WHERE envelope_id=$1 AND access_verifier IS NOT NULL",[e.id])).rows.map(r=>r.id));
  const pages=new Map((await c.query<{id:string;pages:number}>("SELECT id,jsonb_array_length(geometry) AS pages FROM documents WHERE envelope_id=$1",[e.id])).rows.map(d=>[d.id,d.pages]));
  const sender=(await c.query<{name:string}>('SELECT name FROM "user" WHERE id=$1',[e.owner_id])).rows[0]?.name??null;
  const opened=(id:string)=>receipt.events.find(v=>v.actor===`recipient:${id}`&&v.event==="viewed")?.created_at??null;
  const bytes=await certificatePdf({id:e.id,title:receipt.title,sender,sentAt:e.sent_at,completedAt:receipt.completedAt,inOrder:receipt.routing==="sequential",
    documents:receipt.documents.map(d=>({name:d.name,pages:pages.get(d.documentId)??0,sentSha256:d.originalSha256,signedSha256:d.completedSha256})),
    people:receipt.recipients.map(r=>({name:r.name,email:r.email,code:codes.has(r.id),opened:opened(r.id),agreed:r.consent_at,signed:r.signed_at}))});
  await c.query("INSERT INTO outputs(envelope_id,kind,name,bytes,sha256,size,pages) VALUES($1,'certificate',$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",[e.id,CERTIFICATE_NAME,bytes,hash(bytes),bytes.length,await pageCount(bytes)]);
}
/** Gives envelopes that were completed without a certificate one, a few at a time. */
export async function addMissingCertificates(limit=10) {
  const missing=(await transaction(c=>c.query<{envelope_id:string}>(`SELECT o.envelope_id FROM outputs o WHERE o.kind='receipt'
    AND NOT EXISTS(SELECT 1 FROM outputs x WHERE x.envelope_id=o.envelope_id AND x.kind='certificate') ORDER BY random() LIMIT $1`,[limit]))).rows;
  let added=0;
  for(const {envelope_id} of missing) try {
    await transaction(async c=>{
      const e=(await c.query("SELECT * FROM envelopes WHERE id=$1 FOR UPDATE",[envelope_id])).rows[0] as Envelope;
      const output=(await c.query<{bytes:Buffer;sha256:string}>("SELECT bytes,sha256 FROM outputs WHERE envelope_id=$1 AND kind='receipt'",[envelope_id])).rows[0];
      if(hash(output.bytes)!==output.sha256)return;
      // A receipt from before the current format stays the only record.
      const receipt=storedReceipt.safeParse(readJson(output.bytes));
      if(receipt.success&&receipt.data.envelopeId===envelope_id){await storeCertificate(c,e,receipt.data);added++;}
    });
  } catch(error) {console.error("CERTIFICATE_FAILED",envelope_id,(error as Error).name);}
  return added;
}
function readJson(bytes:Buffer):unknown {try{return JSON.parse(bytes.toString());}catch{return null;}}

async function complete(c:PoolClient,e:Envelope,p:{userId?:string;ip?:string;ua?:string}) {
  const docs=(await c.query("SELECT * FROM documents WHERE envelope_id=$1 ORDER BY "+documentOrder,[e.id])).rows;
  const rs=(await c.query("SELECT id,name,email,values,consent_at,signed_at FROM recipients WHERE envelope_id=$1 ORDER BY routing_order,id",[e.id])).rows;
  if(rs.some(r=>!r.consent_at||!r.signed_at)) fail(500,"INTEGRITY_FAILED","Completion requires consent and a signature from every recipient.");
  const values=Object.assign({},...rs.map(r=>r.values),Object.fromEntries(e.fields.filter(bySender).map(f=>[f.id,f.value])));const digests=[];
  for(const d of docs) {
    if(hash(d.original)!==d.sha256 || hash(d.signing)!==d.sha256) fail(500,"INTEGRITY_FAILED","Document integrity check failed; completion was rolled back.");
    const bytes=await flatten(d.signing,e.fields.filter(f=>f.documentId===d.id),values),sha=hash(bytes);
    await c.query("INSERT INTO outputs(envelope_id,document_id,kind,name,bytes,sha256,size) VALUES($1,$2,'signed_pdf',$3,$4,$5,$6)",[e.id,d.id,d.name.replace(/\.pdf$/i,"-signed.pdf"),bytes,sha,bytes.length]);
    digests.push({documentId:d.id,name:d.name,originalSha256:d.sha256,completedSha256:sha,completedBytes:bytes.length});
  }
  await c.query("UPDATE envelopes SET state='completed',completed_at=clock_timestamp(),version=version+1 WHERE id=$1",[e.id]);
  const completedAt=(await c.query("SELECT completed_at FROM envelopes WHERE id=$1",[e.id])).rows[0].completed_at;
  const completedEventId=await audit(c,e,p,"completed",{documents:digests});
  const events=await receiptEvents(c,e.id,rs.map(r=>r.id),digests.map(d=>d.documentId),completedEventId);
  const evidence:Receipt={envelopeId:e.id,title:e.title,completedAt,routing:receiptEvidence.shape.routing.parse(e.routing),
    documents:digests,recipients:rs.map(({values,...recipient})=>recipient),events};
  const receipt=receiptBytes(evidence,
    `Includes signer state transitions, first access per signer and document, and completion. Up to ${additionalActivityLimit} additional events are selected with sending events first. Additional entries over ${additionalActivityBytes} bytes are omitted. Recorded activity is available on the staff envelope.`);
  await c.query("INSERT INTO outputs(envelope_id,kind,name,bytes,sha256,size) VALUES($1,'receipt','completion-receipt.json',$2,$3,$4)",[e.id,receipt,hash(receipt),receipt.length]);
  // The signature counts whatever happens here: a certificate that could not be made is added by the next run of the jobs.
  await c.query("SAVEPOINT certificate");
  try {await storeCertificate(c,e,evidence);} catch(error) {await c.query("ROLLBACK TO SAVEPOINT certificate");console.error("CERTIFICATE_FAILED",e.id,(error as Error).name);}
  await c.query("INSERT INTO outbox(envelope_id,kind,event_key,payload) VALUES($1,'completion',$2,$3)",[e.id,`complete:${e.id}`,JSON.stringify(mailConfigured()?{dispatch:true,mode:"email"}:{dispatch:false,mode:"verification_only"})]);
}
export async function submit(a:Access,input:unknown) {
  const v=z.object({idempotencyKey:z.uuid(),values:valuesInput}).parse(input);
  const digest=hash(JSON.stringify(Object.fromEntries(Object.entries(v.values).sort(([a],[b])=>a.localeCompare(b)))));
  return signing(a,async(c,e,r)=>{
    if(!r.consent_at) fail(409,"CONSENT_REQUIRED","Give explicit electronic consent before signing.");
    const assigned=e.fields.filter(f=>f.recipientId===r.id&&!bySender(f));
    const geometry=new Map((await c.query<{id:string;geometry:Geometry[]}>("SELECT id,geometry FROM documents WHERE envelope_id=$1",[e.id])).rows.map(d=>[d.id,d.geometry]));
    try {validateValues(assigned,v.values,f=>geometry.get(f.documentId)?.[f.page]?.rotation??0);}catch(err){fail(400,"FIELDS_REQUIRED",(err as Error).message);}
    const {now}=(await c.query<{now:Date}>("SELECT clock_timestamp() AS now")).rows[0];
    if(assigned.some(f=>f.type==="date"&&v.values[f.id]&&!isTodaySomewhere(String(v.values[f.id]),now))) fail(400,"DATE_CHANGED","A date on this page is no longer today. Nothing was signed.");
    await c.query("UPDATE recipients SET status='signed',signed_at=clock_timestamp(),values=$2,submission_key=$3,submission_hash=$4 WHERE id=$1",[r.id,JSON.stringify(v.values),v.idempotencyKey,digest]);
    const remaining=(await c.query("SELECT 1 FROM recipients WHERE envelope_id=$1 AND status<>'signed'",[e.id])).rowCount;
    // The final signature and completion commit together; keep both events but send completion mail only.
    await audit(c,e,{...a,userId:`recipient:${r.id}`},"signed",{fields:assigned.map(f=>f.id),idempotencyKey:v.idempotencyKey},{completionPending:!remaining});
    if(!remaining) {await complete(c,e,{...a,userId:`recipient:${r.id}`});return {state:"completed",idempotent:false};}
    await c.query("UPDATE envelopes SET state='part-signed',version=version+1 WHERE id=$1",[e.id]);
    // The email to the next person has waited for this signature, so it goes out with the next run.
    await c.query("UPDATE delivery_jobs SET next_at=clock_timestamp() WHERE envelope_id=$1 AND status='waiting'",[e.id]);return {state:"part-signed",idempotent:false};
  },{key:v.idempotencyKey,digest});
}
export async function decline(a:Access,reason:string) {z.string().trim().min(3).max(500).parse(reason);return signing(a,async(c,e,r)=>{
  await c.query("UPDATE recipients SET status='declined' WHERE id=$1",[r.id]);await c.query("UPDATE envelopes SET state='declined',reason=$2,version=version+1 WHERE id=$1",[e.id,reason]);await audit(c,e,{...a,userId:`recipient:${r.id}`},"declined",{reason});return {state:"declined"};
});}
/** What a file is wanted for: to look at in the app, or to take away. Whoever doesn't say takes it away. */
export type FileUse="view"|"download";
/** Opening and downloading are told apart. Somebody who opens the same file again within the hour, on the same device, is not noted twice; every download is.
 * Entries from before this difference was made have no purpose: those of senders were either. */
async function recordFile(c:PoolClient,e:Envelope,p:{userId?:string;ip?:string;ua?:string},of:"sender"|"copy"|"completion",use:FileUse,data:object) {
  if(use==="download"){await audit(c,e,p,`${of}_downloaded`,{...data,purpose:"download"});return;}
  const event=`${of}_opened`,again=await c.query(`SELECT 1 FROM audit_events WHERE envelope_id=$1 AND event=$2 AND actor=$3 AND data=$4
    AND ip IS NOT DISTINCT FROM $5 AND ua IS NOT DISTINCT FROM $6 AND created_at>clock_timestamp()-interval '1 hour' LIMIT 1`,[e.id,event,p.userId??"recipient",JSON.stringify(data),p.ip??null,p.ua?.slice(0,512)??null]);
  if(!again.rowCount)await audit(c,e,p,event,data);
}
export async function senderDocument(p:Principal,envelopeId:string,documentId:string,output=false,use:FileUse="download") {return transaction(async c=>{
  const e=await envelope(c,p,envelopeId);const d=(await c.query(output?"SELECT name,bytes,sha256,kind FROM outputs WHERE id=$1 AND envelope_id=$2":"SELECT name,original AS bytes,sha256,'original' AS kind FROM documents WHERE id=$1 AND envelope_id=$2",[id(documentId),e.id])).rows[0];
  if(!d) fail(404,"NOT_FOUND","File not found.");if(hash(d.bytes)!==d.sha256) fail(500,"INTEGRITY_FAILED","Stored file hash verification failed.");await recordFile(c,e,p,"sender",use,{documentId,sha256:d.sha256,kind:d.kind});return d;
});}
/** The documents the way signers get them: with the text the sender filled in, and without anybody’s answers. */
async function sentDocuments(c:PoolClient,e:Envelope,reader:Principal|{userId:string;ip?:string;ua?:string},documentId?:string,use:FileUse="download") {
  const own=e.fields.filter(bySender),values=Object.fromEntries(own.map(f=>[f.id,f.value!]));
  const rows=(await c.query<{id:string;name:string;signing:Buffer;sha256:string;geometry:Geometry[]}>("SELECT id,name,signing,sha256,geometry FROM documents WHERE envelope_id=$1 AND ($2::uuid IS NULL OR id=$2) ORDER BY "+documentOrder,[e.id,documentId?id(documentId):null])).rows;
  if(!rows.length)fail(404,"NOT_FOUND","File not found.");
  const files=[];
  for(const d of rows){
    if(hash(d.signing)!==d.sha256)fail(500,"INTEGRITY_FAILED","Stored file hash verification failed.");
    const fields=own.filter(f=>f.documentId===d.id),bytes=fields.length?await flatten(d.signing,fields,values):d.signing;
    files.push({id:d.id,name:d.name,kind:"sent_pdf",bytes,sha256:hash(bytes),size:bytes.length,geometry:d.geometry});
  }
  if(documentId){const [d]=files;await recordFile(c,e,reader,"copy",use,{documentId,sha256:d.sha256});return d;}
  const sender=(await c.query('SELECT name FROM "user" WHERE id=$1',[e.owner_id])).rows[0]?.name??null;
  return {title:e.title,sender,asSent:true,outputs:files.map(({bytes:_,...file})=>file)};
}
export async function completionView(a:Access,outputId?:string,use:FileUse="download") {
  const {digest,record}=await resolvePublicLink(a,async(c,digest)=>{
    const signer=(await c.query<{envelope_id:string}>(`SELECT r.envelope_id FROM completion_links l JOIN recipients r ON r.id=l.recipient_id
      WHERE l.token_hash=$1 AND l.expires_at>clock_timestamp()`,[digest])).rows[0];
    if(signer) return {envelopeId:signer.envelope_id,copy:null};
    const copy=(await c.query<{id:string;envelope_id:string}>("SELECT id,envelope_id FROM completion_copies WHERE token_hash=$1 OR sent_token_hash=$1",[digest])).rows[0];
    if(copy) return {envelopeId:copy.envelope_id,copy:copy.id};
  });
  if(!record)fail(410,"COMPLETION_LINK_INVALID","This completion link is invalid or expired.");
  const {envelopeId,copy}=record;
  const result=await transaction(async c=>{
    const e=(await c.query("SELECT * FROM envelopes WHERE id=$1 FOR SHARE",[envelopeId])).rows[0] as Envelope|undefined;
    if(!e)fail(410,"COMPLETION_LINK_INVALID","This completion link is invalid or expired.");
    // The link from the first email shows the documents as sent, and the signed ones as soon as this person may have them.
    const person=copy?(await c.query<{gets:CopyTime;first:boolean}>(`SELECT gets,coalesce(sent_token_hash=$2,false) AS first FROM completion_copies
      WHERE id=$1 AND revoked_at IS NULL AND (token_hash=$2 AND expires_at>clock_timestamp()
        OR sent_token_hash=$2 AND ($3::timestamptz IS NULL OR $3::timestamptz+interval '30 days'>clock_timestamp()))`,[copy,digest,e.completed_at])).rows[0]:null;
    if(copy&&!person)fail(410,"COMPLETION_LINK_INVALID","This completion link is invalid, expired or revoked.");
    const asSent=!!person?.first&&(isOpen(e.state)||e.state==="completed"&&person.gets==="sent");
    if(e.state!=="completed"&&!asSent||(await c.query("SELECT 1 FROM envelope_lifecycle WHERE envelope_id=$1 AND deleted_at IS NOT NULL",[e.id])).rowCount){
      fail(410,"COMPLETION_UNAVAILABLE","Completed files are unavailable.");
    }
    const actor=copy?`copy:${copy}`:"";
    if(asSent)return sentDocuments(c,e,{...a,userId:actor},outputId,use);
    let reader=actor;
    if(!copy){
      const r=(await c.query(`SELECT r.id,r.access_verifier,r.attempts,r.status FROM completion_links l
        JOIN recipients r ON r.id=l.recipient_id WHERE l.token_hash=$1 AND r.envelope_id=$2
        AND l.expires_at>clock_timestamp() FOR NO KEY UPDATE OF r`,[digest,e.id])).rows[0];
      if(!r)fail(410,"COMPLETION_LINK_INVALID","This completion link is invalid or expired.");
      const denied=await checkRecipientCode(c,e,r,a,true);
      if(denied)return denied;
      reader=`completion:${r.id}`;
    }
    if(!outputId){
      // The size of the pages, so that the page can show the files it lists. The receipt has none.
      const {rows}=await c.query(`SELECT id,name,kind,sha256,size,pages,(SELECT geometry FROM documents d WHERE d.id=outputs.document_id) AS geometry,CASE WHEN kind='receipt' THEN bytes END AS bytes FROM outputs
        WHERE envelope_id=$1 AND ($2=false OR kind='signed_pdf') ORDER BY ${outputOrder}`,[e.id,!!copy]);
      const outputs=rows.flatMap(({bytes,pages,geometry,...output})=>{
        if(output.kind!=="receipt") return [{...output,geometry:geometry??Array.from({length:pages??0},()=>CERTIFICATE_PAGE)}];
        const receipt=signerReceipt({sha256:output.sha256,bytes},e.id);
        return receipt?[{...output,sha256:receipt.sha256,size:receipt.bytes.length}]:[];
      });
      return {title:e.title,pdfsOnly:!!copy,outputs};
    }
    const stored=(await c.query(`SELECT name,bytes,sha256,kind FROM outputs
      WHERE id=$1 AND envelope_id=$2 AND ($3=false OR kind='signed_pdf')`,[id(outputId),e.id,!!copy])).rows[0];
    if(!stored)fail(404,"NOT_FOUND","File not found.");
    const d=completionOutput(stored,e.id);
    await recordFile(c,e,{...a,userId:reader},"completion",use,{outputId,sha256:d.sha256});
    return d;
  });
  if(result instanceof AppError)throw result;
  return result;
}
export async function team(p:Principal) {return transaction(async c=>{const m=await member(c,p);if(m.role!=="admin") fail(403,"ADMIN_REQUIRED","Only a company administrator can manage the team.");return (await c.query('SELECT m.id,m.user_id,m.role,m.active,u.name,u.email,(SELECT count(*)::int FROM envelopes e WHERE e.owner_id=m.user_id AND e.company_id=m.company_id) AS envelopes FROM memberships m JOIN "user" u ON u.id=m.user_id WHERE m.company_id=$1 ORDER BY u.name',[p.companyId])).rows;});}
export async function changeMember(p:Principal,input:unknown) {const v=z.object({memberId:z.uuid(),active:z.boolean(),role:z.enum(["admin","sender","read-only"]),reassignTo:z.string().optional()}).parse(input);return transaction(async c=>{
  // Serialize team administration and invitations before taking membership locks.
  await c.query("SELECT id FROM companies WHERE id=$1 FOR NO KEY UPDATE",[id(p.companyId)]);
  const m=await member(c,p,true);if(m.role!=="admin") fail(403,"ADMIN_REQUIRED","Only administrators can change team access.");
  const target=(await c.query("SELECT * FROM memberships WHERE id=$1 AND company_id=$2",[v.memberId,p.companyId])).rows[0];if(!target) fail(404,"NOT_FOUND","Team member not found.");if(target.user_id===p.userId) fail(400,"SELF_CHANGE","Ask another administrator to change your own access.");
  // Public intake locks the publication before checking the publisher membership.
  if(target.role==="admin"&&(!v.active||v.role!=="admin")){
    const links=(await c.query("UPDATE published_signing_links SET active=false WHERE company_id=$1 AND owner_id=$2 AND active RETURNING id",[p.companyId,target.user_id])).rows;
    await c.query("UPDATE signing_link_claims SET cancelled_at=clock_timestamp() WHERE link_id=ANY($1::uuid[]) AND used_at IS NULL AND cancelled_at IS NULL",[links.map(link=>link.id)]);
  }
  await c.query("SELECT id FROM memberships WHERE id=$1 FOR UPDATE",[target.id]);
  if(v.reassignTo) {await c.query("UPDATE templates SET owner_id=$3 WHERE company_id=$1 AND owner_id=$2",[p.companyId,target.user_id,v.reassignTo]);const to=(await c.query("SELECT * FROM memberships WHERE user_id=$1 AND company_id=$2 AND active AND role IN ('admin','sender') FOR SHARE",[v.reassignTo,p.companyId])).rows[0];if(!to||to.user_id===target.user_id) fail(400,"OWNER_INVALID","Choose another active sender or administrator.");
    const moved=(await c.query("UPDATE envelopes SET owner_id=$3,version=version+1 WHERE company_id=$1 AND owner_id=$2 RETURNING id",[p.companyId,target.user_id,to.user_id])).rows;for(const e of moved) await audit(c,{company_id:p.companyId,id:e.id},p,"owner_reassigned",{from:target.user_id,to:to.user_id});}
  await c.query("UPDATE memberships SET active=$2,role=$3 WHERE id=$1",[target.id,v.active,v.role]);
  if(target.active!==v.active||target.role!==v.role){
    await c.query(`UPDATE action_tokens AS t SET used_at=clock_timestamp(),ended='access_changed' FROM "user" AS u
      WHERE t.company_id=$1 AND u.id=$2 AND t.email=lower(u.email)
        AND t.kind='invite' AND t.used_at IS NULL`,[p.companyId,target.user_id]);
  }
  await audit(c,{company_id:p.companyId},p,"member_access_changed",{userId:target.user_id,active:v.active,role:v.role});return {updated:true};
});}
export async function shareEnvelope(p:Principal,envelopeId:string,userId:string) {return transaction(async c=>{const e=await envelope(c,p,envelopeId,true);const m=(await c.query("SELECT 1 FROM memberships WHERE company_id=$1 AND user_id=$2 AND active FOR SHARE",[p.companyId,userId])).rowCount;if(!m) fail(400,"MEMBERSHIP_REQUIRED","Sharing requires an active member of this company.");await c.query("INSERT INTO envelope_shares(envelope_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[e.id,userId]);await audit(c,e,p,"shared",{userId});return {shared:true};});}
