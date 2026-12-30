"use client";
import { useEffect,useLayoutEffect,useRef,useState,type Dispatch,type ReactNode,type SetStateAction } from "react";
import { Bell,Copy,Download,FilePlus2,RotateCcw,Send } from "lucide-react";
import { useRouter,useSearchParams } from "next/navigation";
import { savedNotRefreshed } from "@/lib/client-api";
import { copyText } from "@/lib/copy-text";
import { formatMinute,formatMinuteUtc } from "@/lib/dates";
import { envelopeStep,openEnvelope,pushOpenedAddress,replaceAddress,withEnvelope,withEnvelopeStep,withEnvelopeTab } from "@/lib/envelope-address";
import { canSignNow,envelopeArrival,envelopeParts,envelopeStory,names,underWay,type EnvelopePart } from "@/lib/envelope-story";
import { copyTimeAfter,envelopePermissions,finishedStates,reminderDays,reminderText } from "@/lib/envelope-wizard";
import type { EnvelopeView as Envelope,RecipientView,WorkspaceView } from "@/lib/ui-types";
import { counted } from "@/lib/utils";
import { api,ErrorNotice,Status,useWorkspace } from "./app-kit";
import { CopiedLinkNotice,type CopiedLink } from "./copied-link";
import { EnvelopeActivity } from "./envelope-activity";
import { EnvelopeFiles,saveSigned } from "./envelope-files";
import { EnvelopeTopBar,useEnvelopeGuard,type EditorSession } from "./envelope-frame";
import { EnvelopeMenu,EnvelopePartDialog } from "./envelope-parts";
import { MailProblems } from "./mail-problems";
import { remind,signingLinkOf,SigningPeople } from "./signing-progress";
import { Button } from "./ui/button";
import { Tabs,TabsContent,TabsList,TabsTrigger } from "./ui/tabs";
import { TaskAnswer,useTask } from "./use-task";

