import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { PDFDocument, degrees, PDFName } from "pdf-lib";
import { Client, type QueryResult } from "pg";
import { getPool, transaction } from "../server/db";
import { getAuth, tenantAuth } from "../server/auth";
import { nativeToken } from "../scripts/test-native-auth.mjs";
import { POST as redeemInvitationRoute } from "../app/api/account/[action]/route";
import { DELETE as signOutRoute, POST as staffSignInRoute } from "../app/api/auth/managed/route";
import { hash,newToken } from "../server/crypto";
import { syntheticPdf } from "../server/pdf";
import * as workflow from "../server/workflow";
import * as f from "../server/features";
import * as automation from "../server/automation";
import { renderEmail } from "../server/email-template";
import { bulkConfirm, bulkHistory, bulkPreview } from "../server/template-send";
import { changeCompletionCopy, copyPersonLink, getCompletionCopies } from "../server/completion-copy";
import { listPublications, managePublication, publicSigningPage, redeemSigningVerification, requestSigningVerification, signingVerificationStatus } from "../server/public-signing";
import { backupExport } from "../server/recovery";
import { receiveWebhook } from "../server/webhook-receiver";
import type { Principal, Access } from "../server/workflow";
import { activityRow } from "../lib/activity-text";
import { formatSecondUtc } from "../lib/dates";
import { CONSENT_STATEMENT,CONSENT_TEXT,type Field } from "../lib/model";
import type { ActivityPage, EnvelopeView } from "../lib/ui-types";
import { GET as workspaceRoute } from "../app/api/workspace/route";
import { GET as manageResourceRoute } from "../app/api/manage/[resource]/route";
import { GET as envelopeRoute, PATCH as saveRoute } from "../app/api/envelopes/[id]/route";
import { GET as envelopeResource, POST as envelopeAction } from "../app/api/envelopes/[id]/[action]/route";
import { GET as signerRoute } from "../app/api/sign/[token]/route";
import { GET as publicSigningRoute } from "../app/api/public-signing/[action]/[token]/route";
import { POST as recipientAction } from "../app/api/sign/[token]/[action]/route";
import { POST as publicSigningAction } from "../app/api/public-signing/[action]/[token]/route";
import { GET as logoRoute } from "../app/api/logo/[id]/route";
import { GET as pictureRoute } from "../app/api/pictures/[id]/route";
import { GET as profileRoute,PATCH as saveProfile } from "../app/api/profile/route";
import { DELETE as removePicture,PUT as savePicture } from "../app/api/profile/picture/route";
import { POST as passwordChanged } from "../app/api/auth/managed/password/route";
import { GET as completionRoute } from "../app/api/complete/[token]/route";
import { signatureValue,signaturePng } from "./helpers/signature-image.mjs";
import { signingPdfFixture, assertPdfMatchesScreen, pdfTextItems } from "./helpers/signing-pdf";

// No schema reset, truncation, fake database or network server. Fixtures remain synthetic
// and auditable in the explicitly approved development database after the test run.
assert.ok(process.env.DATABASE_URL&&process.env.TEAM_ESIGN_DEV_DATABASE==="1"&&process.env.NODE_ENV!=="production","Run through pnpm test:integration with an isolated migrated development database.");
process.env.BETTER_AUTH_SECRET??=randomBytes(32).toString("hex");
process.env.BETTER_AUTH_URL??="http://localhost:3000";
process.env.DEV_VERIFICATION_LINKS="1";
const origin=new URL(process.env.BETTER_AUTH_URL).origin;
const users:Record<string,Principal&{email:string;memberId:string}>={};
const password="Synthetic-"+randomUUID();
let suffix="";
let portrait:Buffer,rotated:Buffer;
let cookie="";
async function signIn(user:Principal&{email:string}) {
 const idToken=await nativeToken(process.env,user.email,password);
 const result=await staffSignInRoute(new Request(origin+"/api/auth/managed",{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify({idToken})}));
 assert.equal(result.status,200,await result.clone().text());
 return result.headers.getSetCookie()[0].split(";")[0];
}
before(async()=>{
 const pool=getPool();
 const ready=await pool.query("SELECT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='completion_consistency' AND NOT tgisinternal) AS ready");assert.ok(ready.rows[0].ready,"Apply pnpm db:migrate, including 0002_completion_integrity, before integration tests.");
 suffix=randomUUID();
 await transaction(async c=>{
  for(const group of ["a","b"]){const companyId=randomUUID();await c.query("INSERT INTO companies(id,name) VALUES($1,$2)",[companyId,`Synthetic integration ${group} ${suffix}`]);
   const members:Record<string,string>={admin:"admin",sender:"sender","read-only":"read-only",removed:"sender","other-sender":"sender"};
   if(group==="a")members["second-admin"]="admin";
   for(const [fixture,role] of Object.entries(members)){const userId=randomUUID(),memberId=randomUUID(),email=`${fixture}.${group}.${suffix}@qa.test`;
    await c.query('INSERT INTO "user"(id,name,email,email_verified) VALUES($1,$2,$3,true)',[userId,`Synthetic ${fixture}`,email]);
    await c.query("INSERT INTO account(id,account_id,provider_id,user_id,password,updated_at) VALUES($1,$2,'credential',$2,$3,now())",[randomUUID(),userId,"fixture-historical-hash"]);
    await c.query("INSERT INTO memberships(id,company_id,user_id,role) VALUES($1,$2,$3,$4)",[memberId,companyId,userId,role]);
    users[`${group}:${fixture}`]={companyId,userId,email,memberId,ip:"127.0.0.1",ua:"Synthetic integration test"};
   }
  }
 });
 for(const fixture of Object.values(users)){await tenantAuth().createUser({email:fixture.email,password,emailVerified:true});}
 portrait=await syntheticPdf("SYNTHETIC integration agreement");const p=await PDFDocument.create(),page=p.addPage([700,900]);page.setCropBox(30,40,600,800);page.setRotation(degrees(90));page.drawText("SYNTHETIC integration schedule",{x:60,y:700,size:12});rotated=Buffer.from(await p.save());
});
after(async()=>{await getPool().end();});
const sender=()=>users["a:sender"],admin=()=>users["a:admin"];
async function denied(action:Promise<unknown>,code:string){await assert.rejects(action,(e:unknown)=>(e as {code?:string})?.code===code);}

test("backup route bounds reads and preserves the scoped content digest", async t => {
  const pool = getPool();
  const pdf = await PDFDocument.create();
  pdf.addPage();
  pdf.setSubject("Synthetic recovery document ".repeat(320));
  const bytes = Buffer.from(await pdf.save({useObjectStreams:false}));
  const name = "É".repeat(512);
  const fixture = async (owner: Principal, contactCount: number) => {
    const principal = {...owner, companyId:randomUUID()};
    await transaction(async c => {
      await c.query("INSERT INTO companies(id,name) VALUES($1,'Synthetic recovery test')", [principal.companyId]);
      await c.query("INSERT INTO memberships(company_id,user_id,role) VALUES($1,$2,'admin')", [principal.companyId, principal.userId]);
    });
    const envelope = await workflow.createEnvelope(principal, "Synthetic recovery fixture");
    const {documents:[document]} = await workflow.uploadDocument(principal, envelope.id, envelope.version, "Fixture.pdf", bytes);
    const {rows:contacts} = await pool.query<{id:string}>(
      `INSERT INTO contacts(company_id,name,email)
       SELECT $1,$2,'recovery-' || n || '@qa.test' FROM generate_series(1,$3::int) n RETURNING id`,
      [principal.companyId, name, contactCount],
    );
    return {companyId:principal.companyId, documentId:document.id, contactIds:contacts.map(row => row.id).sort()};
  };
  const own = await fixture(admin(), 64);
  await fixture(users["b:admin"], 1);
  const cookie = await signIn(admin());
  const request = () => manageResourceRoute(new Request(origin + "/api/manage/backup", {
    headers:{cookie, "x-company-id":own.companyId},
  }), {params:Promise.resolve({resource:"backup"})});

  const query = t.mock.method(Client.prototype, "query");
  const statements = () => query.mock.calls.map(call => String(call.arguments[0]));
  const readDocument = () => statements().some(sql => sql.startsWith('SELECT to_jsonb(t) AS row FROM "documents"'));
  const contactRowsRead = async () => {
    const sql = statements();
    const start = sql.findIndex(statement => statement.includes('CURSOR FOR SELECT to_jsonb(t) AS row FROM "contacts"'));
    if (start < 0) return 0;
    const end = sql.indexOf("CLOSE recovery_export", start);
    let count = 0;
    for (let index = start + 1; index < (end < 0 ? sql.length : end); index++) {
      if (!sql[index].startsWith("FETCH FORWARD")) continue;
      const result: unknown = query.mock.calls[index].result;
      const { rows } = await (result as Promise<QueryResult>);
      count += rows.length;
    }
    return count;
  };
  const envKeys = ["NODE_ENV", "ACCORD_BACKUP_TEST_BUDGET_BYTES"];
  const saved = envKeys.map(key => process.env[key]);
  try {
    // Two hex copies would use almost all of this budget before accounting for earlier tables.
    Object.assign(process.env, {NODE_ENV:"test", ACCORD_BACKUP_TEST_BUDGET_BYTES:String(4 * bytes.length + 11)});
    const binaryRejected = await request();
    assert.equal(binaryRejected.status, 413);
    assert.equal((await binaryRejected.json()).code, "BACKUP_LIMIT");
    assert.ok(statements().some(sql => sql.includes('AS binary_bytes FROM "documents"')));
    assert.equal(readDocument(), false);
    assert.equal(await contactRowsRead(), 0);

    // Leave room to reach contacts, but less than the 48 KiB of names in the first three full batches.
    query.mock.resetCalls();
    process.env.ACCORD_BACKUP_TEST_BUDGET_BYTES = String(4 * bytes.length + 40 * 1024);
    const textRejected = await request();
    assert.equal(textRejected.status, 413);
    assert.equal((await textRejected.json()).code, "BACKUP_LIMIT");
    assert.ok(readDocument());
    const stoppedAfter = await contactRowsRead();
    assert.ok(stoppedAfter > 0 && stoppedAfter < own.contactIds.length,
      `Expected a partial contact read before 413, got ${stoppedAfter} of ${own.contactIds.length} rows`);

    query.mock.resetCalls();
    process.env.ACCORD_BACKUP_TEST_BUDGET_BYTES = String(4 * bytes.length + 128 * 1024);
    const accepted = await request();
    assert.equal(accepted.status, 200);
    assert.equal(await contactRowsRead(), own.contactIds.length);
    const backup = await accepted.json();
    assert.equal(backup.companyId, own.companyId);
    assert.deepEqual(backup.tables.contacts.map((row:{id:string}) => row.id).sort(), own.contactIds);
    const hex = "\\x" + bytes.toString("hex");
    assert.deepEqual(backup.tables.documents.map((row:{id:string; original:string; signing:string}) => [row.id, row.original, row.signing]),
      [[own.documentId, hex, hex]]);
    assert.equal(backup.sha256, hash(JSON.stringify(backup.tables)));
  } finally {
    envKeys.forEach((key, index) => {
      if (saved[index] === undefined) delete process.env[key];
      else process.env[key] = saved[index];
    });
  }
});

async function makeDraft(mode:"parallel"|"sequential",codes=false,owner:Principal=sender(),firstDocument={name:"Agreement.pdf",bytes:portrait}) {
 let e=await workflow.createEnvelope(owner,`Synthetic ${mode} two PDFs / two recipients`);
 e=await workflow.uploadDocument(owner,e.id,e.version,firstDocument.name,firstDocument.bytes);
 e=await workflow.uploadDocument(owner,e.id,e.version,"Rotated schedule.pdf",rotated);
 const rs=[{id:randomUUID(),name:"Avery Morgan",email:"avery@client.test",order:1,...(codes?{accessCode:"Avery-code-123"}:{})},{id:randomUUID(),name:"Jordan Lee",email:"jordan@client.test",order:2,...(codes?{accessCode:"Jordan-code-123"}:{})}];
 const fields:Field[]=e.documents.flatMap(d=>rs.flatMap((r,i)=>[{id:randomUUID(),documentId:d.id,recipientId:r.id,type:"signature" as const,page:0,x:60+i*250,y:100,width:180,height:40,required:true},{id:randomUUID(),documentId:d.id,recipientId:r.id,type:"date" as const,page:0,x:60+i*250,y:60,width:150,height:24,required:true}]));
 e=await workflow.saveDraft(owner,e.id,{version:e.version,title:e.title,routing:mode,recipients:rs,fields,folder:"QA",tags:["Synthetic"]});
 return {e,rs,fields,owner};
}
async function sent(mode:"parallel"|"sequential",codes=false) {
 const f=await makeDraft(mode,codes);await workflow.sendEnvelope(f.owner,f.e.id,{version:f.e.version,confirmed:true,expiresInDays:7});
 const result=await workflow.verificationLinks(f.owner,f.e.id);
 const access=f.rs.map(r=>({token:result.links.find(l=>l.email===r.email)!.path.split("/").at(-1)!,code:r.accessCode,ua:"Synthetic signer"}));
 return {...f,access};
}

test("reissued assignments keep access-code requirements through authenticated send",async t=>{
 const source=await makeDraft("parallel");
 const envelopeIds=[source.e.id];
 t.after(async()=>{
  await getPool().query(
   `UPDATE delivery_jobs SET status='cancelled'
    WHERE envelope_id=ANY($1::uuid[]) AND status IN ('pending','retry','not_configured','disabled','waiting')`,
   [envelopeIds],
  );
 });
 const [protectedRecipient,otherRecipient]=source.rs;
 const configured=await workflow.saveDraft(source.owner,source.e.id,{
  ...source.e,recipients:[
   {...protectedRecipient,accessCode:"Original-code-123"},
   {...otherRecipient,email:protectedRecipient.email},
  ],
 });
 await workflow.sendEnvelope(source.owner,configured.id,{version:configured.version,confirmed:true,expiresInDays:7});
 await workflow.voidEnvelope(source.owner,configured.id,{version:configured.version+1,reason:"Synthetic reissue"});

 const staffCookie=await signIn(sender());
 function send(draft:{id:string;version:number},decisions:Record<string,unknown>={}) {
  return envelopeAction(new Request(origin+`/api/envelopes/${draft.id}/send`,{
   method:"POST",headers:{origin,cookie:staffCookie,"content-type":"application/json"},
   body:JSON.stringify({version:draft.version,confirmed:true,expiresInDays:7,...decisions}),
  }),{params:Promise.resolve({id:draft.id,action:"send"})});
 }
 async function assertUnsent(id:string) {
  const {rows:[row]}=await getPool().query(`
   SELECT state,
     (SELECT count(*)::int FROM outbox WHERE envelope_id=$1) AS deliveries,
     (SELECT count(*)::int FROM delivery_jobs WHERE envelope_id=$1 AND kind='signing_request') AS jobs,
     (SELECT count(*)::int FROM recipients WHERE envelope_id=$1 AND token_hash IS NOT NULL) AS links
   FROM envelopes WHERE id=$1
  `,[id]);
  assert.deepEqual(row,{state:"draft",deliveries:0,jobs:0,links:0});
 }

 const fresh=await f.reissueEnvelope(source.owner,{envelopeId:configured.id,reason:"Fresh replacement"});
 envelopeIds.push(fresh.id);
 const [first,second]=fresh.recipients;
 assert.deepEqual(fresh.reissueCodeRequirements?.map(r=>[r.originalRecipientId,r.recipientId]),[[protectedRecipient.id,first.id]]);
 assert.equal(first.has_access_code,false);
 const replacementCode="Replacement-code-123";
 function saveCodes(draft:typeof fresh,codeRecipientId:string) {
  return workflow.saveDraft(source.owner,draft.id,{...draft,recipients:draft.recipients.map(r=>({
   id:r.id,name:r.name,email:r.email,order:r.routing_order,
   ...(r.id===codeRecipientId?{accessCode:replacementCode}:{}),
  }))});
 }
 const wrongAssignment=await saveCodes(fresh,second.id);
 const blocked=await send(wrongAssignment);
 assert.equal(blocked.status,409);
 assert.equal((await blocked.json()).code,"REPLACEMENT_CODE_REQUIRED");
 await assertUnsent(fresh.id);
 const restored=await saveCodes(wrongAssignment,first.id);
 const sentFresh=await send(restored);
 assert.equal(sentFresh.status,200,await sentFresh.clone().text());
 const freshLinks=await workflow.verificationLinks(source.owner,fresh.id);
 const signingToken=freshLinks.links.find(link=>link.name===first.name)!.path.split("/").at(-1)!;
 await denied(workflow.signingView({token:signingToken}),"CODE_REQUIRED");
 await denied(workflow.signingView({token:signingToken,code:"Original-code-123"}),"CODE_INVALID");
 await workflow.signingView({token:signingToken,code:replacementCode});

 // Older replacement drafts have a predecessor but no assignment map in their creation event.
 const legacy=await makeDraft("parallel");
 envelopeIds.push(legacy.e.id);
 await getPool().query("INSERT INTO envelope_lifecycle(envelope_id,predecessor_id) VALUES($1,$2)",[legacy.e.id,configured.id]);
 const legacyDraft=await workflow.getEnvelope(source.owner,legacy.e.id);
 assert.deepEqual(legacyDraft.reissueCodeRequirements?.map(r=>r.recipientId),[null]);
 const codedLegacy=await saveCodes(legacyDraft,legacy.rs[1].id);
 const unresolved=await send(codedLegacy);
 assert.equal(unresolved.status,409);
 assert.equal((await unresolved.json()).code,"REPLACEMENT_CODE_REQUIRED");
 await assertUnsent(legacy.e.id);
 const wrongLegacyAssignment=await send(codedLegacy,{
  reissueCodeDecisions:[{originalRecipientId:protectedRecipient.id,recipientId:legacy.rs[1].id}],
 });
 assert.equal(wrongLegacyAssignment.status,409);
 assert.equal((await wrongLegacyAssignment.json()).code,"REPLACEMENT_CODE_REQUIRED");
 await assertUnsent(legacy.e.id);

 const decisions={reissueCodeDecisions:[{originalRecipientId:protectedRecipient.id,recipientId:null}]};
 const legacyReason="The replacement assignment could not be verified";
 const sentLegacy=await send(codedLegacy,{...decisions,reissueCodeRemovalReason:legacyReason});
 assert.equal(sentLegacy.status,200,await sentLegacy.clone().text());
 const legacyAudit=(await workflow.getEnvelope(source.owner,legacy.e.id)).events
  .find(event=>event.event==="reissue_access_code_requirements_removed");
 assert.equal(legacyAudit?.actor,source.owner.userId);
 assert.deepEqual(legacyAudit?.data,{
  reason:legacyReason,assignments:[{originalRecipientId:protectedRecipient.id,recipientId:null}],
 });

 const removal=await f.reissueEnvelope(source.owner,{envelopeId:configured.id,reason:"Replacement with explicit removal"});
 envelopeIds.push(removal.id);
 const withoutReason=await send(removal,decisions);
 assert.equal(withoutReason.status,400);
 assert.equal((await withoutReason.json()).code,"REMOVAL_REASON_REQUIRED");
 await assertUnsent(removal.id);
 const reason="Protection removed at the sender's request";
 const sentWithRemoval=await send(removal,{...decisions,reissueCodeRemovalReason:reason});
 assert.equal(sentWithRemoval.status,200,await sentWithRemoval.clone().text());
 const removalAudit=(await workflow.getEnvelope(source.owner,removal.id)).events
  .find(event=>event.event==="reissue_access_code_requirements_removed");
 assert.equal(removalAudit?.actor,source.owner.userId);
 assert.deepEqual(removalAudit?.data,{
  reason,assignments:[{originalRecipientId:protectedRecipient.id,recipientId:removal.recipients[0].id}],
 });
});

test("public verification shares admission limits and leaves delivery slots for private mail",async()=>{
 const pool=getPool();
 const publishers=[admin(),users["b:admin"]].map(user=>({...user,companyId:randomUUID()}));
 for(const publisher of publishers){
  await pool.query("INSERT INTO companies(id,name) VALUES($1,'Synthetic mail queue')",[publisher.companyId]);
  await pool.query("INSERT INTO memberships(company_id,user_id,role) VALUES($1,$2,'admin')",[publisher.companyId,publisher.userId]);
 }
 const [first,second]=publishers;
 const publish=async(publisher:Principal,title:string)=>{
  const {template}=await oneSignerTemplate(publisher);
  const links=await managePublication(publisher,{action:"publish",templateId:template.id,title});
  return links.find(link=>link.template_id===template.id)!;
 };
 const [{id:one,template_id:templateId},{id:two},{id:three}]=[
  await publish(first,"Synthetic first link"),await publish(first,"Synthetic second link"),
  await publish(second,"Synthetic other company link"),
 ];
 const companyIds=publishers.map(publisher=>publisher.companyId);
 const settings=["NODE_ENV","AWS_REGION","AWS_SES_CONFIGURATION_SET","NEANDER_EMAIL_FROM","BETTER_AUTH_URL","WEBHOOK_DISPATCH_ENABLED"];
 const saved=Object.fromEntries(settings.map(key=>[key,process.env[key]]));
 const request=(link:string,tag:string)=>requestSigningVerification(link,{name:"Synthetic signer",email:`${tag}@example.com`},{});
 const seedHistory=(companyId:string,count:number)=>pool.query(
  `INSERT INTO delivery_jobs(company_id,kind,event_key,payload,status)
   SELECT $1,'signing_start_verification','fixture:'||gen_random_uuid(),'fixture','provider_accepted'
   FROM generate_series(1,$2)`,[companyId,count],
 );
 try{
  Object.assign(process.env,{NODE_ENV:"production",AWS_REGION:"ap-south-1",AWS_SES_CONFIGURATION_SET:"fixture",
   NEANDER_EMAIL_FROM:"signed@example.com",BETTER_AUTH_URL:"https://accord.example.test",WEBHOOK_DISPATCH_ENABLED:"0"});
  await seedHistory(first.companyId,9);
  assert.ok((await request(one,"company-allowed")).receipt);
  await denied(request(two,"company-limited"),"RATE_LIMIT");
  await seedHistory(second.companyId,5);
  assert.ok((await request(three,"deployment-allowed")).receipt);
  await denied(request(three,"deployment-limited"),"RATE_LIMIT");

  await transaction(async c=>{
   for(let i=0;i<45;i++){
    const email=`public-work-${i}@example.com`,tokenHash=hash(newToken());
    const {rows:[claim]}=await c.query(
     `INSERT INTO signing_link_claims(link_id,name,email,token_hash,expires_at)
      VALUES($1,'Synthetic signer',$2,$3,now()+interval '15 minutes') RETURNING id`,[one,email,tokenHash],
    );
    await automation.queueMail(c,{companyId:first.companyId,kind:"signing_start_verification",key:`signing-start:${claim.id}`,
     email,tokenHash,signingClaimId:claim.id,subject:"Synthetic verification",text:"Synthetic verification"});
   }
   await c.query("UPDATE delivery_jobs SET created_at=now()-interval '2 minutes' WHERE company_id=ANY($1::uuid[])",[companyIds]);
  });
  const admitted=await Promise.allSettled([request(two,"last-slot-first"),request(three,"last-slot-second")]);
  assert.equal(admitted.filter(result=>result.status==="fulfilled"&&result.value.receipt).length,1);
  assert.equal(admitted.find(result=>result.status==="rejected")?.reason.code,"VERIFICATION_DELIVERY_BUSY");
  const counts=async()=>(await pool.query(
   `SELECT (SELECT count(*)::int FROM delivery_jobs WHERE company_id=ANY($1::uuid[])
      AND status='pending' AND kind='signing_start_verification') AS pending,
     (SELECT count(*)::int FROM signing_link_claims WHERE link_id=ANY($2::uuid[])) AS claims`,
   [companyIds,[one,two,three]],
  )).rows[0];
  assert.deepEqual(await counts(),{pending:48,claims:48});
  await denied(request(two,"backlog-full"),"VERIFICATION_DELIVERY_BUSY");
  const {rows:[failed]}=await pool.query(
   `UPDATE delivery_jobs SET status='failed'
    WHERE id=(SELECT id FROM delivery_jobs WHERE company_id=$1 AND status='provider_accepted' LIMIT 1)
    RETURNING id`,[first.companyId],
  );
  await denied(f.retryDelivery(first,{id:failed.id,kind:"mail"}),"VERIFICATION_DELIVERY_BUSY");

  const fixture=await makeDraft("parallel",false,first);
  const recipients=fixture.rs.map((r,i)=>({...r,email:`private-signing-${i}@example.com`}));
  const envelope=await workflow.saveDraft(first,fixture.e.id,{
   version:fixture.e.version,title:fixture.e.title,routing:"parallel",fields:fixture.fields,recipients,
  });
  await workflow.sendEnvelope(first,envelope.id,{version:envelope.version,confirmed:true,expiresInDays:7});
  await f.inviteStaff(second,{email:"private-staff@example.com",role:"sender"});
  await f.inviteStaff(second,{email:"private-staff-2@example.com",role:"sender"});
  const delivered:string[]=[];
  let contentionCheck:Promise<void>|undefined;
  try{
   await transaction(async gate=>{
    await gate.query("SELECT pg_advisory_xact_lock(hashtext('accord-public-verification-mail'))");
    await gate.query("SELECT id FROM companies WHERE id=$1 FOR KEY SHARE",[first.companyId]);
    contentionCheck=(async()=>{
     await managePublication(first,{action:"publish",templateId,title:"Synthetic first link"});
     await automation.runJobs(async command=>{
      delivered.push(...(command.input.Destination?.ToAddresses??[]));
      return {MessageId:"synthetic-delivery"};
     });
     // The worker has reopened capacity, but admission must still return busy while the lock is held.
     await assert.rejects(request(three,"admission-lock-held"),{status:503,code:"VERIFICATION_DELIVERY_BUSY"});
    })();
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
     const deadline=new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(new Error("Publication, mail processing, or admission waited on a held lock")),5000);
     });
     await Promise.race([contentionCheck,deadline]);
    }finally{
     clearTimeout(timer);
    }
   });
  }finally{
   await contentionCheck?.catch(()=>{});
  }
  assert.deepEqual(delivered.slice(0,4).sort(),[
   "private-signing-0@example.com","private-signing-1@example.com","private-staff-2@example.com","private-staff@example.com",
  ]);
  assert.equal(delivered.length,20);
  assert.deepEqual(await counts(),{pending:32,claims:48});
  assert.ok((await request(three,"capacity-reopened")).receipt);
  assert.deepEqual(await f.retryDelivery(first,{id:failed.id,kind:"mail"}),{queued:true});
 }finally{
  for(const key of settings){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}
  await pool.query(
   `UPDATE delivery_jobs
    SET created_at=least(created_at,now()-interval '2 minutes'),
        status=CASE WHEN status='pending' THEN 'cancelled' ELSE status END
    WHERE company_id=ANY($1::uuid[]) AND kind='signing_start_verification'`,[companyIds],
  );
 }
});
test("drafts cannot be archived and retain draft status",async()=>{
 const fixture=await makeDraft("parallel");
 await denied(f.lifecycle(fixture.owner,{envelopeId:fixture.e.id,action:"archive"}),"ACTIVE_ENVELOPE");
 assert.equal((await workflow.getEnvelope(fixture.owner,fixture.e.id)).state,"draft");
});
test("verification links never reopen terminal envelopes and persist newly expired state",async()=>{
 const expired=await makeDraft("parallel");
 await getPool().query("UPDATE envelopes SET state='sent',sent_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE id=$1",[expired.e.id]);
 await denied(workflow.verificationLinks(expired.owner,expired.e.id),"LINK_UNAVAILABLE");
 assert.equal((await getPool().query("SELECT state FROM envelopes WHERE id=$1",[expired.e.id])).rows[0].state,"expired");
 const voided=await sent("parallel");
 const current=await workflow.getEnvelope(voided.owner,voided.e.id);
 await workflow.voidEnvelope(voided.owner,voided.e.id,{version:current.version,reason:"Synthetic test"});
 await denied(workflow.verificationLinks(voided.owner,voided.e.id),"LINK_UNAVAILABLE");
 assert.equal((await workflow.getEnvelope(voided.owner,voided.e.id)).state,"voided");
 const completed=await sent("parallel");
 for(let index=0;index<completed.access.length;index++) {
  await workflow.consent(completed.access[index]);
  await workflow.submit(completed.access[index],payload(completed,completed.rs[index].id));
 }
 await denied(workflow.verificationLinks(completed.owner,completed.e.id),"LINK_UNAVAILABLE");
 assert.equal((await workflow.getEnvelope(completed.owner,completed.e.id)).state,"completed");
});
// Signing dates are the day of signing.
const today=new Date().toISOString().slice(0,10);
function payload(f:Awaited<ReturnType<typeof makeDraft>>,recipientId:string,key=randomUUID()){return {idempotencyKey:key,values:Object.fromEntries(f.fields.filter(v=>v.recipientId===recipientId).map(v=>[v.id,v.type==="date"?today:"Synthetic signature"]))};}
async function assertComplete(f:Awaited<ReturnType<typeof sent>>) {
 const e=await workflow.getEnvelope(f.owner,f.e.id);assert.equal(e.state,"completed");assert.equal(e.outputs.length,4);assert.equal(e.recipients.filter(r=>r.status==="signed").length,2);
 const originals=await getPool().query("SELECT original,signing,sha256 FROM documents WHERE envelope_id=$1 ORDER BY name",[e.id]);assert.equal(originals.rows.length,2);
 for(const d of originals.rows){assert.equal(hash(d.original),d.sha256);assert.deepEqual(d.original,d.signing);assert.ok([hash(portrait),hash(rotated)].includes(d.sha256));}
 const bytesByDocument=new Map<string,string>();let receipt:Record<string,any>|undefined;
 for(const o of e.outputs){const d=await workflow.senderDocument(f.owner,e.id,o.id,true);assert.equal(hash(d.bytes),o.sha256);assert.equal(d.bytes.length,o.size);
  if(o.kind==="receipt"){receipt=JSON.parse(d.bytes.toString());assert.equal(receipt!.recipients.length,2);assert.ok(receipt!.recipients.every((r:any)=>r.consent_at&&r.signed_at));assert.ok(receipt!.events.some((v:any)=>v.event==="completed"));}
  else if(o.kind==="certificate"){assert.equal(o.document_id,null);assert.equal(o.pages,1);}
  else {const pdf=await PDFDocument.load(d.bytes);assert.equal(pdf.getForm().getFields().length,0);assert.ok(!pdf.getPage(0).node.has(PDFName.of("Annots")));assert.notEqual(o.sha256,originals.rows[0].sha256);const row=(await getPool().query("SELECT document_id FROM outputs WHERE id=$1",[o.id])).rows[0];bytesByDocument.set(row.document_id,o.sha256);}
 }
 assert.ok(receipt);assert.equal(receipt.documents.length,2);for(const d of receipt.documents){assert.equal(d.completedSha256,bytesByDocument.get(d.documentId));const original=await workflow.senderDocument(f.owner,e.id,d.documentId);assert.equal(d.originalSha256,hash(original.bytes));}
 await assert.rejects(getPool().query("UPDATE outputs SET bytes=bytes WHERE envelope_id=$1",[e.id]));
 const counts=(await getPool().query("SELECT (SELECT count(*)::int FROM audit_events WHERE envelope_id=$1 AND event='completed') AS completed,(SELECT count(*)::int FROM outbox WHERE envelope_id=$1 AND kind='completion') AS completion_outbox",[e.id])).rows[0];assert.deepEqual(counts,{completed:1,completion_outbox:1});
 return e;
}

