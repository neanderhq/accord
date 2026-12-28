"use client";
import { useState } from "react";
import { Download, ShieldCheck } from "lucide-react";
import { Button } from "./ui/button";
import { ErrorNotice } from "./app-kit";
import { ApiError,readFile,request } from "@/lib/client-api";
import type { OutputView } from "@/lib/ui-types";
/** Reads a signed file or receipt, and refuses it when it isn't exactly the one that was recorded. */
export async function readVerified(output:OutputView,url:string,code?:string):Promise<ArrayBuffer> {
  const bytes=await request(url,code?{headers:{"x-access-code":code}}:{},async(r,arriving)=>{if(!r.ok){const v=await r.json();throw new ApiError(v.error??"Download unavailable",v.code??"DOWNLOAD_UNAVAILABLE",r.status);}return readFile(r,arriving);});
  const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))).map(v=>v.toString(16).padStart(2,"0")).join("");
  if(sha!==output.sha256||bytes.byteLength!==output.size)throw new Error("File integrity mismatch. Download stopped.");
  return bytes;
}
export function saveFile(bytes:BlobPart,name:string,type:string) {
  const url=URL.createObjectURL(new Blob([bytes],{type})),link=document.createElement("a");
  link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
}
export const outputType=(output:OutputView)=>output.kind==="receipt"?"application/json":"application/pdf";
export function Downloads({outputs,url,code}:{outputs:OutputView[];url:(o:OutputView)=>string;code?:string}) {
  const [error,setError]=useState<Error|null>(null),[busy,setBusy]=useState(""),[verified,setVerified]=useState("");
  return <div className="form-stack">{outputs.map(o=><div className="download-row" key={o.id}><strong>{o.name}</strong><code>SHA-256: {o.sha256}</code><small>{o.size.toLocaleString()} bytes</small><Button variant="outline" disabled={!!busy} onClick={async()=>{setBusy(o.id);setError(null);try{saveFile(await readVerified(o,url(o),code),o.name,outputType(o));setVerified(o.id);}catch(e){setError(e as Error);}finally{setBusy("");}}}><Download/>{busy===o.id?"Checking file…":"Verify bytes & download"}</Button>{verified===o.id&&<p className="flex gap-2 items-center"><ShieldCheck size={16}/>Downloaded bytes match this SHA-256 digest.</p>}</div>)}<ErrorNotice error={error}/></div>;
}
