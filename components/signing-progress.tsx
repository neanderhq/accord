"use client";
import { useEffect,useRef,useState,type ReactNode } from "react";
import { Bell,Check,Copy,Ellipsis,ExternalLink,KeyRound,RefreshCw,UserPen } from "lucide-react";
import { copyText } from "@/lib/copy-text";
import { formatMinute } from "@/lib/dates";
import { canCorrect,canSignNow,eventTime,underWay } from "@/lib/envelope-story";
import { signingTurn } from "@/lib/envelope-wizard";
import type { EnvelopeView,RecipientView,WorkspaceView } from "@/lib/ui-types";
import { api,ErrorNotice } from "./app-kit";
import { CopiedLinkNotice,type CopiedLink } from "./copied-link";
import { PersonDot } from "./draft-details";
import { EnvelopeTopBar } from "./envelope-frame";
import Link from "./workspace-link";
import { Button } from "./ui/button";
import { DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuTrigger } from "./ui/dropdown-menu";
import { TaskAnswer,useTask } from "./use-task";

function stateOf(envelope:EnvelopeView,person:RecipientView,emailOff:boolean){
  if(person.status==="signed")return `Signed${person.signed_at?` ${formatMinute(person.signed_at)}`:""}`;
  if(person.status==="declined"){const time=eventTime(envelope,"declined");return `Declined to sign${time?` ${formatMinute(time)}`:""}`;}
  if(!underWay(envelope))return envelope.state==="draft"?"Not asked yet":"Did not sign";
  const before=signingTurn(envelope,person);
  if(before)return `Gets ${emailOff?"a link":"the email"} when ${before.name} has signed`;
  if(person.locked)return "Locked: too many wrong access codes";
  const code=person.has_access_code?". Also needs the access code":"";
  if(person.mail_problem)return `${person.mail_problem==="failed"?"The email did not arrive":"The email may not have arrived"}${code}`;
  return `${person.status==="viewed"?"Opened, can sign now":"Can sign now"}${code}`;
}
export const signingLinkOf=(envelope:EnvelopeView,person:RecipientView)=>api<{url:string}>("/api/manage/copy-signing-link",{method:"POST",body:JSON.stringify({envelopeId:envelope.id,recipientId:person.id})}).then(value=>value.url);
export const remind=(envelope:EnvelopeView,person:RecipientView)=>api("/api/manage/reminder",{method:"POST",body:JSON.stringify({envelopeId:envelope.id,recipientId:person.id})});
/** Who has signed, whose turn it is and what the sender can do for each person. `view` is set where the whole envelope is shown. */
export function SigningPeople({envelope,workspace,canManage,disabled=false,view}:{envelope:EnvelopeView;workspace:WorkspaceView;canManage:boolean;disabled?:boolean;view?:{onCorrect:(person:RecipientView,from:HTMLElement|null)=>void;onBusy:(busy:boolean)=>void;onSaved:(saved:boolean)=>void;reread:()=>Promise<void>}}) {
  const task=useTask(view),chosen=useRef(false),[copied,setCopied]=useState<(CopiedLink&{person:string})|null>(null),off=task.busy||disabled;
  const ordered=envelope.recipients.length>1&&envelope.routing==="sequential",emailOff=workspace.verificationOnly,now=canManage?canSignNow(envelope):[];
  const run=(person:RecipientView,work:()=>Promise<ReactNode|void>)=>{setCopied(null);task.run(person.id,work);};
  function open(person:RecipientView){
    // Browsers allow a new tab only at the moment of the click, so it opens first and gets its address later.
    const tab=window.open("about:blank","_blank");if(tab)tab.opener=null;
    run(person,async()=>{try{const url=await signingLinkOf(envelope,person);if(!tab)throw new Error("Your browser blocked the new tab. Copy the link instead.");tab.location.href=url;}catch(problem){tab?.close();throw problem;}});
  }
  // The old link stops working, so an open page of this person closes with it.
  const reissue=(person:RecipientView)=>run(person,async()=>{
    await api("/api/manage/recipient-link",{method:"POST",body:JSON.stringify({envelopeId:envelope.id,recipientId:person.id,reason:"Sender reissued the signing link"})});await view?.reread();
    return emailOff?"There is a new link to copy. The one before no longer works.":`${person.name} gets an email with a new link. The one before no longer works.`;
  });
  return <div className="signing-people"><ul>{envelope.recipients.map((person,index)=>{
    const turn=now.includes(person)&&!person.locked,shareable=turn&&emailOff,correctable=!!view&&canManage&&canCorrect(envelope,person);
    return <li key={person.id} tabIndex={-1} data-task-area=""><PersonDot person={person} index={index} ordered={ordered}/><div><b>{person.name||"No name yet"}</b>{view&&<p>{person.email||"No email yet"}</p>}<p data-problem={person.locked||undefined}>{stateOf(envelope,person,emailOff)}</p></div>
      {person.status==="signed"?<Check aria-hidden="true"/>:(turn&&(shareable||view)||correctable)&&<span>
        {person.locked&&correctable&&<Button type="button" variant="outline" id={`person-code-${person.id}`} disabled={off} aria-label={`Set a new access code for ${person.name}`} onClick={event=>view.onCorrect(person,event.currentTarget)}><KeyRound/>Set a new code</Button>}
        {shareable&&<Button type="button" variant="outline" disabled={off} aria-label={`Copy link for ${person.name}`} onClick={()=>run(person,async()=>{setCopied({...await copyText(signingLinkOf(envelope,person)),to:person.name,person:person.id});})}><Copy/>Copy link</Button>}
        {shareable&&!view&&<Button type="button" disabled={off} aria-label={`Open signing page for ${person.name}`} onClick={()=>open(person)}><ExternalLink/>Open signing page</Button>}
        {view&&turn&&!emailOff&&!person.mail_problem&&<Button type="button" variant="outline" disabled={off} aria-label={`Send a reminder to ${person.name}`} onClick={()=>run(person,async()=>{await remind(envelope,person);return `${person.name} gets a reminder.`;})}><Bell/>Send a reminder</Button>}
        {view&&<DropdownMenu modal={false} onOpenChange={open=>{if(open)chosen.current=false;}}><DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" id={`person-more-${person.id}`} className="person-more" disabled={off} data-hint="More actions" aria-label={`More for ${person.name}`}><Ellipsis/></Button></DropdownMenuTrigger><DropdownMenuContent align="end" data-motion="popup" onCloseAutoFocus={event=>{if(chosen.current)event.preventDefault();}}>{correctable&&<DropdownMenuItem onSelect={()=>{chosen.current=true;view.onCorrect(person,document.getElementById(`person-more-${person.id}`));}}><UserPen/>Change name or email</DropdownMenuItem>}{shareable&&<DropdownMenuItem onSelect={()=>open(person)}><ExternalLink/>Open signing page</DropdownMenuItem>}{turn&&<DropdownMenuItem onSelect={()=>reissue(person)}><RefreshCw/>Reissue this link</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu>}
      </span>}
      {turn&&copied?.person===person.id&&<CopiedLinkNotice id={`link-${person.id}`} link={copied}/>}
      {task.at===person.id&&(task.error||turn&&task.done)&&<div className="person-answer"><TaskAnswer task={task} at={person.id}/></div>}
    </li>;
  })}</ul></div>;
}
/** What the sender sees right after sending. */
export function EnvelopeSent({envelope,workspace,canManage,error,onDismiss,onDetails}:{envelope:EnvelopeView;workspace:WorkspaceView;canManage:boolean;error:Error|null;onDismiss?:()=>void;onDetails:()=>void}) {
  const headingRef=useRef<HTMLHeadingElement>(null);
  useEffect(()=>headingRef.current?.focus({preventScroll:true}),[]);
  const done=envelope.state==="completed",stopped=!done&&!underWay(envelope),several=envelope.recipients.length>1;
  const heading=done?several?"Everyone has signed":"Signed":stopped?"Signing has stopped":workspace.verificationOnly?"Ready for signing":"Sent for signing";
  const text=done?"The signed documents are ready to download.":stopped?"The details say what happened.":workspace.verificationOnly?several?"Email is switched off in this workspace, so send each person their own link.":"Email is switched off in this workspace, so pass the link on yourself.":several&&envelope.routing==="sequential"?"Each person gets an email when it is their turn.":several?"Each person gets an email with their own link.":`${envelope.recipients[0]?.name??"The signer"} gets an email with a link.`;
  return <div className="draft-editor">
    <EnvelopeTopBar title={envelope.title} description="This envelope was sent." onDismiss={onDismiss}/>
    <div className="draft-body"><div className="draft-sent" data-content-enter="">
      <span className="draft-sent-mark" aria-hidden="true"><Check/></span>
      <div><h2 tabIndex={-1} ref={headingRef}>{heading}</h2><p>{text}</p></div>
      <ErrorNotice error={error}/>
      <SigningPeople envelope={envelope} workspace={workspace} canManage={canManage}/>
      <div className="draft-sent-actions">{onDismiss?<Button type="button" variant="outline" onClick={onDismiss}>Back to envelopes</Button>:<Button asChild variant="outline"><Link href="/envelopes">Back to envelopes</Link></Button>}<Button type="button" variant="ghost" onClick={onDetails}>{done?"See the signed documents":"Envelope details"}</Button></div>
    </div></div>
  </div>;
}
