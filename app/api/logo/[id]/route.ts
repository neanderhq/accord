import { readLogo } from "@/server/account";
import { handled } from "@/server/http";
export const dynamic="force-dynamic";
export async function GET(_req:Request,ctx:{params:Promise<{id:string}>}){return handled(async()=>readLogo((await ctx.params).id));}
