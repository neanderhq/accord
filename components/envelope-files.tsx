"use client";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { DOCX_NOTICE,fromDocx,pdfNotice } from "@/lib/model";
import type { EnvelopeView,OutputView } from "@/lib/ui-types";
import { counted } from "@/lib/utils";
import { DocumentCard,fileSize } from "./document-card";
import { toLookAt } from "./document-pages";
import { DocumentPreview,PageFields } from "./document-preview";
import { outputName,outputPages,outputPicture,outputType,readVerified,saveFile,useSaving } from "./downloads";
import type { ConfirmationPresence } from "./envelope-frame";
import { Button } from "./ui/button";
import { TaskAnswer,useTask } from "./use-task";

export const outputUrl=(envelope:EnvelopeView,output:OutputView)=>`/api/envelopes/${envelope.id}/outputs?file=${output.id}`;
function freeName(name:string,taken:Set<string>) {
  const dot=name.lastIndexOf("."),stem=dot>0?name.slice(0,dot):name,ending=dot>0?name.slice(dot):"";
  let free=name;for(let n=2;taken.has(free);n++)free=`${stem} (${n})${ending}`;
  taken.add(free);return free;
}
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
  const {documents,outputs,fields,recipients}=envelope,task=useTask({onBusy}),[shown,setShown]=useState({id:"",signed:false,open:false}),saving=useSaving(task,output=>outputUrl(envelope,output));
  const signedOf=(id:string)=>outputs.find(output=>output.document_id===id),others=outputs.filter(output=>!documents.some(document=>document.id===output.document_id)),words=documents.filter(fromDocx);
  const viewable=others.find(output=>output.id===shown.id&&outputPages(output)),file=documents.find(document=>document.id===shown.id)??(viewable&&outputPages(viewable)),signed=signedOf(shown.id),asSigned=viewable??(shown.signed&&signed);
  const view=(id:string,signed:boolean)=>()=>setShown({id,signed,open:true});
  if(!documents.length)return <p className="draft-help">There are no files in this envelope yet.</p>;
  return <>
    <ul className="file-tiles">{documents.map(document=>{const output=signedOf(document.id),pages=document.geometry.length;return <DocumentCard key={document.id} name={document.name} state={output&&"signed"} facts={output?saving.facts(output,pages,document.size):<small>{counted(pages,"page")} · {fileSize(document.size)}</small>} onView={pages?view(document.id,!!output):undefined}>{output&&saving.button(output,disabled)}</DocumentCard>;})}
      {others.map(output=><DocumentCard key={output.id} name={outputName(output)} state="signed" picture={outputPicture(output)} facts={saving.facts(output)} onView={outputPages(output)?view(output.id,true):undefined}>{saving.button(output,disabled)}</DocumentCard>)}</ul>
    {task.error&&<TaskAnswer task={task} at={task.at}/>}
    {documents.map(document=>pdfNotice(document.converter)&&<p key={document.id} className="draft-help"><b>{document.name}:</b> {pdfNotice(document.converter)}</p>)}
    {words.length>0&&<><p className="draft-help">Converted from Word: {words.map(document=>document.name).join(", ")}</p><details className="draft-more"><summary><ChevronDown aria-hidden="true"/>What changes when Word files are converted</summary><p className="draft-help">{DOCX_NOTICE}</p></details></>}
    <DocumentPreview file={shown.open&&file||null} name={viewable?outputName(viewable):asSigned?asSigned.name:file?.name} url={document=>toLookAt(asSigned?outputUrl(envelope,asSigned):`/api/envelopes/${envelope.id}/documents?file=${document.id}`)} onClose={()=>setShown(old=>({...old,open:false}))} onConfirmationPresence={onConfirmationPresence}
      choice={signed&&<div className="file-version" role="group" aria-label="Version">{[true,false].map(value=><Button key={String(value)} type="button" variant="outline" aria-pressed={shown.signed===value} onClick={()=>setShown(old=>({...old,signed:value}))}>{value?"Signed":"As sent"}</Button>)}</div>}>
      {(document,page)=>!asSigned&&<PageFields file={document} page={page} fields={fields} recipients={recipients}/>}</DocumentPreview>
  </>;
}
