import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { bindStaff, verifyStaffIdentity } from "./auth";
import { transaction } from "./db";
import { fail } from "./errors";
import { consumeLimit } from "./features";

const setupInput=z.object({
  company:z.string().trim().min(1).max(100),
  name:z.string().trim().min(1).max(100),
  idToken:z.string().min(1).max(8192),
  key:z.string().min(32).max(1024),
});
export function setupKeyMatches(configured:string|undefined,provided:string) {
  if(!configured||configured.length<32||configured.length>1024)return false;
  const digest=(value:string)=>createHash("sha256").update(value,"utf8").digest();
  return timingSafeEqual(digest(configured),digest(provided));
}

export async function setupCompany(input:unknown,meta:{ip?:string;ua?:string}={}){
  await consumeLimit("first-company-setup",5);
  const configured=process.env.COMPANY_SETUP_KEY;
  if(!configured||configured.length<32||configured.length>1024)fail(503,"SETUP_KEY_UNAVAILABLE","The Neander workspace setup key is unavailable.");
  const value=setupInput.parse(input);
  if(!setupKeyMatches(configured,value.key))fail(403,"SETUP_KEY_INVALID","The workspace setup key does not match.");
  const identity=await verifyStaffIdentity(value.idToken);
  return transaction(async c=>{
    await c.query("LOCK TABLE companies IN SHARE ROW EXCLUSIVE MODE");
    // The historical template sample is separate and does not consume a real company claim.
    if((await c.query("SELECT 1 FROM companies WHERE id<>'aaca0000-0000-4000-8000-000000000001' LIMIT 1")).rowCount){
      fail(409,"SETUP_COMPLETE","A company already exists. Ask an administrator for an invitation.");
    }
    const companyId=randomUUID();
    const user=await bindStaff(c,identity,value.name);
    await c.query("INSERT INTO companies(id,name) VALUES($1,$2)",[companyId,value.company]);
    await c.query("INSERT INTO memberships(company_id,user_id,role) VALUES($1,$2,'admin')",[companyId,user.id]);
    await c.query("INSERT INTO audit_events(company_id,actor,event,ip,ua,data) VALUES($1,$2,'first_workspace_created',$3,$4,'{}'::jsonb)",
      [companyId,user.id,meta.ip??null,meta.ua??null]);
    return {identity,user};
  });
}
