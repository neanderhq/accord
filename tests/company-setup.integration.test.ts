import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import pg from "pg";

test("empty company claim requires verified native identity and rolls back atomically",async()=>{
 const admin=new pg.Client({connectionString:process.env.DATABASE_URL});await admin.connect();
 const schema="setup_test_"+randomUUID().replaceAll("-","");
 const email=`owner-${randomUUID()}@example.test`,password="Synthetic setup password!";
 const publisher = createServer((request, response) => {
  assert.equal(request.url, "/cloud/auth/first-publisher");
  response.writeHead(200, {"content-type":"application/json"}).end(JSON.stringify({email}));
 });
 publisher.listen(0,"127.0.0.1");
 await once(publisher,"listening");
 try{
  await admin.query(`CREATE SCHEMA "${schema}"`);
  for(const table of ["companies","user","staff_identities","session","memberships","audit_events","request_limits"]){
   await admin.query(`CREATE TABLE "${schema}"."${table}" (LIKE public."${table}" INCLUDING ALL)`);
  }
  const url=new URL(process.env.DATABASE_URL!);url.searchParams.set("options",`-c search_path=${schema},public`);process.env.DATABASE_URL=url.toString();
  const origin=process.env.BETTER_AUTH_URL="http://localhost:3000";
  process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL=`http://127.0.0.1:${(publisher.address() as AddressInfo).port}/cloud/auth/first-publisher`;
  const {POST}=await import("../app/api/company-setup/route");
  const {getPool}=await import("../server/db");
  const request=(data:Record<string, unknown>,from=origin)=>new Request(origin+"/api/company-setup",{
   method:"POST",headers:{origin:from,"content-type":"application/json"},body:JSON.stringify(data),
  });
  const claim=(code:string,who=email)=>({action:"claim",company:"Synthetic setup",name:"First admin",email:who,code,password});
  const mailbox = async () => {
   const path=`/emulator/v1/projects/${process.env.NEANDER_AUTH_PROJECT_ID}/tenants/${process.env.NEANDER_AUTH_TENANT_ID}/oobCodes`;
   const response=await fetch(new URL(path,process.env.ACCORD_TEST_AUTH_EMULATOR_URL));
   assert.equal(response.status,200);
   return (await response.json()).oobCodes as {email:string;requestType:string;oobCode:string}[];
  };
  const link = async () => {
   assert.equal((await POST(request({action:"request-link", email}))).status,200);
   const code=(await mailbox()).findLast(item=>item.email===email&&item.requestType==="EMAIL_SIGNIN")?.oobCode;
   assert.ok(code);
   return code;
  };
  const originalFetch=globalThis.fetch;
  try {
   globalThis.fetch=async (input,init)=>{
    const endpoint=new URL(input instanceof Request?input.url:String(input));
    if(endpoint.pathname.startsWith("/identitytoolkit.googleapis.com/"))throw new TypeError("Synthetic transport failure");
    return originalFetch(input,init);
   };
   for(const input of [{action:"request-link",email},claim("synthetic-unused-code")]){
    const response=await POST(request(input));
    assert.equal(response.status,503);
    assert.equal((await response.json()).code,"AUTH_PROVIDER_UNAVAILABLE");
   }
   assert.equal((await admin.query(`SELECT count(*)::int AS n FROM "${schema}".companies`)).rows[0].n,0);
  } finally {globalThis.fetch=originalFetch;}
  // Start the existing throttle scenarios with fresh counters in this synthetic schema only.
  await admin.query(`DELETE FROM "${schema}".request_limits`);
  assert.equal((await POST(request(claim("invalid"),"https://foreign.example"))).status,403);
  assert.equal((await POST(request({action:"request-link",email:"other@example.test"}))).status,200);
  assert.equal((await mailbox()).some(item=>item.email==="other@example.test"),false);
  assert.equal((await POST(request(claim("invalid","other@example.test")))).status,403);
  assert.equal((await POST(request(claim("invalid")))).status,401);
  // The sign-in page only starts with a new company while nobody could sign in.
  const {GET}=await import("../app/api/setup/route"),first=async()=>(await (await GET()).json()).firstCompany;
  assert.equal(await first(),true);
  await admin.query(`INSERT INTO "${schema}".staff_identities(user_id,tenant_id,provider_uid) VALUES('sample','sample','sample')`);assert.equal(await first(),false);
  await admin.query(`DELETE FROM "${schema}".staff_identities`);
  await admin.query(`ALTER TABLE "${schema}".audit_events ADD CONSTRAINT reject_setup CHECK (event<>'first_workspace_created')`);
  assert.equal((await POST(request(claim(await link())))).status,500);
  assert.equal((await admin.query(`SELECT count(*)::int AS n FROM "${schema}".companies`)).rows[0].n,0);
  await admin.query(`ALTER TABLE "${schema}".audit_events DROP CONSTRAINT reject_setup`);
  const codes=[await link(),await link()];
  const results=await Promise.all(codes.map(code=>POST(request(claim(code)))));
  assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
  assert.match(results.find(r=>r.status===201)!.headers.get("set-cookie")??"",/^accord[.].+HttpOnly/);
  const record=await admin.query(`SELECT u.email,m.role,i.provider_uid,
   (SELECT count(*)::int FROM "${schema}".audit_events WHERE event='first_workspace_created') AS audits
   FROM "${schema}".memberships m JOIN "${schema}"."user" u ON u.id=m.user_id JOIN "${schema}".staff_identities i ON i.user_id=u.id`);
  assert.deepEqual(record.rows.map(({provider_uid,...row})=>({...row,linked:Boolean(provider_uid)})),[{email,role:"admin",linked:true,audits:1}]);
  assert.equal((await POST(request(claim(codes[0])))).status,429);
  assert.equal(await first(),false);
  await getPool().end();
 }finally{
  await new Promise<void>((resolve,reject)=>publisher.close(error=>error?reject(error):resolve()));
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);await admin.end();
 }
});
