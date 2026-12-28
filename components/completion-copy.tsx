"use client";
import { useEffect,useRef,useState } from "react";
import { copyText } from "@/lib/copy-text";
import { formatMinute } from "@/lib/dates";
import { copyTimeAfter,type EnvelopeGuard } from "@/lib/envelope-wizard";
import type { CopyView } from "@/lib/ui-types";
import { api,ErrorNotice } from "./app-kit";
import { Button } from "./ui/button";

type Result={version:number;copies:CopyView[]};
const states:Record<CopyView["state"],string>={waiting:"Gets it when everyone has signed",active:"Can open the documents",revoked:"Access stopped",expired:"The link has run out",closed:"Signing was closed, so the documents are no longer shown"};
const emails:Record<string,string>={provider_accepted:"The email was sent.",failed:"The email did not arrive. Copy the link and pass it on.",uncertain:"The email may not have arrived.",not_configured:"No email went out, because email is switched off. Copy the link and pass it on.",disabled:"No email went out. Copy the link and pass it on.",qa_blocked:"No email went out. Copy the link and pass it on.",cancelled:"No email went out."};
/** The people who get a copy without signing: what they have now, and stopping or renewing it. */
export function CompletionCopy({id,state,disabled,onSaved,onGuardChange}:{id:string;state:string;disabled:boolean;onSaved:(result:Result)=>void;onGuardChange?:(guard:EnvelopeGuard)=>void}) {
  const [result,setResult]=useState<Result|null>(null),[error,setError]=useState<Error|null>(null),[working,setWorking]=useState(false),[notice,setNotice]=useState(""),[link,setLink]=useState(""),operation=useRef(false);
  const url=`/api/envelopes/${id}/completion-copy`;
  useEffect(()=>{onGuardChange?.({dirty:false,busy:working});},[working,onGuardChange]);
  useEffect(()=>{
    let active=true;
    api<Result>(url).then(next=>{if(active)setResult(next);}).catch(error=>{if(active)setError(error);});
    return()=>{active=false;};
  },[url,state]);
  async function run(done:string,work:()=>Promise<unknown>) {
    if(operation.current||disabled)return;
    operation.current=true;setWorking(true);onGuardChange?.({dirty:false,busy:true});setError(null);setNotice("");setLink("");
    try{if(await work()!==false)setNotice(done);}catch(error){setError(error as Error);}finally{operation.current=false;setWorking(false);}
  }
  const post=<T,>(action:string,copyId:string)=>api<T>(url,{method:"POST",body:JSON.stringify({action,copyId})});
  const change=(action:"revoke"|"renew",copy:CopyView,done:string)=>run(done,async()=>{const next=await post<Result>(action,copy.id);setResult(next);onSaved(next);});
  return <div className="form-stack">
    {result?.copies.length?<ul className="copy-list">{result.copies.map(copy=>{const name=copy.name||copy.email;return <li key={copy.id}>
      <div><b>{name}</b>{copy.name&&<span>{copy.email}</span>}
        <span>{copy.state!=="waiting"&&`${copyTimeAfter[copy.gets]} · `}{states[copy.state]}{copy.state==="active"&&copy.expiresAt&&` until ${formatMinute(copy.expiresAt)}`}</span>
        {copy.state==="active"&&copy.delivery&&<span>{emails[copy.delivery]??"The email is on its way."}</span>}</div>
      <div>
        {copy.state==="active"&&copy.delivery!=="provider_accepted"&&<Button variant="outline" disabled={disabled||working} aria-label={`Copy the link for ${name}`} onClick={()=>void run(`Link for ${name} copied.`,async()=>{const {text,copied}=await copyText(post<{url:string}>("link",copy.id).then(({url})=>url));if(!copied)setLink(text);return copied;})}>Copy link</Button>}
        {copy.state==="active"&&<Button variant="outline" disabled={disabled||working} aria-label={`Stop access for ${name}`} onClick={()=>void change("revoke",copy,`${name} can no longer open the documents.`)}>Stop access</Button>}
        {(copy.state==="revoked"||copy.state==="expired")&&<Button variant="outline" disabled={disabled||working} aria-label={`Give ${name} access again`} onClick={()=>void change("renew",copy,`${name} has access again, with a new link.`)}>Give access again</Button>}
      </div></li>;})}</ul>:result?<p>Nobody else gets a copy of this envelope.</p>:!error&&<p>Loading…</p>}
    <ErrorNotice error={error}/>
    {link&&<p className="break-all text-sm" role="status">Copy this link: {link}</p>}
    <p role="status" className="text-sm text-muted-foreground empty:sr-only">{notice}</p>
  </div>;
}
