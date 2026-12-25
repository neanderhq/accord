import { setupCompany } from "@/server/company-setup";
import { issueStaffSession } from "@/server/auth";
import { ensureManagedSchedule } from "@/server/managed-scheduler";
import { body, handled, json, metadata, sameOrigin } from "@/server/http";

export function POST(request:Request){return handled(async()=>{
  sameOrigin(request);
  const setup = await setupCompany(await body(request),metadata(request));
  if ("requested" in setup) return json(setup);
  const { identity, user } = setup;
  const cookie=await issueStaffSession(identity,user);
  await ensureManagedSchedule();
  const result=json({created:true},201);
  result.headers.append("Set-Cookie",cookie);
  return result;
});}
