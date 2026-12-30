import { readPicture } from "@/server/account";
import { handled,principal } from "@/server/http";
export const dynamic="force-dynamic";
export async function GET(req:Request,ctx:{params:Promise<{id:string}>}){return handled(async()=>readPicture(await principal(req),(await ctx.params).id));}
