"use client";
import { Fragment,useRef,useState,type ReactNode } from "react";
import { Archive,Ban,CalendarClock,Ellipsis,FileCheck2,FlaskConical,Layers,RefreshCw,RotateCcw,ShieldCheck,Trash2,UserPen,Users,type LucideIcon } from "lucide-react";
import type { EnvelopePart } from "@/lib/envelope-story";
import { formatMinuteUtc } from "@/lib/dates";
import { signingTurn } from "@/lib/envelope-wizard";
import { templatesStop } from "@/lib/envelope-story";
import type { EnvelopeView,RecipientView } from "@/lib/ui-types";
import { api,ApiError } from "./app-kit";
import { CompletionCopy } from "./completion-copy";
import { CorrectPerson } from "./correct-person";
import { Downloads } from "./downloads";
import { outputUrl } from "./envelope-files";
import { useConfirmationPresence,type ConfirmationPresence } from "./envelope-frame";
import { ScheduleFields,type ScheduleChange } from "./envelope-schedule";
import { ButtonPopover } from "./button-popover";
import { EnvelopeSharing,EnvelopeTemplate } from "./envelope-sharing";
import { AlertDialog,AlertDialogAction,AlertDialogCancel,AlertDialogContent,AlertDialogDescription,AlertDialogFooter,AlertDialogHeader,AlertDialogTitle } from "./ui/alert-dialog";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle } from "./ui/dialog";
import { DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuSeparator,DropdownMenuTrigger } from "./ui/dropdown-menu";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { TaskAnswer,useTask } from "./use-task";

const parts:Record<EnvelopePart,{icon:LucideIcon;item:string;title:string;text:string}>={
  correct:{icon:UserPen,item:"Change name or email",title:"Change name or email",text:"Signatures that are already there stay. If someone else signs instead, enter that person here."},
  share:{icon:Users,item:"Share with a colleague",title:"Share with a colleague",text:"They can open this envelope in the workspace. Nothing changes for the people who sign."},
  template:{icon:Layers,item:"Save as a template",title:"Save as a template",text:"This envelope stays as it is."},
  schedule:{icon:CalendarClock,item:"Reminders and retention",title:"Reminders and retention",text:"These settings apply to this envelope only. Signed originals are always kept."},
  copy:{icon:FileCheck2,item:"People who get a copy",title:"People who get a copy",text:"They open the documents with their own link and can’t sign or change anything. A link to the signed files lasts 30 days."},
  evidence:{icon:ShieldCheck,item:"Evidence details",title:"Evidence details",text:"Every file has a fingerprint, its SHA-256 digest. A changed file would no longer match it."},
  links:{icon:FlaskConical,item:"Test links",title:"Test links",text:"Only on a development computer. The links are shown once, and new ones stop the ones before. No email is sent."},
  archive:{icon:Archive,item:"Archive",title:"Archive this envelope?",text:"It leaves the active list and stays under Show: Archived envelopes. Nothing is deleted, and you can restore it."},
  restore:{icon:RotateCcw,item:"Restore",title:"Restore this envelope?",text:"It returns to the active list."},
  void:{icon:Ban,item:"Void envelope",title:"Void this envelope?",text:"Nobody can sign it any more and the links stop working. People who were asked by email are told. This can’t be undone."},
  reissue:{icon:RotateCcw,item:"Make a corrected copy",title:"Make a corrected copy",text:"You get a new draft with the same files, people and fields to change and send. This envelope stays as it is."},
  delete:{icon:Trash2,item:"Delete",title:"Delete this envelope?",text:"Only administrators can do this. Signed originals are kept."},
};
/** What is needed now and then, out of the way of the page. */
export function EnvelopeMenu({groups,busy,onChoose,triggerRef}:{groups:EnvelopePart[][];busy:boolean;onChoose:(part:EnvelopePart)=>void;triggerRef:React.RefObject<HTMLButtonElement|null>}) {
  const chosen=useRef(false);
  if(!groups.length)return null;
  return <DropdownMenu modal={false} onOpenChange={open=>{if(open)chosen.current=false;}}><DropdownMenuTrigger asChild><Button ref={triggerRef} type="button" variant="ghost" size="icon" className="envelope-close" disabled={busy} data-hint="More actions" aria-label="More for this envelope"><Ellipsis/></Button></DropdownMenuTrigger><DropdownMenuContent align="end" data-motion="popup" onCloseAutoFocus={event=>{if(chosen.current)event.preventDefault();}}>
    {groups.map((group,index)=><Fragment key={index}>{index>0&&<DropdownMenuSeparator/>}{group.map(part=>{const {icon:Icon,item}=parts[part];return <DropdownMenuItem key={part} variant={part==="void"||part==="delete"?"destructive":undefined} onSelect={()=>{chosen.current=true;onChoose(part);}}><Icon/>{item}</DropdownMenuItem>;})}</Fragment>)}
  </DropdownMenuContent></DropdownMenu>;
}

