import { statusExport } from "@/server/export";
import { handled,json,principal,body,sameOrigin,noStore,uploadKind,uploadedFile } from "@/server/http";
import { createEnvelope,createFromDocument,workspace } from "@/server/workflow";
export const dynamic="force-dynamic";
// A name makes an empty draft; a file makes a draft that is named after it.
export async function POST(req:Request){return handled(async()=>{
 sameOrigin(req);const p=await principal(req);
 if(uploadKind.test(req.headers.get("content-type")??"")){const {name,bytes}=await uploadedFile(req);return json(await createFromDocument(p,name,bytes),201);}
 return json(await createEnvelope(p,(await body(req)).title),201);
});}
export async function GET(req:Request){return handled(async()=>new Response(await statusExport(await principal(req),Object.fromEntries(new URL(req.url).searchParams)),{headers:{...noStore,"Content-Type":"text/csv","Content-Disposition":"attachment; filename=envelopes.csv"}}));}