type Tab="overview"|"activity";
/** An envelope after it was sent. The overview says what is happening, who signs and which files there are; the activity what was done. */
export function EnvelopeView({envelope,setEnvelope,workspace,addressed,arrived=false,onSaved,onGuardChange,onConfirmationPresence,onDismiss}:{envelope:Envelope;setEnvelope:Dispatch<SetStateAction<Envelope|null>>;workspace:WorkspaceView;addressed:boolean;arrived?:boolean}&EditorSession) {
  const id=envelope.id,query=useSearchParams(),router=useRouter(),{refreshError}=useWorkspace();
  const [arrival]=useState(()=>envelopeArrival(query,workspace,envelope));
  const [part,setPart]=useState<{name:EnvelopePart;person?:string;open:boolean;session:number}|null>(arrival.part?{name:arrival.part,open:true,session:0}:null);
  const [childBusy,setChildBusy]=useState(false),[dirty,setDirty]=useState(false),[stale,setStale]=useState<Error|null>(null),[copied,setCopied]=useState<(CopiedLink&{person:string})|null>(null);
  // The address names the tab. It is followed for as long as it is about this envelope: a drawer that closes has let go of it.
  const named:Tab=query?.get("tab")==="activity"?"activity":"overview",own=addressed&&(!onDismiss||openEnvelope(query)===id);
  const [shown,setShown]=useState({tab:named,named,from:""}),{tab}=shown,places=useRef({overview:0,activity:0});
  const moved=(old:typeof shown,tab:Tab)=>tab===old.tab?old:{...old,tab,from:tab==="overview"?"back":"forward"};
  if(own&&shown.named!==named)setShown(old=>({...moved(old,named),named}));
  const body=useRef<HTMLDivElement>(null),heading=useRef<HTMLHeadingElement>(null),menu=useRef<HTMLButtonElement>(null),opener=useRef<HTMLElement|null>(null);
  const task=useTask({onSaved}),busy=task.busy||childBusy;
  const {canManage}=envelopePermissions(workspace,envelope),emailOff=workspace.verificationOnly,{documents,recipients,lifecycle,state}=envelope,open=underWay(envelope),finished=finishedStates.includes(state),deleted=!!lifecycle?.deleted_at;
  // An answer belongs to what was happening then. When people sign or decline afterwards, it goes.
  const story=envelopeStory(envelope),[told,setTold]=useState({done:task.done,story});
  if(told.done!==task.done)setTold({done:task.done,story});
  const current=!task.done||told.done!==task.done||told.story===story;
  useEnvelopeGuard({dirty,busy},onGuardChange);
  // An address can lead to one part of the page. Only the page itself scrolls, whatever moves around it.
  useEffect(()=>{
    const target=arrival.area?document.getElementById(`envelope-${arrival.area}`):null;
    if(target&&body.current&&arrival.area!=="activity")body.current.scrollTop+=target.getBoundingClientRect().top-body.current.getBoundingClientRect().top-20;
    if(target||arrived)(target??heading.current)?.focus({preventScroll:true});
  },[arrival,arrived]);

  // Each tab keeps its place.
  useLayoutEffect(()=>{if(shown.from)body.current!.scrollTop=places.current[tab];},[tab,shown.from]);
  function openTab(next:Tab) {
    setShown(old=>moved(old,next));
    if(own)replaceAddress(withEnvelopeTab(location.href,next));
    // What this person did on this page a moment ago is in the list too.
    if(next==="activity"&&!busy)api<Envelope>(`/api/envelopes/${id}`).then(fresh=>setEnvelope(old=>old&&fresh.version>=old.version?fresh:old)).catch(()=>{/* What was known stays. */});
  }

  // A saved change is read back, so the page always shows what is saved. When only that
  // fails, the change still counts: say so, and keep what is already known.
  async function reread(known:Partial<Envelope>={}) {
    try{setEnvelope(await api<Envelope>(`/api/envelopes/${id}`));setStale(null);}
    catch(error){setStale(savedNotRefreshed(error));setEnvelope(old=>old&&{...old,...known});}
  }
  const run=(at:string,work:()=>Promise<ReactNode|void>)=>{setStale(null);setCopied(null);task.run(at,work);};
  function show(name:EnvelopePart,from:HTMLElement|null,person?:string) {opener.current=from;task.clear();setStale(null);setCopied(null);setPart(old=>({name,person,open:true,session:(old?.session??0)+1}));}
  function closePart() {setPart(old=>old&&{...old,open:false});if(addressed&&envelopeStep(new URLSearchParams(location.search))!=="details")replaceAddress(withEnvelopeStep(location.href,"details"));}
  const openCopy=(copy:string)=><Button type="button" onClick={()=>{if(!onDismiss)router.push(`/envelopes/${copy}`);else if(!pushOpenedAddress(withEnvelope(location.href,copy)))location.assign(`/envelopes/${copy}`);}}>Open the corrected copy</Button>;
  const copyFor=(person:RecipientView,at:string)=>run(at,async()=>{setCopied({...await copyText(signingLinkOf(envelope,person)),to:person.name,person:at});});
  const remindAll=(people:RecipientView[])=>run("",async()=>{
    const failed:string[]=[],reached:RecipientView[]=[];let problem:unknown;
    for(const person of people)try{await remind(envelope,person);reached.push(person);}catch(error){problem=error;failed.push(`${person.name}: ${(error as Error).message}`);}
    if(!reached.length)throw problem;
    await reread();
    return <>{names(reached)} {reached.length>1?"get":"gets"} a reminder.{failed.map(line=><span key={line} className="block">{line}</span>)}</>;
  });

  // The one thing that fits what is happening. The rest is beside each person and in the menu.
  const asked=canManage?canSignNow(envelope).filter(person=>!person.mail_problem&&!person.locked):[];
  const action=deleted?workspace.role==="admin"&&<Button type="button" disabled={busy} onClick={event=>{if(state!=="draft")return show("restore",event.currentTarget);run("",async()=>{await api("/api/manage/lifecycle",{method:"POST",body:JSON.stringify({envelopeId:id,action:"restore"})});await reread();return "Draft restored.";});}}><RotateCcw/>Restore</Button>
    :state==="completed"?envelope.outputs.length>0&&<Button type="button" disabled={busy} onClick={()=>run("",()=>saveSigned(envelope))}><Download/>{task.busy&&!task.at?"Checking the files…":documents.length>1?"Download signed files":"Download signed file"}</Button>
    :finished?canManage&&<Button type="button" disabled={busy} onClick={event=>show("reissue",event.currentTarget)}><FilePlus2/>Make a corrected copy</Button>
    :emailOff?asked.length===1&&<Button type="button" disabled={busy} aria-label={`Copy the link for ${asked[0].name}`} onClick={()=>copyFor(asked[0],"top")}><Copy/>Copy the link</Button>
    :asked.length>0&&<Button type="button" disabled={busy} onClick={()=>remindAll(asked)}><Bell/>{asked.length>1?`Remind ${asked.length} people`:"Send a reminder"}</Button>;
  const ordered=recipients.length>1&&envelope.routing==="sequential",days=reminderDays(envelope);
  const change=<Button type="button" variant="link" disabled={busy} aria-label="Change reminders and retention" onClick={event=>show("schedule",event.currentTarget)}>Change</Button>;
  return <Tabs value={tab} onValueChange={next=>openTab(next as Tab)} className="draft-editor envelope-view gap-0" aria-busy={busy}>
    <EnvelopeTopBar title={envelope.title} description={`${counted(documents.length,"document")}, ${recipients.length===1?"1 person":`${recipients.length} people`}`} busy={busy} onDismiss={onDismiss} actions={<EnvelopeMenu groups={envelopeParts(workspace,envelope)} busy={busy} triggerRef={menu} onChoose={name=>show(name,menu.current)}/>}><Status state={state}/><TabsList className="envelope-tabs" aria-label="Parts of this envelope"><TabsTrigger value="overview">Overview</TabsTrigger><TabsTrigger value="activity">Activity</TabsTrigger></TabsList></EnvelopeTopBar>
    <div className="envelope-answer">{current&&<TaskAnswer task={task} at={task.at}/>}
      {/* The list’s own notice is behind the drawer. */}<ErrorNotice error={stale??(onDismiss&&!task.error&&refreshError?.code==="SAVED_NOT_REFRESHED"?refreshError:null)}/></div>
    <div ref={body} className="draft-body" onScroll={event=>{places.current[tab]=event.currentTarget.scrollTop;}}>
    <TabsContent value="overview" forceMount tabIndex={-1}><div className="draft-form" data-panel-enter={shown.from||undefined} data-content-enter={onDismiss&&!shown.from?"":undefined}>
      <section className="envelope-now" aria-labelledby="envelope-now" data-task-area="" tabIndex={-1}>
        <div><h2 id="envelope-now" ref={heading} tabIndex={-1}>{story}</h2>
          {envelope.reason&&["declined","voided"].includes(state)&&<p className="draft-help envelope-reason">Reason: {envelope.reason}</p>}
          {!deleted&&lifecycle?.archived_at&&<p className="draft-help">Archived {formatMinuteUtc(lifecycle.archived_at)}. It is listed under Show: Archived envelopes.</p>}</div>
        {action}
        {copied?.person==="top"&&asked.some(person=>person.name===copied.to)&&<CopiedLinkNotice id="top-link" link={copied}/>}
        <MailProblems recipients={recipients} actions={canManage?person=><><div className="mail-problem-actions"><Button type="button" variant="outline" disabled={busy} aria-label={`Send the email to ${person.name} again`} onClick={()=>run(`mail-${person.id}`,async()=>{await api("/api/manage/send-again",{method:"POST",body:JSON.stringify({envelopeId:id,recipientId:person.id})});await reread();return `The email to ${person.name} is being sent again. If it fails, you will see it here.`;})}><Send/>Send again</Button><Button type="button" variant="outline" disabled={busy} aria-label={`Copy signing link for ${person.name}`} onClick={()=>copyFor(person,`mail-${person.id}`)}><Copy/>Copy signing link</Button></div>{copied?.person===`mail-${person.id}`&&<CopiedLinkNotice id={`undelivered-link-${person.id}`} link={copied}/>}</>:undefined}/>
      </section>
      <section id="envelope-people" tabIndex={-1} aria-labelledby="people-title"><h2 id="people-title">{state==="completed"?"Who signed":recipients.length<2?"Who signs":ordered?"Who signs, in this order":"Who signs"}</h2>
        {recipients.length?<SigningPeople envelope={envelope} workspace={workspace} canManage={canManage} disabled={busy} view={{onCorrect:(person,from)=>show("correct",from,person.id),onBusy:setChildBusy,onSaved:saved=>onSaved?.(saved),reread}}/>:<p className="draft-help">Nobody has been added yet.</p>}</section>
      <section id="envelope-documents" tabIndex={-1} aria-labelledby="documents-title"><h2 id="documents-title">Documents</h2><EnvelopeFiles envelope={envelope} disabled={busy} onBusy={setChildBusy} onConfirmationPresence={onConfirmationPresence}/></section>
      <section aria-labelledby="details-title"><h2 id="details-title">Details</h2>
        <dl className="draft-summary">
          <div><dt>Message</dt><dd>{envelope.title}{envelope.subject&&<small className="draft-note">Email subject: {envelope.subject}</small>}{envelope.note?.trim()&&<small className="draft-note">{envelope.note.trim()}</small>}</dd></div>
          {envelope.folder&&<div><dt>Folder</dt><dd>{envelope.folder}</dd></div>}
          {envelope.tags.length>0&&<div><dt>Tags</dt><dd>{envelope.tags.join(", ")}</dd></div>}
          {envelope.expires_at&&state!=="draft"&&<div><dt>Time to sign</dt><dd>{state==="expired"?"Ended ":"Until "}{formatMinute(envelope.expires_at)}</dd></div>}
          {canManage&&state!=="draft"&&<>
            <div><dt>Only {(envelope.copies?.length??0)>1?"get":"gets"} a copy</dt><dd>{envelope.copies?.length?<ul>{envelope.copies.map(copy=><li key={copy.id}><span className="review-copy">{copy.name||copy.email}<small>{copy.name&&`${copy.email} · `}{copyTimeAfter[copy.gets]}</small></span></li>)}</ul>:"Nobody else"}</dd>{!!envelope.copies?.length&&<Button type="button" variant="link" disabled={busy} aria-label="Change who gets a copy" onClick={event=>show("copy",event.currentTarget)}>Change</Button>}</div>
            {open&&<div><dt>Reminders</dt><dd>{reminderText(days)}{emailOff&&<small className="draft-note">Email is switched off in this workspace, so nobody is reminded for now.</small>}</dd>{change}</div>}
            {finished&&<div><dt>Retention</dt><dd>{lifecycle?.retention_at?`${lifecycle.archived_at?"":"Moves to the archived envelopes on "}${formatMinuteUtc(lifecycle.retention_at)}`:"Not set. It stays in the active list until you archive it."}</dd>{change}</div>}
          </>}
        </dl>
        {state!=="draft"&&<p className="draft-help">{open&&canManage&&!envelope.started_by_signer?"The documents and fields can’t be changed after sending. A name or email can, until that person has signed.":"The documents, fields and people can’t be changed after sending."}</p>}</section>
    </div></TabsContent>
    <TabsContent value="activity" forceMount tabIndex={-1}><div className="draft-form" data-panel-enter={shown.from||undefined}>
      <section id="envelope-activity" tabIndex={-1} aria-label="Activity"><EnvelopeActivity id={id} initial={{events:envelope.events,nextActivityCursor:envelope.nextActivityCursor??null}}/></section>
    </div></TabsContent></div>
    {part&&<EnvelopePartDialog key={part.session} part={part.name} button={menu} person={recipients.find(person=>person.id===part.person)} emailOff={emailOff} open={part.open} envelope={envelope} disabled={task.busy} onClose={closePart} onClosed={()=>{const from=opener.current;(from?.isConnected?from:menu.current??heading.current)?.focus({preventScroll:true});}} onBusy={setChildBusy} onDirty={setDirty} onDone={task.say} onSaved={onSaved} onVersion={version=>setEnvelope(old=>old&&{...old,version})} onConfirmationPresence={onConfirmationPresence} reread={reread} onCopy={openCopy}/>}
  </Tabs>;
}