async function realDocx(text:string){
 const { zipSync, strToU8 }=await import("fflate");const escape=(v:string)=>v.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
 const document=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${escape(text)}</w:t></w:r></w:p></w:body></w:document>`;
 const content=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`;
 return Buffer.from(zipSync({"[Content_Types].xml":strToU8(content),"word/document.xml":strToU8(document)},{level:0}));
}
test("native login preserves legacy owner ID and denies tampered, revoked and cross-origin sessions",async()=>{
 cookie=await signIn(sender());
 assert.match(cookie,/^accord[.].+[.]session=/);
 const anonymous=await workspaceRoute(new Request(origin+"/api/workspace"));assert.equal(anonymous.status,401);
 const workspace=(value:string)=>workspaceRoute(new Request(origin+"/api/workspace",{headers:{cookie:value}}));
 const response=await workspace(cookie);assert.equal(response.status,200);const own=await response.json();assert.equal(own.userId,sender().userId);
 // The user menu shows the signed-in person's own name and email, and nothing else about them.
 assert.deepEqual(own.user,(await getPool().query('SELECT name,email FROM "user" WHERE id=$1',[sender().userId])).rows[0]);
 const digest=hash(cookie.split("=")[1]);
 const session=(await getPool().query("SELECT id,token FROM session WHERE user_id=$1 AND id=$2",[sender().userId,digest])).rows[0];
 assert.ok(session,"Expected a stored session for this login");
 assert.equal(session.id,digest);assert.equal(session.token,digest);
 const forgedCookie=cookie.replace(/session=(.)/,(_match,character)=>`session=${character==="X"?"Y":"X"}`);
 assert.notEqual(forgedCookie,cookie);assert.equal((await workspace(forgedCookie)).status,401);
 const csrf=await signOutRoute(new Request(origin+"/api/auth/managed",{method:"DELETE",headers:{cookie,origin:"https://foreign.example"}}));
 assert.equal(csrf.status,403);
 const identity=await tenantAuth().getUserByEmail(sender().email);
 await tenantAuth().updateUser(identity.uid,{disabled:true});
 try{assert.equal((await workspace(cookie)).status,401);}
 finally{await tenantAuth().updateUser(identity.uid,{disabled:false});}
 const signedOut=await signOutRoute(new Request(origin+"/api/auth/managed",{method:"DELETE",headers:{cookie,origin}}));
 assert.equal(signedOut.status,200);assert.equal((await workspace(cookie)).status,401);
});
test("managed session instants preserve login, expiry and Firebase revocation across timezones",async()=>{
 const fixture=users["b:other-sender"],auth=getAuth().api;
 const login=await signIn(fixture);
 const headers=new Headers({cookie:login}),digest=hash(login.split("=")[1]);
 const session=async()=>auth.getSession({headers});
 const row=(await getPool().query("SELECT authenticated_at,valid_until FROM session WHERE id=$1",[digest])).rows[0];
 assert.ok(Math.abs(row.authenticated_at.getTime()-Date.now())<300000);
 assert.ok(Math.abs(row.valid_until.getTime()-Date.now()-8*60*60*1000)<10000);
 assert.equal((await session())?.user.id,fixture.userId);
 // Historical fields are retained but must never decide authentication or expiry.
 await getPool().query("UPDATE session SET created_at=timestamp '2000-01-01',expires_at=timestamp '2000-01-01' WHERE id=$1",[digest]);
 assert.equal((await session())?.user.id,fixture.userId);
 await getPool().query("UPDATE session SET valid_until=clock_timestamp()-interval '1 second' WHERE id=$1",[digest]);
 assert.equal(await session(),null);
 await getPool().query("UPDATE session SET valid_until=clock_timestamp()+interval '8 hours',authenticated_at=NULL WHERE id=$1",[digest]);
 assert.equal(await session(),null,"Ambiguous legacy sessions require a new login");
 assert.equal((await getPool().query("SELECT user_id FROM session WHERE id=$1",[digest])).rows[0].user_id,fixture.userId);
 const fresh=await signIn(fixture),freshHeaders=new Headers({cookie:fresh});
 assert.equal((await auth.getSession({headers:freshHeaders}))?.user.id,fixture.userId);
 const identity=await tenantAuth().getUserByEmail(fixture.email);
 // Firebase revocation has one-second precision: advance beyond this login's auth_time.
 await new Promise(resolve=>setTimeout(resolve,1100));
 await tenantAuth().revokeRefreshTokens(identity.uid);
 assert.equal(await auth.getSession({headers:freshHeaders}),null,"Firebase revocation must reject the previously valid session");
 const renewed=await signIn(fixture);
 assert.equal((await auth.getSession({headers:new Headers({cookie:renewed})}))?.user.id,fixture.userId);
});
test("two PDFs / two recipients: sequential turn, codes, explicit consent, required fields, immutable originals and real output hashes",async()=>{
 const f=await sent("sequential",true);
 const sharedWith=users["a:read-only"].userId;
 const reassignment={from:users["a:other-sender"].userId,to:f.owner.userId};
 const note="Synthetic staff note";
 await workflow.shareEnvelope(f.owner,f.e.id,sharedWith);
 const signerIp="192.0.2.25",signerAgent="Synthetic signer receipt fixture";
 await transaction(async c=>{
  await workflow.audit(c,f.e,admin(),"owner_reassigned",reassignment);
  await workflow.audit(c,f.e,admin(),"staff_note",{note});
 });
 await denied(workflow.signingView({...f.access[0],code:undefined}),"CODE_REQUIRED");await denied(workflow.signingView({...f.access[0],code:"wrong-code"}),"CODE_INVALID");
 const view=await workflow.signingView(f.access[0]);assert.equal(view.documents.length,2);assert.ok(view.fields.every(v=>v.recipientId===f.rs[0].id));
 await workflow.signingDocument({...f.access[0],ip:signerIp,ua:signerAgent},view.documents[0].id);
 await denied(workflow.signingView(f.access[1]),"WAITING_FOR_RECIPIENT");await denied(workflow.consent(f.access[1]),"WAITING_FOR_RECIPIENT");await denied(workflow.signingDocument(f.access[1],f.e.documents[0].id),"WAITING_FOR_RECIPIENT");
 await denied(workflow.submit(f.access[0],payload(f,f.rs[0].id)),"CONSENT_REQUIRED");
 const noConsent=await recipientAction(new Request(origin+`/api/sign/${f.access[0].token}/consent`,{method:"POST",headers:{origin,"content-type":"application/json","x-access-code":f.access[0].code!},body:'{"accepted":false}'}),{params:Promise.resolve({token:f.access[0].token,action:"consent"})});assert.equal(noConsent.status,400);
 await workflow.consent({...f.access[0],ip:signerIp,ua:signerAgent});await workflow.consent(f.access[0]);
 await denied(workflow.submit(f.access[0],{idempotencyKey:randomUUID(),values:{}}),"FIELDS_REQUIRED");
 const foreign=payload(f,f.rs[0].id);foreign.values[f.fields.find(v=>v.recipientId===f.rs[1].id)!.id]="Foreign";await denied(workflow.submit(f.access[0],foreign),"FIELDS_REQUIRED");
 const first=payload(f,f.rs[0].id);assert.equal((await workflow.submit(f.access[0],first)).state,"part-signed");assert.equal((await workflow.submit(f.access[0],first)).idempotent,true);await denied(workflow.submit(f.access[0],payload(f,f.rs[0].id)),"SIGNING_CLOSED");
 await workflow.signingView(f.access[1]);await workflow.consent(f.access[1]);const last=payload(f,f.rs[1].id);assert.equal((await workflow.submit(f.access[1],last)).state,"completed");assert.equal((await workflow.submit(f.access[1],last)).idempotent,true);
 const e=await assertComplete(f);await denied(workflow.senderDocument(users["b:admin"],e.id,e.outputs[0].id,true),"NOT_FOUND");await denied(workflow.signingDocument(f.access[0],e.documents[0].id),"SIGNING_CLOSED");await denied(workflow.consent(f.access[1]),"SIGNING_CLOSED");await denied(workflow.decline(f.access[1],"Synthetic decline"),"SIGNING_CLOSED");
 const signer=f.access[0], path=origin+`/api/sign/${signer.token}`;
 const readClosed=async(code?:string)=>{
  const response=await signerRoute(new Request(path,{headers:code?{"x-access-code":code}:{}}),
   {params:Promise.resolve({token:signer.token})});
  assert.equal(response.status,410);
  return response.json();
 };
 const closed=await readClosed();
 assert.deepEqual(await readClosed(signer.code),closed);
 assert.deepEqual(await readClosed("wrong-code"),closed);
 const repeat=(code:string)=>recipientAction(new Request(path+"/submit",{method:"POST",
  headers:{origin,"content-type":"application/json","x-access-code":code},body:JSON.stringify(first)}),
 {params:Promise.resolve({token:signer.token,action:"submit"})});
 const rejected=await repeat("wrong-code");
 assert.equal(rejected.status,410);
 assert.deepEqual(await rejected.json(),closed);
 const accepted=await repeat(signer.code!);
 assert.equal(accepted.status,200);
 assert.deepEqual(await accepted.json(),{state:"completed",idempotent:true});
 const events=(await getPool().query("SELECT count(*)::int n FROM audit_events WHERE envelope_id=$1 AND event='consent'",[e.id])).rows[0];assert.equal(events.n,2);
 const links=await workflow.verificationLinks(f.owner,e.id,"complete"),token=links.links.find(l=>l.email===f.rs[0].email)!.path.split("/").at(-1)!;const completeAccess={...f.access[0],token,ip:"127.0.0.1"};
 const result=await workflow.completionView(completeAccess) as {outputs:{id:string;kind:string;sha256:string;size:number}[]};
 assert.equal(result.outputs.length,4);
 for(const entry of result.outputs)assert.deepEqual(Object.keys(entry).sort(),[...(entry.kind==="receipt"?[]:["geometry"]),"id","kind","name","sha256","size"]);
 await denied(workflow.completionView(completeAccess,randomUUID()),"NOT_FOUND");await denied(workflow.signingView(completeAccess),"LINK_INVALID");
 const output=result.outputs.find(o=>o.kind==="receipt");assert.ok(output);
 const storedOutput=e.outputs.find(o=>o.kind==="receipt");assert.ok(storedOutput);
 assert.equal(output.id,storedOutput.id);
 const staffDownload=await workflow.senderDocument(f.owner,e.id,storedOutput.id,true);
 assert.equal(hash(staffDownload.bytes),storedOutput.sha256);
 assert.notEqual(output.sha256,storedOutput.sha256);
 const staffReceipt=JSON.parse(staffDownload.bytes.toString());
 assert.ok(staffReceipt.events.some((v:any)=>v.event==="staff_note"&&v.data.note===note));
 assert.ok(staffReceipt.events.some((v:any)=>v.event==="consent"&&v.ip===signerIp&&v.ua===signerAgent));
 const downloaded=await workflow.completionView(completeAccess,output.id) as {bytes:Buffer;sha256:string};
 assert.equal(hash(downloaded.bytes),output.sha256);assert.equal(downloaded.sha256,output.sha256);assert.equal(downloaded.bytes.length,output.size);
 const receipt=JSON.parse(downloaded.bytes.toString());
 assert.equal(receipt.documents.length,f.e.documents.length);
 for(const document of f.e.documents){
  const staffPdf=e.outputs.find(o=>o.kind==="signed_pdf"&&o.document_id===document.id);
  assert.ok(staffPdf);
  const signedPdf=await workflow.completionView(completeAccess,staffPdf.id) as {bytes:Buffer;sha256:string};
  const evidence=receipt.documents.find((entry:{documentId:string})=>entry.documentId===document.id);
  assert.deepEqual(evidence,{documentId:document.id,name:document.name,originalSha256:document.sha256,
   completedSha256:hash(signedPdf.bytes),completedBytes:signedPdf.bytes.length});
 }
 assert.ok(receipt.recipients.every((r:any)=>r.consent_at&&r.signed_at));
 assert.equal(receipt.events.filter((v:any)=>v.event==="consent"&&v.data.textSha256===hash(v.data.text)).length,2);
 assert.equal(receipt.events.filter((v:any)=>v.event==="signed"&&v.created_at&&!("idempotencyKey" in v.data)).length,2);
 assert.equal(receipt.events.find((v:any)=>v.event==="document_accessed")?.data.documentId,view.documents[0].id);
 for(const recipient of f.rs){
  const signed=receipt.events.find((v:any)=>v.event==="signed"&&v.actor===`recipient:${recipient.id}`);
  assert.deepEqual(signed?.data.fields,f.fields.filter(field=>field.recipientId===recipient.id).map(field=>field.id));
 }
 assert.ok(receipt.events.every((v:any)=>["viewed","signing_accessed","document_accessed","consent","signed","completed"].includes(v.event)));
 type ReceiptEventIdentity = { event:string; actor:string; created_at:string };
 for(const event of ["completed","signing_accessed"]){
  const identities=(entries:ReceiptEventIdentity[])=>entries
   .filter(entry=>entry.event===event)
   .map(({actor,created_at})=>({actor,created_at}));
  const expected=identities(staffReceipt.events);
  assert.ok(expected.length>0,`staff receipt includes ${event}`);
  assert.deepEqual(identities(receipt.events),expected,`signer receipt preserves ${event} actors and timestamps`);
 }
 assert.ok(!downloaded.bytes.includes(note));
 assert.ok(!downloaded.bytes.includes(signerIp));
 assert.ok(!downloaded.bytes.includes(signerAgent));
 const staff=(await workflow.getEnvelope(admin(),e.id)).events;
 assert.ok(staff.some(v=>v.event==="consent"&&v.ip===signerIp&&v.ua===signerAgent));
 assert.deepEqual(staff.find(v=>v.event==="shared")?.data,{userId:sharedWith});
 assert.deepEqual(staff.find(v=>v.event==="owner_reassigned")?.data,reassignment);
 assert.deepEqual(staff.find(v=>v.event==="staff_note")?.data,{note});
 const limitKey="token:"+hash(token);
 await getPool().query("UPDATE request_limits SET count=120,window_start=clock_timestamp() WHERE key=$1",[limitKey]);
 await denied(workflow.completionView(completeAccess),"RATE_LIMIT");
 assert.equal((await getPool().query("SELECT count FROM request_limits WHERE key=$1",[limitKey])).rows[0].count,121);
 await getPool().query("UPDATE completion_links SET expires_at=now()-interval '1 second' WHERE token_hash=$1",[hash(token)]);await denied(workflow.completionView(completeAccess),"COMPLETION_LINK_INVALID");
});
test("two sequential people retain distinct drawn signatures and initials in completed PDFs at every rotation",async()=>{
 const owner=sender(),recipients=[{id:randomUUID(),name:"Avery Morgan",email:"avery@client.test",order:1},{id:randomUUID(),name:"Jordan Lee",email:"jordan@client.test",order:2}];
 let e=await workflow.createEnvelope(owner,"Synthetic orientation regression #578");
 const fixtures:(Awaited<ReturnType<typeof signingPdfFixture>>&{documentId:string})[]=[];
 for(const rotations of [[0,90],[180,270]]) {
  const fixture=await signingPdfFixture(rotations,randomUUID(),recipients.map(r=>r.id));
  e=await workflow.uploadDocument(owner,e.id,e.version,`Fictional rotations ${rotations.join("-")}.pdf`,fixture.bytes);
  const documentId=e.documents.find(d=>!fixtures.some(previous=>previous.documentId===d.id))!.id;
  for(const field of fixture.fields)field.documentId=documentId;
  fixtures.push({...fixture,documentId});
 }
 const fields=fixtures.flatMap(fixture=>fixture.fields),values=Object.assign({},...fixtures.map(fixture=>fixture.values)) as Record<string,string>;
 e=await workflow.saveDraft(owner,e.id,{version:e.version,title:e.title,routing:"sequential",recipients,fields});
 await workflow.sendEnvelope(owner,e.id,{version:e.version,confirmed:true,expiresInDays:7});
 const links=await workflow.verificationLinks(owner,e.id);
 const access=recipients.map(recipient=>({token:links.links.find(link=>link.email===recipient.email)!.path.split("/").at(-1)!}));
 await denied(workflow.signingView(access[1]),"WAITING_FOR_RECIPIENT");
 for(let person=0;person<recipients.length;person++) {
  const view=await workflow.signingView(access[person]);
  assert.deepEqual(new Set(view.fields.map(field=>field.id)),new Set(fields.filter(field=>field.recipientId===recipients[person].id).map(field=>field.id)));
  // Exercise the same consent/submit route handlers as the browser, including validation.
  for(const action of ["consent","submit"]) {
   const body=action==="consent"?{accepted:true}:{idempotencyKey:randomUUID(),values:Object.fromEntries(view.fields.map(field=>[field.id,values[field.id]]))};
   const response=await recipientAction(new Request(origin+`/api/sign/${access[person].token}/${action}`,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(body)}),{params:Promise.resolve({token:access[person].token,action})});
   assert.equal(response.status,200);
   if(action==="submit")assert.equal((await response.json()).state,person===0?"part-signed":"completed");
  }
  if(person===0)assert.equal((await workflow.getEnvelope(owner,e.id)).outputs.length,0,"no completed PDF until both people sign");
 }
 e=await workflow.getEnvelope(owner,e.id);
 assert.equal(e.state,"completed");assert.equal(e.recipients.filter(recipient=>recipient.status==="signed").length,2);assert.equal(e.outputs.length,4);
 const completedLinks=await workflow.verificationLinks(owner,e.id,"complete"),token=completedLinks.links[0].path.split("/").at(-1)!;
 for(const fixture of fixtures) {
  const output=(await getPool().query("SELECT id,sha256 FROM outputs WHERE envelope_id=$1 AND document_id=$2",[e.id,fixture.documentId])).rows[0];
  const downloaded=await workflow.completionView({token},output.id) as {bytes:Buffer;sha256:string};
  assert.equal(hash(downloaded.bytes),output.sha256);assert.equal(downloaded.sha256,output.sha256);
  await assertPdfMatchesScreen(downloaded.bytes,fixture.marks);
  assert.deepEqual((await workflow.senderDocument(owner,e.id,fixture.documentId)).bytes,fixture.bytes,"original remains immutable");
 }
});

test("uploaded signatures persist through isolated signing handlers and preserve retry and original documents",async()=>{
 const f=await sent("sequential"),originals=await Promise.all(f.e.documents.map(d=>workflow.senderDocument(f.owner,f.e.id,d.id)));
 for(let person=0;person<2;person++){
  const view=await workflow.signingView(f.access[person]),image=signatureValue(120+person*10),values=Object.fromEntries(view.fields.map(field=>[field.id,field.type==="signature"?image:new Date().toISOString().slice(0,10)]));
  for(const action of ["consent","submit"]){
   const input=action==="consent"?{accepted:true}:{idempotencyKey:randomUUID(),values};
   const call=()=>recipientAction(new Request(origin+`/api/sign/${f.access[person].token}/${action}`,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(input)}),{params:Promise.resolve({token:f.access[person].token,action})});
   if(action==="submit"){
    const bad={...input,values:{...values,[view.fields.find(field=>field.type==="signature")!.id]:"image:v1:data:image/png;base64,AAAA"}};
    const response=await recipientAction(new Request(origin+`/api/sign/${f.access[person].token}/submit`,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(bad)}),{params:Promise.resolve({token:f.access[person].token,action})});assert.equal(response.status,400);
   }
   assert.equal((await call()).status,200);
   if(action==="submit"){const again=await call();assert.equal(again.status,200);assert.equal((await again.json()).idempotent,true);}
  }
  const stored=(await getPool().query("SELECT values FROM recipients WHERE id=$1",[f.rs[person].id])).rows[0].values;assert.deepEqual(stored,values);
 }
 const completed=await workflow.getEnvelope(f.owner,f.e.id);assert.equal(completed.state,"completed");
 assert.equal(completed.outputs.filter(output=>output.kind==="signed_pdf").length,2);
 for(let i=0;i<f.e.documents.length;i++)assert.deepEqual((await workflow.senderDocument(f.owner,f.e.id,f.e.documents[i].id)).bytes,originals[i].bytes);
});

test("completion bounds historical access evidence and preserves each signer's first access and transitions",async t=>{
 const f=await sent("parallel");
 const pool=getPool(),envelopeId=f.e.id;
 const [sharedPdf,otherPdf]=f.e.documents;
 const [first,second]=f.access.map((access,i)=>({...access,ip:`192.0.2.${60+i}`}));
 const actors=f.rs.map(r=>`recipient:${r.id}`);
 const routineCounts=async()=> (await pool.query(`SELECT actor,event,lower(data->>'documentId') AS document_id,count(*)::int AS count
   FROM audit_events WHERE envelope_id=$1 AND event IN ('signing_accessed','document_accessed')
   GROUP BY actor,event,lower(data->>'documentId') ORDER BY actor,event,document_id`,[envelopeId])).rows;

 // Both signers start with no access evidence and use the same document.
 for(const access of [first,second]){
  await Promise.all([workflow.signingView(access),workflow.signingView(access),
   workflow.signingDocument(access,sharedPdf.id),workflow.signingDocument(access,sharedPdf.id.toUpperCase())]);
 }
 await workflow.signingDocument(first,otherPdf.id);
 assert.deepEqual(await routineCounts(),actors.slice().sort().flatMap(actor=>[
  ...(actor===actors[0]?[sharedPdf.id,otherPdf.id]:[sharedPdf.id]).sort()
   .map(document_id=>({actor,event:"document_accessed",document_id,count:1})),
  {actor,event:"signing_accessed",document_id:null,count:1},
 ]));

 // Represent older envelopes with immutable rows from before access was coalesced.
 const {rows:[legacy]}=await pool.query<{id:string}>(`INSERT INTO audit_events(company_id,envelope_id,actor,event,data,created_at)
   VALUES($1,$2,$3,'document_accessed',jsonb_build_object('documentId',$4::text),now()-interval '1 day') RETURNING id`,
  [f.owner.companyId,envelopeId,actors[1],otherPdf.id.toUpperCase()]);
 await pool.query(`INSERT INTO audit_events(company_id,envelope_id,actor,event,data)
   SELECT $1,$2,$3,fixture.event,fixture.data FROM generate_series(1,256) CROSS JOIN (VALUES
     ('document_accessed',jsonb_build_object('documentId',$4::text)),('signing_accessed','{}'::jsonb)
   ) AS fixture(event,data)`,[f.owner.companyId,envelopeId,actors[1],otherPdf.id]);
 const historicalCounts=await routineCounts();
 await workflow.signingView(second);
 await workflow.signingDocument(second,otherPdf.id);
 assert.deepEqual(await routineCounts(),historicalCounts);
 await pool.query(`INSERT INTO audit_events(company_id,envelope_id,actor,event,data,created_at)
   SELECT $1,$2,$3,'staff_note',jsonb_build_object('note',repeat('x',CASE WHEN n=80 THEN 3000 ELSE 1000 END)),
     statement_timestamp()-(80-n)*interval '1 microsecond' FROM generate_series(1,80) AS n`,
  [f.owner.companyId,envelopeId,f.owner.userId]);

 for(const access of [first,second]) await workflow.consent(access);
 assert.equal((await workflow.submit(first,payload(f,f.rs[0].id))).state,"part-signed");
 const auditQuery=t.mock.method(Client.prototype,"query");
 type Event={id:string;actor:string;event:string;data:Record<string,any>};
 let selected:Event[];
 try {
  assert.equal((await workflow.submit(second,payload(f,f.rs[1].id))).state,"completed");
  const reads=auditQuery.mock.calls.filter(({arguments:[statement]})=>
   typeof statement==="string"&&/^\s*(SELECT|WITH)\b/i.test(statement)&&/\baudit_events\b/i.test(statement));
  assert.equal(reads.length,1);
  const result:unknown=reads[0].result;
  assert.ok(result instanceof Promise);
  selected=(await (result as Promise<QueryResult<Event>>)).rows;
 } finally {
  auditQuery.mock.restore();
 }
 // Two signers, two PDFs, one completion, and up to 64 additional events.
 assert.ok(selected.length<=2*(4+2)+1+64);
 const e=await assertComplete(f);
 const output=e.outputs.find(row=>row.kind==="receipt");
 assert.ok(output);
 const stored=await workflow.senderDocument(f.owner,envelopeId,output.id,true);
 assert.ok(stored.bytes.length<160*1024);
 const receipt=JSON.parse(stored.bytes.toString());
 const events:Event[]=receipt.events;
 assert.deepEqual(events.map(event=>event.id),selected.map(event=>event.id));
 assert.equal(events.filter(event=>event.event==="completed").length,1);
 assert.ok(events.some(event=>["sent","sent_verification_only"].includes(event.event)));
 const notes=events.filter(event=>event.event==="staff_note");
 assert.equal(notes.length,62);
 assert.ok(notes.every(event=>event.data.note.length===1000));
 for(const recipient of f.rs){
  const signerEvents=events.filter(event=>event.actor===`recipient:${recipient.id}`);
  for(const event of ["viewed","signing_accessed","consent","signed"]){
   assert.equal(signerEvents.filter(row=>row.event===event).length,1,`${event} for ${recipient.name}`);
  }
  assert.deepEqual(signerEvents.filter(event=>event.event==="document_accessed")
   .map(event=>event.data.documentId.toLowerCase()).sort(),[sharedPdf.id,otherPdf.id].sort());
  const consent=signerEvents.find(event=>event.event==="consent")!.data;
  assert.equal(consent.typedSignature,true);
  assert.equal(consent.textSha256,hash(consent.text));
  assert.deepEqual(signerEvents.find(event=>event.event==="signed")!.data.fields,
   f.fields.filter(field=>field.recipientId===recipient.id).map(field=>field.id));
 }
 assert.ok(events.some(event=>event.id===legacy.id),"receipt uses the original access record");
 assert.deepEqual(await routineCounts(),historicalCounts);
});

test("a signing date is the server's day, and the checkbox sentence is kept with the consent",async()=>{
 const f=await sent("parallel"),[access]=f.access,view=await workflow.signingView(access);
 const {now}=(await getPool().query<{now:Date}>("SELECT clock_timestamp() AS now")).rows[0];assert.ok(Math.abs(new Date(view.now).getTime()-now.getTime())<60_000);
 await workflow.consent(access,CONSENT_STATEMENT);await workflow.consent(f.access[1],"Something else the browser made up");
 const saved=(await getPool().query("SELECT actor,data FROM audit_events WHERE envelope_id=$1 AND event='consent'",[f.e.id])).rows,of=(index:number)=>saved.find(row=>row.actor===`recipient:${f.rs[index].id}`)!.data;
 assert.equal(of(0).statement,CONSENT_STATEMENT);assert.equal(of(0).text,CONSENT_TEXT);assert.equal(of(0).textSha256,hash(CONSENT_TEXT));assert.equal("statement" in of(1),false,"words that were not ours became evidence");
 const right=payload(f,f.rs[0].id),date=f.fields.find(field=>field.type==="date"&&field.recipientId===f.rs[0].id)!.id,moved=(days:number)=>new Date(now.getTime()+days*864e5).toISOString().slice(0,10);
 for(const day of ["2019-01-01",moved(-3),moved(3)])await denied(workflow.submit(access,{...right,values:{...right.values,[date]:day}}),"DATE_CHANGED");
 const untouched=(await getPool().query("SELECT status,values FROM recipients WHERE id=$1",[f.rs[0].id])).rows[0];assert.notEqual(untouched.status,"signed");assert.deepEqual(untouched.values??{},{});
 assert.equal((await workflow.submit(access,right)).state,"part-signed");
});

