"use client";
import { useCallback,useEffect,useState } from "react";
import { Layers } from "lucide-react";
import { savedNotRefreshed } from "@/lib/client-api";
import { DOCX_NOTICE,fromDocx } from "@/lib/model";
import type { EnvelopeView } from "@/lib/ui-types";
import { api,Choice } from "./app-kit";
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
  const [colleagues,setColleagues]=useState<Colleague[]>([]),[shares,setShares]=useState<Share[]>([]),newest=useNewest();
  const read=useCallback(async()=>{const latest=newest(),next=await api<Share[]>(`/api/envelopes/${id}/shares`);if(latest())setShares(next);},[id,newest]);
  useEffect(()=>{let active=true;const failed=(error:Error)=>{if(active)onError(error);};api<Colleague[]>("/api/manage/colleagues").then(next=>{if(active)setColleagues(next);}).catch(failed);read().catch(failed);return()=>{active=false;};},[read]);
  // The change is saved, so an answer that doesn't come back must not look like a failed change.
  const change=(action:"share"|"unshare",userId:string,done:string)=>run(async()=>{await api(`/api/envelopes/${id}/${action}`,{method:"POST",body:JSON.stringify({userId})});try{await read();}catch(error){throw savedNotRefreshed(error);}return done;});
  return <><p className="text-sm text-muted-foreground">Share access with active colleagues. Recipients and direct links are unaffected.</p><Choice label="Share with colleague" value="" disabled={busy} onChange={userId=>change("share",userId,"Envelope shared.")} options={colleagues.map(colleague=>({value:colleague.id,label:`${colleague.name} (${colleague.role})`}))}/><ul className="form-stack">{shares.map(share=>{const colleague=colleagues.find(other=>other.id===share.user_id);return <li key={share.user_id} className="flex items-center justify-between gap-2"><span>{colleague?.name??share.name??share.user_id}<small className="block text-muted-foreground">{colleague?.email??share.email??share.user_id}</small></span><Button type="button" variant="ghost" size="sm" disabled={busy} onClick={()=>change("unshare",share.user_id,"Sharing revoked.")}>Revoke</Button></li>;})}</ul>{!shares.length&&<p>No colleagues currently share this envelope.</p>}</>;
}

/** Keeps the documents, fields and one named role for each person, to use again. */
export function EnvelopeTemplate({envelope,busy,run,before,onDirty}:{envelope:EnvelopeView;busy:boolean;run:Run;before?:()=>Promise<void>;onDirty?:(dirty:boolean)=>void}) {
  const [name,setName]=useState(""),[roles,setRoles]=useState("");
  return <><p className="text-sm text-muted-foreground">Save this envelope as a template, then reuse its documents, fields and named roles more than once.</p>{envelope.documents.some(fromDocx)&&<p className="text-xs text-muted-foreground">Templates reuse the converted PDF. {DOCX_NOTICE}</p>}<Label htmlFor="template-name">Template name</Label><Input id="template-name" value={name} disabled={busy} onChange={event=>{setName(event.target.value);onDirty?.(true);}}/><Label htmlFor="template-roles">Named roles</Label><p id="template-roles-help" className="field-help">Separate with commas, in the order people sign.</p><Input id="template-roles" aria-describedby="template-roles-help" value={roles} disabled={busy} onChange={event=>{setRoles(event.target.value);onDirty?.(true);}}/><Button type="button" disabled={busy||!name.trim()||!roles.trim()} onClick={()=>run(async()=>{await before?.();await api("/api/manage/template-save",{method:"POST",body:JSON.stringify({envelopeId:envelope.id,name,roles:envelope.recipients.map((person,index)=>({recipientId:person.id,name:roles.split(",")[index]?.trim()||person.name}))})});onDirty?.(false);return "Template saved and reusable.";})}><Layers/>Save template</Button></>;
}
