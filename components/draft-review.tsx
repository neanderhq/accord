"use client";
import { Eye,FileText } from "lucide-react";
import { copyPeople,copyTimeNames,missingFields,type DraftStep } from "@/lib/envelope-wizard";
import { bySender } from "@/lib/model";
import type { DocumentView,EnvelopeView,ReissueCodeRequirement } from "@/lib/ui-types";
import { counted } from "@/lib/utils";
import { Choice } from "./app-kit";
import { PersonDot } from "./draft-details";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

const times=[1,3,7,14,30];
export type CodeDecision={removed:Record<string,boolean>;reason:string};
/** People of a copied envelope who needed an access code before and have none now. */
export const codesToDecide=(draft:EnvelopeView):ReissueCodeRequirement[]=>(draft.reissueCodeRequirements??[]).filter(requirement=>!draft.recipients.some(person=>person.id===requirement.recipientId&&((person.has_access_code&&person.accessCode!==null)||(person.accessCode?.length??0)>=6)));
export const codesDecided=(open:ReissueCodeRequirement[],decision:CodeDecision)=>!open.length||(open.every(requirement=>decision.removed[requirement.originalRecipientId])&&decision.reason.trim().length>=3);

export function DraftReview({draft,busy,emailOff,days,onDays,decision,onDecision,onView,onChange}:{draft:EnvelopeView;busy:boolean;emailOff:boolean;days:number;onDays:(days:number)=>void;decision:CodeDecision;onDecision:(decision:CodeDecision)=>void;onView:(document:DocumentView)=>void;onChange:(step:DraftStep,focus:string)=>void}) {
  const {documents,recipients,fields}=draft,ordered=recipients.length>1&&draft.routing==="sequential",open=codesToDecide(draft),mine=fields.filter(bySender).length,copies=copyPeople(draft),pages=new Set(fields.map(field=>`${field.documentId}:${field.page}`)).size;
  const link=(what:string,step:DraftStep,focus:string)=><Button type="button" variant="link" disabled={busy} aria-label={`Change ${what}`} onClick={()=>onChange(step,focus)}>Change</Button>;
  return <div className="draft-form">
    <dl className="draft-summary">
      <div><dt>Documents</dt><dd><ul>{documents.map(file=><li key={file.id}><button type="button" className="review-file" title={file.name} aria-label={`View ${file.name}, ${counted(file.geometry.length,"page")}`} onClick={()=>onView(file)}><FileText size={16} aria-hidden="true"/><span><b>{file.name}</b><small>{counted(file.geometry.length,"page")}</small></span><Eye size={16} aria-hidden="true"/></button></li>)}</ul></dd>{link("documents","details","draft-documents")}</div>
      <div><dt>{recipients.length<2?"Signs":ordered?"Sign in this order":"Sign at the same time"}</dt><dd><ul>{recipients.map((person,index)=><li key={person.id}><PersonDot person={person} index={index} ordered={ordered}/><span>{person.name}<small>{person.email} · {counted(fields.filter(field=>field.recipientId===person.id&&!bySender(field)).length,"field")}{(person.accessCode||(person.has_access_code&&person.accessCode!==null))?" · access code":""}</small></span></li>)}</ul></dd>{link("people","details","draft-people")}</div>
      {copies.length>0&&<div><dt>Only {copies.length===1?"gets":"get"} a copy</dt><dd><ul>{copies.map(copy=><li key={copy.id}><span className="review-copy">{copy.name.trim()||copy.email.trim()}<small>{copy.name.trim()?`${copy.email.trim()} · `:""}{copyTimeNames[copy.gets]}</small></span></li>)}</ul></dd>{link("copies","details",`copy-name-${copies[0].id}`)}</div>}
      <div><dt>Message</dt><dd>{draft.title}{draft.subject?.trim()&&<small className="draft-note">Email subject: {draft.subject.trim()}</small>}{draft.note?.trim()&&<small className="draft-note">{draft.note.trim()}</small>}</dd>{link("message","details","envelope-title")}</div>
      <div><dt>Fields</dt><dd>{counted(fields.length,"field")} on {counted(pages,"page")}{mine>0&&<small className="block">{mine} filled in by you</small>}</dd>{link("fields","fields","")}</div>
      <div><dt id="time-to-sign">Time to sign</dt><dd><Choice label="Time to sign" disabled={busy} value={String(days)} onChange={value=>onDays(Number(value))} options={times.map(value=>({value:String(value),label:counted(value,"day")}))}/></dd></div>
    </dl>
    {open.length>0&&<fieldset className="draft-codes" disabled={busy}>
      <legend>Access codes from the earlier envelope</legend>
      <p className="draft-help">These people needed an access code before. Give them a new one in the first step, or say here why they no longer need it. The reason is kept in the activity.</p>
      {open.map(({originalRecipientId,name})=><div key={originalRecipientId} className="draft-order"><Checkbox id={`code-removal-${originalRecipientId}`} checked={decision.removed[originalRecipientId]??false} onCheckedChange={checked=>onDecision({...decision,removed:{...decision.removed,[originalRecipientId]:checked===true}})}/><Label htmlFor={`code-removal-${originalRecipientId}`}>{name} no longer needs an access code</Label></div>)}
      {open.some(({originalRecipientId})=>decision.removed[originalRecipientId])&&<div className="draft-field"><Label htmlFor="code-removal-reason">Reason</Label><Input id="code-removal-reason" maxLength={500} value={decision.reason} onChange={event=>onDecision({...decision,reason:event.target.value})}/></div>}
    </fieldset>}
    <p className="draft-help">{emailOff?"Email is switched off in this workspace, so you get a link for each person after sending. ":""}Once sent, the documents and fields can’t be changed.</p>
  </div>;
}
export const readyToReview=(draft:EnvelopeView)=>{const {people,documents,texts}=missingFields(draft);return !people.length&&!documents.length&&!texts.length;};