test("signer output listings preserve PDFs and expose only verified, projected legacy receipts",async()=>{
 const completedAt=new Date().toISOString(),ip="192.0.2.41",ua="Synthetic legacy signer";
 let receiptFromAnotherEnvelope:string|undefined;
 let anotherEnvelopeId:string|undefined;
 for(const sample of ["valid","wrong-digest","unknown-format","wrong-field-type","wrong-envelope"]){
  const f=await sent("parallel");
  anotherEnvelopeId??=f.e.id;
  const actor=`recipient:${f.rs[0].id}`,field=f.fields.find(field=>field.recipientId===f.rs[0].id)!.id;
  const privateStaffNote="Synthetic legacy staff note",idempotencyKey=randomUUID();
  const consentText="Synthetic legacy consent";
  const consent={textVersion:"electronic-consent-v1",text:consentText,textSha256:hash(consentText),typedSignature:true};
  const documentAccess={documentId:f.e.documents[0].id};
  const metadataEvents=["viewed","signing_accessed","completed"].map(event=>({
   id:randomUUID(),actor,event,created_at:completedAt,data:{internalNote:privateStaffNote},
  }));
  const [viewEvent,signingAccessEvent,completedEvent]=metadataEvents;
  const bytes=Buffer.from(JSON.stringify({
   format:sample==="unknown-format"?"Different evidence format":"Accord evidence v1",
   envelopeId:sample==="wrong-envelope"?anotherEnvelopeId:f.e.id,title:f.e.title,completedAt,routing:"parallel",
   documents:f.e.documents.map(d=>({documentId:d.id,name:d.name,originalSha256:d.sha256,
    completedSha256:d.sha256,completedBytes:d.size})),
   recipients:f.rs.map(r=>({id:r.id,name:r.name,email:r.email,consent_at:completedAt,signed_at:completedAt})),
   events:[
    {...viewEvent,ip,ua},
    {id:randomUUID(),actor,event:"consent",created_at:completedAt,data:{...consent,internalNote:privateStaffNote}},
    {id:randomUUID(),actor,event:"document_accessed",created_at:completedAt,data:{...documentAccess,internalNote:privateStaffNote}},
    {id:randomUUID(),actor:admin().userId,event:"staff_note",created_at:completedAt,data:{note:privateStaffNote}},
    {id:randomUUID(),actor:admin().userId,event:"viewed",created_at:completedAt},
    {id:randomUUID(),actor,event:"signed",created_at:completedAt,data:{
     fields:[sample==="wrong-field-type"?{value:field}:field],idempotencyKey,
    }},
    signingAccessEvent,
    completedEvent,
   ],
  }));
  const sha=sample==="wrong-digest"?hash("Unavailable legacy receipt fixture"):hash(bytes);
  const receipt=await transaction(async c=>{
   await c.query("UPDATE recipients SET status='signed',consent_at=$2,signed_at=$2,submission_key=id::text,submission_hash=$3 WHERE envelope_id=$1",[f.e.id,completedAt,hash("Synthetic submission")]);
   await c.query(`INSERT INTO outputs(envelope_id,document_id,kind,name,bytes,sha256,size)
     SELECT envelope_id,id,'signed_pdf',name,signing,sha256,size FROM documents WHERE envelope_id=$1`,[f.e.id]);
   const {rows}=await c.query(`INSERT INTO outputs(envelope_id,kind,name,bytes,sha256,size)
     VALUES($1,'receipt','completion-receipt.json',$2,$3,$4) RETURNING id`,[f.e.id,bytes,sha,bytes.length]);
   await c.query("UPDATE envelopes SET state='completed',completed_at=$2 WHERE id=$1",[f.e.id,completedAt]);
   return rows[0].id as string;
  });
  const links=await workflow.verificationLinks(f.owner,f.e.id,"complete"),token=links.links[0].path.split("/").at(-1)!;
  const access={token,ip:"127.0.0.1"};
  if(receiptFromAnotherEnvelope)await denied(workflow.completionView(access,receiptFromAnotherEnvelope),"NOT_FOUND");
  receiptFromAnotherEnvelope??=receipt;
  const listing=await workflow.completionView(access) as {outputs:{id:string;kind:string;size:number;sha256:string}[]};
  assert.equal(listing.outputs.filter(o=>o.kind==="signed_pdf").length,2);
  const listedReceipt=listing.outputs.find(o=>o.id===receipt);
  if(sample==="valid"){
   assert.ok(listedReceipt);
   const download=await workflow.completionView(access,receipt) as {bytes:Buffer;sha256:string};
   assert.equal(download.sha256,listedReceipt.sha256);
   assert.equal(hash(download.bytes),listedReceipt.sha256);
   assert.equal(download.bytes.length,listedReceipt.size);
   const events=JSON.parse(download.bytes.toString()).events;
   assert.deepEqual(events.map((event:{event:string})=>event.event),["viewed","consent","document_accessed","signed","signing_accessed","completed"]);
   const metadataIds=new Set<string>(metadataEvents.map(({id})=>id));
   assert.deepEqual(events.filter(({id}:{id:string})=>metadataIds.has(id)),
    metadataEvents.map(({id,actor,event,created_at})=>({id,actor,event,created_at})));
   assert.ok(events.every((event:{actor:string})=>event.actor===actor));
   assert.deepEqual(events[1].data,consent);
   assert.deepEqual(events[2].data,documentAccess);
   assert.deepEqual(events[3].data,{fields:[field]});
   assert.ok(!download.bytes.includes(ip));
   assert.ok(!download.bytes.includes(ua));
   assert.ok(!download.bytes.includes(privateStaffNote));
   assert.ok(!download.bytes.includes(idempotencyKey));
  } else {
   assert.equal(listedReceipt,undefined);
   await denied(workflow.completionView(access,receipt),"INTEGRITY_FAILED");
  }
  const stored=(await getPool().query("SELECT bytes,sha256 FROM outputs WHERE id=$1",[receipt])).rows[0];
  assert.deepEqual(stored,{bytes,sha256:sha});
 }
});
test("parallel recipients and repeat/concurrent last submit create exactly one completion and one output per PDF",async()=>{
 const f=await sent("parallel");await Promise.all(f.access.map(a=>workflow.consent(a)));const p=f.rs.map(r=>payload(f,r.id));
 const results=await Promise.all([workflow.submit(f.access[0],p[0]),workflow.submit(f.access[1],p[1]),workflow.submit(f.access[1],p[1]),workflow.submit(f.access[0],p[0])]);assert.ok(results.some(r=>r.state==="completed"));assert.equal(results.filter(r=>r.idempotent).length,2);await assertComplete(f);
});
test("staff activity returns bounded pages in stable order and rechecks envelope access",async t=>{
 const owner=sender(),reader=users["a:read-only"];
 const draft=await workflow.createEnvelope(owner,"Synthetic paged activity");
 const other=await workflow.createEnvelope(owner,"Synthetic separate activity");
 const pool=getPool();
 await pool.query(`
  INSERT INTO audit_events(company_id,envelope_id,actor,event,created_at)
  SELECT $1,$2,'Synthetic staff','fixture_activity',
   '2025-01-01T00:00:00.123456Z'::timestamptz + (n / 71) * interval '1 microsecond'
  FROM generate_series(1,120) AS n
 `,[owner.companyId,draft.id]);
 await workflow.shareEnvelope(owner,draft.id,reader.userId);
 const {rows:all}=await pool.query<{id:string}>(
  "SELECT id FROM audit_events WHERE envelope_id=$1 ORDER BY created_at,id",[draft.id],
 );
 const params=Promise.resolve({id:draft.id});
 const path=origin+`/api/envelopes/${draft.id}`;
 const ownerCookie=await signIn(owner),readerCookie=await signIn(reader);
 const detail=(cookie:string)=>envelopeRoute(new Request(path,{headers:{cookie}}),{params});
 const activity=(cookie:string,before?:string)=>envelopeResource(
  new Request(path+"/activity"+(before===undefined?"":`?${new URLSearchParams({before})}`),{headers:{cookie}}),
  {params:Promise.resolve({id:draft.id,action:"activity"})},
 );
 const ids=(page:ActivityPage)=>page.events.map(event=>event.id);
 const query=t.mock.method(Client.prototype,"query");
 const initialResponse=await detail(readerCookie);
 assert.equal(initialResponse.status,200);
 const initial=await initialResponse.json() as EnvelopeView & ActivityPage;
 assert.equal(initial.id,draft.id);
 assert.equal(initial.events.length,50);
 assert.deepEqual(ids(initial),all.slice(-50).map(event=>event.id));
 assert.ok(initial.nextActivityCursor);
 const newestResponse=await activity(ownerCookie);
 assert.equal(newestResponse.status,200);
 assert.deepEqual(await newestResponse.json(),{events:initial.events,nextActivityCursor:initial.nextActivityCursor});

 const middleResponse=await activity(readerCookie,initial.nextActivityCursor);
 assert.equal(middleResponse.status,200);
 const middle=await middleResponse.json() as ActivityPage;
 assert.equal(middle.events.length,50);
 assert.ok(middle.nextActivityCursor);
 const oldestResponse=await activity(readerCookie,middle.nextActivityCursor);
 assert.equal(oldestResponse.status,200);
 const oldest=await oldestResponse.json() as ActivityPage;
 assert.equal(oldest.nextActivityCursor,null);
 assert.deepEqual([...ids(oldest),...ids(middle),...ids(initial)],all.map(event=>event.id));
 assert.equal((await activity(ownerCookie,"invalid")).status,400);
 const foreignCursor=other.events[0].id;
 const foreignResponse=await activity(ownerCookie,foreignCursor);
 assert.equal(foreignResponse.status,200);
 assert.deepEqual(await foreignResponse.json(),{events:[],nextActivityCursor:null});

 await f.revokeShare(owner,draft.id,reader.userId);
 const deniedResponses=await Promise.all([detail(readerCookie),activity(readerCookie,initial.nextActivityCursor)]);
 for(const response of deniedResponses){
  assert.equal(response.status,404);
  const body=await response.json();
  assert.equal(body.code,"NOT_FOUND");
  assert.equal(body.events,undefined);
 }
 const auditReads=query.mock.calls.filter(({arguments:[sql]})=>
  typeof sql==="string"&&/^\s*SELECT\b/i.test(sql)&&/\bFROM audit_events\b/i.test(sql)&&!sql.includes("'recipient_corrected'"),
 );
 const auditRows=await Promise.all(auditReads.map(async ({result})=>
  (await (result as unknown as Promise<QueryResult>)).rows.length,
 ));
 assert.deepEqual(auditRows,[51,51,51,22,0],"Only the requested page and one lookahead reach the app");
});

