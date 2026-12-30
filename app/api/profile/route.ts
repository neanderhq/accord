import { account,saveAccount } from "@/server/account";
import { body,handled,json,principal,sameOrigin } from "@/server/http";
export const dynamic="force-dynamic";
export async function GET(req:Request){return handled(async()=>json(await account(await principal(req))));}
export async function PATCH(req:Request){return handled(async()=>{sameOrigin(req);return json(await saveAccount(await principal(req),await body(req)));});}
