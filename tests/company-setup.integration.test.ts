import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { nativeToken } from "../scripts/test-native-auth.mjs";

test("empty company claim requires verified native identity and rolls back atomically",async()=>{
 const admin=new pg.Client({connectionString:process.env.DATABASE_URL});await admin.connect();
 const schema="setup_test_"+randomUUID().replaceAll("-","");
 try{
  await admin.query(`CREATE SCHEMA "${schema}"`);
  for(const table of ["companies","user","staff_identities","session","memberships","audit_events","request_limits"]){
   await admin.query(`CREATE TABLE "${schema}"."${table}" (LIKE public."${table}" INCLUDING ALL)`);
  }
  const url=new URL(process.env.DATABASE_URL!);url.searchParams.set("options",`-c search_path=${schema},public`);process.env.DATABASE_URL=url.toString();
  const origin=process.env.BETTER_AUTH_URL="http://localhost:3000";
  const key=process.env.COMPANY_SETUP_KEY="isolated-setup-key-"+"x".repeat(32);
  const {POST}=await import("../app/api/company-setup/route");
  const {getPool}=await import("../server/db");
  const {tenantAuth}=await import("../server/auth");
  const email=`owner-${randomUUID()}@example.test`,password="Synthetic setup password!";
  const native=await tenantAuth().createUser({email,password,emailVerified:false});
  const request=(idToken:string,setupKey=key,from=origin)=>new Request(origin+"/api/company-setup",{
   method:"POST",headers:{origin:from,"content-type":"application/json"},body:JSON.stringify({company:"Synthetic setup",name:"First admin",idToken,key:setupKey}),
  });
  const unverified=await nativeToken(process.env,email,password);
  assert.equal((await POST(request(unverified))).status,403);
  await tenantAuth().updateUser(native.uid,{emailVerified:true});
  const proof=await nativeToken(process.env,email,password);
  assert.equal((await POST(request(proof,key,"https://foreign.example"))).status,403);
  assert.equal((await POST(request(proof,"wrong-setup-key-"+"x".repeat(32)))).status,403);
  await admin.query(`ALTER TABLE "${schema}".audit_events ADD CONSTRAINT reject_setup CHECK (event<>'first_workspace_created')`);
  assert.equal((await POST(request(proof))).status,500);
  assert.equal((await admin.query(`SELECT count(*)::int AS n FROM "${schema}".companies`)).rows[0].n,0);
  await admin.query(`ALTER TABLE "${schema}".audit_events DROP CONSTRAINT reject_setup`);
  const results=await Promise.all([POST(request(proof)),POST(request(proof))]);
  assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
  assert.match(results.find(r=>r.status===201)!.headers.get("set-cookie")??"",/^accord[.].+HttpOnly/);
  const record=await admin.query(`SELECT u.email,m.role,i.provider_uid,
   (SELECT count(*)::int FROM "${schema}".audit_events WHERE event='first_workspace_created') AS audits
   FROM "${schema}".memberships m JOIN "${schema}"."user" u ON u.id=m.user_id JOIN "${schema}".staff_identities i ON i.user_id=u.id`);
  assert.deepEqual(record.rows,[{email,role:"admin",provider_uid:native.uid,audits:1}]);
  assert.equal((await POST(request(proof))).status,429);
  await getPool().end();
 }finally{await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);await admin.end();}
});