test("waiting invitations are listed for administrators, and each can be copied, sent again or cancelled",async()=>{
 const email=`waiting.${randomUUID()}@qa.test`,mine=async()=>(await f.invitationList(admin())).filter(i=>i.email===email);
 const check=async(url:string)=>{const response=await redeemInvitationRoute(new Request(origin+"/api/account/invite-check",{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify({token:url.split("/invite/")[1]})}),{params:Promise.resolve({action:"invite-check"})});return {status:response.status,code:(await response.json()).code};};
 const first=await f.inviteStaff(admin(),{email,role:"sender"}),[waiting]=await mine();
 assert.equal(waiting.id,first.id);assert.equal(waiting.role,"sender");assert.equal(waiting.expired,false);assert.equal(waiting.invited_by,"Synthetic admin");
 const {url}=await f.invitationLink(admin(),first.id);assert.equal(url,origin+first.path);assert.equal((await check(url)).status,200);
 for(const key of ["a:sender","a:read-only"]){await denied(f.invitationList(users[key]),"ADMIN_REQUIRED");await denied(f.invitationLink(users[key],first.id),"ADMIN_REQUIRED");await denied(f.cancelInvitation(users[key],first.id),"ADMIN_REQUIRED");}
 await denied(f.invitationLink(users["b:admin"],first.id),"INVITE_CLOSED");await denied(f.cancelInvitation(users["b:admin"],first.id),"INVITE_CLOSED");
 const second=await f.inviteStaff(admin(),{email,role:"admin"});assert.deepEqual((await mine()).map(i=>[i.id,i.role]),[[second.id,"admin"]]);
 assert.deepEqual(await check(url),{status:410,code:"INVITE_REPLACED"});await denied(f.invitationLink(admin(),first.id),"INVITE_CLOSED");
 const latest=(await f.invitationLink(admin(),second.id)).url;
 await getPool().query("UPDATE action_tokens SET expires_at=clock_timestamp()-interval '1 minute' WHERE id=$1",[second.id]);
 assert.equal((await mine())[0].expired,true);assert.deepEqual(await check(latest),{status:410,code:"INVITE_EXPIRED"});await denied(f.invitationLink(admin(),second.id),"INVITE_EXPIRED");
 await f.cancelInvitation(admin(),second.id);assert.deepEqual(await mine(),[]);assert.deepEqual(await check(latest),{status:410,code:"INVITE_CANCELLED"});
 assert.deepEqual(await check(origin+"/invite/"+newToken()),{status:404,code:"TOKEN_INVALID"});
 await denied(f.inviteStaff(admin(),{email:sender().email.toUpperCase(),role:"admin"}),"MEMBERSHIP_EXISTS");
 const audit=JSON.stringify((await getPool().query("SELECT event,data FROM audit_events WHERE company_id=$1 AND data->>'email'=$2",[admin().companyId,email])).rows);
 assert.match(audit,/staff_invite_link_copied/);assert.match(audit,/staff_invite_cancelled/);for(const link of [url,latest])assert.equal(audit.includes(link.split("/invite/")[1]),false,"the link stays out of the record");
});
test("while email is off, the people who manage an envelope can copy each recipient's current signing link",async()=>{
 const draft=await makeDraft("parallel"),[avery,jordan]=draft.rs,{id}=draft.e,copy=(p:Principal,recipientId:string)=>f.signingLink(p,{envelopeId:id,recipientId});
 await denied(copy(sender(),avery.id),"SIGNING_CLOSED");await workflow.sendEnvelope(sender(),id,{version:draft.e.version,confirmed:true,expiresInDays:7});
 const {url}=await copy(sender(),avery.id),access={token:url.split("/sign/")[1]};
 assert.equal((await workflow.signingView(access)).recipient.id,avery.id);assert.equal((await copy(admin(),avery.id)).url,url,"copying does not replace the link");
 await workflow.shareEnvelope(sender(),id,users["a:read-only"].userId);
 for(const key of ["a:read-only","a:other-sender","b:admin"])await assert.rejects(copy(users[key],avery.id),(error:unknown)=>[403,404].includes((error as {status:number}).status),key);
 await f.rotateRecipient(sender(),{envelopeId:id,recipientId:avery.id,reason:"Fictional reason"});
 const next=(await copy(sender(),avery.id)).url;assert.notEqual(next,url);assert.equal((await workflow.signingView({token:next.split("/sign/")[1]})).recipient.id,avery.id);
 const events=JSON.stringify((await getPool().query("SELECT event,actor,data FROM audit_events WHERE envelope_id=$1",[id])).rows);
 assert.equal((events.match(/signing_link_copied/g)??[]).length,3);for(const link of [url,next])assert.equal(events.includes(link.split("/sign/")[1]),false,"the link stays out of the activity record");
 const settings={AWS_REGION:"ap-south-1",AWS_SES_CONFIGURATION_SET:"fixture",NEANDER_EMAIL_FROM:"signed@example.com"},before=Object.fromEntries(Object.keys(settings).map(key=>[key,process.env[key]]));
 try{Object.assign(process.env,settings);await denied(copy(sender(),avery.id),"EMAIL_ON");}
 finally{for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;}
 await workflow.voidEnvelope(sender(),id,{version:(await workflow.getEnvelope(sender(),id)).version,reason:"Fictional reason"});await denied(copy(sender(),jordan.id),"SIGNING_CLOSED");
});
test("an email that could not be delivered shows on the envelope and in the list until a later one gets through",async()=>{
 const draft=await makeDraft("parallel"),[avery,jordan]=draft.rs,{id}=draft.e,reader=users["a:read-only"];
 await workflow.sendEnvelope(sender(),id,{version:draft.e.version,confirmed:true,expiresInDays:7});await workflow.shareEnvelope(sender(),id,reader.userId);
 const jobs=async(recipientId:string)=>(await getPool().query("SELECT id,kind,status,payload FROM delivery_jobs WHERE recipient_id=$1 ORDER BY created_at",[recipientId])).rows;
 const becomes=async(recipientId:string,status:string)=>getPool().query("UPDATE delivery_jobs SET status=$2 WHERE id=(SELECT id FROM delivery_jobs WHERE recipient_id=$1 ORDER BY created_at DESC LIMIT 1)",[recipientId,status]);
 const seen=async(p:Principal)=>({people:(await workflow.getEnvelope(p,id)).recipients.map((r:{mail_problem?:string})=>r.mail_problem??null),list:(await workflow.workspace(p)).envelopes.find(e=>e.id===id)?.mail_problem??null});
 const nothing={people:[null,null],list:null},again=(p:Principal,recipientId:string)=>f.sendAgain(p,{envelopeId:id,recipientId}),copy=(p:Principal,recipientId:string)=>f.signingLink(p,{envelopeId:id,recipientId});
 await becomes(avery.id,"failed");assert.deepEqual(await seen(sender()),nothing,"email is simply off");await denied(again(sender(),avery.id),"EMAIL_ON_ITS_WAY");
 const settings={AWS_REGION:"ap-south-1",AWS_SES_CONFIGURATION_SET:"fixture",NEANDER_EMAIL_FROM:"signed@example.com"},before=Object.fromEntries(Object.keys(settings).map(key=>[key,process.env[key]]));
 try{
  Object.assign(process.env,settings);
  for(const status of ["pending","processing","retry","waiting","not_configured","provider_accepted"]){await becomes(avery.id,status);assert.deepEqual(await seen(sender()),nothing,status);await denied(again(sender(),avery.id),"EMAIL_ON_ITS_WAY");await denied(copy(sender(),avery.id),"EMAIL_ON");}
  await becomes(jordan.id,"uncertain");assert.deepEqual(await seen(sender()),{people:[null,"uncertain"],list:"uncertain"});
  await becomes(avery.id,"failed");for(const p of [sender(),admin(),reader])assert.deepEqual(await seen(p),{people:["failed","uncertain"],list:"failed"});
  // Nobody asked, so nothing is sent again.
  await automation.runJobs(async()=>{throw new Error("unexpected email");});assert.equal((await jobs(avery.id)).length,1);assert.equal((await jobs(jordan.id)).length,1);
  for(const key of ["a:read-only","a:other-sender","b:admin"])for(const act of [again,copy])await assert.rejects(act(users[key],avery.id),(error:unknown)=>[403,404].includes((error as {status:number}).status),key);
  const {url}=await copy(sender(),avery.id);assert.equal((await workflow.signingView({token:url.split("/sign/")[1]})).recipient.id,avery.id);
  const results=await Promise.allSettled([again(sender(),avery.id),again(sender(),avery.id)]);assert.deepEqual(results.map(r=>r.status).sort(),["fulfilled","rejected"],"a double click sends one email");
  const [,next]=await jobs(avery.id);assert.equal(next.status,"pending");assert.equal(automation.unseal(next.payload).actionUrl,url,"the earlier link keeps working");assert.equal(automation.unseal(next.payload).email,avery.email);
  assert.deepEqual(await seen(sender()),{people:[null,"uncertain"],list:"uncertain"});
  await becomes(avery.id,"failed");assert.deepEqual((await seen(sender())).people,["failed","uncertain"]);await again(sender(),avery.id);await becomes(avery.id,"provider_accepted");
  await again(sender(),jordan.id);await becomes(jordan.id,"provider_accepted");assert.deepEqual(await seen(sender()),nothing);
  await becomes(avery.id,"failed");await getPool().query("UPDATE recipients SET status='declined' WHERE id=$1",[avery.id]);assert.deepEqual(await seen(sender()),nothing);await denied(again(sender(),avery.id),"RECIPIENT_UNAVAILABLE");
  const events=JSON.stringify((await getPool().query("SELECT event,data FROM audit_events WHERE envelope_id=$1",[id])).rows);assert.equal((events.match(/signing_email_queued_again/g)??[]).length,3);assert.equal(events.includes(url.split("/sign/")[1]),false,"the link stays out of the activity record");
 }finally{for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;}
 await workflow.voidEnvelope(sender(),id,{version:(await workflow.getEnvelope(sender(),id)).version,reason:"Fictional reason"});await denied(again(sender(),jordan.id),"SIGNING_CLOSED");
});
test("real role, owner/share, cross-company and removed-member denials cover records, private bytes, links, mutations and export scope",async()=>{
 const f=await makeDraft("parallel"),read=users["a:read-only"],other=users["a:other-sender"],cross=users["b:admin"];
 await denied(workflow.createEnvelope(read,"Denied draft"),"READ_ONLY");await denied(workflow.getEnvelope(read,f.e.id),"NOT_FOUND");await denied(workflow.getEnvelope(other,f.e.id),"NOT_FOUND");await denied(workflow.getEnvelope(cross,f.e.id),"NOT_FOUND");await denied(workflow.senderDocument(cross,f.e.id,f.e.documents[0].id),"NOT_FOUND");
 await workflow.shareEnvelope(f.owner,f.e.id,read.userId);assert.equal((await workflow.getEnvelope(read,f.e.id)).id,f.e.id);assert.equal(hash((await workflow.senderDocument(read,f.e.id,f.e.documents[0].id)).bytes),hash(portrait));
 await denied(workflow.sendEnvelope(read,f.e.id,{version:f.e.version,confirmed:true,expiresInDays:7}),"READ_ONLY");await denied(workflow.verificationLinks(read,f.e.id),"READ_ONLY");await denied(workflow.shareEnvelope(f.owner,f.e.id,cross.userId),"MEMBERSHIP_REQUIRED");await denied(workflow.team(f.owner),"ADMIN_REQUIRED");
 assert.ok(!(await workflow.workspace(cross)).envelopes.some(e=>e.id===f.e.id));assert.ok((await workflow.workspace(read)).envelopes.some(e=>e.id===f.e.id));assert.ok(!(await workflow.workspace(other)).envelopes.some(e=>e.id===f.e.id));
 const readerCookie=await signIn(read);
 assert.equal((await envelopeRoute(new Request(origin+`/api/envelopes/${f.e.id}`,{headers:{cookie:readerCookie}}),{params:Promise.resolve({id:f.e.id})})).status,200);
 const readerWrite=await saveRoute(new Request(origin+`/api/envelopes/${f.e.id}`,{method:"PATCH",headers:{origin,cookie:readerCookie,"content-type":"application/json"},body:JSON.stringify({version:f.e.version,title:f.e.title,routing:"parallel",recipients:f.rs,fields:f.fields})}),{params:Promise.resolve({id:f.e.id})});assert.equal(readerWrite.status,403);
 await workflow.changeMember(admin(),{memberId:read.memberId,active:false,role:"read-only"});
 assert.equal((await workspaceRoute(new Request(origin+"/api/workspace",{headers:{cookie:readerCookie}}))).status,403);await denied(workflow.getEnvelope(read,f.e.id),"MEMBERSHIP_REQUIRED");await denied(workflow.senderDocument(read,f.e.id,f.e.documents[0].id),"MEMBERSHIP_REQUIRED");await denied(workflow.workspace(read),"MEMBERSHIP_REQUIRED");
 const removed=users["a:removed"],owned=await makeDraft("parallel",false,removed);await workflow.changeMember(admin(),{memberId:removed.memberId,active:false,role:"sender",reassignTo:sender().userId});await denied(workflow.getEnvelope(removed,owned.e.id),"MEMBERSHIP_REQUIRED");assert.equal((await workflow.getEnvelope(sender(),owned.e.id)).owner_id,sender().userId);assert.ok((await workflow.getEnvelope(admin(),owned.e.id)).events.some(v=>v.event==="owner_reassigned"));
});
test("staff invitations create first-time memberships and preserve changed access",async()=>{
 const pool=getPool(),secondAdmin=users["a:second-admin"],otherWorkspaceAdmin=users["b:admin"];
 for(const access of [{role:"read-only",active:true},{role:"sender",active:false}]){
  const email=`invite.${randomUUID()}@qa.test`,name="Synthetic invitee";
  await tenantAuth().createUser({email,password,emailVerified:true});
  const idToken=await nativeToken(process.env,email,password);
  const invite=async(issuer:Principal,role:string)=>{
   const {path}=await f.inviteStaff(issuer,{email,role});
   assert.ok(path);
   return {token:path.slice("/invite/".length),name,idToken};
  };
  const {user}=await f.redeemInvitation(await invite(admin(),"sender"));
  const membership=async(companyId:string)=>(await pool.query("SELECT id,role,active FROM memberships WHERE company_id=$1 AND user_id=$2",[companyId,user.id])).rows[0];
  const initial=await membership(admin().companyId);
  assert.ok(initial);
  assert.deepEqual(initial,{id:initial.id,role:"sender",active:true});

  // Members can no longer be invited, but one invitation may still be open from before they joined.
  const token=newToken(),pending={token,name,idToken};
  await pool.query("INSERT INTO action_tokens(company_id,kind,email,user_id,role,token_hash,expires_at) VALUES($1,'invite',$2,$3,'admin',$4,clock_timestamp()+interval '7 days')",[secondAdmin.companyId,email,secondAdmin.userId,hash(token)]);
  const otherWorkspace=await invite(otherWorkspaceAdmin,"read-only");
  await workflow.changeMember(admin(),{memberId:initial.id,...access});
  const rejected=await redeemInvitationRoute(new Request(origin+"/api/account/invite",{
   method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(pending),
  }),{params:Promise.resolve({action:"invite"})});
  assert.equal(rejected.status,410);
  assert.equal((await rejected.json()).code,"INVITE_CANCELLED");
  assert.equal(rejected.headers.has("set-cookie"),false);
  await denied(f.inviteStaff(admin(),{email,role:"admin"}),"MEMBERSHIP_EXISTS");
  assert.deepEqual(await membership(admin().companyId),{id:initial.id,...access});

  assert.equal((await f.redeemInvitation(otherWorkspace)).user.id,user.id);
  const joined=await membership(otherWorkspaceAdmin.companyId);
  assert.ok(joined);
  assert.deepEqual(joined,{id:joined.id,role:"read-only",active:true});
 }
});
test("geometry / foreign PDF / field ownership / duplicate identifiers / version conflicts rejected before send",async()=>{
 const f=await makeDraft("sequential"),input={version:f.e.version,title:f.e.title,routing:"sequential",recipients:f.rs,fields:f.fields};
 await denied(workflow.saveDraft(f.owner,f.e.id,{...input,version:input.version-1}),"VERSION_CONFLICT");
 await denied(workflow.saveDraft(f.owner,f.e.id,{...input,fields:[{...f.fields[0],x:-100}]}),"FIELD_INVALID");await denied(workflow.saveDraft(f.owner,f.e.id,{...input,fields:[{...f.fields[0],page:1}]}),"FIELD_INVALID");await denied(workflow.saveDraft(f.owner,f.e.id,{...input,fields:[{...f.fields[0],documentId:randomUUID()}]}),"FIELD_INVALID");await denied(workflow.saveDraft(f.owner,f.e.id,{...input,fields:[{...f.fields[0],recipientId:randomUUID()}]}),"FIELD_INVALID");
 await denied(workflow.saveDraft(f.owner,f.e.id,{...input,fields:[f.fields[0],f.fields[0]]}),"DUPLICATE_ID");await denied(workflow.saveDraft(f.owner,f.e.id,{...input,recipients:[f.rs[0],f.rs[0]]}),"DUPLICATE_ID");await denied(workflow.saveDraft(f.owner,f.e.id,{...input,recipients:f.rs.map(r=>({...r,order:1}))}),"ROUTING_INVALID");
 const noFields=await workflow.saveDraft(f.owner,f.e.id,{...input,fields:[]});await denied(workflow.sendEnvelope(f.owner,f.e.id,{version:noFields.version,confirmed:true,expiresInDays:7}),"FIELDS_REQUIRED");
});
const linkOf=(draft:Awaited<ReturnType<typeof makeDraft>>,recipientId:string)=>f.signingLink(draft.owner,{envelopeId:draft.e.id,recipientId});
const templateOf=(draft:Awaited<ReturnType<typeof makeDraft>>,envelopeId:string)=>f.saveTemplate(draft.owner,{envelopeId,name:"Reusable agreement",roles:draft.rs.map((r,index)=>({recipientId:r.id,name:`Person ${index+1}`}))});
const useOf=(draft:Awaited<ReturnType<typeof makeDraft>>,templateId:string)=>f.useTemplate(draft.owner,{templateId,title:"Copied agreement",assignments:draft.rs.map(r=>({roleId:r.id,name:r.name,email:r.email}))});
test("a draft keeps what is typed so far, and nobody is asked to sign until each person can be reached",async()=>{
 const f=await makeDraft("sequential",true),[first,second]=f.rs,input={title:f.e.title,routing:"sequential",fields:f.fields};
 const codes=async()=>(await getPool().query("SELECT access_verifier FROM recipients WHERE envelope_id=$1 ORDER BY routing_order",[f.e.id])).rows.map(r=>r.access_verifier);
 const [kept]=await codes(),copyId=randomUUID(),copy=(email:string)=>({id:copyId,name:"",email,gets:"signed"}),plain=(r:typeof first)=>({id:r.id,name:r.name,email:r.email,order:r.order});
 let e=await workflow.saveDraft(f.owner,f.e.id,{...input,version:f.e.version,recipients:[{...plain(first),name:""},{...plain(second),email:"jordan@"}],note:"  Please sign by Friday.\nThank you  ",reminderDays:7,copies:[copy("Records@Client.test")]});
 assert.deepEqual(e.recipients.map((r:any)=>[r.name,r.email]),[["",first.email],[second.name,"jordan@"]]);
 assert.equal(e.note,"Please sign by Friday.\nThank you");assert.equal(e.lifecycle.reminder_days,7);assert.deepEqual(e.copies,[copy("records@client.test")]);assert.equal((await codes())[0],kept,"a code stays until it is replaced");
 const send=(version:number)=>workflow.sendEnvelope(f.owner,f.e.id,{version,confirmed:true,expiresInDays:7});
 await denied(send(e.version),"RECIPIENT_INVALID");
 e=await workflow.saveDraft(f.owner,f.e.id,{...input,version:e.version,recipients:[{...plain(first),accessCode:null},plain(second)],copies:[copy("records@")]});
 assert.equal(e.note,"Please sign by Friday.\nThank you","left out means unchanged");assert.equal(e.lifecycle.reminder_days,7);assert.equal((await codes())[0],null,"null takes the code away");
 await denied(send(e.version),"COPY_EMAIL_INVALID");
 e=await workflow.saveDraft(f.owner,f.e.id,{...input,version:e.version,recipients:f.rs.map(plain),copies:[copy("records@client.test"),{...copy("RECORDS@client.test"),id:randomUUID()}]});await denied(send(e.version),"COPY_EMAIL_TWICE");
 e=await workflow.saveDraft(f.owner,f.e.id,{...input,version:e.version,recipients:f.rs.map(plain),copies:[]});assert.deepEqual(e.copies,[]);
 await denied(workflow.saveDraft(f.owner,f.e.id,{...input,version:e.version,recipients:f.rs.map(plain),note:"x".repeat(501)}).catch(error=>{throw Object.assign(error,{code:error.name});}),"ZodError");
 await send(e.version);
 const {url}=await linkOf(f,first.id),view=await workflow.signingView({token:url.split("/sign/")[1]});
 assert.equal(view.sender,"Synthetic sender");assert.equal(view.note,"Please sign by Friday.\nThank you");
 const {payload}=(await getPool().query("SELECT payload FROM delivery_jobs WHERE recipient_id=$1",[first.id])).rows[0],mail=automation.unseal(payload);
 assert.equal(mail.subject,`Signature requested: ${f.e.title}`);assert.match(mail.text,/^Synthetic sender asks you to sign /);assert.match(mail.text,/Note from Synthetic sender:\nPlease sign by Friday\.\nThank you\n\nhttp/);const shown=renderEmail({kind:"signing_request",...mail}).text;assert.equal(shown.split(url).length,2,"the link is shown once");assert.match(shown,/Thank you\n\nReview and sign: http/);
 assert.equal((await workflow.getEnvelope(f.owner,f.e.id)).lifecycle.reminder_days,7,"sending keeps the reminder that was chosen");
 await assert.rejects(getPool().query("UPDATE envelopes SET note='Something else' WHERE id=$1",[f.e.id]),/frozen/);
});
test("files of a draft can be put in order and removed, and a sent envelope keeps every file",async()=>{
 const f=await makeDraft("parallel"),[a,b]=f.e.documents.map((d:any)=>d.id),extra=await workflow.uploadDocument(f.owner,f.e.id,f.e.version,"Price list.docx",await realDocx("Fictional prices")),added=extra.documents.at(-1).id;
 const recipients=f.rs.map(r=>({id:r.id,name:r.name,email:r.email,order:r.order})),input={title:f.e.title,routing:"parallel",recipients,fields:f.fields};
 assert.deepEqual(extra.documents.map((d:any)=>d.id),[a,b,added]);
 for(const documents of [[a,b],[a,b,b],[a,b,randomUUID()]])await denied(workflow.saveDraft(f.owner,f.e.id,{...input,version:extra.version,documentOrder:documents}),"DOCUMENTS_INVALID");
 let e=await workflow.saveDraft(f.owner,f.e.id,{...input,version:extra.version,documentOrder:[added,b,a]});assert.deepEqual(e.documents.map((d:any)=>d.id),[added,b,a]);
 const remove=(p:Principal,documentId:string,version:number)=>workflow.removeDocument(p,f.e.id,{version,documentId});
 await denied(remove(f.owner,added,e.version-1),"VERSION_CONFLICT");await denied(remove(f.owner,randomUUID(),e.version),"NOT_FOUND");
 for(const key of ["a:read-only","a:other-sender","b:admin"])await assert.rejects(remove(users[key],added,e.version),(error:unknown)=>[403,404].includes((error as {status:number}).status),key);
 e=await remove(f.owner,added,e.version);assert.deepEqual(e.documents.map((d:any)=>d.id),[b,a]);assert.equal((await getPool().query("SELECT 1 FROM source_files WHERE document_id=$1",[added])).rowCount,0);
 const template=await templateOf(f,e.id);await denied(remove(f.owner,a,e.version),"DOCUMENT_IN_TEMPLATE");
 const copy=await useOf(f,template.id);assert.deepEqual(copy.documents.map((d:any)=>d.sha256),e.documents.map((d:any)=>d.sha256),"a copy keeps the order");
 const without=await workflow.removeDocument(f.owner,copy.id,{version:copy.version,documentId:copy.documents[0].id});
 assert.equal(without.documents.length,1);assert.ok(without.fields.length&&without.fields.every((v:Field)=>v.documentId===without.documents[0].id),"its fields go with it");
 const removed=(await getPool().query("SELECT data FROM audit_events WHERE envelope_id=$1 AND event='document_removed'",[copy.id])).rows;assert.equal(removed.length,1);assert.equal(removed[0].data.sha256,copy.documents[0].sha256);
 await workflow.sendEnvelope(f.owner,e.id,{version:e.version,confirmed:true,expiresInDays:7});
 await denied(remove(f.owner,a,e.version+1),"FROZEN");
 for(const statement of ["DELETE FROM documents WHERE envelope_id=$1","DELETE FROM source_files WHERE document_id IN (SELECT id FROM documents WHERE envelope_id=$1)","UPDATE documents SET name='Other.pdf' WHERE envelope_id=$1","UPDATE envelopes SET document_order='{}' WHERE id=$1"]){
  const has=statement.includes("source_files")?(await getPool().query("SELECT 1 FROM source_files s JOIN documents d ON d.id=s.document_id WHERE d.envelope_id=$1",[e.id])).rowCount:1;
  if(has)await assert.rejects(getPool().query(statement,[e.id]),/only be removed from drafts|immutable|frozen/,statement);
 }
 const converted=await makeDraft("parallel",false,sender(),{name:"Agreement.docx",bytes:await realDocx("Fictional agreement")});
 await assert.rejects(getPool().query("UPDATE source_files SET name='Other.docx' WHERE document_id=$1",[converted.e.documents[0].id]),/immutable/);
 await workflow.sendEnvelope(sender(),converted.e.id,{version:converted.e.version,confirmed:true,expiresInDays:7});
 await assert.rejects(getPool().query("DELETE FROM source_files WHERE document_id=$1",[converted.e.documents[0].id]),/only be removed from drafts/);
});
test("the first file makes the draft, and a refused file leaves nothing behind",async()=>{
 const owner=sender(),drafts=async()=>(await getPool().query("SELECT count(*)::int AS n FROM envelopes")).rows[0].n,before=await drafts();
 await denied(workflow.createFromDocument(users["b:read-only"],"Fictional.pdf",Buffer.from(portrait)),"READ_ONLY");
 await denied(workflow.createFromDocument(owner,"Fictional.docx",Buffer.from("This is not a DOCX")),"DOCX_INVALID");
 await assert.rejects(workflow.createFromDocument(owner,"Fictional.pdf",Buffer.from("This is not a PDF")));
 assert.equal(await drafts(),before,"a refused file left an empty draft");
 const made=await workflow.createFromDocument(owner,"Fictional price list.pdf",Buffer.from(portrait));
 assert.equal(await drafts(),before+1);assert.equal(made.state,"draft");assert.equal(made.title,"Fictional price list");assert.deepEqual(made.documents.map((d:any)=>d.name),["Fictional price list.pdf"]);assert.deepEqual((await workflow.getEnvelope(owner,made.id)).version,made.version);
});
test("a sender can delete an own draft, and only an administrator sees and restores it",async()=>{
 const draft=await makeDraft("parallel"),{id}=draft.e,remove=(p:Principal,envelopeId=id,reason?:string)=>f.lifecycle(p,{envelopeId,action:"delete",...(reason?{reason}:{})});
 for(const key of ["a:read-only","a:other-sender","b:admin"])await assert.rejects(remove(users[key]),(error:unknown)=>[403,404].includes((error as {status:number}).status),key);
 await remove(sender());await denied(workflow.getEnvelope(sender(),id),"NOT_FOUND");
 const seen=await workflow.getEnvelope(admin(),id);assert.ok(seen.lifecycle.deleted_at);await denied(workflow.sendEnvelope(admin(),id,{version:seen.version,confirmed:true,expiresInDays:7}),"DELETED");
 await f.lifecycle(admin(),{envelopeId:id,action:"restore"});assert.equal((await workflow.getEnvelope(sender(),id)).state,"draft");
 const template=await templateOf(draft,id);assert.ok(template.id);await denied(remove(sender()),"DRAFT_IN_TEMPLATE");
 const active=await sent("parallel");await denied(remove(sender(),active.e.id,"Fictional reason"),"ADMIN_REQUIRED");await denied(remove(admin(),active.e.id,"Fictional reason"),"VOID_FIRST");
});
test("a signer who has not signed can be corrected: the old link ends, the next person starts afresh and signatures already given stay",async()=>{
 const f1=await sent("parallel",true),[avery,jordan]=f1.rs,id=f1.e.id,change=(p:Principal,recipientId:string,to:object)=>f.correctRecipient(p,{envelopeId:id,recipientId,name:"Casey Stone",email:"casey@client.test",...to});
 const row=async(recipientId:string)=>(await getPool().query("SELECT * FROM recipients WHERE id=$1",[recipientId])).rows[0];
 const jobs=async(recipientId:string)=>(await getPool().query("SELECT * FROM delivery_jobs WHERE recipient_id=$1 ORDER BY created_at",[recipientId])).rows.map(job=>({...job,mail:automation.unseal(job.payload)}));
 await workflow.consent(f1.access[0]);await workflow.submit(f1.access[0],payload(f1,avery.id));const signature=await row(avery.id);
 await workflow.signingView(f1.access[1]);await workflow.signingDocument(f1.access[1],f1.e.documents[0].id);await workflow.consent(f1.access[1]);
 for(const key of ["a:read-only","a:other-sender","b:admin"])await assert.rejects(change(users[key],jordan.id,{}),(error:unknown)=>[403,404].includes((error as {status:number}).status),key);
 await denied(change(sender(),avery.id,{}),"RECIPIENT_UNAVAILABLE");await denied(change(sender(),jordan.id,{name:" Jordan Lee ",email:"JORDAN@client.test"}),"NOTHING_CHANGED");
 for(const to of [{name:" "},{email:"casey"},{email:"casey@example.com"},{accessCode:"short"}])await assert.rejects(change(sender(),jordan.id,to),JSON.stringify(to));
 assert.deepEqual((await jobs(jordan.id)).length,1);
 const old=(await jobs(jordan.id))[0];
 assert.deepEqual(await change(sender(),jordan.id,{email:"Casey@Client.test"}),{emailed:false,newLink:true});
 const now=await row(jordan.id);assert.equal(now.email,"casey@client.test");assert.equal(now.name,"Casey Stone");assert.equal(now.status,"pending");assert.equal(now.consent_at,null);assert.ok(now.access_verifier,"the code is still asked for");
 await denied(workflow.signingView(f1.access[1]),"LINK_INVALID");await denied(workflow.submit(f1.access[1],payload(f1,jordan.id)),"LINK_INVALID");
 assert.deepEqual(await row(avery.id),signature,"a signature already given is untouched");
 const [,mail]=await jobs(jordan.id);assert.equal(mail.kind,"link_reissue");assert.equal(mail.mail.email,"casey@client.test");
 await transaction(async c=>assert.equal(await automation.deliveryEligibility(c,old,old.mail),"cancelled","an email to the old address is dropped"));
 await f.manualReminder(sender(),{envelopeId:id,recipientId:jordan.id});assert.equal((await jobs(jordan.id)).at(-1)!.mail.email,"casey@client.test","reminders follow the new address");
 const next={token:mail.mail.actionUrl.split("/sign/")[1],code:jordan.accessCode,ua:"Synthetic colleague"};
 const view=await workflow.signingView(next);assert.deepEqual([view.recipient.name,view.recipient.email,view.recipient.consented],["Casey Stone","casey@client.test",false]);
 await denied(workflow.submit(next,payload(f1,jordan.id)),"CONSENT_REQUIRED");
 for(const d of f1.e.documents)await workflow.signingDocument(next,d.id);await workflow.consent(next);assert.equal((await workflow.submit(next,payload(f1,jordan.id))).state,"completed");
 await denied(change(sender(),jordan.id,{name:"Somebody Else"}),"SIGNING_CLOSED");
 const receipt=JSON.parse((await getPool().query("SELECT bytes FROM outputs WHERE envelope_id=$1 AND kind='receipt'",[id])).rows[0].bytes.toString());
 assert.deepEqual(receipt.recipients.map((r:{name:string;email:string})=>[r.name,r.email]).sort(),[["Avery Morgan","avery@client.test"],["Casey Stone","casey@client.test"]]);
 const changed=receipt.events.find((v:{event:string})=>v.event==="recipient_corrected");assert.deepEqual(changed.data,{recipientId:jordan.id,from:{name:"Jordan Lee",email:"jordan@client.test"},to:{name:"Casey Stone",email:"casey@client.test"},newAccessCode:false});
 const theirs=receipt.events.filter((v:{actor:string})=>v.actor===`recipient:${jordan.id}`);
 assert.deepEqual(theirs.map((v:{event:string})=>v.event).sort(),["completed","consent","document_accessed","document_accessed","signed","signing_accessed","viewed"]);
 assert.ok(theirs.every((v:{created_at:string;ua:string})=>v.created_at>changed.created_at&&v.ua==="Synthetic colleague"),"nothing the earlier person did counts for the one who signed");
 const text=JSON.stringify((await getPool().query("SELECT data FROM audit_events WHERE envelope_id=$1",[id])).rows);assert.equal(text.includes(next.token),false,"the link stays out of the activity record");
});
test("correcting only a name keeps the link; a locked code needs a new one; the order and closed envelopes hold",async()=>{
 const f1=await sent("sequential",true),[avery,jordan]=f1.rs,id=f1.e.id,change=(recipientId:string,to:object)=>f.correctRecipient(sender(),{envelopeId:id,recipientId,...to});
 const count=async(recipientId:string)=>(await getPool().query("SELECT 1 FROM delivery_jobs WHERE recipient_id=$1",[recipientId])).rowCount;
 await workflow.signingView(f1.access[0]);await workflow.consent(f1.access[0]);
 assert.deepEqual(await change(avery.id,{name:"Avery Moran",email:avery.email}),{emailed:false,newLink:false});assert.equal(await count(avery.id),1,"no second email for a spelling mistake");
 const view=await workflow.signingView(f1.access[0]);assert.equal(view.recipient.name,"Avery Moran");assert.equal(view.recipient.consented,false,"consent is given under the name that is recorded");
 for(let i=0;i<5;i++)await denied(workflow.signingView({...f1.access[0],code:"wrong-code"}),i===4?"CODE_LOCKED":"CODE_INVALID");
 await denied(change(avery.id,{name:"Casey Stone",email:"casey@client.test"}),"CODE_LOCKED");await change(avery.id,{name:"Casey Stone",email:"casey@client.test",accessCode:"Casey-code-123"});
 await change(jordan.id,{name:"Riley Park",email:"riley@client.test"});
 const mail=async(recipientId:string)=>automation.unseal((await getPool().query("SELECT payload FROM delivery_jobs WHERE recipient_id=$1 ORDER BY created_at DESC LIMIT 1",[recipientId])).rows[0].payload);
 const casey={token:(await mail(avery.id)).actionUrl.split("/sign/")[1]},riley=await mail(jordan.id);
 await denied(workflow.signingView({...casey,code:"Avery-code-123"}),"CODE_INVALID");assert.equal((await workflow.signingView({...casey,code:"Casey-code-123"})).recipient.name,"Casey Stone");
 await denied(workflow.signingView({token:riley.actionUrl.split("/sign/")[1],code:"Jordan-code-123"}),"WAITING_FOR_RECIPIENT");
 await transaction(async c=>assert.equal(await automation.deliveryEligibility(c,{kind:"link_reissue",event_key:"",envelope_id:id,recipient_id:jordan.id},riley),"waiting","nobody is asked before their turn"));
 for(const sql of ["UPDATE recipients SET email='other@qa.test' WHERE id=$1","UPDATE recipients SET name='Other',reassigned_at=clock_timestamp(),access_verifier=NULL,status='pending',consent_at=NULL WHERE id=$1","UPDATE recipients SET email='other@qa.test',reassigned_at=clock_timestamp(),status='pending',consent_at=NULL WHERE id=$1","UPDATE recipients SET routing_order=5 WHERE id=$1","UPDATE recipients SET reassigned_at=clock_timestamp() WHERE id=$1"])await assert.rejects(getPool().query(sql,[avery.id]),/frozen/,sql);
 await workflow.voidEnvelope(sender(),id,{version:(await workflow.getEnvelope(sender(),id)).version,reason:"Fictional reason"});await denied(change(jordan.id,{name:"Late Change",email:"late@client.test"}),"SIGNING_CLOSED");
});
test("a signature and a correction at the same moment leave one clear result",async()=>{
 for(let round=0;round<4;round++){
  const f1=await sent("parallel"),jordan=f1.rs[1],id=f1.e.id;await workflow.consent(f1.access[1]);
  const [signed,corrected]=await Promise.allSettled([workflow.submit(f1.access[1],payload(f1,jordan.id)),f.correctRecipient(sender(),{envelopeId:id,recipientId:jordan.id,name:"Casey Stone",email:round%2?jordan.email:"casey@client.test"})]);
  assert.notEqual(signed.status,corrected.status);const r=(await getPool().query("SELECT * FROM recipients WHERE id=$1",[jordan.id])).rows[0];
  assert.deepEqual([r.name,r.status,!!r.consent_at],signed.status==="fulfilled"?["Jordan Lee","signed",true]:["Casey Stone","pending",false]);
 }
});
test("a finished envelope has a readable certificate for the sender and every signer, and an earlier one gets it later",async t=>{
 const complete=async()=>{const f1=await sent("sequential",true);for(const [index,person] of f1.rs.entries()){await workflow.signingView(f1.access[index]);await workflow.consent(f1.access[index]);await workflow.submit(f1.access[index],payload(f1,person.id));}return f1;};
 const f1=await complete(),e=await workflow.getEnvelope(f1.owner,f1.e.id),certificate=e.outputs.find(o=>o.kind==="certificate")!;
 assert.deepEqual(e.outputs.map(o=>o.kind),["signed_pdf","signed_pdf","certificate","receipt"]);assert.equal(certificate.name,"certificate-of-completion.pdf");
 const file=await workflow.senderDocument(f1.owner,e.id,certificate.id,true),text=(await pdfTextItems(file.bytes)).map(item=>item.text).join(" ");
 for(const part of [e.id,e.title,"Synthetic sender","Avery Morgan","avery@client.test","Jordan Lee","jordan@client.test","One after another","Asked for and entered","Agreement.pdf","Rotated schedule.pdf",...e.documents.map(d=>d.sha256),...e.outputs.filter(o=>o.kind==="signed_pdf").map(o=>o.sha256)])assert.ok(text.includes(part),part);
 for(const person of e.recipients)assert.ok(text.includes(`${formatSecondUtc(new Date(person.signed_at!).toISOString())} UTC`));
 assert.equal(/127\.0\.0\.1|Synthetic signer/.test(text),false,"network and browser details stay with the sender");
 const links=await workflow.verificationLinks(f1.owner,e.id,"complete"),access={token:links.links[1].path.split("/").at(-1)!,code:f1.rs[1].accessCode,ip:"127.0.0.1"};
 const listed=(await workflow.completionView(access)).outputs.find((o:{kind:string})=>o.kind==="certificate");assert.equal(listed.id,certificate.id);assert.deepEqual((await workflow.completionView(access,certificate.id)).bytes,file.bytes);
 await assert.rejects(getPool().query("UPDATE outputs SET name='x' WHERE id=$1",[certificate.id]));await assert.rejects(getPool().query("DELETE FROM outputs WHERE id=$1",[certificate.id]));
 // A certificate that can't be made never stands in the way of a signature.
 const broken=t.mock.method(PDFDocument,"create",async()=>{throw new Error("Fictional fault");}),silent=t.mock.method(console,"error",()=>{});
 const f2=await complete();broken.mock.restore();
 const without=await workflow.getEnvelope(f2.owner,f2.e.id);assert.equal(without.state,"completed");assert.deepEqual(without.outputs.map(o=>o.kind),["signed_pdf","signed_pdf","receipt"]);assert.equal(silent.mock.callCount(),1);
 while(!(await workflow.getEnvelope(f2.owner,f2.e.id)).outputs.some(o=>o.kind==="certificate"))assert.ok(await workflow.addMissingCertificates(200)>0);
 const later=await workflow.getEnvelope(f2.owner,f2.e.id),added=await workflow.senderDocument(f2.owner,later.id,later.outputs.find(o=>o.kind==="certificate")!.id,true);
 const words=(await pdfTextItems(added.bytes)).map(item=>item.text).join(" ");for(const part of [later.id,"Avery Morgan","Asked for and entered"])assert.ok(words.includes(part),part);
 await workflow.addMissingCertificates(200);assert.equal((await workflow.getEnvelope(f2.owner,f2.e.id)).outputs.length,4,"never a second one");
});
test("code failures are durable, fifth attempt locks; link rotation revokes old tokens and only hashes persist",async()=>{
 const f=await sent("parallel",true);for(let i=0;i<5;i++)await denied(workflow.signingView({...f.access[0],code:"wrong-code"}),i===4?"CODE_LOCKED":"CODE_INVALID");await denied(workflow.signingView(f.access[0]),"CODE_LOCKED");
 const r=(await getPool().query("SELECT token_hash,access_verifier,attempts FROM recipients WHERE id=$1",[f.rs[0].id])).rows[0];assert.equal(r.attempts,5);assert.equal(r.token_hash,hash(f.access[0].token));assert.ok(!r.access_verifier.includes(f.access[0].code!));
 const original=f.access[1],links=await workflow.verificationLinks(f.owner,f.e.id),next={...original,token:links.links.find(l=>l.email===f.rs[1].email)!.path.split("/").at(-1)!};await denied(workflow.signingView(original),"LINK_INVALID");assert.equal((await workflow.signingView(next)).recipient.id,f.rs[1].id);
});
test("decline and void revoke document/consent/submit; expiry persists with UTC event and blocks all actions",async()=>{
 for(const kind of ["declined","voided","expired"]){const f=await sent("parallel");
  if(kind==="declined")await workflow.decline(f.access[0],"Synthetic decline reason");
  if(kind==="voided"){const e=await workflow.getEnvelope(f.owner,f.e.id);await workflow.voidEnvelope(f.owner,e.id,{version:e.version,reason:"Synthetic void reason"});}
  if(kind==="expired"){
   const d=await makeDraft("parallel");await getPool().query("UPDATE envelopes SET state='sent',sent_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE id=$1",[d.e.id]);
   const token=newToken();await getPool().query("UPDATE recipients SET token_hash=$2 WHERE id=$1",[d.rs[0].id,hash(token)]);
   f.e=d.e;f.rs=d.rs;f.fields=d.fields;f.access[0]={token,code:undefined,ua:"Synthetic expiry"};
  }
  const closedCode=kind==="voided"?"LINK_INVALID":"SIGNING_CLOSED";
  await denied(workflow.signingView(f.access[0]),closedCode);await denied(workflow.signingDocument(f.access[0],f.e.documents[0].id),closedCode);await denied(workflow.consent(f.access[0]),closedCode);await denied(workflow.submit(f.access[0],payload(f,f.rs[0].id)),closedCode);
  const e=await workflow.getEnvelope(f.owner,f.e.id);assert.equal(e.state,kind);assert.ok(e.events.some(v=>v.event===kind));if(kind!=="expired")assert.ok(e.reason);
 }
});
test("sent assignments and byte/audit evidence cannot be rewritten; incomplete completion rolls back",async()=>{
 const f=await sent("parallel");await denied(workflow.saveDraft(f.owner,f.e.id,{version:f.e.version,title:f.e.title,routing:"parallel",fields:f.fields,recipients:f.rs}),"FROZEN");
 for(const sql of ["UPDATE documents SET original='corrupt' WHERE envelope_id=$1","DELETE FROM documents WHERE envelope_id=$1","DELETE FROM audit_events WHERE envelope_id=$1","UPDATE recipients SET email='other@qa.test' WHERE envelope_id=$1","UPDATE envelopes SET fields='[]' WHERE id=$1"]){await assert.rejects(getPool().query(sql,[f.e.id]));}
 await assert.rejects(getPool().query("UPDATE envelopes SET state='completed' WHERE id=$1",[f.e.id]));assert.notEqual((await workflow.getEnvelope(f.owner,f.e.id)).state,"completed");
 await workflow.consent(f.access[0]);await workflow.submit(f.access[0],payload(f,f.rs[0].id));await assert.rejects(getPool().query("UPDATE recipients SET values='{}' WHERE id=$1",[f.rs[0].id]));
});
test("webhook receiver accepts signed events, rejects tampering, and deduplicates by event id",async()=>{
 const secret="synthetic-webhook-secret";
 const id=randomUUID(),envelopeId=randomUUID(),now=Date.now(),timestamp=String(Math.floor(now/1000));
 const body=JSON.stringify({id,type:"completed",envelopeId});
 const headers=(payload:string,at=timestamp)=>({"x-esign-id":id,"x-esign-timestamp":at,"x-esign-signature":automation.signature(secret,at,payload)});
 assert.deepEqual(await receiveWebhook(secret,headers(body),body,now),{accepted:true,duplicate:false});
 assert.deepEqual(await receiveWebhook(secret,headers(body),body,now),{accepted:true,duplicate:true});
 const changed=JSON.stringify({id,type:"completed",envelopeId:randomUUID()});
 const altered=JSON.stringify({...JSON.parse(body),type:"declined"});
 await denied(receiveWebhook(secret,headers(changed),altered,now),"WEBHOOK_SIGNATURE");
 const stale=String(Math.floor(now/1000)-301);
 await denied(receiveWebhook(secret,headers(body,stale),body,now),"WEBHOOK_SIGNATURE");
 const large="x".repeat(65537);
 await denied(receiveWebhook(secret,headers(large),large,now),"WEBHOOK_SIZE");
 await denied(receiveWebhook(secret,headers(changed),changed,now),"EVENT_CONFLICT");
});
test("submitting refuses a text answer that cannot be read in its field and accepts one that fits",async()=>{
 const fresh=await workflow.createEnvelope(sender(),"Synthetic text length"),e=await workflow.uploadDocument(sender(),fresh.id,fresh.version,"Agreement.pdf",portrait);
 const recipient={id:randomUUID(),name:"Avery Morgan",email:"avery@client.test",order:1};
 const text:Field={id:randomUUID(),documentId:e.documents[0].id,recipientId:recipient.id,type:"text",page:0,x:60,y:100,width:160,height:36,required:true},signature:Field={...text,id:randomUUID(),type:"signature",y:200};
 const ready=await workflow.saveDraft(sender(),e.id,{version:e.version,title:e.title,routing:"parallel",recipients:[recipient],fields:[text,signature]});
 await workflow.sendEnvelope(sender(),e.id,{version:ready.version,confirmed:true,expiresInDays:7});
 const access={token:(await workflow.verificationLinks(sender(),e.id)).links[0].path.split("/").at(-1)!};
 await workflow.consent(access);
 await assert.rejects(workflow.submit(access,{idempotencyKey:randomUUID(),values:{[signature.id]:"Avery Morgan",[text.id]:"word ".repeat(80).trim()}}),{code:"FIELDS_REQUIRED",message:/too long for its space/});
 assert.equal((await workflow.submit(access,{idempotencyKey:randomUUID(),values:{[signature.id]:"Avery Morgan",[text.id]:"Unit 14, Harbour Business Park, 220 Old Quayside Road"}})).state,"completed");
});
test("a named field asks by its name, and the sender's own text reaches every signer, the signed file and a template unchanged",async()=>{
 const fresh=await workflow.createEnvelope(sender(),"Synthetic named fields"),e=await workflow.uploadDocument(sender(),fresh.id,fresh.version,"Agreement.pdf",portrait);
 const people=["Avery Morgan","Jordan Lee"].map((name,index)=>({id:randomUUID(),name,email:`${name.split(" ")[0].toLowerCase()}@client.test`,order:index+1}));
 const field=(at:number,type:Field["type"],y:number,more:Partial<Field>={}):Field=>({id:randomUUID(),documentId:e.documents[0].id,recipientId:people[at].id,type,page:0,x:60,y,width:160,height:24,required:true,...more});
 const job=field(0,"text",300,{label:" Job title "}),price=field(0,"text",250,{value:""}),first=field(0,"signature",200),second=field(1,"signature",100);
 const save=(version:number,fields:Field[])=>workflow.saveDraft(sender(),e.id,{version,title:e.title,routing:"parallel",recipients:people,fields}),send=(version:number)=>workflow.sendEnvelope(sender(),e.id,{version,confirmed:true,expiresInDays:7});
 await assert.rejects(save(e.version,[{...first,value:"Avery"},second]),/Only a text field/);
 // A draft keeps an unfinished text; sending asks for it.
 let draft=await save(e.version,[job,price,first,second]);assert.deepEqual([draft.fields[0].label,draft.fields[1].value],["Job title",""]);
 await assert.rejects(send(draft.version),{code:"FIELDS_REQUIRED",message:/Type the text that goes here/});
 draft=await save(draft.version,[job,{...price,value:"word ".repeat(80).trim()},first,second]);await assert.rejects(send(draft.version),{code:"FIELDS_REQUIRED",message:/too long for its space/});
 draft=await save(draft.version,[job,{...price,value:"$5,000"},first,second]);
 const template=await f.saveTemplate(sender(),{envelopeId:e.id,name:"Named fields",roles:people.map(person=>({recipientId:person.id,name:person.name}))});
 await send(draft.version);
 const access=(await workflow.verificationLinks(sender(),e.id)).links.map(link=>({token:link.path.split("/").at(-1)!})),views=await Promise.all(access.map(one=>workflow.signingView(one))) as {recipient:{id:string};fields:Field[]}[];
 for(const view of views)assert.deepEqual(view.fields.filter(one=>one.value!==undefined).map(one=>[one.id,one.value]),[[price.id,"$5,000"]],"every signer sees what the sender filled in");
 const [a,b]=people.map(person=>access[views.findIndex(view=>view.recipient.id===person.id)]);for(const one of [a,b])await workflow.consent(one);
 const values={[first.id]:"Avery Morgan",[job.id]:"Head of Design"};
 for(const changed of ["$5","$5,000"])await assert.rejects(workflow.submit(a,{idempotencyKey:randomUUID(),values:{...values,[price.id]:changed}}),{code:"FIELDS_REQUIRED",message:/not assigned/});
 await workflow.submit(a,{idempotencyKey:randomUUID(),values});assert.equal((await workflow.submit(b,{idempotencyKey:randomUUID(),values:{[second.id]:"Jordan Lee"}})).state,"completed");
 const done=await workflow.getEnvelope(sender(),e.id),file=await workflow.senderDocument(sender(),e.id,done.outputs.find(one=>one.kind==="signed_pdf")!.id,true),text=(await pdfTextItems(file.bytes)).map(item=>item.text).join(" ");
 for(const part of ["$5,000","Head of Design"])assert.ok(text.includes(part),part);assert.equal(text.includes("Job title"),false,"a name of a field is not printed");
 const copy=await f.useTemplate(sender(),{templateId:template.id,title:"From the template",assignments:people.map(person=>({roleId:person.id,name:person.name,email:person.email}))});
 assert.deepEqual(copy.fields.map(one=>[one.type,one.label,one.value]),[["text","Job title",undefined],["text",undefined,"$5,000"],["signature",undefined,undefined],["signature",undefined,undefined]]);
});
test("restoring an envelope keeps a coming retention date and restarts one that has passed",async()=>{
 const {e}=await sent("parallel"),current=()=>getPool().query("SELECT archived_at,retention_at FROM envelope_lifecycle WHERE envelope_id=$1",[e.id]).then(r=>r.rows[0]);
 await workflow.voidEnvelope(sender(),e.id,{version:(await workflow.getEnvelope(sender(),e.id)).version,reason:"Fictional reason"});
 await f.lifecycle(sender(),{envelopeId:e.id,action:"schedule",retentionDays:30});const before=(await current()).retention_at as Date;
 await f.lifecycle(sender(),{envelopeId:e.id,action:"archive"});
 const kept=await f.lifecycle(sender(),{envelopeId:e.id,action:"restore"});
 assert.deepEqual(await current(),{archived_at:null,retention_at:before});assert.deepEqual(kept,{saved:true,retentionAt:before,restarted:false});
 await getPool().query("UPDATE envelope_lifecycle SET retention_at=clock_timestamp()-interval '1 day',archived_at=clock_timestamp() WHERE envelope_id=$1",[e.id]);
 const next=await f.lifecycle(sender(),{envelopeId:e.id,action:"restore"}),after=await current();
 assert.equal(after.archived_at,null);assert.ok((after.retention_at as Date).getTime()>Date.now()+300*86400000);assert.equal("restarted" in next&&next.restarted,true);
 await automation.runJobs();assert.equal((await current()).archived_at,null,"the scheduler leaves a restored envelope in the list");
});
test("durable scheduler expires envelopes and request limits and queues honest reminder mail",async()=>{
 const seed=await makeDraft("parallel");
 await transaction(async c=>{
  await c.query("UPDATE envelopes SET state='sent',sent_at=now()-interval '4 days',expires_at=now()-interval '1 day' WHERE id=$1",[seed.e.id]);
  for(const r of seed.rs)await automation.queueSigning(c,{...seed.e,state:"sent"},r);
 });
 const reminderSeed=await makeDraft("parallel");
 await transaction(async c=>{
  await c.query("UPDATE envelopes SET state='sent',sent_at=now()-interval '4 days',expires_at=now()+interval '7 days' WHERE id=$1",[reminderSeed.e.id]);
  for(const r of reminderSeed.rs)await automation.queueSigning(c,{...reminderSeed.e,state:"sent"},r);
  await c.query("UPDATE delivery_jobs SET created_at=now()-interval '4 days' WHERE envelope_id=$1 AND kind IN ('signing_request','link_reissue')",[reminderSeed.e.id]);
 });
 const otherAdmin=users["b:admin"];
 const previousRuns=(await getPool().query("SELECT count(*)::int AS count FROM job_runs")).rows[0].count;
 const staleLimit="token:"+hash(newToken()),activeLimit="token:"+hash(newToken());
 await getPool().query(`INSERT INTO request_limits(key,window_start,count) VALUES
   ($1,'2000-01-01T00:00:00Z',120),($2,clock_timestamp(),120)`,[staleLimit,activeLimit]);
 await automation.runJobs();
 const remaining=await getPool().query("SELECT key,count FROM request_limits WHERE key IN ($1,$2)",[staleLimit,activeLimit]);
 assert.deepEqual(remaining.rows,[{key:activeLimit,count:120}]);
 const reminder=(await getPool().query("SELECT * FROM delivery_jobs WHERE envelope_id=$1 AND recipient_id=$2 AND kind='reminder'",[reminderSeed.e.id,reminderSeed.rs[0].id])).rows[0];
 assert.ok(reminder);
 await getPool().query("UPDATE delivery_jobs SET created_at='1900-01-01' WHERE id=$1",[reminder.id]);
 await automation.runJobs();
 const envelope=await workflow.getEnvelope(seed.owner,seed.e.id);
 assert.equal(envelope.state,"expired");
 const storedRuns=(await getPool().query("SELECT count(*)::int AS count FROM job_runs")).rows[0].count;
 assert.ok(storedRuns>previousRuns);
 const adminCookie=await signIn(otherAdmin);
 const deliveryResponse=await manageResourceRoute(new Request(origin+"/api/manage/deliveries",{headers:{cookie:adminCookie}}),
  {params:Promise.resolve({resource:"deliveries"})});
 assert.equal(deliveryResponse.status,200);
 assert.deepEqual((await deliveryResponse.json()).runs,[]);
 assert.ok(envelope.events.some(v=>v.event==="expired"&&v.actor==="scheduler"));
 assert.equal((await getPool().query("SELECT status,last_error FROM delivery_jobs WHERE id=$1",[reminder.id])).rows[0].status,"not_configured");
 assert.equal((await getPool().query("SELECT last_error FROM delivery_jobs WHERE id=$1",[reminder.id])).rows[0].last_error,"Neander managed email is not provisioned");
});
test("everybody who is waiting is reminded, longest first, and nobody twice on one day",async()=>{
 const owner=sender(),people=260,ids=await transaction(async c=>{
  const list:string[]=[];
  for(let i=0;i<people/2;i++){
   const e=(await c.query("INSERT INTO envelopes(company_id,owner_id,title) VALUES($1,$2,$3) RETURNING *",[owner.companyId,owner.userId,`Synthetic waiting ${i}`])).rows[0];
   const people=[];for(const order of [1,2])people.push((await c.query("INSERT INTO recipients(id,envelope_id,name,email,routing_order) VALUES(gen_random_uuid(),$1,'Fictional Person',$2,$3) RETURNING *",[e.id,`waiting-${i}-${order}@client.test`,order])).rows[0]);
   await c.query("UPDATE envelopes SET state='sent',sent_at=now(),expires_at=now()+interval '7 days' WHERE id=$1",[e.id]);
   for(const r of people){
    await automation.queueSigning(c,e,r);await c.query("UPDATE delivery_jobs SET created_at=now()-interval '900 days'+$2*interval '1 minute' WHERE recipient_id=$1",[r.id,list.length]);list.push(r.id);
   }
  }
  return list;
 });
 const [answered,off,byHand,reissued]=[ids[0],ids[2],ids[5],ids[7]],newest=ids.slice(-120),envelopeOf=async(id:string)=>(await getPool().query("SELECT envelope_id FROM recipients WHERE id=$1",[id])).rows[0].envelope_id;
 await getPool().query("UPDATE recipients SET status='declined' WHERE id=$1",[answered]);
 await f.lifecycle(owner,{envelopeId:await envelopeOf(off),action:"schedule",reminderDays:0});
 await f.manualReminder(owner,{envelopeId:await envelopeOf(byHand),recipientId:byHand});
 // The person’s older email holds a link that no longer works, so the reminder has to carry the newer one.
 await transaction(async c=>{const r=(await c.query("SELECT * FROM recipients WHERE id=$1",[reissued])).rows[0],e=(await c.query("SELECT * FROM envelopes WHERE id=$1",[r.envelope_id])).rows[0];await automation.queueSigning(c,e,r,"link_reissue",randomUUID());await c.query("UPDATE delivery_jobs SET created_at=now()-interval '5 days' WHERE recipient_id=$1 AND kind='link_reissue'",[r.id]);});
 const reminders=async()=>(await getPool().query("SELECT recipient_id,event_key,payload FROM delivery_jobs WHERE recipient_id=ANY($1::uuid[]) AND kind='reminder' AND event_key LIKE 'scheduled:%' ORDER BY created_at",[ids])).rows;
 // The newest ones already had today’s reminder.
 await transaction(async c=>{for(const id of newest){const job=(await c.query("SELECT payload FROM delivery_jobs WHERE recipient_id=$1",[id])).rows[0];await automation.queueMail(c,{...automation.unseal(job.payload),kind:"reminder",key:`scheduled:${id}:${new Date().toISOString().slice(0,10)}`});}});
 const expected=ids.filter(id=>id!==answered&&id!==byHand&&!ids.slice(2,4).includes(id));
 await automation.runJobs();let rows=(await reminders()).slice(newest.length);
 assert.ok(rows.length>0&&rows.length<=20,`${rows.length} in one run`);assert.deepEqual(rows.map(row=>row.recipient_id),expected.slice(0,rows.length));
 for(let i=0;i<12;i++)await automation.runJobs();
 rows=await reminders();assert.deepEqual(rows.map(row=>row.recipient_id).sort(),[...expected].sort());
 const link=automation.unseal(rows.find(row=>row.recipient_id===reissued)!.payload).tokenHash;assert.equal(link,(await getPool().query("SELECT token_hash FROM recipients WHERE id=$1",[reissued])).rows[0].token_hash);
 await automation.runJobs();assert.equal((await reminders()).length,expected.length);
 // The next day nobody is asked again, because three days are set.
 await getPool().query("UPDATE delivery_jobs SET created_at=now()-interval '1 day',status='provider_accepted',event_key=event_key||':day' WHERE recipient_id=ANY($1::uuid[]) AND kind='reminder'",[expected]);const before=(await reminders()).length;await automation.runJobs();assert.equal((await reminders()).length,before,"a reminder every day, although three days are set");
 // After those days: a reminder that never left is not followed by another one, and everybody else gets the next.
 const yesterday="UPDATE delivery_jobs SET created_at=now()-interval '4 days',event_key=event_key||':before',status=$2 WHERE recipient_id=ANY($1::uuid[]) AND kind='reminder'";
 await getPool().query(yesterday,[expected.slice(0,20),"provider_accepted"]);await getPool().query(yesterday,[expected.slice(20),"not_configured"]);
 await automation.runJobs();await automation.runJobs();
 rows=(await reminders()).filter(row=>!row.event_key.endsWith(":before"));assert.deepEqual(rows.map(row=>row.recipient_id).sort(),expected.slice(0,20).sort());
 // One that waited overnight stays behind when another reminder already left today.
 const [late]=expected,job=(await getPool().query("SELECT * FROM delivery_jobs WHERE recipient_id=$1 AND kind='reminder' AND event_key NOT LIKE '%:before'",[late])).rows[0],earlier=(await getPool().query("SELECT id FROM delivery_jobs WHERE recipient_id=$1 AND event_key LIKE '%:before'",[late])).rows[0];
 const check=()=>transaction(c=>automation.deliveryEligibility(c,job,automation.unseal(job.payload)));
 assert.equal(await check(),"eligible");await getPool().query("INSERT INTO delivery_attempts(job_id,status,detail) VALUES($1,'provider_accepted','Fictional')",[earlier.id]);assert.equal(await check(),"cancelled");
 await getPool().query("UPDATE envelopes SET state='voided' WHERE title LIKE 'Synthetic waiting %'");
});
test("recipient document IDs and completion output IDs cannot cross envelopes; request limits enforced durably",async()=>{
 const f=await sent("parallel"),other=await sent("parallel");await denied(workflow.signingDocument(f.access[0],other.e.documents[0].id),"NOT_FOUND");
 const a:Access={...f.access[0],ip:"synthetic-rate-limit"},key="token:"+hash(a.token);await getPool().query("INSERT INTO request_limits(key,count) VALUES($1,120) ON CONFLICT(key) DO UPDATE SET count=120,window_start=now()",[key]);await denied(workflow.signingView(a),"RATE_LIMIT");assert.ok((await getPool().query("SELECT count FROM request_limits WHERE key=$1",[key])).rows[0].count>120);
});
test("public signing and completion skip link queries once a fallback bucket is full",async t=>{
 const signing=await sent("parallel"),completed=await sent("parallel");
 for(const [index,access] of completed.access.entries()) {
  await workflow.consent(access);
  await workflow.submit(access,payload(completed,completed.rs[index].id));
 }
 const signToken=signing.access[0].token;
 const completionLinks=await workflow.verificationLinks(completed.owner,completed.e.id,"complete");
 const completeToken=completionLinks.links[0].path.split("/").at(-1)!;
 const fallbackKey=(token:string)=>"public-link-fallback:"+(createHmac("sha256",process.env.BETTER_AUTH_SECRET!)
  .update("accord:public-link-lookup:"+token).digest().readUInt32BE(0)%10);
 const validBuckets=new Set([fallbackKey(signToken),fallbackKey(completeToken)]);
 let unknownToken=newToken();
 while(validBuckets.has(fallbackKey(unknownToken))) unknownToken=newToken();
 const exhaustedKey=fallbackKey(unknownToken);

 const requestLink=(route:"sign"|"complete",token:string)=>(route==="sign"?signerRoute:completionRoute)(
  new Request(`${origin}/api/${route}/${token}`),{params:Promise.resolve({token})},
 );
 const pool=getPool();
 const countTokenLimits=async()=>(await pool.query("SELECT count(*)::int AS count FROM request_limits WHERE key LIKE 'token:%'")).rows[0].count;
 const tokenLimitsBefore=await countTokenLimits();
 const priorProxyTrust=process.env.TRUST_PROXY_IP;
 delete process.env.TRUST_PROXY_IP;
 const query=t.mock.method(Client.prototype,"query");
 const queriedLinkTables=()=>["recipients","completion_links","completion_copies"].filter(table=>{
  const tableName=new RegExp(`\\b${table}\\b`,"i");
  return query.mock.calls.some(({arguments:[input]})=>{
   const statement:unknown=input;
   const sql=typeof statement==="object"&&statement&&"text" in statement?statement.text:statement;
   return typeof sql==="string"&&tableName.test(sql);
  });
 });
 try {
  await pool.query(`INSERT INTO request_limits(key,count) VALUES($1,118)
    ON CONFLICT(key) DO UPDATE SET count=118,window_start=clock_timestamp()`,[exhaustedKey]);

  const missingSigning=await requestLink("sign",unknownToken);
  assert.equal(missingSigning.status,404);
  assert.equal((await missingSigning.json()).code,"LINK_INVALID");
  const missingCompletion=await requestLink("complete",unknownToken);
  assert.equal(missingCompletion.status,410);
  assert.equal((await missingCompletion.json()).code,"COMPLETION_LINK_INVALID");
  assert.deepEqual(queriedLinkTables(),["recipients","completion_links","completion_copies"]);

  query.mock.resetCalls();
  for(const route of ["sign","complete"] as const) {
   const blocked=await requestLink(route,unknownToken);
   assert.equal(blocked.status,429);
   assert.equal((await blocked.json()).code,"RATE_LIMIT");
  }
  assert.deepEqual(queriedLinkTables(),[]);
  assert.equal((await pool.query("SELECT count FROM request_limits WHERE key=$1",[exhaustedKey])).rows[0].count,122);
  assert.equal(await countTokenLimits(),tokenLimitsBefore);

  const validSigning=await requestLink("sign",signToken);
  assert.equal(validSigning.status,200);
  assert.equal((await validSigning.json()).id,signing.e.id);
  const validCompletion=await requestLink("complete",completeToken);
  assert.equal(validCompletion.status,200);
  assert.equal((await validCompletion.json()).outputs.length,4);
 } finally {
  query.mock.restore();
  if(priorProxyTrust!==undefined) process.env.TRUST_PROXY_IP=priorProxyTrust;
  await pool.query("DELETE FROM request_limits WHERE key=$1",[exhaustedKey]);
 }
});
test("unknown public links share the trusted source budget without allocating per-token counters",async()=>{
 const pool=getPool();
 const countTokenLimits=async()=>(await pool.query("SELECT count(*)::int AS count FROM request_limits WHERE key LIKE 'token:%'")).rows[0].count;
 const before=await countTokenLimits();
 const signingToken=newToken(),completionToken=newToken();
 const ip="synthetic-lookup-"+randomUUID();
 const sourceKey="public-link-source:"+hash(ip).slice(0,3);
 await pool.query("INSERT INTO request_limits(key,count) VALUES($1,119) ON CONFLICT(key) DO UPDATE SET count=119,window_start=clock_timestamp()",[sourceKey]);
 try {
  await denied(workflow.signingView({token:signingToken,ip}),"LINK_INVALID");
  await denied(workflow.completionView({token:completionToken,ip}),"RATE_LIMIT");
  assert.equal(await countTokenLimits(),before);
 } finally {
  await pool.query("DELETE FROM request_limits WHERE key=$1",[sourceKey]);
 }
});
test("DOCX upload checks authorization and the draft version before conversion",async()=>{
 const owner=sender(), draft=await workflow.createEnvelope(owner,"Fictional DOCX draft");
 const fixture=Buffer.from("This is not a DOCX");
 const upload=(principal:workflow.Principal,version=draft.version)=>workflow.uploadDocument(principal,draft.id,version,"Fictional.docx",fixture);
 // The fixture would immediately fail conversion validation if conversion were reached.
 await denied(upload(users["b:read-only"]),"READ_ONLY");
 await denied(upload(users["a:other-sender"]),"NOT_FOUND");
 await denied(upload(owner,draft.version+1),"VERSION_CONFLICT");
 await denied(upload(owner),"DOCX_INVALID");
 const current=await workflow.getEnvelope(owner,draft.id);
 assert.equal(current.version,draft.version);
 assert.equal(current.documents.length,0);
});

