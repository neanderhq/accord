import { z } from "zod";
import { endStaffSessions,verifyStaffIdentity } from "@/server/auth";
import { consumeLimit } from "@/server/features";
import { body,handled,json,sameOrigin } from "@/server/http";
export const dynamic="force-dynamic";
/** After a new password: signs the person out everywhere. They prove who they are with that password. */
export async function POST(req:Request){return handled(async()=>{
  sameOrigin(req);
  await consumeLimit("managed-session",60);
  const {idToken}=z.object({idToken:z.string().min(1).max(8192)}).parse(await body(req));
  await endStaffSessions(await verifyStaffIdentity(idToken));
  return json({signedOut:true});
});}
