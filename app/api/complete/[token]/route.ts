import { handled,json,access,file,fileUse } from "@/server/http";
import { completionView } from "@/server/workflow";
export const dynamic="force-dynamic";
export async function GET(req:Request,ctx:{params:Promise<{token:string}>}){return handled(async()=>{const url=new URL(req.url),outputId=url.searchParams.get("file")??undefined,use=fileUse(url);const result=await completionView(access(req,(await ctx.params).token),outputId,use);return outputId?file(result as {name:string;bytes:Buffer;sha256:string;kind:string},use):json(result);});}