test("a PDF with form boxes keeps the uploaded file beside the prepared one, through a template, signing and backup",async()=>{
 const uploaded=readFileSync(new URL("fixtures/pdf/macos-form.pdf",import.meta.url)),name="Order form.pdf";
 const draft=await makeDraft("parallel",false,sender(),{name,bytes:uploaded}),[document,plain]=draft.e.documents;
 assert.equal(document.converter,"pdf-page-copy-v1+marks");assert.equal(document.converted,true);assert.equal(plain.converted,false);
 const stored=async(id:string)=>(await getPool().query("SELECT s.name,s.bytes,s.sha256,s.converted_sha256,d.original,d.signing,d.sha256 AS document_sha256 FROM source_files s JOIN documents d ON d.id=s.document_id WHERE d.id=$1",[id])).rows[0];
 const kept=await stored(document.id);
 assert.deepEqual(kept.bytes,uploaded);assert.equal(kept.sha256,hash(uploaded));assert.equal(kept.name,name);
 assert.deepEqual(kept.original,kept.signing);assert.equal(kept.document_sha256,hash(kept.signing));assert.equal(kept.converted_sha256,kept.document_sha256);
 const added=draft.e.events.find(event=>event.event==="document_added"&&(event.data as {id:string}).id===document.id)!;
 assert.equal((added.data as {uploadedSha256:string}).uploadedSha256,hash(uploaded));
 const template=await f.saveTemplate(sender(),{envelopeId:draft.e.id,name:`Synthetic form ${randomUUID()}`,roles:draft.rs.map(r=>({recipientId:r.id,name:r.name}))});
 const used=await f.useTemplate(sender(),{templateId:template.id,title:`Synthetic form use ${randomUUID()}`,assignments:draft.rs.map(r=>({roleId:r.id,name:r.name,email:r.email}))});
 const copied=used.documents.find(d=>d.name===name)!;assert.equal(copied.converter,document.converter);assert.deepEqual((await stored(copied.id)).bytes,uploaded);
 await workflow.sendEnvelope(sender(),draft.e.id,{version:draft.e.version,confirmed:true,expiresInDays:7});
 const links=await workflow.verificationLinks(sender(),draft.e.id);
 for(const r of draft.rs){
  const access={token:links.links.find(l=>l.email===r.email)!.path.split("/").at(-1)!,ua:"Synthetic signer"};
  await workflow.signingView(access);await workflow.consent(access);
  await workflow.submit(access,{idempotencyKey:randomUUID(),values:Object.fromEntries(draft.fields.filter(v=>v.recipientId===r.id).map(v=>[v.id,v.type==="date"?today:r.name]))});
 }
 const done=await workflow.getEnvelope(sender(),draft.e.id),output=done.outputs.find(o=>o.document_id===document.id)!;
 const signed=await PDFDocument.load((await workflow.senderDocument(sender(),draft.e.id,output.id,true)).bytes);
 assert.ok(!signed.catalog.has(PDFName.of("AcroForm")));assert.ok(!signed.getPage(0).node.has(PDFName.of("Annots")));
});

test("accents, & and apostrophes in a file name reach the signed document; unsafe names are refused by name",async()=>{
 const owner=sender(),name="Müller & Co's contract.pdf",{e,fields}=await makeDraft("parallel",false,owner,{name,bytes:portrait});
 assert.equal(e.documents[0].name,name);
 await workflow.sendEnvelope(owner,e.id,{version:e.version,confirmed:true,expiresInDays:7});
 const links=await workflow.verificationLinks(owner,e.id);
 for(const r of e.recipients){const a={token:links.links.find(l=>l.email===r.email)!.path.split("/").at(-1)!,ua:"Synthetic signer"};assert.equal((await workflow.signingView(a)).documents[0].name,name);await workflow.consent(a);await workflow.submit(a,{idempotencyKey:randomUUID(),values:Object.fromEntries(fields.filter(v=>v.recipientId===r.id).map(v=>[v.id,v.type==="date"?today:r.name]))});}
 const done=await workflow.getEnvelope(owner,e.id);assert.ok(done.outputs.some(o=>o.name==="Müller & Co's contract-signed.pdf"));
 const draft=await workflow.createEnvelope(owner,"Synthetic file names");
 for(const [bad,shown] of [["../up.pdf",/“..□up\.pdf” has \/ in its name/],["notes.txt",/“notes\.txt” is not a PDF or DOCX file/]] as const)await assert.rejects(workflow.uploadDocument(owner,draft.id,draft.version,bad,portrait),(error:Error)=>shown.test(error.message));
});

test("STEP 2 features: contact import, reusable template, real DOCX conversion, drawing and all six field types",async()=>{
 const contactSuffix=randomUUID().slice(0,8),csvText=`name,email\r\nAvery Morgan,avery${contactSuffix}@contact.test\r\nAvery Morgan,avery${contactSuffix}@contact.test\r\nBad Name,bad-email\r\nJordan Lee,jordan${contactSuffix}@contact.test`;
 const imported=await f.importContacts(sender(),csvText);assert.equal(imported.imported,2);assert.deepEqual(imported.errors,[{row:3,error:"Duplicate in CSV"},{row:4,error:"Invalid name/email or column count"}]);
 const docx=await realDocx("SYNTHETIC DOCX integration text");
 const base=await workflow.createEnvelope(sender(),"Synthetic STEP 2 PDF plus DOCX");
 let e=await workflow.uploadDocument(sender(),base.id,base.version,"Step2.pdf",portrait);
 e=await workflow.uploadDocument(sender(),e.id,e.version,"Step2.docx",docx);
 const rs=[{id:randomUUID(),name:"Avery Morgan",email:`avery${contactSuffix}@contact.test`,order:1,accessCode:"Avery-code-123"},{id:randomUUID(),name:"Jordan Lee",email:`jordan${contactSuffix}@contact.test`,order:2}];
 const fields:Field[]=e.documents.flatMap(d=>[{id:randomUUID(),documentId:d.id,recipientId:rs[0].id,type:"signature" as const,page:0,x:60,y:220,width:160,height:40,required:true},{id:randomUUID(),documentId:d.id,recipientId:rs[0].id,type:"initials" as const,page:0,x:60,y:170,width:80,height:28,required:true},{id:randomUUID(),documentId:d.id,recipientId:rs[0].id,type:"name" as const,page:0,x:60,y:130,width:180,height:24,required:true},{id:randomUUID(),documentId:d.id,recipientId:rs[0].id,type:"text" as const,page:0,x:60,y:95,width:240,height:24,required:true},{id:randomUUID(),documentId:d.id,recipientId:rs[0].id,type:"checkbox" as const,page:0,x:60,y:60,width:20,height:20,required:true},{id:randomUUID(),documentId:d.id,recipientId:rs[0].id,type:"date" as const,page:0,x:90,y:60,width:130,height:24,required:true},{id:randomUUID(),documentId:d.id,recipientId:rs[1].id,type:"signature" as const,page:0,x:330,y:220,width:160,height:40,required:true}]);
 e=await workflow.saveDraft(sender(),e.id,{version:e.version,title:e.title,routing:"parallel",recipients:rs,fields});
 assert.equal(e.documents.length,2);assert.ok(e.documents.some(d=>d.converted));assert.equal((await getPool().query("SELECT converter FROM source_files WHERE document_id=$1",[e.documents[1].id])).rows[0].converter,"bounded-docx-layout-v3");
 const template=await f.saveTemplate(sender(),{envelopeId:e.id,name:`Synthetic template ${randomUUID()}`,roles:[{recipientId:rs[0].id,name:"Client"},{recipientId:rs[1].id,name:"Supplier"}]});
 const used=await f.useTemplate(sender(),{templateId:template.id,title:`Synthetic template use 1 ${randomUUID()}`,assignments:[{roleId:rs[0].id,name:"New Client",email:"new.client@client.test"},{roleId:rs[1].id,name:"New Supplier",email:"new.supplier@client.test"}]});
 const reused=await f.useTemplate(sender(),{templateId:template.id,title:`Synthetic template use 2 ${randomUUID()}`,assignments:[{roleId:rs[0].id,name:"Second Client",email:"second.client@client.test"},{roleId:rs[1].id,name:"Second Supplier",email:"second.supplier@client.test"}]});
 assert.notEqual(used.id,reused.id);assert.equal(used.documents.length,2);assert.equal(reused.fields.length,fields.length);
 await workflow.sendEnvelope(sender(),e.id,{version:e.version,confirmed:true,expiresInDays:7});
 const links=await workflow.verificationLinks(sender(),e.id),a={token:links.links.find(l=>l.email===rs[0].email)!.path.split("/").at(-1)!,code:"Avery-code-123",ua:"Synthetic signer"},b={token:links.links.find(l=>l.email===rs[1].email)!.path.split("/").at(-1)!,ua:"Synthetic signer"};
 const assigned=fields.filter(v=>v.recipientId===rs[0].id);
 const view=await workflow.signingView(a);assert.equal(view.branding.name,"Synthetic integration a "+suffix);await workflow.consent(a);await workflow.submit(a,{idempotencyKey:randomUUID(),values:Object.fromEntries(assigned.map(v=>[v.id,v.type==="signature"?"drawn:v1:"+JSON.stringify([[[0.1,0.5],[0.3,0.4],[0.5,0.6]]]):v.type==="initials"?"AM":v.type==="name"?"Avery Morgan":v.type==="text"?"Synthetic typed text":v.type==="checkbox"?true:today] as [string,string|boolean]))});
 const bFields=fields.filter(v=>v.recipientId===rs[1].id);await workflow.consent(b);const result=await workflow.submit(b,{idempotencyKey:randomUUID(),values:Object.fromEntries(bFields.map(v=>[v.id,"Jordan Lee"] as [string,string]))});assert.equal(result.state,"completed");
 const completed=await workflow.getEnvelope(sender(),e.id);assert.equal(completed.outputs.length,4);
 const log=await f.deliveryLog(admin());const mailJob=log.mail.find(v=>v.envelope_id===e.id);assert.ok(mailJob);
 assert.equal(mailJob.status,"not_configured");assert.equal(mailJob.last_error,"Neander managed email is not provisioned");
 await denied(f.retryDelivery(admin(),{id:mailJob.id,kind:"mail"}),"EMAIL_OFF");
});

async function oneSignerTemplate(owner:Principal=sender(),firstDocument?:{name:string;bytes:Buffer}) {
  const fixture=await makeDraft("parallel",false,owner,firstDocument);
  const signer=fixture.rs[0];
  const fields=fixture.fields.filter(field=>field.recipientId===signer.id);
  const envelope=await workflow.saveDraft(owner,fixture.e.id,{
    version:fixture.e.version,title:fixture.e.title,routing:"parallel",fields,recipients:[signer],
  });
  const template=await f.saveTemplate(owner,{
    envelopeId:envelope.id,name:"Synthetic roster agreement",roles:[{recipientId:signer.id,name:"Signer"}],
  });
  return {template,envelope,signer,fields,owner};
}

test("bulk preflight is bounded and stale-safe, and a confirmed roster is atomic and private on replay",async()=>{
  const source=await oneSignerTemplate();
  const templateId=source.template.id;
  const csv="name,email\nAvery Morgan,avery-batch@client.test\nJordan Lee,jordan-batch@client.test";
  const bad=await bulkPreview(sender(),{templateId,csv:csv+"\nDuplicate,AVERY-BATCH@CLIENT.TEST\nInvalid,wrong"});
  assert.equal(bad.fingerprint,null);
  assert.deepEqual(bad.rows.filter(row=>"error" in row).map(row=>row.row),[4,5]);
  await denied(bulkPreview(sender(),{templateId,csv:"name,email\n"+Array(26).fill("A,a@client.test").join("\n")}),"CSV_ROWS");
  await denied(bulkPreview(users["b:read-only"],{templateId,csv}),"READ_ONLY");
  await denied(bulkPreview(users["b:admin"],{templateId,csv}),"NOT_FOUND");

  const prior=await bulkPreview(sender(),{templateId,csv});
  await workflow.saveDraft(source.owner,source.envelope.id,{
    version:source.envelope.version,title:"Updated synthetic source",routing:"parallel",fields:source.fields,recipients:[source.signer],
  });
  const requestKey=randomUUID();
  await denied(bulkConfirm(sender(),{templateId,csv,fingerprint:prior.fingerprint,requestKey}),"BATCH_REVIEW_REQUIRED");
  assert.deepEqual(await bulkHistory(sender()),[]);
  const preview=await bulkPreview(sender(),{templateId,csv});
  const request={templateId,csv,fingerprint:preview.fingerprint,requestKey};
  const [batch,replay]=await Promise.all([bulkConfirm(sender(),request),bulkConfirm(sender(),request)]);
  assert.equal(batch.id,replay.id);
  assert.equal(batch.entries.length,2);
  assert.notEqual(batch.entries[0].envelope_id,batch.entries[1].envelope_id);
  assert.ok(batch.entries.every(row=>row.state==="sent"&&row.delivery==="not_configured"));
  await denied(bulkConfirm(sender(),{...request,csv:csv.replace("Jordan Lee","Taylor Hart")}),"BATCH_CONFLICT");
  assert.deepEqual(await bulkHistory(users["a:other-sender"]),[]);
  assert.deepEqual(await bulkHistory(users["b:admin"]),[]);
  await denied(bulkHistory(users["b:read-only"]),"READ_ONLY");
  assert.equal((await bulkHistory(admin()))[0].id,batch.id);

  const ids=batch.entries.map(e=>e.envelope_id);
  const jobs=await getPool().query("SELECT payload FROM delivery_jobs WHERE kind='signing_request' AND envelope_id=ANY($1::uuid[])",[ids]);
  assert.equal(jobs.rowCount,2);
  const payloads=jobs.rows.map(r=>automation.unseal<{text:string}>(r.payload));
  const token=payloads[0].text.split("/sign/")[1];
  const view=await workflow.signingView({token}) as {documents:{id:string}[]};
  const otherId=(await getPool().query("SELECT id FROM documents WHERE envelope_id=ANY($1::uuid[]) AND id<>ALL($2::uuid[]) LIMIT 1",[ids,view.documents.map(d=>d.id)])).rows[0].id;
  await denied(workflow.signingDocument({token},otherId),"NOT_FOUND");
});

test("bulk history and confirmation replay honor current envelope read access",async()=>{
  const {template}=await oneSignerTemplate();
  const csv="name,email\nAvery Morgan,avery-batch@client.test\nJordan Lee,jordan-batch@client.test\nTaylor Hart,taylor-batch@client.test";
  const {fingerprint}=await bulkPreview(sender(),{templateId:template.id,csv});
  const request={templateId:template.id,csv,fingerprint,requestKey:randomUUID()};
  const batch=await bulkConfirm(sender(),request);
  assert.equal(batch.entries.length,3);
  const [reassigned,deleted,retained]=batch.entries;
  const newOwner=users["a:other-sender"];

  // Model a reassignment while keeping the original batch owner active.
  await getPool().query("UPDATE envelopes SET owner_id=$1 WHERE id=$2",[newOwner.userId,reassigned.envelope_id]);
  const envelope=await workflow.getEnvelope(sender(),deleted.envelope_id);
  await workflow.voidEnvelope(sender(),envelope.id,{version:envelope.version,reason:"Synthetic bulk test"});
  await f.lifecycle(admin(),{envelopeId:envelope.id,action:"delete",reason:"Synthetic bulk test"});

  const entryIds=(record:typeof batch)=>record.entries.map(entry=>entry.envelope_id);
  const historyBatch=async(p:Principal)=>{
    const record=(await bulkHistory(p)).find(record=>record.id===batch.id);
    assert.ok(record);
    return record;
  };
  const assertSenderEntries=async(expected:string[])=>{
    assert.deepEqual(entryIds(await historyBatch(sender())),expected);
    const replay=await bulkConfirm(sender(),request);
    assert.equal(replay.id,batch.id);
    assert.deepEqual(entryIds(replay),expected);
  };

  await assertSenderEntries([retained.envelope_id]);
  assert.deepEqual(entryIds(await historyBatch(admin())),entryIds(batch));
  await workflow.shareEnvelope(newOwner,reassigned.envelope_id,sender().userId);
  await assertSenderEntries([reassigned.envelope_id,retained.envelope_id]);
  await f.revokeShare(newOwner,reassigned.envelope_id,sender().userId);
  await assertSenderEntries([retained.envelope_id]);
});

const copyPerson=(email:string,gets:"signed"|"sent"|"both"="signed",name="")=>({id:randomUUID(),name,email,gets});
const saveCopies=(p:Principal,e:Awaited<ReturnType<typeof workflow.getEnvelope>>,copies:ReturnType<typeof copyPerson>[])=>workflow.saveDraft(p,e.id,{version:e.version,title:e.title,routing:e.routing,folder:e.folder,tags:e.tags,fields:e.fields,recipients:e.recipients.map(r=>({id:r.id,name:r.name,email:r.email,order:r.routing_order})),copies});
test("one PDF-only completion copy is issued, checked, revoked and renewed without signing authority",async()=>{
  const fixture=await makeDraft("sequential",true);
  const {e,owner,rs}=fixture;
  const configured=await saveCopies(owner,e,[copyPerson("Archive@client.test")]),copyId=configured.copies[0].id;
  assert.equal(configured.copies[0].email,"archive@client.test");
  assert.deepEqual((await getCompletionCopies(admin(),e.id)).copies.map(one=>[one.state,one.has]),[["waiting",null]]);
  await denied(getCompletionCopies(users["b:sender"],e.id),"NOT_FOUND");
  await denied(getCompletionCopies(users["a:other-sender"],e.id),"NOT_FOUND");
  await denied(changeCompletionCopy(users["b:read-only"],e.id,{action:"revoke",copyId}),"READ_ONLY");
  await denied(changeCompletionCopy(owner,e.id,{action:"revoke",copyId}),"COPY_UNAVAILABLE");await denied(changeCompletionCopy(owner,e.id,{action:"revoke",copyId:randomUUID()}),"NOT_FOUND");
  await denied(saveCopies(owner,e,[]),"VERSION_CONFLICT");
  const getJobs=async()=>(await getPool().query("SELECT * FROM delivery_jobs WHERE envelope_id=$1 AND kind='external_completion_copy' ORDER BY created_at",[e.id])).rows;
  assert.equal((await getJobs()).length,0);
  await workflow.sendEnvelope(owner,e.id,{version:configured.version,confirmed:true,expiresInDays:7});
  await denied(saveCopies(owner,{...configured,version:configured.version+1},[]),"FROZEN");
  const links=await workflow.verificationLinks(owner,e.id);
  const signingAccess=rs.map(r=>({token:links.links.find(link=>link.email===r.email)!.path.split("/").at(-1)!,code:r.accessCode}));
  const submissions=rs.map(r=>payload(fixture,r.id));
  for(const [i,access] of signingAccess.entries()){
    await workflow.consent(access);
    await workflow.submit(access,submissions[i]);
    assert.equal((await getJobs()).length,i);
  }
  const complete=await workflow.getEnvelope(owner,e.id);
  const receipt=complete.outputs.find(entry=>entry.kind==="receipt")!;
  const signerLinks=await workflow.verificationLinks(owner,e.id,"complete");
  const signerToken=signerLinks.links.find(link=>link.email===rs[0].email)!.path.split("/").at(-1)!;
  const signer={token:signerToken,code:rs[0].accessCode};
  const wrongCode={token:signerToken,code:"wrong-code"};
  await denied(workflow.completionView({token:signerToken}),"CODE_REQUIRED");
  await denied(workflow.completionView({token:signerToken},receipt.id),"CODE_REQUIRED");
  await denied(workflow.completionView(wrongCode),"CODE_INVALID");
  await denied(workflow.completionView(wrongCode,receipt.id),"CODE_INVALID");
  const signerView=await workflow.completionView(signer);
  assert.ok(signerView.outputs.some((entry:{id:string})=>entry.id===receipt.id));
  assert.equal((await workflow.completionView(signer,receipt.id)).kind,"receipt");
  await denied(workflow.completionView(wrongCode),"CODE_INVALID");
  await denied(workflow.completionView(wrongCode,receipt.id),"CODE_INVALID");
  await denied(workflow.completionView(wrongCode),"CODE_LOCKED");
  await denied(workflow.completionView(signer),"CODE_LOCKED");
  await denied(workflow.completionView(signer,receipt.id),"CODE_LOCKED");
  await denied(workflow.submit({...signingAccess[0],code:undefined},submissions[0]),"SIGNING_CLOSED");
  assert.deepEqual(await workflow.submit(signingAccess[0],submissions[0]),{state:"completed",idempotent:true});

  const reissued=await workflow.verificationLinks(owner,e.id,"complete");
  const reissuedToken=reissued.links.find(link=>link.email===rs[0].email)!.path.split("/").at(-1)!;
  assert.notEqual(reissuedToken,signerToken);
  await denied(workflow.completionView({...signer,token:reissuedToken}),"CODE_LOCKED");

  const routeToken=signerLinks.links.find(link=>link.email===rs[1].email)!.path.split("/").at(-1)!;
  const requestCompletion=(code?:string,outputId?:string)=>completionRoute(
    new Request(`${origin}/api/complete/${routeToken}${outputId?`?file=${outputId}`:""}`,{
      headers:code?{"x-access-code":code}:{},
    }),{params:Promise.resolve({token:routeToken})},
  );
  const pdf=complete.outputs.find(entry=>entry.kind==="signed_pdf")!;
  for(const outputId of [undefined,pdf.id,receipt.id]){
    for(const code of [undefined,"wrong-code"]){
      const response=await requestCompletion(code,outputId);
      assert.equal(response.status,401);
      assert.equal(response.headers.get("content-disposition"),null);
      assert.equal((await response.json()).outputs,undefined);
    }
  }
  const listing=await requestCompletion(rs[1].accessCode);
  assert.equal(listing.status,200);
  const {outputs}=await listing.json() as {outputs:{id:string;kind:string;size:number;sha256:string}[]};
  assert.equal(outputs.length,4);
  for(const output of [pdf,receipt]){
    const metadata=outputs.find(entry=>entry.id===output.id);
    assert.ok(metadata);
    assert.equal(metadata.kind,output.kind);
    const response=await requestCompletion(rs[1].accessCode,metadata.id);
    assert.equal(response.status,200);
    const bytes=Buffer.from(await response.arrayBuffer());
    assert.equal(hash(bytes),metadata.sha256);
    assert.equal(bytes.length,metadata.size);
  }

  const [job]=await getJobs();
  const token=automation.unseal(job.payload).text.match(/\/complete\/([\w-]+)/)?.[1];
  assert.ok(token);
  const view=await workflow.completionView({token});
  assert.equal(view.pdfsOnly,true);
  assert.equal(view.outputs.length,2);
  for(const output of view.outputs){
    const d=await workflow.completionView({token},output.id);
    assert.equal(d.kind,"signed_pdf");
    assert.equal(hash(d.bytes),output.sha256);
  }
  await denied(workflow.completionView({token},receipt.id),"NOT_FOUND");
  await denied(workflow.completionView({token},complete.documents[0].id),"NOT_FOUND");
  await denied(workflow.signingView({token}),"LINK_INVALID");
  await denied(changeCompletionCopy(admin(),e.id,{action:"renew",copyId}),"COPY_STILL_ACTIVE");
  await getPool().query("UPDATE completion_copies SET expires_at=clock_timestamp()-interval '1 second' WHERE envelope_id=$1",[e.id]);
  assert.equal((await getCompletionCopies(admin(),e.id)).copies[0].state,"expired");
  await denied(workflow.completionView({token}),"COMPLETION_LINK_INVALID");
  await changeCompletionCopy(admin(),e.id,{action:"renew",copyId});
  const jobs=await getJobs();
  assert.equal(jobs.length,2);
  const renewed=automation.unseal(jobs[1].payload).text.match(/\/complete\/([\w-]+)/)?.[1];
  assert.ok(renewed&&renewed!==token);
  assert.equal((await workflow.completionView({token:renewed})).outputs.length,2);
  await changeCompletionCopy(owner,e.id,{action:"revoke",copyId});
  await denied(workflow.completionView({token:renewed}),"COMPLETION_LINK_INVALID");
  assert.equal((await workflow.getEnvelope(owner,e.id)).state,"completed");
});

