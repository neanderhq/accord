import { z } from "zod";
import { authConfiguration, issueStaffSession, revokeStaffSession, verifyStaffIdentity } from "@/server/auth";
import { ensureManagedSchedule } from "@/server/managed-scheduler";
import { body, handled, json, sameOrigin } from "@/server/http";
import { consumeLimit } from "@/server/features";

export const dynamic="force-dynamic";
export function GET(){return handled(async()=>json(authConfiguration()));}
export async function POST(req:Request){return handled(async()=>{
  sameOrigin(req);
  await consumeLimit("managed-session",60);
  const {idToken}=z.object({idToken:z.string().min(1).max(8192)}).parse(await body(req));
  const cookie=await issueStaffSession(await verifyStaffIdentity(idToken));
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