type Changes={reread:(known?:Partial<EnvelopeView>)=>Promise<void>;onCopy:(id:string)=>ReactNode};
type Link={name:string;email:string;path:string};
/** One part of the menu, in a small dialog. Sharing opens at the menu’s button. What is typed there is never lost without a question. */
export function EnvelopePartDialog({part,button,person,emailOff,open,envelope,disabled,onClose,onClosed,onBusy,onDirty,onDone,onSaved,onVersion,onConfirmationPresence,reread,onCopy}:{part:EnvelopePart;button:React.RefObject<HTMLButtonElement|null>;person?:RecipientView;emailOff:boolean;open:boolean;envelope:EnvelopeView;disabled:boolean;onClose:()=>void;onClosed:()=>void;onBusy:(busy:boolean)=>void;onDirty:(dirty:boolean)=>void;onDone:(done:ReactNode)=>void;onSaved?:(saved:boolean)=>void;onVersion:(version:number)=>void;onConfirmationPresence?:ConfirmationPresence}&Changes) {
  const [discard,setDiscard]=useState(false),[reason,setReason]=useState(""),[copyToo,setCopyToo]=useState(false),[links,setLinks]=useState<Link[]>([]),dirty=useRef(false),returnTo=useRef<HTMLElement|null>(null);
  const task=useTask({onBusy,onSaved}),busy=task.busy||disabled,{title,text}=parts[part],id=envelope.id;
  const mark=(value:boolean)=>{dirty.current=value;onDirty(value);};
  function close(){setDiscard(false);mark(false);onClose();}
  function change(next:boolean){if(next||busy)return;if(dirty.current){returnTo.current=document.activeElement as HTMLElement;setDiscard(true);}else close();}
  const release=useConfirmationPresence(open,busy,change,onConfirmationPresence),releaseDiscard=useConfirmationPresence(discard,busy,setDiscard,onConfirmationPresence);
  const type=(value:string)=>{setReason(value);mark(!!value.trim());};
  // A change that ends the dialog tells the page what happened.
  const finish=(work:()=>Promise<ReactNode>)=>task.run("",async()=>{const done=await work();close();onDone(done);});
  const lifecycle=(body:object)=>api<{retentionAt?:string|null;restarted?:boolean}>("/api/manage/lifecycle",{method:"POST",body:JSON.stringify({envelopeId:id,...body})});
  const copyOf=()=>api<{id:string}>("/api/manage/reissue",{method:"POST",body:JSON.stringify({envelopeId:id,reason})});
  const act:Partial<Record<EnvelopePart,{label:string;working:string;danger?:boolean;work:()=>Promise<ReactNode>}>>={
    archive:{label:"Archive",working:"Archiving…",work:async()=>{await lifecycle({action:"archive"});await reread();return "Envelope archived.";}},
    restore:{label:"Restore",working:"Restoring…",work:async()=>{const {retentionAt,restarted}=await lifecycle({action:"restore"});await reread();return !retentionAt?"Envelope restored. No retention date is set.":`Envelope restored. ${restarted?"Its retention date had passed, so the new one is":"Its retention date is still"} ${formatMinuteUtc(retentionAt)}.`;}},
    void:{label:copyToo?"Void and make a copy":"Void envelope",working:"Voiding…",danger:true,work:async()=>{
      await api(`/api/envelopes/${id}/void`,{method:"POST",body:JSON.stringify({version:envelope.version,reason})});
      const copy=copyToo?await copyOf().catch(async error=>{await reread({state:"voided"});mark(false);throw new Error(`The envelope was voided, but its replacement wasn’t confirmed. ${error.message}`);}):null;
      await reread({state:"voided"});return <>Envelope voided. Nobody can sign it any more.{copy&&onCopy(copy.id)}</>;
    }},
    reissue:{label:"Make a copy",working:"Copying…",work:async()=>{const copy=await copyOf();await reread();return <>The corrected copy is a new draft.{onCopy(copy.id)}</>;}},
    delete:{label:"Delete envelope",working:"Deleting…",danger:true,work:async()=>{await lifecycle({action:"delete",reason});await reread({lifecycle:{...envelope.lifecycle,deleted_at:new Date().toISOString()}});return "Envelope deleted. The reason is recorded.";}},
  };
  const action=act[part],reasoned=["void","reissue","delete"].includes(part),voided=part==="void"&&envelope.state==="voided",conflict=task.error instanceof ApiError&&task.error.code==="VERSION_CONFLICT";
  if(part==="share")return <ButtonPopover open={open} onOpenChange={change} button={button} busy={busy} title={title} description={text} onClosed={()=>{if(release())onClosed();}}><div className="form-stack"><EnvelopeSharing id={id} busy={busy} run={work=>task.run("",work)} onError={task.fail}/></div><TaskAnswer task={task}/></ButtonPopover>;
  return <Dialog open={open} onOpenChange={change}><DialogContent className="envelope-confirmation" closeDisabled={busy} onCloseAutoFocus={event=>{event.preventDefault();if(release())onClosed();}}>
    <DialogHeader><DialogTitle>{part==="correct"&&person?.locked?"Set a new access code":title}</DialogTitle><DialogDescription>{part==="correct"&&person?.locked?`${person.name} typed a wrong access code five times, so signing is locked for them.`:text}</DialogDescription></DialogHeader>
    {part==="template"&&<div className="form-stack"><EnvelopeTemplate envelope={envelope} busy={busy} run={work=>task.run("",work)} onDirty={mark}/></div>}
    {part==="correct"&&person&&<CorrectPerson person={person} busy={busy} error={task.error} emailOff={emailOff} waitsFor={signingTurn(envelope,person)?.name} onDirty={mark} onCancel={()=>change(false)} onSave={next=>finish(async()=>{
      const onlyCode=next.name===person.name&&next.email===person.email.toLowerCase(),{emailed,newLink}=await api<{emailed:boolean;newLink:boolean}>("/api/manage/recipient-correct",{method:"POST",body:JSON.stringify({envelopeId:id,recipientId:person.id,...next})});await reread();
      const waits=signingTurn(envelope,person);
      return onlyCode?`Saved. ${next.name} can go on with the same link and the new code. Tell them the code yourself.`:!newLink?`Saved. ${next.name} keeps the same link.`:!emailed?`Saved. There is a new link for ${next.name} to pass on. The one before no longer works.`:`Saved. ${next.name} gets an email at ${next.email}${waits?` when ${waits.name} has signed`:""}. The link sent before no longer works.`;
    })}/>}
    {part==="schedule"&&<ScheduleFields lifecycle={envelope.lifecycle} busy={busy} error={task.error} onDirty={mark} onCancel={()=>change(false)} onSave={(next:ScheduleChange)=>finish(async()=>{await lifecycle({action:"schedule",...next});await reread();return "Reminder and retention saved.";})}/>}
    {part==="copy"&&<CompletionCopy id={id} state={envelope.state} disabled={task.busy} onGuardChange={({busy})=>onBusy(busy)} onSaved={({version})=>{onVersion(version);onSaved?.(true);}}/>}
    {part==="evidence"&&<div className="form-stack evidence">
      {envelope.outputs.length>0&&<><h3>Signed</h3><Downloads outputs={envelope.outputs} url={output=>outputUrl(envelope,output)}/></>}
      <h3>As sent</h3>{envelope.documents.map(file=><div className="download-row" key={file.id}><strong>{file.name}</strong><code>SHA-256: {file.sha256}</code><small>{file.size.toLocaleString()} bytes</small></div>)}
    </div>}
    {part==="links"&&<div className="form-stack"><Button type="button" variant="outline" disabled={busy} onClick={()=>task.run("",async()=>{const result=await api<{links:Link[];warning:string}>(`/api/envelopes/${id}/verification-links`,{method:"POST",body:JSON.stringify({kind:envelope.state==="completed"?"complete":"sign"})});setLinks(result.links);return result.warning;})}>Generate / replace {envelope.state==="completed"?"download":"signing"} links</Button>{links.map(link=><div key={link.path}><strong>{link.name} · {link.email}</strong><a className="break-all text-primary block" href={link.path} target="_blank" rel="noreferrer">{link.path}</a></div>)}</div>}
    {part==="delete"&&templatesStop(envelope)&&<p className="draft-problem">{templatesStop(envelope)}</p>}
    {reasoned&&!voided&&<div className="draft-field"><Label htmlFor="part-reason">Reason</Label><Input id="part-reason" autoComplete="off" disabled={busy} value={reason} maxLength={500} aria-describedby="part-reason-help" onChange={event=>type(event.target.value)}/><p id="part-reason-help" className="field-help">At least 3 characters. It is kept in the activity.</p></div>}
    {part==="void"&&!voided&&<div className="draft-order"><Checkbox id="copy-too" disabled={busy} checked={copyToo} onCheckedChange={checked=>setCopyToo(checked===true)}/><Label htmlFor="copy-too">Make a corrected copy to send again</Label></div>}
    {part!=="schedule"&&part!=="correct"&&<TaskAnswer task={task}/>}
    {conflict&&<Button type="button" variant="outline" className="justify-self-start" disabled={busy} onClick={()=>task.run("",async()=>{await reread();return "This is the latest version. Your reason is still here.";})}><RefreshCw/>Reload</Button>}
    {action&&<DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={()=>change(false)}>{voided?"Close":"Cancel"}</Button>{!voided&&<Button type="button" variant={action.danger?"destructive":"default"} disabled={busy||conflict||(reasoned&&reason.trim().length<3)} onClick={()=>finish(action.work)}>{task.busy?action.working:action.label}</Button>}</DialogFooter>}
    <AlertDialog open={discard} onOpenChange={setDiscard}><AlertDialogContent onCloseAutoFocus={event=>{event.preventDefault();if(releaseDiscard())returnTo.current?.focus({preventScroll:true});}}><AlertDialogHeader><AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle><AlertDialogDescription>What you typed here is not saved yet.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Keep editing</AlertDialogCancel><AlertDialogAction onClick={close}>Discard changes</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </DialogContent></Dialog>;
}