type FileEvent={event:string;actor:string;data:Record<string,unknown>};
const fileEvents=async(envelopeId:string)=>(await getPool().query<FileEvent>("SELECT event,actor,data FROM audit_events WHERE envelope_id=$1 AND event ~ '_(opened|downloaded)$' ORDER BY created_at,id",[envelopeId])).rows;
test("opening a file and downloading it are two entries for a sender, and a request that doesn't say which is a download",async()=>{
  const f1=await sent("parallel"),{owner,e}=f1,[first,second]=e.documents,cookie=await signIn(owner as typeof users[string]),marks=async()=>(await fileEvents(e.id)).map(one=>[one.event.replace("sender_",""),one.data.documentId===first.id?1:2,one.data.purpose??null]);
  const get=async(query:string,file=first.id,device="Fictional browser")=>{const answer=await envelopeResource(new Request(`${origin}/api/envelopes/${e.id}/documents?file=${file}${query}`,{headers:{cookie,"user-agent":device}}),{params:Promise.resolve({id:e.id,action:"documents"})});assert.equal(answer.status,200);assert.equal(hash(Buffer.from(await answer.arrayBuffer())),answer.headers.get("x-content-sha256"));return answer.headers.get("content-disposition")!.split(";")[0];};
  assert.equal(await get("&for=view"),"inline");assert.deepEqual(await marks(),[["opened",1,null]]);
  // Only the exact word opens. Everything else counts as a download, and the browser saves it.
  for(const query of ["","&for=","&for=download","&for=VIEW","&for=viewer","&for=view&for=download","&for=download&for=view"])assert.equal(await get(query),"attachment",query);
  assert.deepEqual(await marks(),[["opened",1,null],...Array.from({length:7},()=>["downloaded",1,"download"])]);
  // The same person, file and device within the hour is one entry. Another file, device or person is another one.
  const count=async()=>(await marks()).length;for(let i=0;i<3;i++)await get("&for=view");assert.equal(await count(),8);
  await get("&for=view",second.id);await get("&for=view",first.id,"Another fictional browser");await workflow.senderDocument(admin(),e.id,first.id,false,"view");assert.equal(await count(),11);
  await workflow.senderDocument(admin(),e.id,first.id);assert.deepEqual((await marks()).at(-1),["downloaded",1,"download"],"a call that doesn't say is a download");
  const third=await sent("parallel"),since=(minutes:number,documentId:string)=>getPool().query("INSERT INTO audit_events(company_id,envelope_id,actor,event,ip,ua,data,created_at) VALUES($1,$2,$3,'sender_opened',$4,$5,$6,now()-make_interval(mins=>$7))",[owner.companyId,third.e.id,owner.userId,owner.ip,owner.ua,JSON.stringify({documentId,sha256:third.e.documents.find(one=>one.id===documentId)!.sha256,kind:"original"}),minutes]);
  for(const [minutes,at] of [[59,0],[61,1]])await since(minutes,third.e.documents[at].id);for(const one of third.e.documents)await workflow.senderDocument(third.owner,third.e.id,one.id,false,"view");
  assert.deepEqual((await fileEvents(third.e.id)).map(one=>one.data.documentId),[third.e.documents[1].id,third.e.documents[0].id,third.e.documents[1].id],"an hour later it is a new entry");
});
test("signed files and copies: opening and downloading are two entries for the people who get them",async()=>{
  const fixture=await makeDraft("parallel"),{owner,rs}=fixture,[copy]=[copyPerson("copied@client.test","sent","Rui Costa")],e=await saveCopies(owner,fixture.e,[copy]);
  await workflow.sendEnvelope(owner,e.id,{version:e.version,confirmed:true,expiresInDays:7});
  const read=async(token:string,file:string|undefined,query="")=>{const answer=await completionRoute(new Request(`${origin}/api/complete/${token}${file?`?file=${file}${query}`:""}`,{headers:{"user-agent":"Fictional browser"}}),{params:Promise.resolve({token})});assert.equal(answer.status,200);return answer;};
  const how=async(token:string,file:string,query="")=>(await read(token,file,query)).headers.get("content-disposition")!.split(";")[0],mine=async(who:string)=>(await fileEvents(e.id)).filter(one=>one.actor===who).map(one=>[one.event,one.data.purpose??null]);
  const early=(await copyPersonLink(owner,e.id,copy.id)).url.split("/complete/")[1],before=await (await read(early,undefined)).json() as {outputs:{id:string;geometry:unknown[]}[]};
  assert.ok(before.outputs.every(one=>one.geometry.length===1));
  assert.equal(await how(early,before.outputs[0].id,"&for=view"),"inline");assert.equal(await how(early,before.outputs[0].id,"&for=view"),"inline");assert.equal(await how(early,before.outputs[0].id),"attachment");
  const copied=(await fileEvents(e.id)).map(one=>[one.event,one.data.purpose??null]);assert.deepEqual(copied,[["copy_opened",null],["copy_downloaded","download"]]);
  const links=await workflow.verificationLinks(owner,e.id);for(const r of rs){const access={token:links.links.find(link=>link.email===r.email)!.path.split("/").at(-1)!};for(const d of e.documents)await workflow.signingDocument(access,d.id);await workflow.consent(access);await workflow.submit(access,payload(fixture,r.id));}
  const done=await workflow.getEnvelope(owner,e.id),token=(await workflow.verificationLinks(owner,e.id,"complete")).links.find(link=>link.email===rs[0].email)!.path.split("/").at(-1)!,view=await (await read(token,undefined)).json() as {outputs:{id:string;kind:string;geometry?:{width:number}[]}[]};
  assert.deepEqual(view.outputs.map(one=>[one.kind,one.geometry?.length??0]).sort(),[["certificate",1],["receipt",0],["signed_pdf",1],["signed_pdf",1]]);
  const signed=view.outputs.find(one=>one.kind==="signed_pdf")!.id,signer=`completion:${rs[0].id}`;
  assert.equal(await how(token,signed,"&for=view"),"inline");assert.equal(await how(token,signed),"attachment");assert.deepEqual(await mine(signer),[["completion_opened",null],["completion_downloaded","download"]]);
  await workflow.senderDocument(owner,e.id,signed,true,"view");await workflow.senderDocument(owner,e.id,signed,true);
  // The activity names the file and the person. Outside people have their address with them, colleagues don't.
  const events=(await workflow.getEnvelopeActivity(owner,e.id,null)).events,last=(event:string)=>{const one=events.find(entry=>entry.event===event)!;return [one.actor_name,one.actor_email,one.file];},name=done.outputs.find(one=>one.id===signed)!.name;
  assert.deepEqual(last("completion_opened"),["Avery Morgan",rs[0].email,name]);assert.deepEqual(last("copy_opened"),["Rui Costa","copied@client.test",e.documents.find(one=>one.id===before.outputs[0].id)!.name]);
  assert.deepEqual(last("sender_opened"),["Synthetic sender",null,name]);assert.ok(!JSON.stringify(events).includes("@qa.test"),"a colleague's address is in the activity");
  // The signers' own receipt still says nothing about what the sender did.
  const receipt=await (await read(token,view.outputs.find(one=>one.kind==="receipt")!.id)).text();assert.doesNotMatch(receipt,/sender_(opened|downloaded)/);
});
test("an entry from before opening and downloading were told apart stays as it is",async()=>{
  const {owner,e}=await makeDraft("parallel"),data={documentId:e.documents[0].id,sha256:e.documents[0].sha256,kind:"original"};
  await transaction(c=>workflow.audit(c,{company_id:owner.companyId,id:e.id},owner,"sender_downloaded",data));
  const entry=(await workflow.getEnvelopeActivity(owner,e.id,null)).events.find(one=>one.event==="sender_downloaded")!;assert.deepEqual(entry.data,data);assert.equal(entry.file,e.documents[0].name);assert.equal(activityRow(entry as unknown as Parameters<typeof activityRow>[0]).what,"Opened or downloaded a file");
});
test("people who only get a copy get it when it is sent, when everyone has signed, or both times",async()=>{
  const fixture=await makeDraft("sequential"),{owner,rs}=fixture,people=[copyPerson("sent@client.test","sent","Rui Costa"),copyPerson("signed@client.test"),copyPerson("both@client.test","both")],[early,late,both]=people;
  const own:Field={...fixture.fields.find(one=>one.type==="signature")!,id:randomUUID(),type:"text",x:60,y:40,width:160,height:24,value:"$5,000"};
  const withText=await workflow.saveDraft(owner,fixture.e.id,{version:fixture.e.version,title:fixture.e.title,routing:"sequential",fields:[...fixture.fields,own],recipients:rs.map(r=>({id:r.id,name:r.name,email:r.email,order:r.order}))}),e=await saveCopies(owner,withText,people);
  assert.deepEqual(e.copies.map(one=>[one.name,one.gets]),[["Rui Costa","sent"],["","signed"],["","both"]]);
  const mail=async()=>(await getPool().query("SELECT kind,payload,status FROM delivery_jobs WHERE envelope_id=$1 AND kind IN ('sent_copy','external_completion_copy') ORDER BY created_at",[e.id])).rows.map(row=>({kind:row.kind,status:row.status,...automation.unseal(row.payload)}));
  const states=async()=>(await getCompletionCopies(owner,e.id)).copies.map(one=>[one.state,one.has]),open=(url:string,file?:string)=>workflow.completionView({token:url.split("/complete/")[1]},file) as Promise<any>;
  await workflow.sendEnvelope(owner,e.id,{version:e.version,confirmed:true,expiresInDays:7});
  const first=await mail();assert.deepEqual(first.map(one=>one.email),["sent@client.test","both@client.test"]);assert.match(first[0].text,/^Synthetic sender sent “.*” to Avery Morgan and Jordan Lee to sign\. This is your copy\. You don’t have to do anything\.\n\nhttp/);assert.match(renderEmail(first[0]).text,/View documents: http/);
  assert.deepEqual(await states(),[["active","sent"],["waiting",null],["active","sent"]]);
  // As sent: with the sender's own text, without anybody's answers, and with checksums that hold for the download.
  const view=await open(first[0].actionUrl);assert.deepEqual([view.asSent,view.sender,view.outputs.map((one:{name:string})=>one.name)],[true,"Synthetic sender",e.documents.map(one=>one.name)]);
  const texts=[];for(const output of view.outputs){const file=await open(first[0].actionUrl,output.id);assert.equal(hash(file.bytes),output.sha256);assert.equal(file.bytes.length,output.size);texts.push((await pdfTextItems(file.bytes)).map(item=>item.text).join(" "));}
  assert.ok(texts.join(" ").includes("$5,000"));await denied(open(first[0].actionUrl,rs[0].id),"NOT_FOUND");
  for(const action of ["signingView","consent"] as const)await denied(workflow[action]({token:first[0].actionUrl.split("/complete/")[1]}),"LINK_INVALID");
  // The sender passes the same link on when no email went out, and can stop it.
  assert.equal((await copyPersonLink(owner,e.id,early.id)).url,first[0].actionUrl);await denied(copyPersonLink(owner,e.id,late.id),"COPY_UNAVAILABLE");await denied(copyPersonLink(users["b:sender"],e.id,early.id),"NOT_FOUND");
  await changeCompletionCopy(owner,e.id,{action:"revoke",copyId:early.id});await denied(open(first[0].actionUrl),"COMPLETION_LINK_INVALID");await denied(copyPersonLink(owner,e.id,early.id),"COPY_UNAVAILABLE");
  await changeCompletionCopy(owner,e.id,{action:"renew",copyId:early.id});const again=(await mail()).at(-1)!;assert.equal(again.kind,"sent_copy");await denied(open(first[0].actionUrl),"COMPLETION_LINK_INVALID");assert.equal((await open(again.actionUrl)).asSent,true);
  const links=await workflow.verificationLinks(owner,e.id),answers=(id:string)=>{const {[own.id]:_,...values}=payload(fixture,id).values as Record<string,string|boolean>;return {...payload(fixture,id),values};};
  for(const r of rs){const access={token:links.links.find(link=>link.email===r.email)!.path.split("/").at(-1)!};await workflow.consent(access);await workflow.submit(access,answers(r.id));}
  const last=(await mail()).filter(one=>one.kind==="external_completion_copy");assert.deepEqual(last.map(one=>one.email),["signed@client.test","both@client.test"]);
  assert.deepEqual(await states(),[["active","sent"],["active","signed"],["active","signed"]]);
  // The first link of someone who gets both shows the signed files now; the others keep what they were promised.
  for(const url of [last[1].actionUrl,first[1].actionUrl]){const signed=await open(url);assert.equal(signed.pdfsOnly,true);assert.ok(signed.outputs.every((one:{kind:string})=>one.kind==="signed_pdf"));}
  assert.equal((await open(again.actionUrl)).asSent,true);
  // Stopping covers both links, and a new one does not bring the old ones back.
  await changeCompletionCopy(owner,e.id,{action:"revoke",copyId:both.id});await changeCompletionCopy(owner,e.id,{action:"renew",copyId:both.id});for(const url of [last[1].actionUrl,first[1].actionUrl])await denied(open(url),"COMPLETION_LINK_INVALID");assert.equal((await open((await mail()).at(-1)!.actionUrl)).pdfsOnly,true);
});
test("a copy that was stopped before the end is not sent, and a voided envelope shows its documents to nobody",async()=>{
  const start=async()=>{const fixture=await makeDraft("parallel"),both=copyPerson("both@client.test","both"),e=await saveCopies(fixture.owner,fixture.e,[both]);await workflow.sendEnvelope(fixture.owner,e.id,{version:e.version,confirmed:true,expiresInDays:7});return {...fixture,e,both,url:(await copyPersonLink(fixture.owner,e.id,both.id)).url};};
  const a=await start(),links=await workflow.verificationLinks(a.owner,a.e.id);await changeCompletionCopy(a.owner,a.e.id,{action:"revoke",copyId:a.both.id});
  for(const r of a.rs){const access={token:links.links.find(link=>link.email===r.email)!.path.split("/").at(-1)!};await workflow.consent(access);await workflow.submit(access,payload(a,r.id));}
  assert.equal((await getPool().query("SELECT 1 FROM delivery_jobs WHERE envelope_id=$1 AND kind='external_completion_copy'",[a.e.id])).rowCount,0);assert.deepEqual((await getCompletionCopies(a.owner,a.e.id)).copies.map(one=>one.state),["revoked"]);
  const b=await start(),now=await workflow.getEnvelope(b.owner,b.e.id);await workflow.voidEnvelope(b.owner,b.e.id,{version:now.version,reason:"Wrong file"});
  await denied(workflow.completionView({token:b.url.split("/complete/")[1]}),"COMPLETION_UNAVAILABLE");assert.deepEqual((await getCompletionCopies(b.owner,b.e.id)).copies.map(one=>one.state),["closed"]);await denied(copyPersonLink(b.owner,b.e.id,b.both.id),"COPY_UNAVAILABLE");
});

async function claimToken(receipt:string|undefined) {
  assert.ok(receipt);
  const job=(await getPool().query("SELECT * FROM delivery_jobs WHERE event_key=$1",[`signing-start:${receipt}`])).rows[0];
  const token=automation.unseal(job.payload).text.match(/\/start\/verify\/([\w-]+)/)?.[1];
  assert.ok(token);
  return {token,job};
}

test("public start verifies one private envelope per mailbox proof and respects expiry, publisher and publication state",async context=>{
  const source=await oneSignerTemplate();
  const publication={action:"publish",templateId:source.template.id,title:"Synthetic onboarding packet"};
  await denied(managePublication(sender(),publication),"ADMIN_REQUIRED");
  await denied(managePublication(users["b:admin"],publication),"NOT_FOUND");
  const [link]=await managePublication(admin(),publication);
  assert.equal((await listPublications(admin()))[0].id,link.id);
  await denied(managePublication(users["b:admin"],{action:"disable",linkId:link.id}),"NOT_FOUND");
  await transaction(async c=>{
    await c.query("SELECT id FROM published_signing_links WHERE id=$1 FOR UPDATE",[link.id]);
    let timer:ReturnType<typeof setTimeout>|undefined;
    try {
      const deadline=new Promise<never>((_,reject)=>{
        timer=setTimeout(()=>reject(new Error("Title lookup did not finish while the publication row was locked")),5000);
      });
      assert.deepEqual(await Promise.race([publicSigningPage(link.id,{}),deadline]),{title:publication.title});
    } finally {
      clearTimeout(timer);
    }
  });
  const otherAdmin=users["b:admin"];
  const otherSource=await oneSignerTemplate(otherAdmin);
  const otherPublication={action:"publish",templateId:otherSource.template.id,title:"Synthetic second onboarding packet"};
  const [otherLink]=await managePublication(otherAdmin,otherPublication);
  const limitedIp="192.0.2.7";
  const freshIp="192.0.2.8";
  const anotherIp="192.0.2.9";
  const titleBudgetKey=hash(`public-signing-page:${limitedIp}`);
  const freshKey=hash(`public-signing-page:${freshIp}`);
  const anotherKey=hash(`public-signing-page:${anotherIp}`);
  const priorProxyTrust=process.env.TRUST_PROXY_IP;
  const titleRequest=(id:string, ip?:string, hint?:string)=>publicSigningRoute(new Request(origin+"/api/public-signing/start/"+id+(hint?`?hint=${hint}`:''),{
    headers:ip?{"x-forwarded-for":ip}:{},
  }),{params:Promise.resolve({action:"start",token:id})});
  try {
    delete process.env.TRUST_PROXY_IP;
    const before=(await getPool().query("SELECT count(*)::int AS count FROM request_limits")).rows[0].count;
    const unknown=await titleRequest(randomUUID());
    assert.equal(unknown.status,410);
    assert.equal((await getPool().query("SELECT count(*)::int AS count FROM request_limits")).rows[0].count,before);
    assert.deepEqual(await (await titleRequest(link.id.toUpperCase())).json(),{title:publication.title});
    const workspaceCookie=await signIn(admin());
    const unknownIds:string[]=[randomUUID(),randomUUID(),randomUUID()];
    const waiting=Promise.withResolvers<void>(),saturated=Promise.withResolvers<void>();
    const publicationProbe=Promise.withResolvers<void>(),releasePublication=Promise.withResolvers<void>();
    let heldPublication:string|undefined;
    const probeReleases=new Map(unknownIds.map(id=>[id,Promise.withResolvers<void>()]));
    const pool=getPool(),query=pool.query.bind(pool);
    let lookups=0;
    const held=context.mock.method(pool,"query",(statement:unknown,values?:unknown[])=>{
      if(heldPublication&&typeof statement==='string'&&statement.startsWith('SELECT id FROM published_signing_links')
        &&values?.[0]===heldPublication){
        publicationProbe.resolve();
        return releasePublication.promise.then(()=>Reflect.apply(query,pool,[statement,values]));
      }
      if(typeof statement==="string"&&statement.startsWith("SELECT id FROM published_signing_links")
        && unknownIds.includes(values?.[0] as string)){
        return pool.connect().then(async client=>{
          try {
            if(++lookups===2)waiting.resolve();
            if(lookups===3)saturated.resolve();
            await probeReleases.get(String(values?.[0]))!.promise;
            return await client.query(statement,values);
          } finally {
            client.release();
          }
        });
      }
      return Reflect.apply(query,pool,[statement,values]);
    });
    const unresolved=unknownIds.slice(0,2).map(id=>titleRequest(id));
    try {
      await Promise.race([waiting.promise,Promise.all(unresolved).then(()=>assert.fail("Expected the fixture lookups to wait"))]);
      const opened=await titleRequest(otherLink.id);
      assert.equal(opened.status,200);
      assert.deepEqual(await opened.json(),{title:otherPublication.title});
      unresolved.push(titleRequest(unknownIds[2]));
      await Promise.race([saturated.promise,unresolved[2].then(()=>assert.fail("Expected a third probe to hold a connection"))]);
      const extra=await titleRequest(randomUUID());
      assert.equal(extra.status,503);
      assert.equal((await extra.json()).code,"SIGNING_BUSY");
      const known=await titleRequest(otherLink.id);
      assert.equal(known.status,200);
      assert.deepEqual(await known.json(),{title:otherPublication.title});
      process.env.TRUST_PROXY_IP="1";
      const gate=new Client({connectionString:process.env.DATABASE_URL});
      let admittedTitle:Promise<Response>|undefined;
      try {
        await gate.connect();
        await gate.query("INSERT INTO request_limits(key,count) VALUES($1,1) ON CONFLICT DO NOTHING",[freshKey]);
        await gate.query("BEGIN");
        await gate.query("SELECT key FROM request_limits WHERE key=$1 FOR UPDATE",[freshKey]);
        admittedTitle=titleRequest(otherLink.id,freshIp);
        const deadline=Date.now()+3000;
        let blocked=false;
        while(!blocked&&Date.now()<deadline){
          const {rows:[row]}=await gate.query<{waiting:boolean}>(
            "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))) AS waiting",
          );
          blocked=row.waiting;
          if(!blocked)await new Promise(resolve=>setTimeout(resolve,10));
        }
        assert.ok(blocked,"One identified title lookup shares the available database budget");
        const busy=await titleRequest(link.id,anotherIp);
        assert.equal(busy.status,503);
        assert.equal((await busy.json()).code,"SIGNING_BUSY");
        const workspace=await workspaceRoute(new Request(origin+"/api/workspace",{headers:{cookie:workspaceCookie}}));
        assert.equal(workspace.status,200);
      } finally {
        await gate.end();
        if(admittedTitle)assert.equal((await admittedTitle).status,200);
      }
      delete process.env.TRUST_PROXY_IP;
      const now=Date.now.bind(Date);
      const ageOut=context.mock.method(Date,'now',()=>now()+6*60_000);
      try {
        assert.ok(link.titleHint);
        const waitingProbes=Array.from({length:4},()=>titleRequest(randomUUID()));
        await new Promise<void>(resolve=>setImmediate(resolve));
        const legacyAddress="legacy-title-contention@example.test";
        const legacyStart=await publicSigningAction(new Request(origin+"/api/public-signing/start/"+link.id,{
          method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},
          body:JSON.stringify({name:"Legacy signing visitor",email:legacyAddress}),
        }),{params:Promise.resolve({action:"start",token:link.id})});
        assert.equal(legacyStart.status,202);
        const {receipt}=await legacyStart.json();
        assert.ok(receipt);
        assert.equal((await pool.query("SELECT email FROM signing_link_claims WHERE id=$1",[receipt])).rows[0].email,legacyAddress);
        const coldPublished=await titleRequest(link.id,undefined,link.titleHint);
        assert.equal(coldPublished.status,200);
        assert.deepEqual(await coldPublished.json(),{title:publication.title});
        assert.deepEqual((await Promise.all(waitingProbes)).map(response=>response.status),[503,503,503,503]);

        heldPublication=otherLink.id;
        const uncached=titleRequest(otherLink.id);
        probeReleases.get(unknownIds[0])!.resolve();
        await Promise.race([publicationProbe.promise,uncached.then(()=>assert.fail('The publication probe should be held'))]);
        assert.ok(otherLink.titleHint);
        const signedWhileProbing=await titleRequest(otherLink.id,undefined,otherLink.titleHint);
        assert.equal(signedWhileProbing.status,200);
        assert.deepEqual(await signedWhileProbing.json(),{title:otherPublication.title});
        releasePublication.resolve();
        const completed=await uncached;
        assert.equal(completed.status,200);
        assert.deepEqual(await completed.json(),{title:otherPublication.title});
      } finally {ageOut.mock.restore();}
    } finally {
      releasePublication.resolve();
      for(const probe of probeReleases.values())probe.resolve();
      held.mock.restore();
      await Promise.allSettled(unresolved);
    }
    assert.deepEqual((await Promise.all(unresolved)).map(result=>result.status),[410,410,410]);
    await getPool().query("DELETE FROM request_limits WHERE key=$1",[freshKey]);
    process.env.TRUST_PROXY_IP="1";
    const pendingTitles: Promise<Response>[]=[];
    try {
      await transaction(async gate=>{
        await gate.query("LOCK TABLE templates IN ACCESS EXCLUSIVE MODE");
        const waiters=async(expected:number)=>{
          const deadline=Date.now()+3000;
          let blocked=0;
          while(Date.now()<deadline) {
            const {rows:[row]}=await gate.query<{count:number}>(
              "SELECT count(DISTINCT pid)::int AS count FROM pg_locks WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))",
            );
            blocked=row.count;
            if(blocked===expected)break;
            await new Promise(resolve=>setTimeout(resolve,10));
          }
          return blocked;
        };
        pendingTitles.push(titleRequest(link.id),titleRequest(link.id));
        assert.equal(await waiters(1),1,"Anonymous visitors to the same link share one title lookup");
        pendingTitles.push(titleRequest(link.id,freshIp));
        assert.equal(await waiters(2),2,"An identified visitor has a separate slot");
        const busy=await titleRequest(otherLink.id,anotherIp);
        assert.equal(busy.status,503);
        assert.equal((await busy.json()).code,"SIGNING_BUSY");
        pendingTitles.push(titleRequest(otherLink.id,anotherIp));
        pendingTitles.push(titleRequest(link.id));
        await new Promise<void>(resolve=>setImmediate(resolve));
      });
      const resolved=await Promise.all(pendingTitles);
      assert.deepEqual(resolved.map(response=>response.status),[200,200,200,200,200]);
      assert.deepEqual(await Promise.all(resolved.slice(0,2).map(response=>response.json())),[
        {title:publication.title},{title:publication.title},
      ]);
      assert.deepEqual(await resolved[3].json(),{title:otherPublication.title});
      assert.deepEqual(await resolved[4].json(),{title:publication.title});
    } finally {
      await Promise.allSettled(pendingTitles);
    }
    process.env.TRUST_PROXY_IP="1";
    await getPool().query("INSERT INTO request_limits(key,count) VALUES($1,60) ON CONFLICT(key) DO UPDATE SET count=60,window_start=clock_timestamp()",[titleBudgetKey]);
    let overBudget: Promise<Response> | undefined;
    try {
      await transaction(async gate=>{
        await gate.query("SELECT key FROM request_limits WHERE key=$1 FOR UPDATE",[titleBudgetKey]);
        overBudget=titleRequest(link.id,limitedIp);
        const deadline=Date.now()+3000;
        let blocked=false;
        while (Date.now()<deadline && !blocked) {
          const {rows:[row]}=await gate.query<{waiting:boolean}>(
            "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))) AS waiting",
          );
          blocked=row.waiting;
          if (!blocked) await new Promise(resolve=>setTimeout(resolve,10));
        }
        assert.ok(blocked,"The first client's rate check is in flight");
        const duplicate=await titleRequest(link.id,limitedIp);
        assert.equal(duplicate.status,503);
        const accessible=await titleRequest(otherLink.id,freshIp);
        assert.equal(accessible.status,200);
        assert.deepEqual(await accessible.json(),{title:otherPublication.title});
      });
      const blocked=await overBudget;
      assert.ok(blocked);
      assert.equal(blocked.status,429);
      assert.equal((await blocked.json()).code,"RATE_LIMIT");
    } finally {
      await overBudget;
    }
    assert.deepEqual(await publicSigningPage(otherLink.id,{}),{title:otherPublication.title});
  } finally {
    if(priorProxyTrust===undefined)delete process.env.TRUST_PROXY_IP;
    else process.env.TRUST_PROXY_IP=priorProxyTrust;
    await getPool().query("DELETE FROM request_limits WHERE key=ANY($1::text[])",[[titleBudgetKey,freshKey,anotherKey]]);
  }
  const first={name:"Intake Avery",email:"first@client.test"};
  const queued=await requestSigningVerification(link.id,first,{});
  assert.equal(queued.status,"verification_only");
  assert.deepEqual(await requestSigningVerification(link.id,first,{}),{status:"verification_only"});
  assert.deepEqual(await requestSigningVerification(link.id,first,{}),{status:"verification_only"});
  await denied(requestSigningVerification(link.id,first,{}),"RATE_LIMIT");
  const initial=await claimToken(queued.receipt);
  assert.equal(await transaction(c=>automation.deliveryEligibility(c,initial.job,automation.unseal(initial.job.payload))),"eligible");
  assert.equal((await getPool().query("SELECT envelope_id FROM signing_link_claims WHERE id=$1",[queued.receipt])).rows[0].envelope_id,null);
  const results=await Promise.allSettled([redeemSigningVerification(initial.token,{}),redeemSigningVerification(initial.token,{})]);
  const success=results.find(result=>result.status==="fulfilled");
  const rejection=results.find(result=>result.status==="rejected");
  assert.equal(rejection?.reason.code,"VERIFICATION_INVALID");
  assert.ok(success);
  const access={token:success.value.path.split("/").at(-1)!};
  assert.notEqual(access.token,initial.token);
  await denied(workflow.signingView({token:initial.token}),"LINK_INVALID");
  const view=await workflow.signingView(access);
  assert.equal(view.recipient.email,first.email);
  assert.equal(view.documents.length,2);
  await denied(workflow.getEnvelope(sender(),view.id),"NOT_FOUND");
  await denied(workflow.getEnvelope(users["b:admin"],view.id),"NOT_FOUND");
  assert.equal((await workflow.getEnvelope(admin(),view.id)).owner_id,admin().userId);
  // This person confirmed the address, so nobody else may put another one in its place.
  const started=await workflow.getEnvelope(admin(),view.id);assert.equal(started.started_by_signer,true);
  await denied(f.correctRecipient(admin(),{envelopeId:view.id,recipientId:started.recipients[0].id,name:"Casey Stone",email:"casey@client.test"}),"STARTED_BY_SIGNER");
  assert.equal((await getPool().query("SELECT count(*)::int AS n FROM delivery_jobs WHERE envelope_id=$1 AND kind='signing_request'",[view.id])).rows[0].n,0);

  const expired=await requestSigningVerification(link.id,{name:"Expired Lee",email:"expired@client.test"},{});
  const expiredToken=await claimToken(expired.receipt);
  await getPool().query("UPDATE signing_link_claims SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[expired.receipt]);
  await denied(redeemSigningVerification(expiredToken.token,{}),"VERIFICATION_INVALID");
  const pending=await requestSigningVerification(link.id,{name:"Disabled Lee",email:"disabled@client.test"},{});
  const pendingToken=await claimToken(pending.receipt);
  await managePublication(admin(),{action:"disable",linkId:link.id});
  await denied(publicSigningPage(link.id,{}),"SIGNING_LINK_CLOSED");
  await denied(redeemSigningVerification(pendingToken.token,{}),"SIGNING_LINK_CLOSED");
  assert.equal(await transaction(c=>automation.deliveryEligibility(c,pendingToken.job,automation.unseal(pendingToken.job.payload))),"cancelled");
  await workflow.consent(access);
  await workflow.submit(access,{idempotencyKey:randomUUID(),values:Object.fromEntries(view.fields.map((field:Field)=>[field.id,field.type==="date"?today:"Intake Avery"]))});
  assert.equal((await workflow.getEnvelope(admin(),view.id)).state,"completed");

  const [republished]=await managePublication(admin(),publication);
  assert.equal(republished.id,link.id);
  await denied(redeemSigningVerification(pendingToken.token,{}),"VERIFICATION_INVALID");
  const suspended=await requestSigningVerification(link.id,{name:"Suspended Lee",email:"suspended@client.test"},{});
  const suspendedToken=await claimToken(suspended.receipt);
  const colleague=users["a:other-sender"];
  await workflow.changeMember(admin(),{memberId:colleague.memberId,role:"admin",active:true});
  await workflow.changeMember(colleague,{memberId:admin().memberId,role:"admin",active:false});
  try {
    await denied(publicSigningPage(link.id,{}),"SIGNING_LINK_CLOSED");
    await denied(redeemSigningVerification(suspendedToken.token,{}),"SIGNING_LINK_CLOSED");
    assert.equal(await transaction(c=>automation.deliveryEligibility(c,suspendedToken.job,automation.unseal(suspendedToken.job.payload))),"cancelled");
  } finally {
    await workflow.changeMember(colleague,{memberId:admin().memberId,role:"admin",active:true});
    await workflow.changeMember(admin(),{memberId:colleague.memberId,role:"sender",active:true});
  }
  await denied(publicSigningPage(link.id,{}),"SIGNING_LINK_CLOSED");
  await managePublication(admin(),publication);
  await denied(redeemSigningVerification(suspendedToken.token,{}),"VERIFICATION_INVALID");
  const stale=await requestSigningVerification(link.id,{name:"Stale Lee",email:"stale@client.test"},{});
  const staleToken=await claimToken(stale.receipt);
  await workflow.saveDraft(source.owner,source.envelope.id,{
    version:source.envelope.version,title:"New revision",routing:"parallel",fields:source.fields,recipients:[source.signer],
  });
  await denied(publicSigningPage(link.id,{}),"SIGNING_LINK_CLOSED");
  await denied(redeemSigningVerification(staleToken.token,{}),"SIGNING_LINK_CLOSED");
  const a=await backupExport(admin()),b=await backupExport(users["b:admin"]);
  assert.ok(a.tables.signing_link_claims.some(row=>row.id===queued.receipt));
  assert.ok(a.tables.bulk_send_entries.length&&a.tables.completion_copies.length);
  assert.equal(b.tables.signing_link_claims.length,0);
  assert.equal(b.tables.bulk_send_entries.length,0);
  assert.equal(b.tables.completion_copies.length,0);
});

