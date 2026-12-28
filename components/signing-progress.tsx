"use client";
import { useEffect,useRef,useState } from "react";
import { Check,Copy,ExternalLink } from "lucide-react";
import { copyText } from "@/lib/copy-text";
import { formatMinute } from "@/lib/dates";
import { signingTurn } from "@/lib/envelope-wizard";
import type { EnvelopeView,RecipientView,WorkspaceView } from "@/lib/ui-types";
import { api,ErrorNotice } from "./app-kit";
import { CopiedLinkNotice,type CopiedLink } from "./copied-link";
import { PersonDot } from "./draft-details";
import { EnvelopeTopBar } from "./envelope-frame";
import Link from "./workspace-link";
import { Button } from "./ui/button";

const underWay=["sent","viewed","part-signed"];
function stateOf(envelope:EnvelopeView,person:RecipientView,emailOff:boolean){
  if(person.status==="signed")return `Signed${person.signed_at?` ${formatMinute(person.signed_at)}`:""}`;
  if(person.status==="declined")return "Declined to sign";
  if(!underWay.includes(envelope.state))return "Did not sign";
  const before=signingTurn(envelope,person);
  if(before)return `Gets ${emailOff?"a link":"the email"} when ${before.name} has signed`;
  return `${person.status==="viewed"?"Opened, can sign now":"Can sign now"}${person.has_access_code?". Also needs the access code":""}`;
}
/** Who has signed, whose turn it is and, without email, the link to pass on. */
export function SigningPeople({envelope,workspace,canManage,disabled=false}:{envelope:EnvelopeView;workspace:WorkspaceView;canManage:boolean;disabled?:boolean}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState<Error|null>(null),[copied,setCopied]=useState<(CopiedLink&{person:string})|null>(null),working=useRef(false);
  const ordered=envelope.recipients.length>1&&envelope.routing==="sequential",passOn=workspace.verificationOnly&&canManage&&underWay.includes(envelope.state);
  const link=(person:RecipientView)=>api<{url:string}>("/api/manage/copy-signing-link",{method:"POST",body:JSON.stringify({envelopeId:envelope.id,recipientId:person.id})}).then(value=>value.url);
  async function run(work:()=>Promise<void>){if(working.current)return;working.current=true;setBusy(true);setError(null);setCopied(null);try{await work();}catch(problem){setError(problem as Error);}finally{working.current=false;setBusy(false);}}
  function open(person:RecipientView){
    // Browsers allow a new tab only at the moment of the click, so it opens first and gets its address later.
    const tab=window.open("about:blank","_blank");if(tab)tab.opener=null;
    void run(async()=>{try{const url=await link(person);if(!tab)throw new Error("Your browser blocked the new tab. Copy the link instead.");tab.location.href=url;}catch(problem){tab?.close();throw problem;}});
  }
  return <div className="signing-people"><ul>{envelope.recipients.map((person,index)=>{
    const turn=passOn&&!["signed","declined"].includes(person.status)&&!signingTurn(envelope,person);
    return <li key={person.id}><PersonDot person={person} index={index} ordered={ordered}/><div><b>{person.name}</b><p>{stateOf(envelope,person,workspace.verificationOnly)}</p></div>
      {person.status==="signed"?<Check aria-hidden="true"/>:turn&&<span><Button type="button" variant="outline" disabled={busy||disabled} aria-label={`Copy link for ${person.name}`} onClick={()=>void run(async()=>{setCopied({...await copyText(link(person)),to:person.name,person:person.id});})}><Copy/>Copy link</Button><Button type="button" disabled={busy||disabled} aria-label={`Open signing page for ${person.name}`} onClick={()=>open(person)}><ExternalLink/>Open signing page</Button></span>}
      {copied?.person===person.id&&<CopiedLinkNotice id={`link-${person.id}`} link={copied}/>}
    </li>;
  })}</ul><ErrorNotice error={error}/></div>;
}
/** What the sender sees right after sending. */
export function EnvelopeSent({envelope,workspace,canManage,error,onDismiss,onDetails}:{envelope:EnvelopeView;workspace:WorkspaceView;canManage:boolean;error:Error|null;onDismiss?:()=>void;onDetails:()=>void}) {
  const headingRef=useRef<HTMLHeadingElement>(null);
  useEffect(()=>headingRef.current?.focus({preventScroll:true}),[]);
  const done=envelope.state==="completed",stopped=!done&&!underWay.includes(envelope.state),several=envelope.recipients.length>1;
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
