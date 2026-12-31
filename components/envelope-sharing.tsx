"use client";
import { useCallback,useEffect,useState } from "react";
import { Layers } from "lucide-react";
import { savedNotRefreshed } from "@/lib/client-api";
import { DOCX_NOTICE,fromDocx } from "@/lib/model";
import type { EnvelopeView } from "@/lib/ui-types";
import { api,Choice,useWorkspace } from "./app-kit";
import { useNewest } from "./navigation-guard";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

type Colleague={id:string;name:string;email:string;role:string};
type Share={user_id:string;name?:string;email?:string};
/** Runs a change, shows its error and then its notice. */
export type Run=(change:()=>Promise<string|void>)=>void;

/** Who else in the workspace can open the envelope. */
export function EnvelopeSharing({id,busy,run,onError}:{id:string;busy:boolean;run:Run;onError:(error:Error)=>void}) {
  const {workspace:{userId}}=useWorkspace(),[colleagues,setColleagues]=useState<Colleague[]>([]),[shares,setShares]=useState<Share[]>([]),newest=useNewest();
  const read=useCallback(async()=>{const latest=newest(),next=await api<Share[]>(`/api/envelopes/${id}/shares`);if(latest())setShares(next);},[id,newest]);
  useEffect(()=>{let active=true;const failed=(error:Error)=>{if(active)onError(error);};api<Colleague[]>("/api/manage/colleagues").then(next=>{if(active)setColleagues(next);}).catch(failed);read().catch(failed);return()=>{active=false;};},[read]);
  // The change is saved, so an answer that doesn't come back must not look like a failed change.
  const change=(action:"share"|"unshare",userId:string,done:string)=>run(async()=>{await api(`/api/envelopes/${id}/${action}`,{method:"POST",body:JSON.stringify({userId})});try{await read();}catch(error){throw savedNotRefreshed(error);}return done;});
  return <><Choice label="Share with colleague" value="" disabled={busy} onChange={userId=>change("share",userId,"Envelope shared.")} options={colleagues.filter(({id})=>id!==userId&&!shares.some(share=>share.user_id===id)).map(colleague=>({value:colleague.id,label:colleague.name}))}/><ul className="form-stack">{shares.map(share=>{const colleague=colleagues.find(other=>other.id===share.user_id);return <li key={share.user_id} className="flex items-center justify-between gap-2"><span>{colleague?.name??share.name??share.user_id}<small className="block text-muted-foreground">{colleague?.email??share.email??share.user_id}</small></span><Button type="button" variant="ghost" size="sm" disabled={busy} onClick={()=>change("unshare",share.user_id,"Sharing revoked.")}>Revoke</Button></li>;})}</ul>{!shares.length&&<p className="text-sm text-muted-foreground">No colleagues currently share this envelope.</p>}</>;
}

/** Keeps the documents, fields and one named role for each person, to use again. */
export function EnvelopeTemplate({envelope,busy,run,before,onDirty}:{envelope:EnvelopeView;busy:boolean;run:Run;before?:()=>Promise<void>;onDirty?:(dirty:boolean)=>void}) {
  const [name,setName]=useState(""),[roles,setRoles]=useState<Record<string,string>>({}),{recipients}=envelope;
  const named=recipients.map(person=>(roles[person.id]??"").trim()),twice=named.findIndex((role,index)=>role&&named.findIndex(other=>other.toLowerCase()===role.toLowerCase())<index);
  if(!recipients.length||!envelope.fields.length)return <p className="text-sm text-muted-foreground">Add the people and place the fields first. A template keeps both, so you can use them again.</p>;
  return <><p className="text-sm text-muted-foreground">Save this envelope as a template, then use its documents and fields again for other people.</p>{envelope.documents.some(fromDocx)&&<p className="text-xs text-muted-foreground">Templates reuse the converted PDF. {DOCX_NOTICE}</p>}<Label htmlFor="template-name">Template name</Label><Input id="template-name" value={name} disabled={busy} onChange={event=>{setName(event.target.value);onDirty?.(true);}}/><p className="field-help">Say what each person is, so you know next time whose name goes where.</p>{recipients.map((person,index)=><div key={person.id} className="settings-field"><Label htmlFor={`template-role-${index}`}>What is {person.name.trim()||person.email.trim()||`person ${index+1}`}?</Label><Input id={`template-role-${index}`} autoComplete="off" maxLength={60} placeholder={index?"For example, Landlord":"For example, Client"} disabled={busy} value={roles[person.id]??""} aria-invalid={index===twice||undefined} aria-describedby={index===twice?"template-role-twice":undefined} onChange={event=>{setRoles(old=>({...old,[person.id]:event.target.value}));onDirty?.(true);}}/>{index===twice&&<p id="template-role-twice" className="draft-problem" role="alert">Somebody else has this role already. Use another word.</p>}</div>)}<Button type="button" disabled={busy||!name.trim()||named.some(role=>!role)||twice>=0} onClick={()=>run(async()=>{await before?.();await api("/api/manage/template-save",{method:"POST",body:JSON.stringify({envelopeId:envelope.id,name,roles:recipients.map((person,index)=>({recipientId:person.id,name:named[index]}))})});onDirty?.(false);return "Template saved. It is in Settings, under Reusable templates.";})}><Layers/>Save template</Button></>;
}