test("template reuse, bulk confirmation and public redemption reject a deleted source without copying files",async()=>{
  const docx={name:"Synthetic template.docx",bytes:await realDocx("Synthetic template source")};
  const {template,envelope,signer}=await oneSignerTemplate(sender(),docx);
  const templateId=template.id;
  const csv="name,email\nAvery Morgan,deleted-template-batch@client.test";
  const {fingerprint}=await bulkPreview(sender(),{templateId,csv});
  assert.ok(fingerprint);
  const link=(await managePublication(admin(),{action:"publish",templateId,title:"Synthetic template signing link"}))
    .find(publication=>publication.template_id===templateId);
  assert.ok(link);
  const {receipt}=await requestSigningVerification(link.id,{name:"Synthetic signer",email:"deleted-template-intake@client.test"},{});
  const {token}=await claimToken(receipt);

  const totals=async()=>(await getPool().query(
    `SELECT count(DISTINCT e.id)::int AS envelopes,count(d.id)::int AS documents,count(s.document_id)::int AS sources
     FROM envelopes e LEFT JOIN documents d ON d.envelope_id=e.id
     LEFT JOIN source_files s ON s.document_id=d.id WHERE e.company_id=$1`,
    [sender().companyId],
  )).rows[0];
  const before=await totals();
  await f.lifecycle(admin(),{envelopeId:envelope.id,action:"delete",reason:"Synthetic source deletion"});

  await denied(f.useTemplate(sender(),{
    templateId,title:"Synthetic template reuse",
    assignments:[{roleId:signer.id,name:"Synthetic signer",email:"deleted-template-reuse@client.test"}],
  }),"TEMPLATE_UNAVAILABLE");
  await denied(bulkConfirm(sender(),{templateId,csv,fingerprint,requestKey:randomUUID()}),"TEMPLATE_UNAVAILABLE");
  await denied(redeemSigningVerification(token,{}),"SIGNING_LINK_CLOSED");
  assert.deepEqual(await totals(),before);
  const claim=(await getPool().query("SELECT used_at,envelope_id FROM signing_link_claims WHERE id=$1",[receipt])).rows[0];
  assert.deepEqual(claim,{used_at:null,envelope_id:null});
});

test("draft copy accepts documents only from its source envelope",async()=>{
  const source=await oneSignerTemplate();
  const other=await makeDraft("parallel");
  const title=`Synthetic scoped copy ${randomUUID()}`;
  const assignments=[{roleId:source.signer.id,name:"Synthetic signer",email:"scoped-copy@client.test",order:1}];
  // A document returned for the copy must be owned by the specified source.
  await denied(transaction(c=>f.copyTemplateDraft(c,source.owner,source.envelope.id,title,{
    routing:"parallel",documents:[other.e.documents[0].id],fields:[],
  },assignments)),"SOURCE_INVALID");
  assert.equal((await getPool().query("SELECT id FROM envelopes WHERE company_id=$1 AND title=$2",[source.owner.companyId,title])).rowCount,0);
});

