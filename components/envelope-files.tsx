"use client";
import { useState } from "react";
import { ChevronDown,Download,Eye,LoaderCircle,ReceiptText,ShieldCheck } from "lucide-react";
import { CERTIFICATE_PAGE,DOCX_NOTICE,fromDocx,pdfNotice } from "@/lib/model";
import type { DocumentView,EnvelopeView,OutputView } from "@/lib/ui-types";
import { counted } from "@/lib/utils";
import { DocumentPreview,PageFields } from "./document-preview";
import { outputType,readVerified,saveFile } from "./downloads";
import { fileSize,MiniPage } from "./draft-details";
import type { ConfirmationPresence } from "./envelope-frame";
import { Button } from "./ui/button";
import { TaskAnswer,useTask } from "./use-task";

export const outputUrl=(envelope:EnvelopeView,output:OutputView)=>`/api/envelopes/${envelope.id}/outputs?file=${output.id}`;
function freeName(name:string,taken:Set<string>) {
  const dot=name.lastIndexOf("."),stem=dot>0?name.slice(0,dot):name,ending=dot>0?name.slice(dot):"";
  let free=name;for(let n=2;taken.has(free);n++)free=`${stem} (${n})${ending}`;
  taken.add(free);return free;
}
const outputName=(output:OutputView)=>output.kind==="receipt"?"Completion receipt":output.kind==="certificate"?"Certificate of completion":output.name;
/** One signed file as it is, or all of them with the certificate and the receipt in one zip. Each one is checked first. */
export async function saveSigned(envelope:EnvelopeView) {
  const signed=envelope.outputs.filter(output=>output.kind==="signed_pdf");
  if(signed.length===1){saveFile(await readVerified(signed[0],outputUrl(envelope,signed[0])),signed[0].name,outputType(signed[0]));return;}
  const files:Record<string,Uint8Array>={},taken=new Set<string>();
  for(const output of envelope.outputs)files[freeName(output.name,taken)]=new Uint8Array(await readVerified(output,outputUrl(envelope,output)));
  const {zipSync}=await import("fflate");
  saveFile(zipSync(files,{level:0}) as Uint8Array<ArrayBuffer>,`${envelope.title.replace(/[^\p{L}\p{N} ._-]+/gu," ").trim().slice(0,80)||"envelope"}-signed.zip`,"application/zip");
}

/** The documents as cards. Pressing one opens its pages; what was signed can be downloaded beside it. */
export function EnvelopeFiles({envelope,disabled,onBusy,onConfirmationPresence}:{envelope:EnvelopeView;disabled:boolean;onBusy:(busy:boolean)=>void;onConfirmationPresence?:ConfirmationPresence}) {
  const {documents,outputs,fields,recipients}=envelope,task=useTask({onBusy}),[shown,setShown]=useState({id:"",signed:false,open:false}),[checked,setChecked]=useState<string[]>([]);
  const signedOf=(id:string)=>outputs.find(output=>output.document_id===id),others=outputs.filter(output=>!documents.some(document=>document.id===output.document_id)),words=documents.filter(fromDocx);
  const viewable=others.find(output=>output.id===shown.id&&output.pages),certificate:DocumentView|null=viewable?{id:viewable.id,name:outputName(viewable),sha256:viewable.sha256,size:viewable.size,geometry:Array.from({length:viewable.pages!},()=>CERTIFICATE_PAGE)}:null;
  const file=documents.find(document=>document.id===shown.id)??certificate,signed=signedOf(shown.id),asSigned=viewable??(shown.signed&&signed);
  const facts=(output:OutputView|undefined,text:string)=>{const checking=!!output&&task.busy&&task.at===output.id,done=!!output&&checked.includes(output.id);return <small role={output?"status":undefined} data-checked={done&&!checking||undefined}>{checking?"Checking…":done?"Checked and saved":text}</small>;};
  const download=(output:OutputView)=><Button type="button" variant="outline" size="icon" disabled={disabled} aria-label={`Download ${output.name}`} title="Download" onClick={()=>task.run(output.id,async()=>{saveFile(await readVerified(output,outputUrl(envelope,output)),output.name,outputType(output));setChecked(old=>[...old,output.id]);})}>{task.busy&&task.at===output.id?<LoaderCircle className="animate-spin"/>:<Download/>}</Button>;
  if(!documents.length)return <p className="draft-help">There are no files in this envelope yet.</p>;
  return <>
    <ul className="file-tiles">{documents.map(document=>{const output=signedOf(document.id);return <li key={document.id} data-state={output?"signed":undefined}>
      <button type="button" className="file-open" aria-label={`View ${document.name}`} onClick={()=>setShown({id:document.id,signed:!!output,open:true})}><MiniPage/><b title={document.name}>{document.name}</b></button>
      {facts(output,`${counted(document.geometry.length,"page")} · ${fileSize(document.size)}`)}
      <div className="file-buttons"><span className="file-eye" aria-hidden="true"><Eye/></span>{output&&download(output)}</div>
    </li>;})}{others.map(output=><li key={output.id} data-state="signed">{output.pages?<button type="button" className="file-open" aria-label={`View ${outputName(output)}`} onClick={()=>setShown({id:output.id,signed:true,open:true})}><span className="file-thumb" aria-hidden="true"><ShieldCheck/></span><b title={outputName(output)}>{outputName(output)}</b></button>:<><span className="file-thumb" aria-hidden="true"><ReceiptText/></span><b title={output.name}>{outputName(output)}</b></>}
      {facts(output,output.pages?`${counted(output.pages,"page")} · ${fileSize(output.size)}`:fileSize(output.size))}
      <div className="file-buttons">{!!output.pages&&<span className="file-eye" aria-hidden="true"><Eye/></span>}{download(output)}</div></li>)}</ul>
    {task.error&&<TaskAnswer task={task} at={task.at}/>}
    {documents.map(document=>pdfNotice(document.converter)&&<p key={document.id} className="draft-help"><b>{document.name}:</b> {pdfNotice(document.converter)}</p>)}
    {words.length>0&&<><p className="draft-help">Converted from Word: {words.map(document=>document.name).join(", ")}</p><details className="draft-more"><summary><ChevronDown aria-hidden="true"/>What changes when Word files are converted</summary><p className="draft-help">{DOCX_NOTICE}</p></details></>}
    <DocumentPreview file={shown.open&&file||null} name={viewable?outputName(viewable):asSigned?asSigned.name:file?.name} url={document=>asSigned?outputUrl(envelope,asSigned):`/api/envelopes/${envelope.id}/documents?file=${document.id}`} onClose={()=>setShown(old=>({...old,open:false}))} onConfirmationPresence={onConfirmationPresence}
      choice={signed&&<div className="file-version" role="group" aria-label="Version">{[true,false].map(value=><Button key={String(value)} type="button" variant="outline" aria-pressed={shown.signed===value} onClick={()=>setShown(old=>({...old,signed:value}))}>{value?"Signed":"As sent"}</Button>)}</div>}>
      {(document,page)=>!asSigned&&<PageFields file={document} page={page} fields={fields} recipients={recipients}/>}</DocumentPreview>
  </>;
}
