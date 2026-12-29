import { consumeLimit } from "./features";
import { z, ZodError } from "zod";
import { plainProblems } from "@/lib/plain-problem";
import { AppError, fail } from "./errors";
import { getAuth } from "./auth";
import { originTrusted } from "./origins";
import { getPool } from "./db";
import type { Principal, Access } from "./workflow";
export const noStore={"Cache-Control":"no-store, private","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
export function json(value:unknown,status=200) {return Response.json(value,{status,headers:noStore});}
export async function handled(fn:()=>Promise<Response>) {try{return await fn();}catch(e){
  if(e instanceof AppError) return json({error:e.message,code:e.code},e.status);
  if(e instanceof ZodError) return json({error:plainProblems(e),code:"VALIDATION_ERROR"},400);
  const pgCode=(e as {code?:string})?.code;
  if(["ECONNREFUSED","ENOTFOUND","ETIMEDOUT","28P01","3D000","42P01"].includes(pgCode??"")) return json({code:"DATABASE_UNAVAILABLE",error:"Database unavailable or migrations missing. Check the isolated development DATABASE_URL and run the committed migration. No success has been recorded."},503);
  console.error("Accord request failed",{code:pgCode??"UNKNOWN"});
  return json({error:"The operation could not be completed. Reload and retry; contact the administrator if it continues.",code:"OPERATION_FAILED"},500);
}}
export function metadata(req:Request) {
  // Never trust browser-supplied forwarding headers. Only explicitly enabled deployment trust reads Cloud Run's appended hop.
  const ip=process.env.TRUST_PROXY_IP==="1" ? req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim().slice(0,64) : undefined;
  return {ip,ua:req.headers.get("user-agent")?.slice(0,512)};
}
export function sameOrigin(req:Request) {
  const expected=process.env.BETTER_AUTH_URL||(process.env.NODE_ENV!=="production"?new URL(req.url).origin:undefined);
  if(!expected) return fail(403,"ORIGIN_REJECTED","The address of this app is not set up yet. Ask the person who runs it to add it.");
  if(!originTrusted(req.headers.get("origin"),expected)) fail(403,"ORIGIN_REJECTED",`This app only works at ${new URL(expected).origin}. Open it there and try again.`);
}
export async function principal(req:Request):Promise<Principal> {
  getPool();const session=await getAuth().api.getSession({headers:req.headers});if(!session) fail(401,"SIGN_IN_REQUIRED","Sign in to your workspace.");
  const company=req.headers.get("x-company-id");
  const m=(await getPool().query("SELECT company_id FROM memberships WHERE user_id=$1 AND active=true AND ($2::uuid IS NULL OR company_id=$2::uuid) ORDER BY created_at LIMIT 1",[session.user.id,company?z.uuid().parse(company):null])).rows[0];
  await consumeLimit("user:"+session.user.id,240);
  if(!m) fail(403,"MEMBERSHIP_REQUIRED","Your workspace membership is inactive. Contact your administrator.");return {userId:session.user.id,companyId:m.company_id,...metadata(req)};
}
export const access=(req:Request,token:string):Access=>({token,code:req.headers.get("x-access-code")??undefined,...metadata(req)});
export async function boundedBody(req:Request,max:number) {
  if(Number(req.headers.get("content-length")??0)>max) fail(413,"BODY_TOO_LARGE","The request exceeds the allowed size.");
  const reader=req.body?.getReader();if(!reader) return Buffer.alloc(0);const chunks:Uint8Array[]=[];let size=0;
  try{while(true){const r=await reader.read();if(r.done)break;size+=r.value.length;if(size>max){await reader.cancel();fail(413,"BODY_TOO_LARGE","The request exceeds the allowed size.");}chunks.push(r.value);}}finally{reader.releaseLock();}
  return Buffer.concat(chunks);
}
export async function body(req:Request,max=256*1024) {try{return JSON.parse((await boundedBody(req,max)).toString());}catch(e){if(e instanceof AppError)throw e;fail(400,"JSON_INVALID","The request body is not valid JSON.");}}
/** A PDF or Word file sent as the whole request, with its name in a header. */
export async function uploadedFile(req:Request) {
  let name="";try{name=decodeURIComponent(req.headers.get("x-file-name")??"upload.pdf");}catch{/* An unreadable name is refused like an empty one. */}
  if(!uploadKind.test(req.headers.get("content-type")??"application/pdf")) fail(400,"FILE_INVALID",`“${name}” is not a PDF or DOCX file.`);
  return {name,bytes:await boundedBody(req,8*1024*1024)};
}
export const uploadKind=/^application\/(pdf|vnd\.openxmlformats-officedocument\.wordprocessingml\.document)$/;
// Browsers save under the second, exact name; the plain one is for programs that cannot read it (RFC 6266).
const encodedName=(name:string)=>encodeURIComponent(name.toWellFormed().replace(/\p{Cc}/gu,"_")).replace(/['()*]/g,character=>`%${character.charCodeAt(0).toString(16).toUpperCase()}`);
/** Only the app's own pages say that a file is to be looked at. Any other request is a download, and the browser saves it. */
export const fileUse=(url:URL)=>url.searchParams.getAll("for").join()==="view"?"view" as const:"download" as const;
export function file(d:{bytes:Buffer;name:string;sha256:string;kind?:string},use:"view"|"download"="view") {
  const contentType=d.kind==="receipt"?"application/json":"application/pdf";
  return new Response(new Uint8Array(d.bytes),{headers:{...noStore,"Content-Type":contentType,"Content-Length":String(d.bytes.length),"Content-Disposition":`${use==="view"?"inline":"attachment"}; filename="${d.name.replace(/[^a-zA-Z0-9 ._-]/g,"_")}"; filename*=UTF-8''${encodedName(d.name)}`,"X-Content-SHA256":d.sha256,"Content-Security-Policy":"sandbox"}});
}