test("public signing redemptions share company storage and respect verified mailbox limits",async()=>{
  const publisher=users["b:admin"];
  const docx={name:"Synthetic.docx",bytes:await realDocx("Synthetic intake fixture")};
  const source=await oneSignerTemplate(publisher,docx);
  const other=await oneSignerTemplate(publisher,docx);
  const first=(await managePublication(publisher,{action:"publish",templateId:source.template.id,title:"First synthetic link"}))
    .find(link=>link.template_id===source.template.id)!;
  const second=(await managePublication(publisher,{action:"publish",templateId:other.template.id,title:"Second synthetic link"}))
    .find(link=>link.template_id===other.template.id)!;
  const totals=async()=>(await getPool().query(
    `SELECT count(DISTINCT e.id)::int AS envelopes,count(d.id)::int AS documents,count(s.document_id)::int AS sources,
      coalesce(sum(octet_length(d.original)+octet_length(d.signing)+coalesce(octet_length(s.bytes),0)),0) AS bytes
     FROM envelopes e LEFT JOIN documents d ON d.envelope_id=e.id LEFT JOIN source_files s ON s.document_id=d.id
     WHERE e.company_id=$1`,[publisher.companyId],
  )).rows[0];
  const initial=await totals();
  const storedBytes=async(envelopeId:string)=>(await getPool().query<{bytes:number}>(
    `SELECT sum(octet_length(d.original)+octet_length(d.signing)+coalesce(octet_length(s.bytes),0))::int AS bytes
     FROM documents d LEFT JOIN source_files s ON s.document_id=d.id WHERE d.envelope_id=$1`,[envelopeId],
  )).rows[0].bytes;
  const firstBytes=await storedBytes(source.envelope.id);
  const secondBytes=await storedBytes(other.envelope.id);
  const copiedBytes=Math.max(firstBytes,secondBytes);
  const limits={copiedBytes,companyBytes:firstBytes+copiedBytes,mailboxClaims:1};
  const issue=async(linkId:string,email:string)=>{
    const {receipt}=await requestSigningVerification(linkId,{name:"Synthetic signer",email},{});
    return {receipt,token:(await claimToken(receipt)).token};
  };
  const mailbox="intake@client.test";
  const accepted=await issue(first.id,mailbox);
  await denied(redeemSigningVerification(accepted.token,{},{...limits,copiedBytes:firstBytes-1}),"SIGNING_COPY_LIMIT");
  assert.deepEqual(await totals(),initial);
  await redeemSigningVerification(accepted.token,{},limits);

  // Prepare each claim before testing concurrent redemption below.
  const repeat=await issue(first.id,mailbox);
  const winner=await issue(first.id,"first@client.test");
  const competitor=await issue(second.id,"second@client.test");
  const claims=[repeat,winner,competitor];
  const expired=await issue(first.id,"expired-budget@client.test");
  const cancelled=await issue(first.id,"cancelled-budget@client.test");
  await getPool().query("UPDATE signing_link_claims SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[expired.receipt]);
  await getPool().query("UPDATE signing_link_claims SET cancelled_at=clock_timestamp() WHERE id=$1",[cancelled.receipt]);

  const pending:Promise<unknown>[]=[];
  const track=<T>(action:Promise<T>)=>{
    pending.push(action);
    void action.catch(()=>{});
    return action;
  };
  const waitFor=async<T>(check:()=>Promise<T|undefined>,message:string)=>{
    const deadline=Date.now()+10_000;
    do {
      const result=await check();
      if(result!==undefined)return result;
      await new Promise(resolve=>setTimeout(resolve,20));
    } while(Date.now()<deadline);
    assert.fail(message);
  };
  try {
    await transaction(async gate=>{
      // Pause the first redemption after it locks the company and before it copies.
      const {rows:[{pid:gatePid}]}=await gate.query(
        "SELECT pg_backend_pid() AS pid FROM published_signing_links WHERE id=$1 FOR UPDATE",[first.id],
      );
      const blockedBy=async(pid:number)=>(await gate.query<{pid:number}>(
        "SELECT DISTINCT pid FROM pg_locks WHERE NOT granted AND $1::int=ANY(pg_blocking_pids(pid))",[pid],
      )).rows[0]?.pid;
      track(redeemSigningVerification(winner.token,{},limits));
      const winnerPid=await waitFor(()=>blockedBy(gatePid),"The first redemption must wait on its publication.");

      // Ineligible proofs must finish while the company and first publication are locked.
      let rejected=false;
      const invalidProofs=[accepted,expired,cancelled].map(({token})=>
        track(denied(redeemSigningVerification(token,{},limits),"VERIFICATION_INVALID")));
      const rejection=track(Promise.all(invalidProofs).finally(()=>{rejected=true;}));
      await waitFor(async()=>rejected||undefined,"Used, expired and cancelled proofs must bypass the company lock.");
      await rejection;

      track(denied(redeemSigningVerification(competitor.token,{},limits),"SIGNING_STORAGE_LIMIT"));
      await waitFor(()=>blockedBy(winnerPid),"The competing redemption must wait on the first redemption.");
      track(denied(redeemSigningVerification(repeat.token,{},limits),"SIGNING_CLAIM_LIMIT"));
    });
    await Promise.all(pending);
  } finally {
    await Promise.allSettled(pending);
  }
  const storedClaims=(await getPool().query(
    "SELECT id,used_at IS NOT NULL AS used,envelope_id IS NOT NULL AS copied FROM signing_link_claims WHERE id=ANY($1::uuid[])",
    [claims.map(claim=>claim.receipt)],
  )).rows;
  assert.equal(storedClaims.length,claims.length);
  for(const row of storedClaims){
    assert.equal(row.used,row.id===winner.receipt);
    assert.equal(row.copied,row.id===winner.receipt);
  }
  const final=await totals();
  assert.equal(final.envelopes-initial.envelopes,2);
  assert.equal(final.documents-initial.documents,4);
  assert.equal(final.sources-initial.sources,2);
  assert.equal(Number(final.bytes)-Number(initial.bytes),2*firstBytes);
  assert.ok(Number(final.bytes)-Number(initial.bytes)<=limits.companyBytes);

  const retainedBytes=Number(final.bytes)-Number(initial.bytes);
  const waiting = await issue(first.id,"after-storage-increase@client.test");
  const redeem = () => publicSigningAction(new Request(origin+"/api/public-signing/verify/"+waiting.token,{
    method:"POST", headers:{origin},
  }),{params:Promise.resolve({action:"verify",token:waiting.token})});
  const oldQuota = process.env.ACCORD_PUBLIC_SIGNING_QUOTA_BYTES;
  try {
    process.env.ACCORD_PUBLIC_SIGNING_QUOTA_BYTES=JSON.stringify({
      [publisher.companyId.toUpperCase()]:retainedBytes,
      [publisher.companyId]:retainedBytes+firstBytes,
    });
    const deniedByQuota=await redeem();
    assert.equal(deniedByQuota.status,409);
    assert.equal((await deniedByQuota.json()).code,"SIGNING_STORAGE_LIMIT");
    process.env.ACCORD_PUBLIC_SIGNING_QUOTA_BYTES=JSON.stringify({[publisher.companyId]:retainedBytes+firstBytes});
    await transaction(async sender=>{
      await sender.query("SELECT id FROM published_signing_links WHERE id=$1 FOR UPDATE",[first.id]);
      const started=Date.now();
      const busy=await redeem();
      assert.equal(busy.status,503);
      assert.equal((await busy.json()).code,"SIGNING_BUSY");
      assert.ok(Date.now()-started<3_000,"A busy publication returns before the connection acquisition deadline");
      const {rows:[proof]}=await sender.query("SELECT used_at FROM signing_link_claims WHERE id=$1",[waiting.receipt]);
      assert.equal(proof.used_at,null);
    });
    const acceptedAfterIncrease=await redeem();
    assert.equal(acceptedAfterIncrease.status,200,await acceptedAfterIncrease.clone().text());
    assert.match((await acceptedAfterIncrease.json()).path,/^\/sign\//);
  }finally{
    if(oldQuota===undefined)delete process.env.ACCORD_PUBLIC_SIGNING_QUOTA_BYTES;
    else process.env.ACCORD_PUBLIC_SIGNING_QUOTA_BYTES=oldQuota;
  }
});

test("configured delivery attempts record acceptance, definite failure, and retry for the three milestone jobs",async()=>{
  const source=await oneSignerTemplate();
  const [link]=await managePublication(admin(),{action:"publish",templateId:source.template.id,title:"Synthetic provider check"});
  const fixture=await makeDraft("parallel");
  const settings=["NODE_ENV","AWS_REGION","NEANDER_EMAIL_FROM","AWS_SES_CONFIGURATION_SET","BETTER_AUTH_URL","WEBHOOK_DISPATCH_ENABLED"];
  const saved=Object.fromEntries(settings.map(key=>[key,process.env[key]]));
  try {
    Object.assign(process.env,{NODE_ENV:"production",BETTER_AUTH_URL:"https://accord.example.test",WEBHOOK_DISPATCH_ENABLED:"0"});
    await denied(requestSigningVerification(link.id,{name:"Fictional",email:"fictional@example.com"},{}),"VERIFICATION_DELIVERY_UNAVAILABLE");
    Object.assign(process.env,{AWS_REGION:"ap-south-1",AWS_SES_CONFIGURATION_SET:"fixture",NEANDER_EMAIL_FROM:"signed@example.com"});
    const request=await requestSigningVerification(link.id,{name:"Fictional",email:"fictional@example.com"},{});
    const queued=await claimToken(request.receipt);
    assert.equal((await signingVerificationStatus(request.receipt!,{})).status,"pending");
    const {e,owner,rs}=fixture;
    const copy=await saveCopies(owner,e,[copyPerson("copy@example.com")]);
    await workflow.sendEnvelope(owner,e.id,{version:copy.version,confirmed:true,expiresInDays:7});
    const signJobs=(await getPool().query("SELECT payload FROM delivery_jobs WHERE envelope_id=$1 AND kind='signing_request' ORDER BY created_at",[e.id])).rows;
    for(const r of rs){
      const data=signJobs.map(row=>automation.unseal(row.payload)).find(data=>data.email===r.email);
      const token=data.text.match(/\/sign\/([\w-]+)/)?.[1];assert.ok(token);
      await workflow.consent({token});
      await workflow.submit({token},payload(fixture,r.id));
    }
    const csv="name,email\nRejected,reject@example.com";
    const templateId=source.template.id;
    const preview=await bulkPreview(sender(),{templateId,csv});
    const batch=await bulkConfirm(sender(),{templateId,csv,fingerprint:preview.fingerprint,requestKey:randomUUID()});
    const selected=(await getPool().query("SELECT id,event_key,payload FROM delivery_jobs WHERE id=$1 OR (envelope_id=$2 AND kind='external_completion_copy') OR (envelope_id=$3 AND kind='signing_request')",[queued.job.id,e.id,batch.entries[0].envelope_id])).rows;
    assert.equal(selected.length,3);
    const resultByAddress:Record<string,string>={"fictional@example.com":"MessageRejected","copy@example.com":"accepted","reject@example.com":"TooManyRequestsException"};
    const payloads=new Map(selected.map(row=>{
      const message=automation.unseal(row.payload);
      return [message.email,message];
    }));
    const seen=new Set<string>();
    const transport:NonNullable<Parameters<typeof automation.runJobs>[0]>=async command=>{
      const [address]=command.input.Destination?.ToAddresses??[];
      assert.ok(address in resultByAddress);
      assert.equal(command.input.ConfigurationSetName,"fixture");
      const message=payloads.get(address);
      assert.ok(message?.actionUrl.startsWith("https://accord.example.test/"));
      const mime=command.input.Content?.Simple;
      assert.equal(mime?.Subject?.Data,message.subject);
      assert.ok(mime?.Body?.Html?.Data?.includes(`href="${message.actionUrl}"`));
      assert.ok(mime?.Body?.Text?.Data?.includes(message.actionUrl));
      const expiry=address==="copy@example.com"?"30 days":address==="fictional@example.com"?"15 minutes":null;
      if(expiry){
        assert.ok(mime?.Body?.Html?.Data?.includes(expiry));
        assert.ok(mime?.Body?.Text?.Data?.includes(expiry));
      }
      seen.add(address);
      const status=resultByAddress[address];
      if(status!=="accepted")throw Object.assign(new Error("SES fixture rejection"),{name:status});
      return {MessageId:"controlled-message"};
    };
    // Pick the three new jobs ahead of legacy fixture mail in the isolated integration database.
    await getPool().query("UPDATE delivery_jobs SET created_at='2000-01-01',next_at=now() WHERE id=ANY($1::uuid[])",[selected.map(row=>row.id)]);
    await automation.runJobs(transport);
    assert.equal(seen.size,3);
    assert.equal((await signingVerificationStatus(request.receipt!,{})).status,"failed");
    assert.equal((await getCompletionCopies(admin(),e.id)).copies[0].delivery,"provider_accepted");
    assert.equal((await bulkHistory(sender())).find(row=>row.id===batch.id)?.entries[0].delivery,"retry");
    const retried=await requestSigningVerification(link.id,{name:"Fictional",email:"fictional@example.com",retryReceipt:request.receipt},{});
    assert.ok(retried.receipt&&retried.receipt!==request.receipt);
    await denied(redeemSigningVerification(queued.token,{}),"VERIFICATION_INVALID");
    assert.equal((await workflow.getEnvelope(owner,e.id)).state,"completed");
  } finally {
    for(const key of settings){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}
  }
});

test("signoff mail coalesces final status while preserving signer copies, evidence and access boundaries",async t=>{
 for(const ownerSigner of [0,1,null])await t.test(ownerSigner===null?"owner separate":`owner is signer ${ownerSigner+1}`,async()=>{
  const pool=getPool(),owner={...sender(),companyId:randomUUID()};
  await transaction(async c=>{
   await c.query("INSERT INTO companies(id,name) VALUES($1,'Synthetic signoff notifications')",[owner.companyId]);
   await c.query("INSERT INTO memberships(company_id,user_id,role) VALUES($1,$2,'admin')",[owner.companyId,owner.userId]);
   await c.query("INSERT INTO company_settings(company_id,webhook_url,webhook_secret) VALUES($1,'https://hooks.example.test/signoff','synthetic-signoff-secret')",[owner.companyId]);
  });
  const fixture=await makeDraft("parallel",true,owner);
  const rs=fixture.rs.map((r,i)=>({...r,email:i===ownerSigner?owner.email.toUpperCase():r.email}));
  // Exactly two initials and one signature per signer, independent of notification count.
  const fields:Field[]=rs.flatMap((r,i)=>["initials","initials","signature"].map((type,j)=>({
   id:randomUUID(),documentId:fixture.e.documents[j===2?1:0].id,recipientId:r.id,type:type as Field["type"],
   page:0,x:60+i*250,y:80+j*60,width:180,height:40,required:true,
  })));
  const e=await workflow.saveDraft(owner,fixture.e.id,{version:fixture.e.version,title:fixture.e.title,routing:"parallel",recipients:rs,fields});
  const copy=await saveCopies(owner,e,[copyPerson("archive@client.test")]);
  await workflow.sendEnvelope(owner,e.id,{version:copy.version,confirmed:true,expiresInDays:7});
  const links=await workflow.verificationLinks(owner,e.id);
  const access=rs.map(r=>({token:links.links.find(l=>l.email.toLowerCase()===r.email.toLowerCase())!.path.split("/").at(-1)!,code:r.accessCode}));
  const submissions=rs.map(r=>payload({...fixture,fields},r.id));
  const jobs=async()=>(await pool.query("SELECT id,kind,event_key,payload FROM delivery_jobs WHERE envelope_id=$1 AND kind IN ('sender_notification','completion_copy','external_completion_copy') ORDER BY event_key",[e.id])).rows;
  const events=async()=>(await pool.query("SELECT id,event,data FROM audit_events WHERE envelope_id=$1 AND event IN ('signed','completed') ORDER BY created_at,id",[e.id])).rows;
  await Promise.all(access.map(a=>workflow.consent(a)));
  const first=await workflow.submit(access[0],submissions[0]);
  assert.deepEqual(first,{state:"part-signed",idempotent:false});
  const interim=await jobs();assert.equal(interim.length,1);
  assert.equal(interim[0].kind,"sender_notification");
  const signed=automation.unseal(interim[0].payload);
  assert.equal(signed.email,owner.email);assert.equal(signed.subject,`Envelope signed: ${e.title}`);
  assert.ok(signed.text.includes('is now signed'));
  assert.deepEqual(await workflow.submit(access[0],submissions[0]),{state:"part-signed",idempotent:true});
  assert.deepEqual(await jobs(),interim);
  const results=await Promise.all([workflow.submit(access[1],submissions[1]),workflow.submit(access[1],submissions[1])]);
  assert.ok(results.every(r=>r.state==="completed"));assert.equal(results.filter(r=>r.idempotent).length,1);
  const queued=await jobs(),messages=queued.map(j=>({...automation.unseal(j.payload),kind:j.kind}));
  assert.equal(queued.length,ownerSigner===null?5:4);
  const ownerMessages=messages.filter(m=>m.email.toLowerCase()===owner.email.toLowerCase());
  assert.deepEqual(ownerMessages.map(m=>m.subject).sort(),[
   `Envelope signed: ${e.title}`,ownerSigner===null?`Envelope completed: ${e.title}`:`Completed documents: ${e.title}`,
  ].sort());
  const copies=messages.filter(m=>m.kind==='completion_copy');assert.equal(copies.length,2);
  for(const r of rs){
   const message=copies.find(m=>m.recipientId===r.id)!;
   assert.equal(message.email.toLowerCase(),r.email.toLowerCase());assert.equal(message.subject,`Completed documents: ${e.title}`);
   assert.ok(message.text.includes('completed PDFs and receipt'));assert.ok(message.text.includes(message.actionUrl));
   const a={token:new URL(message.actionUrl).pathname.split('/').at(-1)!,code:r.accessCode};
   await denied(workflow.completionView({...a,code:undefined}),"CODE_REQUIRED");
   assert.ok((await workflow.completionView(a)).outputs.some((o:{kind:string})=>o.kind==='receipt'));
   await denied(workflow.submit(a,submissions[0]),"LINK_INVALID");
  }
  const external=messages.find(m=>m.kind==='external_completion_copy')!;
  assert.equal(external.email,'archive@client.test');
  const externalAccess={token:new URL(external.actionUrl).pathname.split('/').at(-1)!};
  const externalView=await workflow.completionView(externalAccess);
  assert.ok(externalView.outputs.every((o:{kind:string})=>o.kind==='signed_pdf'));
  const completed=await workflow.getEnvelope(owner,e.id),receipt=completed.outputs.find(o=>o.kind==='receipt')!;
  await denied(workflow.completionView(externalAccess,receipt.id),"NOT_FOUND");
  await denied(workflow.getEnvelope(users['b:admin'],e.id),"NOT_FOUND");
  const evidence=await events();assert.equal(evidence.filter(a=>a.event==='signed').length,2);assert.equal(evidence.filter(a=>a.event==='completed').length,1);
  for(const a of evidence.filter(a=>a.event==='signed'))assert.equal(a.data.fields.length,3);
  const receiptFile=await workflow.senderDocument(owner,e.id,receipt.id,true);
  const receiptEvents=JSON.parse(receiptFile.bytes.toString()).events;
  assert.equal(receiptEvents.filter((a:{event:string})=>a.event==='signed').length,2);
  assert.equal(receiptEvents.filter((a:{event:string})=>a.event==='completed').length,1);
  const webhookRows=async()=>(await pool.query("SELECT id,event,payload FROM webhook_events WHERE envelope_id=$1 AND event IN ('signed','completed') ORDER BY id",[e.id])).rows;
  const hooks=await webhookRows();assert.equal(hooks.length,3);
  assert.deepEqual(hooks.map(h=>h.id).sort(),evidence.map(a=>a.id).sort());
  for(const h of hooks){const body=JSON.parse(h.payload);assert.equal(body.id,h.id);assert.equal(body.type,h.event);assert.equal(body.envelopeId,e.id);assert.equal(body.companyId,owner.companyId);}
  const linkRows=async()=>(await pool.query("SELECT l.* FROM completion_links l JOIN recipients r ON r.id=l.recipient_id WHERE r.envelope_id=$1 ORDER BY l.id",[e.id])).rows;
  const initialLinks=await linkRows();assert.equal(initialLinks.length,2);
  const externalRows=async()=>(await pool.query("SELECT * FROM completion_copies WHERE envelope_id=$1",[e.id])).rows;
  const initialExternal=await externalRows();assert.equal(initialExternal[0].generation,1);
  const completion=evidence.find(a=>a.event==='completed')!;
  // Re-queue concurrently through independent transactions, without relying on the caller's lock.
  await Promise.all([0,1].map(()=>transaction(c=>automation.queueStatus(c,{...e,company_id:owner.companyId},'completed',completion.id))));
  for(let i=0;i<2;i++)assert.deepEqual(await workflow.submit(access[i],submissions[i]),{state:"completed",idempotent:true});
  await denied(workflow.submit({...access[1],code:undefined},submissions[1]),"SIGNING_CLOSED");
  await denied(workflow.submit(access[1],{...submissions[1],idempotencyKey:randomUUID()}),"SIGNING_CLOSED");
  assert.deepEqual(await jobs(),queued);assert.deepEqual(await linkRows(),initialLinks);assert.deepEqual(await externalRows(),initialExternal);
  assert.deepEqual(await events(),evidence);assert.deepEqual(await webhookRows(),hooks);
 });
});

test("sender notifications require an active owner and the current destination on delivery and retry",async()=>{
  const pool=getPool();
  const owner={companyId:admin().companyId,userId:randomUUID(),memberId:randomUUID(),email:`owner-${randomUUID()}@example.com`};
  await transaction(async c=>{
    await c.query('INSERT INTO "user"(id,name,email,email_verified) VALUES($1,$2,$3,true)',[owner.userId,"Synthetic notification owner",owner.email]);
    await c.query("INSERT INTO memberships(id,company_id,user_id,role) VALUES($1,$2,$3,'sender')",[owner.memberId,owner.companyId,owner.userId]);
  });
  const send=async()=>{
    const {e}=await makeDraft("parallel",false,owner);
    return workflow.sendEnvelope(owner,e.id,{version:e.version,confirmed:true,expiresInDays:7});
  };
  const notify=async(e:Awaited<ReturnType<typeof send>>)=>{
    await workflow.voidEnvelope(admin(),e.id,{version:e.version,reason:"Synthetic notification check"});
    return (await pool.query("SELECT id,payload FROM delivery_jobs WHERE envelope_id=$1 AND kind='sender_notification'",[e.id])).rows[0];
  };
  const state=async(id:string)=>(await pool.query("SELECT status,attempts FROM delivery_jobs WHERE id=$1",[id])).rows[0];
  const due=(id:string)=>pool.query("UPDATE delivery_jobs SET created_at='1900-01-01',next_at=now() WHERE id=$1",[id]);
  const configuration={AWS_REGION:"ap-south-1",NEANDER_EMAIL_FROM:"signed@example.com",AWS_SES_CONFIGURATION_SET:"fixture",WEBHOOK_DISPATCH_ENABLED:"0"};
  const saved=Object.fromEntries(Object.keys(configuration).map(name=>[name,process.env[name]]));
  Object.assign(process.env,configuration);
  const destinations:string[]=[];
  let throttle=true;
  const changedEmail=`changed-${owner.email}`;
  const transport:NonNullable<Parameters<typeof automation.runJobs>[0]>=async command=>{
    const [address]=command.input.Destination?.ToAddresses??[];
    if(address===owner.email||address===changedEmail){
      destinations.push(address);
      if(throttle)throw Object.assign(new Error("SES fixture throttle"),{name:"TooManyRequestsException"});
    }
    return {MessageId:"controlled-message"};
  };
  try {
    const retried=await notify(await send());
    assert.equal(automation.unseal(retried.payload).senderUserId,owner.userId);
    await due(retried.id);
    await automation.runJobs(transport);
    assert.deepEqual(destinations,[owner.email]);
    assert.deepEqual(await state(retried.id),{status:"retry",attempts:1});

    throttle=false;
    await pool.query('UPDATE "user" SET email=$2 WHERE id=$1',[owner.userId,changedEmail]);
    await due(retried.id);
    await automation.runJobs(transport);
    assert.deepEqual(await state(retried.id),{status:"cancelled",attempts:1});

    const pending=await notify(await send());
    const later=await send();
    await workflow.changeMember(admin(),{memberId:owner.memberId,role:"sender",active:false});
    assert.equal((await workflow.getEnvelope(admin(),later.id)).owner_id,owner.userId);
    assert.equal(await notify(later),undefined);
    await due(pending.id);
    await automation.runJobs(transport);
    assert.deepEqual(await state(pending.id),{status:"cancelled",attempts:0});

    await workflow.changeMember(admin(),{memberId:owner.memberId,role:"sender",active:true});
    const current=await notify(await send());
    const legacy=await notify(await send());
    const legacyPayload=automation.unseal(legacy.payload);
    delete legacyPayload.senderUserId;
    await pool.query("UPDATE delivery_jobs SET payload=$2 WHERE id=$1",[legacy.id,automation.seal(legacyPayload)]);
    await due(current.id);
    await due(legacy.id);
    await automation.runJobs(transport);
    assert.deepEqual(await state(current.id),{status:"provider_accepted",attempts:1});
    assert.deepEqual(await state(legacy.id),{status:"cancelled",attempts:0});

    const moving=await send();
    const reassigned=await notify(moving);
    await workflow.changeMember(admin(),{memberId:owner.memberId,role:"sender",active:true,reassignTo:sender().userId});
    assert.equal((await workflow.getEnvelope(admin(),moving.id)).owner_id,sender().userId);
    await due(reassigned.id);
    await automation.runJobs(transport);
    assert.deepEqual(await state(reassigned.id),{status:"cancelled",attempts:0});
    assert.deepEqual(destinations,[owner.email,changedEmail]);
  } finally {
    for(const name of Object.keys(configuration)){
      if(saved[name]===undefined)delete process.env[name];
      else process.env[name]=saved[name];
    }
  }
});

test("an interrupted historical SES delivery cannot be resent or rewritten after restart", async()=>{
  const configuration={AWS_REGION:"ap-south-1",NEANDER_EMAIL_FROM:"signed@example.com",AWS_SES_CONFIGURATION_SET:"fixture"};
  const saved=Object.fromEntries(Object.keys(configuration).map(name=>[name,process.env[name]]));
  Object.assign(process.env,configuration);
  const address=`historical-${randomUUID()}@example.com`;
  const eventKey=`historical:${randomUUID()}`;
  const payload=automation.seal({
    companyId:admin().companyId,kind:"staff_invite",key:eventKey,email:address,
    subject:"You are invited to Neander E-Signatures",text:"Accept your invitation within 7 days: https://accord.example.test/invite/fixture",
  });
  const pool=getPool();
  try{
    const {rows:[job]}=await pool.query(
      "INSERT INTO delivery_jobs(company_id,kind,event_key,payload,status,next_at) VALUES($1,'staff_invite',$2,$3,'processing',now()+interval '1 minute') RETURNING id",
      [admin().companyId,eventKey,payload],
    );
    let historicalCalls=0;
    const transport:NonNullable<Parameters<typeof automation.runJobs>[0]>=async command=>{
      if(command.input.Destination?.ToAddresses?.includes(address))historicalCalls++;
      return {MessageId:"controlled-message"};
    };
    await automation.runJobs(transport);
    assert.equal((await pool.query("SELECT status FROM delivery_jobs WHERE id=$1",[job.id])).rows[0].status,"processing");
    await pool.query("UPDATE delivery_jobs SET next_at=now()-interval '1 second' WHERE id=$1",[job.id]);
    await Promise.all([automation.runJobs(transport),automation.runJobs(transport)]);
    await denied(f.retryDelivery(admin(),{id:job.id,kind:"mail"}),"RETRY_UNSAFE");
    assert.equal(historicalCalls,0);
    const {rows:[after]}=await pool.query(
      "SELECT status,provider_id,attempts,payload FROM delivery_jobs WHERE id=$1",[job.id],
    );
    assert.deepEqual(after,{status:"uncertain",provider_id:null,attempts:0,payload});
  }finally{
    for(const name of Object.keys(configuration)){
      if(saved[name]===undefined)delete process.env[name];
      else process.env[name]=saved[name];
    }
  }
});

const withEmail=async(work:()=>Promise<void>)=>{const settings={AWS_REGION:"ap-south-1",AWS_SES_CONFIGURATION_SET:"fixture",NEANDER_EMAIL_FROM:"signed@example.com"},before=Object.fromEntries(Object.keys(settings).map(key=>[key,process.env[key]]));try{Object.assign(process.env,settings);await work();}finally{for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;}};
const mailOf=async(envelopeId:string,kind:string)=>(await getPool().query("SELECT * FROM delivery_jobs WHERE envelope_id=$1 AND kind=$2 ORDER BY created_at,id",[envelopeId,kind])).rows.map(job=>({...job,mail:automation.unseal(job.payload) as {email:string;subject:string;text:string;replyTo?:string}}));
test("the sender's own subject and address reach the email, and a sent subject stays",async()=>{
 const draft=await makeDraft("parallel"),{id}=draft.e,own="Your studio contract",saved=await workflow.saveDraft(sender(),id,{version:draft.e.version,title:draft.e.title,routing:"parallel",recipients:draft.rs,fields:draft.fields,subject:own});assert.equal(saved.subject,own);
 await workflow.sendEnvelope(sender(),id,{version:saved.version,confirmed:true,expiresInDays:7});const mails=await mailOf(id,"signing_request");assert.equal(mails.length,2);for(const {mail} of mails)assert.deepEqual([mail.subject,mail.replyTo],[own,users["a:sender"].email]);
 await assert.rejects(getPool().query("UPDATE envelopes SET subject='Changed later' WHERE id=$1",[id]));
 const usual=await sent("parallel");assert.equal((await mailOf(usual.e.id,"signing_request"))[0].mail.subject,`Signature requested: ${usual.e.title}`);
});
test("people who were asked learn that an envelope was voided, without the sender's reason",async()=>{
 const {e,rs}=await sent("sequential"),reason="Fictional private reason";await getPool().query("UPDATE delivery_jobs SET status='provider_accepted' WHERE recipient_id=$1",[rs[0].id]);
 await workflow.voidEnvelope(sender(),e.id,{version:(await workflow.getEnvelope(sender(),e.id)).version,reason});const mails=await mailOf(e.id,"signing_cancelled");
 assert.deepEqual(mails.map(({mail})=>mail.email),[rs[0].email],"only somebody whose request went out is told");assert.doesNotMatch(JSON.stringify(mails[0].mail),new RegExp(reason));assert.match(mails[0].mail.text,/don’t have to sign/);
});
test("five wrong codes show to the sender, stop reminders and links, and a new code opens the same link again",async()=>{
 const {e,rs,access}=await sent("parallel",true),[avery]=rs,wrong={...access[0],code:"Wrong-code-000"};for(let i=0;i<5;i++)await assert.rejects(workflow.signingView(wrong));
 const now=await workflow.getEnvelope(sender(),e.id),listed=async()=>(await workflow.workspace(sender())).envelopes.find(one=>one.id===e.id)?.locked;assert.deepEqual(now.recipients.map((r:{locked:boolean})=>r.locked),[true,false]);assert.equal(await listed(),true);
 await denied(f.manualReminder(sender(),{envelopeId:e.id,recipientId:avery.id}),"CODE_LOCKED");await f.correctRecipient(sender(),{envelopeId:e.id,recipientId:avery.id,name:avery.name,email:avery.email,accessCode:"New-code-456"});
 await denied(workflow.signingView(access[0]),"CODE_INVALID");assert.equal((await workflow.signingView({...access[0],code:"New-code-456"})).recipient.id,avery.id);assert.equal(await listed(),false);
});
test("activity names people as they were, and somebody who waits is not asked for a code",async()=>{
 const {e,rs,access}=await sent("sequential",true),[avery]=rs;await denied(workflow.signingView(access[1]),"WAITING_FOR_RECIPIENT");await workflow.signingView(access[0]);
 await f.correctRecipient(sender(),{envelopeId:e.id,recipientId:avery.id,name:"Casey Stone",email:"casey@client.test"});const {events}=await workflow.getEnvelope(sender(),e.id),of=(event:string)=>events.find((one:{event:string})=>one.event===event) as {actor_name:string;about:string}|undefined;
 assert.equal(of("signing_accessed")?.actor_name??of("viewed")?.actor_name,"Avery Morgan");assert.ok((of("sent")??of("sent_verification_only"))?.actor_name);
});
test("a template can be shared and taken back, renamed and deleted, and rests while its envelope is deleted",async()=>{
 const {template,envelope}=await oneSignerTemplate(),id=template.id,colleague=users["a:other-sender"],seen=async(p:Principal)=>(await f.templateList(p)).find((one:{id:string})=>one.id===id);
 assert.equal(await seen(colleague),undefined);await f.shareTemplate(sender(),{templateId:id,userId:colleague.userId});assert.deepEqual([(await seen(colleague))?.can_manage,(await seen(colleague))?.shares],[false,[]]);assert.deepEqual((await seen(sender()))?.shares.map((one:{id:string})=>one.id),[colleague.userId]);
 for(const p of [colleague,users["b:admin"],users["a:read-only"]])for(const change of [()=>f.renameTemplate(p,{templateId:id,name:"Not mine"}),()=>f.deleteTemplate(p,{templateId:id})])await assert.rejects(change(),(error:unknown)=>[403,404].includes((error as {status:number}).status));
 await f.renameTemplate(sender(),{templateId:id,name:"Studio terms"});assert.equal((await seen(colleague))?.name,"Studio terms");assert.deepEqual((await workflow.getEnvelope(sender(),envelope.id)).templates,["Studio terms"]);
 await f.shareTemplate(sender(),{templateId:id,userId:colleague.userId,remove:true});assert.equal(await seen(colleague),undefined);
 await getPool().query("INSERT INTO envelope_lifecycle(envelope_id,deleted_at) VALUES($1,clock_timestamp()) ON CONFLICT(envelope_id) DO UPDATE SET deleted_at=excluded.deleted_at",[envelope.id]);assert.equal(await seen(sender()),undefined);
 await getPool().query("UPDATE envelope_lifecycle SET deleted_at=NULL WHERE envelope_id=$1",[envelope.id]);assert.ok(await seen(sender()));
 await f.deleteTemplate(sender(),{templateId:id});assert.equal(await seen(sender()),undefined);assert.equal(await seen(admin()),undefined);await denied(f.useTemplate(sender(),{templateId:id,title:"Too late",assignments:[{roleId:randomUUID(),name:"Avery Morgan",email:"avery@client.test"}]}),"NOT_FOUND");
});
test("a template with a public link stays until the link is disabled, and no link is published while email is off",async()=>{
 const {template}=await oneSignerTemplate(admin()),id=template.id,links=process.env.DEV_VERIFICATION_LINKS,publish=()=>managePublication(admin(),{action:"publish",templateId:id,title:"Fictional public title"});
 try{delete process.env.DEV_VERIFICATION_LINKS;await denied(publish(),"EMAIL_OFF");await withEmail(async()=>{await publish();});}finally{if(links!==undefined)process.env.DEV_VERIFICATION_LINKS=links;}
 await denied(f.deleteTemplate(admin(),{templateId:id}),"TEMPLATE_PUBLISHED");const link=(await listPublications(admin())).find((one:{template_id:string})=>one.template_id===id)!;await managePublication(admin(),{action:"disable",linkId:link.id});await f.deleteTemplate(admin(),{templateId:id});assert.equal((await listPublications(admin())).some((one:{template_id:string})=>one.template_id===id),false);
});
test("a new workspace starts from its own name, and each settings page changes only its own part",async()=>{
 const p=users["b:admin"],stored=(await getPool().query("DELETE FROM company_settings WHERE company_id=$1 RETURNING *",[p.companyId])).rows[0],name=(await getPool().query("SELECT name FROM companies WHERE id=$1",[p.companyId])).rows[0].name;assert.ok(stored===undefined||stored.company_id===p.companyId);
 const fresh=await f.settings(p);assert.deepEqual([fresh.brand_name,fresh.brand_color,fresh.retention_days,fresh.webhook_url],[name,"#2563eb",365,null]);
 await denied(f.saveSettings(p,{webhookUrl:"https://hooks.example.com/accord"}),"WEBHOOK_SECRET");await f.saveSettings(p,{webhookUrl:"https://hooks.example.com/accord",webhookSecret:randomBytes(24).toString("hex")});assert.equal((await f.settings(p)).brand_name,name);
 await f.saveSettings(p,{brandName:"Fictional brand",brandColor:"#123456",logo:null,retentionDays:90});const now=await f.settings(p);assert.deepEqual([now.brand_name,now.retention_days,now.webhook_url,now.webhook_configured],["Fictional brand",90,"https://hooks.example.com/accord",true]);
 // Everybody in the workspace sees the brand in the menu.
 const logo="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQMgkDAAD4AJ3MaiF4AAAAAElFTkSuQmCC",company=async()=>{const {name,logo}=(await workflow.workspace(p)).company;return [name,logo];};assert.deepEqual(await company(),["Fictional brand",null]);await f.saveSettings(p,{logo});const [,address]=await company();
 // The logo has a public address of its own, for emails and pages without a sign-in. It changes with the picture and not with the company.
 assert.match(address!,/^\/api\/logo\/[0-9a-f-]{36}\?v=[0-9a-f]{12}$/);assert.equal(address!.includes(p.companyId),false);assert.equal((await f.settings(p)).logo,address);
 const read=async(from:string)=>logoRoute(new Request(origin+from),{params:Promise.resolve({id:from.split("/").at(-1)!.split("?")[0]})}),shown=await read(address!);assert.equal(shown.status,200);assert.equal(shown.headers.get("content-type"),"image/png");assert.equal(shown.headers.get("x-content-type-options"),"nosniff");assert.equal(Buffer.from(await shown.arrayBuffer()).toString("base64"),logo.split(",")[1]);
 for(const other of [`/api/logo/${p.companyId}`,"/api/logo/x"])assert.equal((await read(other)).status,404);
 await f.saveSettings(p,{logo:null});assert.equal((await read(address!)).status,404);assert.deepEqual(await company(),["Fictional brand",null]);await f.saveSettings(p,{logo});await getPool().query("DELETE FROM company_settings WHERE company_id=$1",[p.companyId]);assert.deepEqual(await company(),[name,null]);await f.saveSettings(p,{brandName:"Fictional brand"});
});
test("the delivery log names the person and the envelope, for administrators only",async()=>{
 const {e,rs}=await sent("parallel"),mail=(await f.deliveryLog(admin())).mail.filter(one=>one.envelope_id===e.id);assert.deepEqual(mail.map(one=>[one.title,one.name,one.email]).sort(),rs.map(r=>[e.title,r.name,r.email]).sort());for(const one of mail)assert.equal("payload" in one,false);
 await denied(f.deliveryLog(sender()),"ADMIN_REQUIRED");
});
test("the CSV export and the list agree on what a day is",async()=>{
 const {statusExport}=await import("../server/export"),{id,title}=(await makeDraft("parallel")).e,name=`${title} ${randomUUID()}`;await getPool().query("ALTER TABLE envelopes DISABLE TRIGGER USER");try{await getPool().query("UPDATE envelopes SET created_at='2026-03-10T20:00:00Z',title=$2 WHERE id=$1",[id,name]);}finally{await getPool().query("ALTER TABLE envelopes ENABLE TRIGGER USER");}
 const has=async(day:string,timeZone?:string)=>(await statusExport(sender(),{from:day,to:day,...(timeZone?{timeZone}:{})})).includes(name);
 assert.deepEqual([await has("2026-03-10"),await has("2026-03-11","Asia/Kolkata"),await has("2026-03-10","Asia/Kolkata"),await has("2026-03-10","Not/AZone")],[true,true,false,true]);
});


test("costly image submissions are denied before decoding at signing admission and assignment boundaries",async()=>{
 const fixture=await sent("sequential",true),image="image:v1:data:image/png;base64,"+signaturePng(512,512,4).toString("base64");
 const values=Object.fromEntries(Array.from({length:200},()=>[randomUUID(),image]));
 const input={idempotencyKey:randomUUID(),values},decode=globalThis.atob;let calls=0;
 globalThis.atob=value=>{calls++;return decode(value);};
 try{
  for(const token of ["invalid",newToken()]){
   const response=await recipientAction(new Request(origin+`/api/sign/${token}/submit`,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(input)}),{params:Promise.resolve({token,action:"submit"})});
   assert.equal(response.status,404);assert.equal((await response.json()).code,"LINK_INVALID");
  }
  await denied(workflow.submit({...fixture.access[0],code:undefined},input),"CODE_REQUIRED");
  await denied(workflow.submit(fixture.access[1],input),"WAITING_FOR_RECIPIENT");
  await denied(workflow.submit(fixture.access[0],input),"CONSENT_REQUIRED");
  await workflow.consent(fixture.access[0]);
  await assert.rejects(workflow.submit(fixture.access[0],input),{code:"FIELDS_REQUIRED",message:/not assigned/});
  const tokenKey="token:"+hash(fixture.access[0].token);
  await getPool().query("UPDATE request_limits SET count=120,window_start=clock_timestamp() WHERE key=$1",[tokenKey]);
  try{await denied(workflow.submit(fixture.access[0],input),"RATE_LIMIT");}
  finally{await getPool().query("DELETE FROM request_limits WHERE key=$1",[tokenKey]);}
  assert.equal(calls,0,"denied submissions must not decode any raster");
  const stored=(await getPool().query("SELECT status,values FROM recipients WHERE id=$1",[fixture.rs[0].id])).rows[0];
  assert.notEqual(stored.status,"signed");assert.deepEqual(stored.values,{});
 }finally{globalThis.atob=decode;}
});

/** A JPEG frame header of this size: enough for the check, which never decodes a picture. */
const jpeg=(width:number,height:number,length=200)=>{const head=Buffer.from([0xff,0xd8,0xff,0xc0,0,11,8,height>>8,height&255,width>>8,width&255,1,1,0x11,0]);return Buffer.concat([head,Buffer.alloc(length),Buffer.from([0xff,0xd9])]);};
test("a person changes their own name and picture, and only colleagues see the picture",async()=>{
 const me=users["a:other-sender"],[mine,colleague,stranger]=await Promise.all([me,admin(),users["b:sender"]].map(signIn));
 const ask=(route:(req:Request)=>Promise<Response>,method:string,cookie:string,body?:BodyInit,from=origin)=>route(new Request(origin+"/api/profile",{method,headers:{cookie,origin:from},...(body?{body}:{})}));
 const name=(value:unknown,cookie=mine,from?:string)=>ask(saveProfile,"PATCH",cookie,JSON.stringify(value),from);
 for(const wrong of [{name:" "},{name:"x".repeat(101)},{name:"Two\nlines"},{role:"admin"},{emails:{all:false}}])assert.equal((await name(wrong)).status,400,JSON.stringify(wrong));
 assert.equal((await name({name:"Nobody"},"")).status,401);assert.equal((await name({name:"Nobody"},mine,"https://elsewhere.example")).status,403);
 assert.equal((await name({name:"  Renamed person "})).status,200);const view=async(p:Principal)=>workflow.workspace(p);assert.equal((await view(me)).user.name,"Renamed person");
 const trail=(await getPool().query("SELECT data FROM audit_events WHERE company_id=$1 AND actor=$2 AND event='account_name_changed'",[me.companyId,me.userId])).rows;assert.deepEqual(trail,[{data:{from:"Synthetic other-sender",to:"Renamed person"}}]);
 // The picture is a small JPEG, one per person.
 const put=(bytes:Buffer,cookie=mine)=>ask(savePicture,"PUT",cookie,new Uint8Array(bytes));
 for(const [wrong,status] of [[Buffer.from("<svg/>"),400],[jpeg(700,100),400],[jpeg(0,10),400],[jpeg(10,10,140*1024),413]] as const)assert.equal((await put(wrong)).status,status);
 assert.deepEqual((await Promise.all([1,2,3].map(()=>put(jpeg(300,300))))).map(answer=>answer.status),[200,200,200]);const address=(await view(users["a:admin"])).pictures[me.userId];assert.match(address,/^\/api\/pictures\/[0-9a-f-]{36}\?v=\d+$/);
 assert.equal((await view(users["b:sender"])).pictures[me.userId],undefined);
 const read=(cookie:string)=>pictureRoute(new Request(origin+address,{headers:{cookie}}),{params:Promise.resolve({id:address.split("/").at(-1)!.split("?")[0]})});
 const shown=await read(colleague);assert.equal(shown.status,200);assert.equal(shown.headers.get("content-type"),"image/jpeg");assert.match(shown.headers.get("cache-control")!,/^private/);assert.deepEqual(Buffer.from(await shown.arrayBuffer()),jpeg(300,300));
 assert.equal((await read(stranger)).status,404);assert.equal((await read("")).status,401);
 assert.equal((await ask(removePicture,"DELETE",mine)).status,200);assert.equal((await read(colleague)).status,404);assert.deepEqual((await view(me)).pictures[me.userId],undefined);
 assert.equal((await name({name:"Synthetic other-sender"})).status,200);
});
test("a person chooses which emails about their envelopes they get",async()=>{
 const me=sender(),{e}=await sent("parallel"),cookie=await signIn(me),emails=async()=>(await (await profileRoute(new Request(origin+"/api/profile",{headers:{cookie}}))).json()).emails,choose=(emails:unknown)=>saveProfile(new Request(origin+"/api/profile",{method:"PATCH",headers:{cookie,origin},body:JSON.stringify({emails})}));
 const queued=async(event:string)=>{const id=randomUUID();await transaction(c=>automation.queueStatus(c,e,event,id));return (await getPool().query("SELECT 1 FROM delivery_jobs WHERE event_key=$1",[`notify:${id}`])).rowCount;};
 assert.deepEqual(await emails(),{signed:true,finished:true});assert.deepEqual([await queued("signed"),await queued("declined")],[1,1]);
 assert.equal((await choose({signed:false})).status,200);assert.deepEqual(await emails(),{signed:false,finished:true});assert.deepEqual([await queued("signed"),await queued("expired")],[0,1]);
 assert.equal((await choose({signed:true,finished:false})).status,200);assert.deepEqual([await queued("signed"),await queued("declined"),await queued("expired")],[1,0,0]);
 assert.equal((await choose({finished:true})).status,200);assert.deepEqual(await emails(),{signed:true,finished:true});
});
test("a new password signs the person out on every device, and nobody else",async()=>{
 const me=users["a:other-sender"],[one,two,other]=[await signIn(me),await signIn(me),await signIn(admin())],open=async(cookie:string)=>(await workspaceRoute(new Request(origin+"/api/workspace",{headers:{cookie}}))).status;
 const tell=(idToken:string,from=origin)=>passwordChanged(new Request(origin+"/api/auth/managed/password",{method:"POST",headers:{origin:from},body:JSON.stringify({idToken})}));
 assert.equal((await tell("not a token")).status,401);const proof=await nativeToken(process.env,me.email,password);assert.equal((await tell(proof,"https://elsewhere.example")).status,403);assert.deepEqual([await open(one),await open(two)],[200,200]);
 assert.equal((await tell(proof)).status,200);assert.deepEqual([await open(one),await open(two),await open(other)],[401,401,200]);
 assert.equal(await open(await signIn(me)),200);
});
test("an invitation says whose workspace it is, on its page and in its email",async()=>{
 const p=admin(),email=`company.${randomUUID()}@qa.test`,invited=await f.inviteStaff(p,{email,role:"sender"}) as {id:string;path?:string},{url}=await f.invitationLink(p,invited.id),token=url.split("/invite/")[1],{name}=(await workflow.workspace(p)).company;
 assert.deepEqual(await f.checkInvitation({token}),{open:true,company:{name,logo:null}});
 const job=(await getPool().query("SELECT payload FROM delivery_jobs WHERE event_key=$1",[`invite:${invited.id}`])).rows[0];assert.ok(automation.unseal<{text:string}>(job.payload).text.startsWith(`Synthetic admin invites you to the workspace of ${name}`));
 await f.cancelInvitation(p,invited.id);await denied(f.checkInvitation({token}),"INVITE_CANCELLED");
});

test("completion emails attach saved final PDFs for both parties, owner and copy recipient without early or duplicate attachments",async()=>{
 const pool=getPool(),owner={...sender(),userId:randomUUID(),email:`fictional-owner-${randomUUID()}@example.com`};
 await transaction(async c=>{
  await c.query('INSERT INTO "user"(id,name,email,email_verified) VALUES($1,$2,$3,true)',[owner.userId,"Fictional attachment owner",owner.email]);
  await c.query("INSERT INTO memberships(company_id,user_id,role) VALUES($1,$2,'sender')",[owner.companyId,owner.userId]);
 });
 const recipients=[{id:randomUUID(),name:"Avery Morgan",email:"fictional-avery@qa.test",order:1},{id:randomUUID(),name:"Jordan Lee",email:"fictional-jordan@qa.test",order:2}];
 let e=await workflow.createEnvelope(owner,"Synthetic completion attachments #579");
 const fixtures:(Awaited<ReturnType<typeof signingPdfFixture>>&{documentId:string})[]=[];
 for(const rotations of [[0,90],[180,270]]){
  const fixture=await signingPdfFixture(rotations,randomUUID(),recipients.map(r=>r.id));
  e=await workflow.uploadDocument(owner,e.id,e.version,`Fictional ${rotations.join("-")}.pdf`,fixture.bytes);
  const documentId=e.documents.find(d=>!fixtures.some(f=>f.documentId===d.id))!.id;
  fixture.fields.forEach(field=>{field.documentId=documentId;});fixtures.push({...fixture,documentId});
 }
 const fields=fixtures.flatMap(f=>f.fields),values=Object.assign({},...fixtures.map(f=>f.values)) as Record<string,string>;
 e=await workflow.saveDraft(owner,e.id,{version:e.version,title:e.title,routing:"sequential",recipients,fields,copies:[copyPerson("fictional-archive@qa.test")]});

 const config={AWS_REGION:"ap-south-1",NEANDER_EMAIL_FROM:"fictional-sender@example.com",AWS_SES_CONFIGURATION_SET:"isolated-attachments",WEBHOOK_DISPATCH_ENABLED:"0"};
 const saved=Object.fromEntries(Object.keys(config).map(key=>[key,process.env[key]]));
 Object.assign(process.env,config);
 type Command=Parameters<NonNullable<Parameters<typeof automation.runJobs>[0]>>[0];
 const captured:Command['input'][]=[];
 let throttle=true;
 // This transport is always injected: no test message can reach SES.
 const transport:NonNullable<Parameters<typeof automation.runJobs>[0]>=async command=>{
  if(command.input.Content?.Simple?.Subject?.Data?.includes(e.title)){
   captured.push(command.input);
   if(command.input.Content.Simple.Attachments?.length&&throttle){throttle=false;throw Object.assign(new Error("Synthetic throttle"),{name:"TooManyRequestsException"});}
  }
  return {MessageId:`synthetic-${captured.length}`};
 };
 const destination=(email:string)=>email.replace('@qa.test','@example.com');
 const deliver=async()=>{
  // Keep application verification guards intact. Only this fixture's encrypted
  // queue destinations use reserved example.com addresses to exercise SES mapping.
  for(const job of (await pool.query('SELECT id,payload FROM delivery_jobs WHERE envelope_id=$1',[e.id])).rows){
   const payload=automation.unseal(job.payload);
   await pool.query('UPDATE delivery_jobs SET payload=$2 WHERE id=$1',[job.id,automation.seal({...payload,email:destination(payload.email)})]);
  }
  await pool.query("UPDATE delivery_jobs SET created_at='1900-01-01',next_at=now() WHERE envelope_id=$1 AND status IN ('pending','retry','waiting')",[e.id]);
  await automation.runJobs(transport);
 };
 try{
  await workflow.sendEnvelope(owner,e.id,{version:e.version,confirmed:true,expiresInDays:7});
  // Queue aging below prioritizes this fixture, without scheduling extra reminders.
  await pool.query('UPDATE envelope_lifecycle SET reminder_days=0 WHERE envelope_id=$1',[e.id]);
  const requests=(await pool.query("SELECT recipient_id,payload FROM delivery_jobs WHERE envelope_id=$1 AND kind='signing_request'",[e.id])).rows;
  const access=recipients.map(r=>({token:new URL(automation.unseal(requests.find(j=>j.recipient_id===r.id)!.payload).actionUrl).pathname.split('/').at(-1)!}));
  await deliver();assert.equal(captured.length,1);assert.equal(captured[0].Content?.Simple?.Attachments,undefined);
  const submissions=recipients.map(r=>({idempotencyKey:randomUUID(),values:Object.fromEntries(fields.filter(f=>f.recipientId===r.id).map(f=>[f.id,values[f.id]]))}));
  for(let person=0;person<2;person++){
   for(const action of ['consent','submit']){
    const response=await recipientAction(new Request(origin+`/api/sign/${access[person].token}/${action}`,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(action==='consent'?{accepted:true}:submissions[person])}),{params:Promise.resolve({token:access[person].token,action})});
    assert.equal(response.status,200);
   }
   if(person===0){
    assert.equal((await workflow.getEnvelope(owner,e.id)).outputs.length,0);
    // Include a pre-upgrade sender job without event metadata, then delay both
    // owner notices until completion to ensure neither acquires attachments.
    const notice=(await pool.query("SELECT payload FROM delivery_jobs WHERE envelope_id=$1 AND kind='sender_notification'",[e.id])).rows[0];
    await transaction(c=>automation.queueMail(c,{...automation.unseal(notice.payload),statusEvent:undefined,key:`legacy-notice:${e.id}`}));
    // Deliver the second signing request, but deliberately delay the owner notices.
    await pool.query("UPDATE delivery_jobs SET next_at=now()+interval '1 day' WHERE envelope_id=$1 AND kind='sender_notification'",[e.id]);
    await pool.query("UPDATE delivery_jobs SET next_at=now() WHERE envelope_id=$1 AND kind='signing_request' AND status='waiting'",[e.id]);
    await automation.runJobs(transport);
    assert.equal(captured.length,2);assert.ok(captured.every(m=>!m.Content?.Simple?.Attachments));
   }
  }
  const stored=(await pool.query("SELECT * FROM outputs WHERE envelope_id=$1 AND kind='signed_pdf' ORDER BY document_id",[e.id])).rows;
  assert.equal(stored.length,2);
  await deliver();
  const retry=(await pool.query("SELECT id FROM delivery_jobs WHERE envelope_id=$1 AND status='retry'",[e.id])).rows;
  assert.equal(retry.length,1);await deliver();
  const completed=captured.filter(m=>m.Content?.Simple?.Attachments?.length);
  assert.equal(completed.length,5,"four completion recipients plus one throttled attempt");
  assert.deepEqual(new Set(completed.flatMap(m=>m.Destination?.ToAddresses??[])),new Set([...recipients.map(r=>destination(r.email)),owner.email,'fictional-archive@example.com']));
  const oldNotices=captured.filter(m=>m.Content?.Simple?.Subject?.Data===`Envelope signed: ${e.title}`);
  assert.equal(oldNotices.length,2);
  assert.ok(oldNotices.every(m=>!m.Content?.Simple?.Attachments),"delayed and legacy signed notifications must not attach final PDFs");
  for(const message of completed){
   const attachments=message.Content!.Simple!.Attachments!;assert.equal(attachments.length,2);
   for(let i=0;i<attachments.length;i++){
    const attachment=attachments[i];assert.equal(attachment.ContentType,'application/pdf');assert.equal(attachment.ContentDisposition,'ATTACHMENT');assert.equal(attachment.ContentTransferEncoding,'BASE64');
    assert.match(attachment.FileName!,/^[a-zA-Z0-9._ -]+\.pdf$/);
    assert.deepEqual(Buffer.from(attachment.RawContent!),stored[i].bytes);
   }
  }
  for(const file of stored)await assertPdfMatchesScreen(Buffer.from(completed[0].Content!.Simple!.Attachments![stored.indexOf(file)].RawContent!),fixtures.find(f=>f.documentId===file.document_id)!.marks);
  const jobs=(await pool.query("SELECT id,status FROM delivery_jobs WHERE envelope_id=$1 ORDER BY id",[e.id])).rows;
  assert.ok(jobs.every(j=>j.status==='provider_accepted'));
  const completion=(await pool.query("SELECT id FROM audit_events WHERE envelope_id=$1 AND event='completed'",[e.id])).rows[0];
  await Promise.all([0,1].map(()=>transaction(c=>automation.queueStatus(c,{...e,company_id:owner.companyId},'completed',completion.id))));
  for(let i=0;i<2;i++)assert.equal((await workflow.submit(access[i],submissions[i])).idempotent,true);
  const count=captured.length;await deliver();assert.equal(captured.length,count);
  assert.deepEqual((await pool.query("SELECT id,status FROM delivery_jobs WHERE envelope_id=$1 ORDER BY id",[e.id])).rows,jobs);
 }finally{
  // Leave no deliverable fictional non-.test destinations behind, even on assertion failure.
  await pool.query("UPDATE delivery_jobs SET status='cancelled' WHERE envelope_id=$1 AND status<>'provider_accepted'",[e.id]);
  await pool.query('UPDATE "user" SET email=$2 WHERE id=$1',[owner.userId,`${owner.userId}@qa.test`]);
  for(const [key,value] of Object.entries(saved))if(value===undefined)delete process.env[key];else process.env[key]=value;
 }
});
