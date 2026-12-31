"use client";
import { useEffect,useState } from "react";
import { ChevronDown } from "lucide-react";
import type { OutputView } from "@/lib/ui-types";
import { api,ApiError,ErrorNotice } from "./app-kit";
import { DocumentCard } from "./document-card";
import { toLookAt } from "./document-pages";
import { DocumentPreview } from "./document-preview";
import { outputName,outputPages,outputPicture,useSaving } from "./downloads";
import { SigningHeader } from "./signing";
import { Button } from "./ui/button";
import { SecretInput } from "./secret-input";
import { ContentLoader } from "./content-loader";
import { Label } from "./ui/label";
import { useTabTitle } from "./tab-title";
import { TaskAnswer,useTask } from "./use-task";

/** The files somebody without an account may see: the same cards as in the app, and the fingerprints for whoever wants to check. */
function CopyFiles({outputs,url,code}:{outputs:OutputView[];url:(output:OutputView)=>string;code:string}) {
 const task=useTask(),saving=useSaving(task,url,code),[shown,setShown]=useState<OutputView|null>(null);
 return <div className="copy-files">
  <ul className="file-tiles" aria-label="Files">{outputs.map(output=><DocumentCard key={output.id} name={outputName(output)} picture={outputPicture(output)} facts={saving.facts(output)} onView={outputPages(output)?()=>setShown(output):undefined}>{saving.button(output,task.busy)}</DocumentCard>)}</ul>
  {task.error&&<TaskAnswer task={task} at={task.at}/>}
  <details className="draft-more"><summary><ChevronDown aria-hidden="true"/>Fingerprints of the files (SHA-256)</summary><dl>{outputs.map(output=><div key={output.id}><dt>{outputName(output)}</dt><dd><code>{output.sha256}</code> {output.size.toLocaleString()} bytes</dd></div>)}</dl></details>
  <DocumentPreview file={shown&&outputPages(shown)} url={file=>toLookAt(url(outputs.find(output=>output.id===file.id)!))} code={code||undefined} onClose={()=>setShown(null)}/>
 </div>;
}

export function Completion({token}:{token:string}) {
 return <CompletionAccess key={token} token={token}/>;
}

type CompletionView={title:string;outputs:OutputView[];pdfsOnly?:boolean;asSent?:boolean;sender?:string|null};
function CompletionAccess({token}:{token:string}) {
 const [value,setValue]=useState<(CompletionView&{code:string})|null>(null);
 const [error,setError]=useState<Error|null>(null),[busy,setBusy]=useState(true);
 const base=`/api/complete/${token}`;
 async function load(code:string,signal?:AbortSignal) {
   setBusy(true);
   try {
     const next=await api<CompletionView>(base,{signal,headers:code?{"x-access-code":code}:{}});
     if(!signal?.aborted){setValue({...next,code});setError(null);}
   } catch(error) {
     if(!signal?.aborted)setError(error as Error);
   } finally {
     if(!signal?.aborted)setBusy(false);
   }
 }
 useEffect(()=>{
   const controller=new AbortController();
   void load("",controller.signal);
   return ()=>controller.abort();
 },[token]);
 const needsCode=error instanceof ApiError&&(error.code==="CODE_REQUIRED"||error.code==="CODE_INVALID");
 useTabTitle(value?.title);
 if(!value&&!error)return <div className="signing-layout"><SigningHeader/><main className="signing-content"><ContentLoader label="Checking your download link"/></main></div>;
 return <div className="signing-layout"><SigningHeader/><main className="signing-content max-w-3xl">
   <p className="eyebrow">{value?.asSent?"Your copy":"Completion record"}</p><h1>{value?.title??"Completed documents"}</h1>
   <p className="my-4">{value?.asSent?`${value.sender??"The sender"} sent these documents to be signed. This is your copy, before anyone’s signature. You don’t have to do anything.`:value?.pdfsOnly?"Read-only access to the signed PDFs.":"Read-only access to the flattened PDFs and evidence receipt."} Every download is checked against its SHA-256 digest.</p>
   <ErrorNotice error={error}/>
   {value?<CopyFiles outputs={value.outputs} url={o=>`${base}?file=${o.id}`} code={value.code}/>:needsCode?
     <form method="post" className="form-stack" onSubmit={event=>{event.preventDefault();if(!busy)void load(String(new FormData(event.currentTarget).get("code")??""));}}>
       <Label htmlFor="completion-code">Recipient access code</Label>
       <SecretInput what="access code" id="completion-code" name="code" maxLength={64} autoComplete="off" required/>
       <Button disabled={busy}>{busy?"Checking…":"Open completed documents"}</Button>
     </form>:null}
 </main></div>;
}
