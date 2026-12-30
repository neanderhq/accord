"use client";
import { useRef,useState } from "react";
import { Ellipsis,History,Layers,Trash2,Users } from "lucide-react";
import { templatesStop } from "@/lib/envelope-story";
import type { EnvelopeView } from "@/lib/ui-types";
import { api,ErrorNotice } from "./app-kit";
import { ButtonPopover } from "./button-popover";
import { EnvelopeActivity } from "./envelope-activity";
import { useConfirmationPresence,type ConfirmationPresence } from "./envelope-frame";
import { EnvelopeSharing,EnvelopeTemplate,type Run } from "./envelope-sharing";
import { Button } from "./ui/button";
import { Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle } from "./ui/dialog";
import { DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuSeparator,DropdownMenuTrigger } from "./ui/dropdown-menu";

type Part="share"|"template"|"activity"|"delete";
const titles:Record<Part,[string,string]>={share:["Share with a colleague","They can open this draft in the workspace. Nothing changes for the people who sign."],template:["Save as a template","The draft itself stays as it is."],activity:["Activity","What happened to this draft, in UTC."],delete:["Delete this draft?","Nobody was asked to sign it. An administrator can restore it later."]};
/** What a sender needs now and then for a draft, out of the way of the three steps. */
export function DraftMenu({envelope,busy,save,onBusy,onDeleted,onConfirmationPresence}:{envelope:EnvelopeView;busy:boolean;save:()=>Promise<boolean>;onBusy:(busy:boolean)=>void;onDeleted:()=>void;onConfirmationPresence?:ConfirmationPresence}) {
  const [part,setPart]=useState<Part>("share"),[open,setOpen]=useState(false),[working,setWorking]=useState(false),[error,setError]=useState<Error|null>(null),[notice,setNotice]=useState(""),[activity,setActivity]=useState<EnvelopeView|null>(null),trigger=useRef<HTMLButtonElement>(null),running=useRef(false),gone=useRef(false);
  const release=useConfirmationPresence(open,working,setOpen,onConfirmationPresence);
  const saved=async()=>{if(!await save())throw new Error("The draft couldn’t be saved, so nothing was done. Try again.");};
  const run:Run=change=>{if(running.current)return;running.current=true;setWorking(true);onBusy(true);setError(null);setNotice("");void change().then(done=>setNotice(done??"")).catch(problem=>setError(problem as Error)).finally(()=>{running.current=false;setWorking(false);onBusy(false);});};
  function show(next:Part){
    setPart(next);setError(null);setNotice("");setActivity(null);setOpen(true);
    if(next==="activity")run(async()=>{setActivity(await api<EnvelopeView>(`/api/envelopes/${envelope.id}`));});
  }
  return <><DropdownMenu modal={false}><DropdownMenuTrigger asChild><Button ref={trigger} type="button" variant="ghost" size="icon" className="envelope-close" disabled={busy} data-hint="More actions" aria-label="More for this draft"><Ellipsis/></Button></DropdownMenuTrigger><DropdownMenuContent align="end" data-motion="popup" onCloseAutoFocus={event=>{if(open)event.preventDefault();}}>
    <DropdownMenuItem onSelect={()=>show("share")}><Users/>Share with a colleague</DropdownMenuItem><DropdownMenuItem onSelect={()=>show("template")}><Layers/>Save as a template</DropdownMenuItem><DropdownMenuItem onSelect={()=>show("activity")}><History/>Activity</DropdownMenuItem><DropdownMenuSeparator/><DropdownMenuItem variant="destructive" onSelect={()=>show("delete")}><Trash2/>Delete draft</DropdownMenuItem>
  </DropdownMenuContent></DropdownMenu>
  {part==="share"?<ButtonPopover open={open} onOpenChange={setOpen} button={trigger} busy={working} title={titles.share[0]} description={titles.share[1]} onClosed={()=>{if(release())trigger.current?.focus();}}>
    <div className="form-stack"><EnvelopeSharing id={envelope.id} busy={working} run={run} onError={setError}/></div><ErrorNotice error={error}/>{notice&&<p className="notice" role="status">{notice}</p>}
  </ButtonPopover>
  :<Dialog open={open} onOpenChange={next=>{if(!working)setOpen(next);}}><DialogContent className={`envelope-confirmation${part==="activity"?" activity-window":""}`} closeDisabled={working} onCloseAutoFocus={event=>{event.preventDefault();if(release())if(gone.current)onDeleted();else trigger.current?.focus();}}>
    <DialogHeader><DialogTitle>{titles[part][0]}</DialogTitle><DialogDescription>{titles[part][1]}</DialogDescription></DialogHeader>
    {part!=="delete"&&<div className="form-stack">{part==="template"?<EnvelopeTemplate envelope={envelope} busy={working} run={run} before={saved}/>:activity?<EnvelopeActivity id={envelope.id} initial={{events:activity.events,nextActivityCursor:activity.nextActivityCursor??null}}/>:!error&&<p>Loading the activity…</p>}</div>}
    {part==="delete"&&templatesStop(envelope)&&<p className="draft-problem">{templatesStop(envelope)}</p>}
    <ErrorNotice error={error}/>{notice&&<p className="notice" role="status">{notice}</p>}
    {part==="delete"&&<DialogFooter><Button type="button" variant="outline" disabled={working} onClick={()=>setOpen(false)}>Keep the draft</Button><Button type="button" variant="destructive" disabled={working} onClick={()=>run(async()=>{await api("/api/manage/lifecycle",{method:"POST",body:JSON.stringify({envelopeId:envelope.id,action:"delete"})});gone.current=true;setOpen(false);})}>{working?"Deleting…":"Delete draft"}</Button></DialogFooter>}
  </DialogContent></Dialog>}</>;
}
