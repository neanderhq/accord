import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { z } from "zod";
import { authConfiguration, issueStaffSession, revokeStaffSession, verifyStaffIdentity } from "@/server/auth";
import { ensureManagedSchedule } from "@/server/managed-scheduler";
import { body, handled, json, metadata, sameOrigin } from "@/server/http";
import { consumeLimit } from "@/server/features";

export const dynamic="force-dynamic";
export function GET(){return handled(async()=>json(authConfiguration()));}
export async function POST(req:Request){return handled(async()=>{
  sameOrigin(req);
  const {ip}=metadata(req);
  if(ip&&!ip.includes("%")&&isIP(ip)){
    const address=ipaddr.process(ip);
    // IPv6 privacy addresses on the same client network share a quota.
    const client=address.kind()==="ipv6"
      ? Buffer.from(address.toByteArray().slice(0,8)).toString("hex")+"/64"
      : address.toString();
    await consumeLimit(`managed-session:client:${client}`,60);
  }
  await consumeLimit("managed-session:capacity",600);
  const {idToken}=z.object({idToken:z.string().min(1).max(8192)}).parse(await body(req));
  const identity=await verifyStaffIdentity(idToken);
  await consumeLimit(`managed-session:identity:${JSON.stringify([identity.tenant,identity.uid])}`,20);
  await consumeLimit(`managed-session:tenant:${identity.tenant}`,300);
  const cookie=await issueStaffSession(identity);
  await ensureManagedSchedule();
  const result=json({signedIn:true});
  result.headers.append("Set-Cookie",cookie);
  return result;
});}
export async function DELETE(req:Request){return handled(async()=>{
  sameOrigin(req);
  const result=json({signedOut:true});
  result.headers.append("Set-Cookie",await revokeStaffSession(req.headers));
  return result;
});}
