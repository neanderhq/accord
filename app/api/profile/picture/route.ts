import { savePicture } from "@/server/account";
import { boundedBody,handled,json,principal,sameOrigin } from "@/server/http";
export const dynamic="force-dynamic";
export async function PUT(req:Request){return handled(async()=>{sameOrigin(req);return json(await savePicture(await principal(req),await boundedBody(req,128*1024)));});}
export async function DELETE(req:Request){return handled(async()=>{sameOrigin(req);return json(await savePicture(await principal(req),null));});}
