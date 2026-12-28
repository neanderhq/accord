import { checkInvitation, redeemInvitation } from "@/server/features";
import { issueStaffSession } from "@/server/auth";
import { body,handled,json,sameOrigin } from "@/server/http";

export async function POST(req:Request,ctx:{params:Promise<{action:string}>}){
  return handled(async()=>{
    sameOrigin(req);
    const {action}=await ctx.params;
    if(action==="invite-check")return json(await checkInvitation(await body(req)));
    if(action!=="invite")return json({error:"Request a new password reset from Neander E-Signatures sign-in."},410);
    const {identity,user}=await redeemInvitation(await body(req));
    const response=json({accepted:true});
    response.headers.append("Set-Cookie",await issueStaffSession(identity,user));
    return response;
  });
}
