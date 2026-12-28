"use client";
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Upload, Trash2, Archive, RotateCcw, Pencil, Copy, Send } from "lucide-react";
import { useRouter,useSearchParams } from "next/navigation";
import { api, useWorkspace, ErrorNotice, Choice } from "./app-kit";
import { ContentLoader } from "./content-loader";
import { savedNotRefreshed } from "@/lib/client-api";
import { useDrawerNavigationGuard } from "./navigation-guard";
import { envelopeStep,envelopeTab,replaceAddress,withEnvelopeStep,withEnvelopeTab } from "@/lib/envelope-address";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Badge } from "./ui/badge";
import { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./ui/tabs";
import { PdfPage } from "./pdf-page";
import { Downloads } from "./downloads";
import { formatMinute,formatMinuteUtc } from "@/lib/dates";
import { CompletionCopy } from "./completion-copy";
import { CopiedLinkNotice,type CopiedLink } from "./copied-link";
import { DraftEditor } from "./draft-editor";
import { PersonDot } from "./draft-details";
import { EnvelopeActivity } from "./envelope-activity";
import { EnvelopeHeading,EnvelopeTopBar,useConfirmationPresence,useEnvelopeGuard,useWhileVisible,type Confirmation,type ConfirmationPresence,type EditorSession } from "./envelope-frame";
import { EnvelopeSharing,EnvelopeTemplate,type Run } from "./envelope-sharing";
import { MailProblems } from "./mail-problems";
import { EnvelopeSent,SigningPeople } from "./signing-progress";
import { copyText } from "@/lib/copy-text";
import { EnvelopeScheduleDialog,EnvelopeScheduleValues,type ScheduleChange } from "./envelope-schedule";
import { counted } from "@/lib/utils";
import { fromDocx, pdfNotice, DOCX_NOTICE } from "@/lib/model";
import { Alert, AlertTitle, AlertDescription } from "./ui/alert";
import type { EnvelopeView, WorkspaceView } from "@/lib/ui-types";
import { envelopePermissions, envelopeSections, envelopeSectionsFor, finishedStates, type EnvelopeSection, type EnvelopeGuard } from "@/lib/envelope-wizard";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "./ui/alert-dialog";

export function EnvelopeNotice({notice}:{notice:string}) {
  return notice?<p className="notice" role="status">{notice}</p>:null;
}

export function EnvelopeDrawer({target,addressed,workspace,onLeave,onCreated,onClose,onSaved,returnFocus}:{target:{kind:"create"}|{kind:"detail";id:string};addressed:boolean;workspace:WorkspaceView;onLeave:()=>void;onCreated:(id:string)=>void;onClose:()=>void;onSaved:(saved:boolean)=>void;returnFocus:()=>void}) {
  const [open,setOpen]=useState(true),closing=useRef(false),closed=useRef(false),saving=useRef(false),discardFocus=useRef<HTMLElement|null>(null),confirmations=useRef(new Set<Confirmation>());
  const [guard,setGuard]=useState<EnvelopeGuard>({dirty:false,busy:false}),guardRef=useRef(guard),[discard,setDiscard]=useState(false);
  const onGuardChange=useCallback((next:EnvelopeGuard)=>{guardRef.current=next;setGuard(next);},[]);
  const onConfirmationPresence=useCallback<ConfirmationPresence>((confirmation,present)=>{if(present)confirmations.current.add(confirmation);else confirmations.current.delete(confirmation);},[]);
  const releaseDiscard=useConfirmationPresence(discard,guard.busy,setDiscard,onConfirmationPresence);
  function close(){if(closing.current||guardRef.current.busy)return;closing.current=true;setOpen(false);onLeave();}
  function dismiss(){if(closing.current||guardRef.current.busy||confirmations.current.size)return;if(!guardRef.current.dirty)return close();
    const ask=()=>{discardFocus.current=document.activeElement as HTMLElement;setDiscard(true);};
    // A draft saves itself first. Only what can't be saved is a question.
    if(!guardRef.current.save)return ask();
    if(saving.current)return;
    saving.current=true;void guardRef.current.save().then(saved=>{saving.current=false;if(saved)close();else ask();});}
  // Back closes the drawer, after the same question Close asks. A dialog on top closes first, like Escape.
  useDrawerNavigationGuard(()=>{if(closing.current||(!guardRef.current.dirty&&!guardRef.current.busy&&!confirmations.current.size))return true;const top=Array.from(confirmations.current).at(-1);if(top)top.dismiss();else dismiss();return false;});
  const drafted=target.kind==="detail",wasAddressed=useRef(addressed);
  useEffect(()=>{if(wasAddressed.current&&!addressed)close();wasAddressed.current=addressed;},[addressed]);
  // Radix keeps Content present for its CSS exit. Only release the editor and
  // refresh the dashboard after its focus scope has actually unmounted.
  return <Dialog open={open} onOpenChange={next=>{if(!next)dismiss();}}><DialogContent variant="drawer" inert={!open} showCloseButton={false} onEscapeKeyDown={event=>{const confirmation=Array.from(confirmations.current).at(-1);if(guardRef.current.busy||confirmation)event.preventDefault();if(!guardRef.current.busy)confirmation?.dismiss();}} onInteractOutside={event=>{if(guardRef.current.busy||confirmations.current.size)event.preventDefault();}} onCloseAutoFocus={event=>{event.preventDefault();if(!closing.current||closed.current)return;closed.current=true;returnFocus();onClose();}}>
    <div className="envelope-drawer-body content-area"><EnvelopeEditor id={target.kind==="create"?undefined:target.id} workspace={workspace} embedded onDismiss={dismiss} onCreated={onCreated} onSaved={onSaved} onGuardChange={onGuardChange} onConfirmationPresence={onConfirmationPresence}/></div>
    <AlertDialog open={discard} onOpenChange={setDiscard}><AlertDialogContent onCloseAutoFocus={event=>{const released=releaseDiscard();event.preventDefault();if(released&&!closing.current)discardFocus.current?.focus({preventScroll:true});}}><AlertDialogHeader><AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle><AlertDialogDescription>{guard.save?"Your last changes couldn’t be saved. The draft stays as it was saved before.":drafted?"Changes you haven’t saved will be discarded. What is saved stays.":"No draft has been made yet, so what you typed will be lost."}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Keep editing</AlertDialogCancel><AlertDialogAction onClick={close}>Discard changes</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </DialogContent></Dialog>;
}

// A saved envelope opens at any step, in any order.
function SectionSteps({sections,current,onSelect}:{sections:EnvelopeSection[];current:EnvelopeSection;onSelect:(section:EnvelopeSection)=>void}) {
  return <ol className="envelope-steps" aria-label="Envelope steps">{sections.map((section,index)=><li key={section}><button type="button" aria-current={section===current?"step":undefined} onClick={()=>onSelect(section)}><span aria-hidden="true">{index+1}</span><b>{envelopeSections[section]}</b></button></li>)}</ol>;
}

export function CreateEnvelope() {
  const w=useWorkspace();
  return <EnvelopeEditor workspace={w.workspace} onSaved={w.refresh}/>;
}
export function Composer({id}:{id:string}) {
  const w=useWorkspace();
  return <EnvelopeEditor key={id} id={id} workspace={w.workspace} onSaved={w.refresh}/>;
}

/** An envelope at any stage: a new one or a draft in three steps, and everything else as it was sent. */
export function EnvelopeEditor({id,initialEnvelope,...props}:{id?:string;workspace:WorkspaceView;initialEnvelope?:EnvelopeView;embedded?:boolean}&EditorSession) {
  const {workspace,onDismiss,onSaved}=props,router=useRouter();
  const [e,setE]=useState<EnvelopeView|null>(initialEnvelope??null),[error,setError]=useState<Error|null>(null),[sent,setSent]=useState<{problem:Error|null}|null>(null),[passed,setPassed]=useState(false);
  useEffect(()=>{if(initialEnvelope||!id)return;let active=true;api<EnvelopeView>(`/api/envelopes/${id}`).then(next=>{if(active)setE(next);}).catch(err=>{if(active)setError(err);});return()=>{active=false;};},[id,initialEnvelope]);
  const {canManage,editable}=envelopePermissions(workspace,e),creating=!id&&!initialEnvelope&&!e,underWay=!!e&&["sent","viewed","part-signed"].includes(e.state);
  // Others sign while this is open.
  useWhileVisible(()=>{if(e)api<EnvelopeView>(`/api/envelopes/${e.id}`).then(next=>setE(old=>old&&next.version>=old.version?next:old)).catch(()=>{/* The next look may work. */});},20,!!sent&&underWay);
  if(creating&&!["admin","sender"].includes(workspace.role))return <div className="draft-editor"><EnvelopeTopBar title="Send for signature" description="You can’t send envelopes." onDismiss={onDismiss}/><div className="draft-body"><div className="draft-form"><p>Your role can open envelopes, but not send new ones. Ask an administrator to change your role.</p></div></div></div>;
  if(creating||(e&&editable&&!e.lifecycle?.deleted_at))return <DraftEditor {...props} initial={e??undefined} onSent={(envelope,problem)=>{
    setE(envelope);setSent({problem});
    if(id||onDismiss)replaceAddress(withEnvelopeStep(location.href,"signing"));
  }} onDeleted={()=>{onSaved?.(true);if(onDismiss)onDismiss();else router.push("/envelopes");}}/>;
  if(!e)return <>{onDismiss&&<EnvelopeHeading title={workspace.envelopes.find(envelope=>envelope.id===id)?.title??(error?"Envelope unavailable":"Loading envelope…")} description={error?"This envelope could not be opened.":"Loading saved documents and recipients."} onDismiss={onDismiss}/>}<div className="envelope-loading"><ErrorNotice error={error}/>{!error&&<ContentLoader page label="Loading envelope"/>}</div></>;
  if(sent)return <EnvelopeSent envelope={e} workspace={workspace} canManage={canManage} error={sent.problem} onDismiss={onDismiss} onDetails={()=>{setPassed(true);setSent(null);}}/>;
  return <SavedEnvelope {...props} e={e} setE={setE} addressed={!!id||!!onDismiss} start={passed?"signing":undefined}/>;
}

function SavedEnvelope({e,setE,workspace,embedded=false,start,addressed,onSaved,onGuardChange,onConfirmationPresence,onDismiss}:{e:EnvelopeView;setE:Dispatch<SetStateAction<EnvelopeView|null>>;workspace:WorkspaceView;embedded?:boolean;start?:EnvelopeSection;addressed:boolean}&EditorSession) {
  const id=e.id;
  const query=useSearchParams(),[tab,setTab]=useState<string>(()=>envelopeTab(query)),[switched,setSwitched]=useState(false),[scheduleOpen,setScheduleOpen]=useState(false),[scheduleDiscard,setScheduleDiscard]=useState(false),[deleteOpen,setDeleteOpen]=useState(false),[deleteReason,setDeleteReason]=useState("");
  const [error,setError]=useState<Error|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[selected,setSelected]=useState(""),[docId,setDocId]=useState(""),[page,setPage]=useState(0),[reason,setReason]=useState(""),[links,setLinks]=useState<{name:string;email:string;path:string}[]>([]);
  const [copyGuard,setCopyGuard]=useState<EnvelopeGuard>({dirty:false,busy:false}),[extraDirty,setExtraDirty]=useState({reason:false,template:false,schedule:false,delete:false}),[section,setSection]=useState<EnvelopeSection>(()=>start??envelopeStep(query)),[entered,setEntered]=useState<"forward"|"back"|undefined>(),working=useRef(false),panel=useRef<HTMLDivElement>(null);
  const [copiedLink,setCopiedLink]=useState<(CopiedLink&{recipientId:string})|null>(null);
  const {canManage}=envelopePermissions(workspace,e),deleted=e.state==="draft"&&!!e.lifecycle?.deleted_at;
  const guardedBusy=busy||copyGuard.busy,auxiliaryDirty=Object.values(extraDirty).some(Boolean),errorRegion=useRef<HTMLDivElement>(null);
  const releaseDelete=useConfirmationPresence(deleteOpen,guardedBusy,setDeleteOpen,onConfirmationPresence),releaseSchedule=useConfirmationPresence(scheduleOpen,guardedBusy,changeSchedule,onConfirmationPresence),releaseScheduleDiscard=useConfirmationPresence(scheduleDiscard,guardedBusy,setScheduleDiscard,onConfirmationPresence);
  const scheduleDirty=useRef(false),{refreshError}=useWorkspace();
  function markSchedule(value:boolean){scheduleDirty.current=value;markExtra("schedule",value);}
  function closeSchedule(){setScheduleDiscard(false);setScheduleOpen(false);markSchedule(false);}
  function changeSchedule(open:boolean){
    if(guardedBusy)return;
    if(open){setError(null);setScheduleOpen(true);}
    else if(scheduleDirty.current)setScheduleDiscard(true);
    else closeSchedule();
  }
  // Read a saved change back, so the page always shows the saved values. When only
  // that fails, the change still counts: say so, and keep what is already known.
  async function readBack<T>(path:string,apply:(value:T)=>void){try{apply(await api<T>(path));return true;}catch(err){setError(savedNotRefreshed(err));return false;}}
  async function readEnvelope(known:Partial<EnvelopeView>={}){if(!await readBack<EnvelopeView>(`/api/envelopes/${id}`,setE))setE(old=>old&&{...old,...known});}
  function copySigningLink(r:{id:string;name:string}){return run(async()=>{setCopiedLink(null);const link=await copyText(api<{url:string}>("/api/manage/copy-signing-link",{method:"POST",body:JSON.stringify({envelopeId:id,recipientId:r.id})}).then(value=>value.url));setCopiedLink({...link,to:r.name,recipientId:r.id});});}
  async function saveLifecycle(body:{action:"archive"|"restore"|"schedule"}&ScheduleChange){
    const answer=await api<{retentionAt?:string|null;restarted?:boolean}>("/api/manage/lifecycle",{method:"POST",body:JSON.stringify({envelopeId:id,...body})});
    await readEnvelope();return answer;
  }
  function markExtra(key:keyof typeof extraDirty,value=true){setExtraDirty(old=>({...old,[key]:value}));}
  useEnvelopeGuard({dirty:auxiliaryDirty,busy:guardedBusy},onGuardChange);
  useEffect(()=>{if(error&&!deleteOpen&&!scheduleOpen)errorRegion.current?.focus();},[error,deleteOpen,scheduleOpen]);
  const doc=e.documents.find(d=>d.id===docId)??e.documents[0];
  async function run(fn:()=>Promise<void>){
    if(working.current||copyGuard.busy)return;
    working.current=true;setBusy(true);setError(null);setNotice("");onGuardChange?.({dirty:auxiliaryDirty,busy:true});
    let saved=false;try{await fn();saved=true;}catch(err){setError(err as Error);}finally{working.current=false;setBusy(false);onSaved?.(saved);}
  }
  // The parts that are also used for drafts say what to show when they are done.
  const change:Run=work=>void run(async()=>{const done=await work();if(done)setNotice(done);});
  function keepStep(next:EnvelopeSection){if(addressed)replaceAddress(withEnvelopeStep(location.href,next));}
  const sections=envelopeSectionsFor(e.state,canManage);
  const current=sections.includes(section)?section:sections.includes("signing")?"signing":"details",position=sections.indexOf(current);
  function openSection(next:EnvelopeSection){
    if(next===current)return;
    setEntered(sections.indexOf(next)<position?"back":"forward");setSection(next);keepStep(next);
  }
  function moveSection(by:1|-1){
    openSection(sections[position+by]);
    // Back and Next can disappear at either end, so focus goes to the step just opened.
    requestAnimationFrame(()=>panel.current?.querySelector<HTMLElement>(".envelope-steps [aria-current=step]")?.focus());
  }
  return <Tabs value={tab} onValueChange={next=>{setTab(next);setSwitched(true);replaceAddress(withEnvelopeTab(location.href,next));}} className="envelope-editor" aria-busy={guardedBusy}>
    
    <EnvelopeHeading title={e.title} description={`${counted(e.documents.length,"document")} · ${e.recipients.length===1?"1 person":`${e.recipients.length} people`}`} state={e.state} onDismiss={onDismiss} busy={guardedBusy}>
      <TabsList variant="line" className="envelope-tabs" aria-label="Envelope sections"><TabsTrigger value="details">Details</TabsTrigger><TabsTrigger value="activity">Activity</TabsTrigger></TabsList>
    </EnvelopeHeading>
    <div className="envelope-feedback"><div ref={errorRegion} tabIndex={-1} className="envelope-error"><ErrorNotice error={error}/></div><EnvelopeNotice notice={notice}/>{deleted&&<div className="notice draft-deleted"><p>This draft was deleted.</p>{workspace.role==="admin"&&<Button variant="outline" disabled={guardedBusy} onClick={()=>run(async()=>{await saveLifecycle({action:"restore"});})}><RotateCcw/>Restore</Button>}</div>}{/* The page’s own notice is behind the drawer. */}{onDismiss&&!error&&refreshError?.code==="SAVED_NOT_REFRESHED"&&<ErrorNotice error={refreshError}/>}</div>
    <MailProblems recipients={e.recipients} actions={canManage?r=><><div className="mail-problem-actions"><Button variant="outline" disabled={guardedBusy} aria-label={`Send the email to ${r.name} again`} onClick={()=>run(async()=>{await api("/api/manage/send-again",{method:"POST",body:JSON.stringify({envelopeId:id,recipientId:r.id})});setNotice(`The email to ${r.name} is being sent again. If it fails, you will see it here.`);await readEnvelope();})}><Send/>Send again</Button><Button variant="outline" disabled={guardedBusy} aria-label={`Copy signing link for ${r.name}`} onClick={()=>copySigningLink(r)}><Copy/>Copy signing link</Button></div><CopiedLinkNotice id={`undelivered-link-${r.id}`} link={copiedLink?.recipientId===r.id?copiedLink:null}/></>:undefined}/>
    <TabsContent ref={panel} value="details" forceMount data-panel-enter={switched?"back":undefined} className="envelope-panel">
    <SectionSteps sections={sections} current={current} onSelect={openSection}/>
    <fieldset className="composer-controls" data-content-enter={embedded&&!switched?"":undefined} disabled={guardedBusy}>
    <div className="composer-grid"><div className="composer-form form-stack" data-step-enter={entered}><div hidden={current!=="details"}><Card><CardHeader><CardTitle>Documents & details</CardTitle></CardHeader><CardContent className="form-stack"><Label htmlFor="envelope-title">Title</Label><Input id="envelope-title" value={e.title} disabled/><div className="two-columns"><div><Label htmlFor="folder">Folder</Label><Input id="folder" value={e.folder} disabled/></div><div><Label htmlFor="tags">Tags</Label><Input id="tags" value={e.tags.join(", ")} disabled/></div></div>{e.note&&<><Label htmlFor="note">Note to the signers</Label><Textarea id="note" value={e.note} disabled/></>}
    <ul className="document-list">{e.documents.map(d=><li key={d.id}><button className={doc?.id===d.id?"text-primary":""} onClick={()=>{setDocId(d.id);setPage(0);}}>{d.name} <small>{counted(d.geometry.length,"page")} · {Math.ceil(d.size/1024)} KB</small></button>{fromDocx(d)&&<Badge variant="outline">DOCX converted</Badge>}{pdfNotice(d.converter)&&<p className="field-help">{pdfNotice(d.converter)}</p>}</li>)}</ul>{e.documents.some(fromDocx)&&<Alert><AlertTitle>DOCX layout limitation</AlertTitle><AlertDescription>{DOCX_NOTICE}</AlertDescription></Alert>}</CardContent></Card>
    </div><div hidden={current!=="recipients"}><Card><CardHeader><CardTitle>Recipients & order</CardTitle></CardHeader><CardContent className="form-stack"><p>{e.recipients.length<2?"One person signs.":e.routing==="sequential"?"They sign one after another, in this order.":"Everyone can sign at the same time."}</p>
    <ul className="form-stack">{e.recipients.map((r,i)=><li key={r.id} className="recipient-editor recipient-line"><PersonDot person={r} index={i} ordered={e.recipients.length>1&&e.routing==="sequential"}/><span><b>{r.name||"No name yet"}</b><small>{r.email||"No email yet"}{r.has_access_code?" · access code":""}</small></span><span className={`recipient-state recipient-state-${r.status}`}>{r.status.charAt(0).toUpperCase()+r.status.slice(1)}</span></li>)}</ul></CardContent></Card>
    </div><div hidden={current!=="signing"}>{e.state!=="draft"&&<Card><CardHeader><CardTitle>Who has signed</CardTitle></CardHeader><CardContent><SigningPeople envelope={e} workspace={workspace} canManage={canManage} disabled={guardedBusy}/></CardContent></Card>}</div>
    <div hidden={current!=="signing"}>{e.state!=="draft"&&<Card><CardHeader><CardTitle>Signing & evidence</CardTitle></CardHeader><CardContent className="form-stack"><p>The documents, fields and people can’t be changed after sending. {e.expires_at&&`Expires ${formatMinute(e.expires_at)}.`}</p>{canManage&&workspace.developmentLinks&&!['draft','declined','voided','expired'].includes(e.state)&&<><p>Development links are shown once. Generating new signing links revokes the previous links. No email is sent.</p><Button variant="outline" disabled={busy} onClick={()=>run(async()=>{const result=await api<{links:typeof links;warning:string}>(`/api/envelopes/${id}/verification-links`,{method:"POST",body:JSON.stringify({kind:e.state==="completed"?"complete":"sign"})});setLinks(result.links);setNotice(result.warning);})}>Generate / replace {e.state==="completed"?"download":"signing"} links</Button></>}{links.map(l=><div key={l.path}><strong>{l.name} · {l.email}</strong><a className="break-all text-primary block" href={l.path} target="_blank" rel="noreferrer">{l.path}</a></div>)}<Downloads outputs={e.outputs} url={o=>`/api/envelopes/${id}/outputs?file=${o.id}`}/>{canManage&&['sent','viewed','part-signed'].includes(e.state)&&<><Label htmlFor="void-reason">Reason for voiding</Label><Input id="void-reason" value={reason} maxLength={500} onChange={v=>{setReason(v.target.value);markExtra("reason");}}/><Button variant="destructive" disabled={busy||reason.trim().length<3} onClick={()=>run(async()=>{await api(`/api/envelopes/${id}/void`,{method:"POST",body:JSON.stringify({version:e.version,reason})});await readEnvelope({state:"voided"});setLinks([]);markExtra("reason",false);setNotice("Envelope voided. Signing access is revoked.");})}>Void envelope</Button></>}</CardContent></Card>}</div>
    <div hidden={current!=="signing"}>{canManage&&e.state!=="draft"&&<CompletionCopy id={id} version={e.version} state={e.state} disabled={busy} onGuardChange={setCopyGuard} onSaved={({version})=>{setE(old=>old?{...old,version}:old);onSaved?.(true);}}/>}</div>
    <div hidden={current!=="signing"}>{canManage&&!["draft"].includes(e.state)&&<Card><CardHeader><CardTitle>Reminders & links</CardTitle></CardHeader><CardContent className="form-stack">{e.recipients.filter(r=>!["signed","declined"].includes(r.status)).map(r=><div key={r.id} className="form-stack"><strong>{r.name} · {r.email}</strong><Button variant="outline" disabled={busy} onClick={()=>run(async()=>{await api("/api/manage/reminder",{method:"POST",body:JSON.stringify({envelopeId:id,recipientId:r.id})});setNotice("Reminder queued; eligibility is rechecked before delivery.");})}>Queue reminder</Button><Button variant="outline" disabled={busy} onClick={()=>run(async()=>{await api("/api/manage/recipient-link",{method:"POST",body:JSON.stringify({envelopeId:id,recipientId:r.id,reason:"Sender reissued the signing link"})});setCopiedLink(null);setNotice(workspace.verificationOnly?"New link ready to copy; the previous link was revoked.":"New link queued; the previous link was revoked.");})}>Reissue this link</Button></div>)}<Label htmlFor="void-reason2">Void / reissue</Label><Input id="void-reason2" value={reason} onChange={v=>{setReason(v.target.value);markExtra("reason");}}/><Button variant="destructive" disabled={busy||reason.trim().length<3} onClick={()=>run(async()=>{await api(`/api/envelopes/${id}/void`,{method:"POST",body:JSON.stringify({version:e.version,reason})});await api("/api/manage/reissue",{method:"POST",body:JSON.stringify({envelopeId:id,reason})}).catch(async err=>{await readEnvelope({state:"voided"});throw new Error(`The envelope was voided, but its replacement wasn’t confirmed. ${err.message}`);});await readEnvelope({state:"voided"});setLinks([]);markExtra("reason",false);setNotice("Void recorded; replacement linked to the prior envelope.");})}>Void and reissue</Button></CardContent></Card>}</div>
    <div hidden={current!=="sharing"}>{canManage&&<Card><CardHeader><CardTitle>Sharing</CardTitle></CardHeader><CardContent className="form-stack"><EnvelopeSharing id={id} busy={guardedBusy} run={change} onError={setError}/></CardContent></Card>}</div>
    <div hidden={current!=="sharing"}>{canManage&&<Card><CardHeader><CardTitle>Reusable template</CardTitle></CardHeader><CardContent className="form-stack"><EnvelopeTemplate envelope={e} busy={guardedBusy} run={change} onDirty={dirty=>markExtra("template",dirty)}/></CardContent></Card>}</div>
    <div hidden={current!=="lifecycle"}>{canManage&&finishedStates.includes(e.state)&&<Card><CardHeader><CardTitle>Lifecycle & retention</CardTitle></CardHeader><CardContent className="form-stack"><p className="text-sm text-muted-foreground">{e.lifecycle?.archived_at?`Archived ${formatMinuteUtc(e.lifecycle.archived_at)}. It is listed under Show: Archived envelopes; Restore returns it to the active list.`:e.lifecycle?.retention_at?"Not archived. The scheduler archives it on the retention date.":"Not archived. It stays in the active list until you archive it or set a retention date."}</p>
      <EnvelopeScheduleValues lifecycle={e.lifecycle}/>
      <Dialog open={scheduleOpen} onOpenChange={changeSchedule}><DialogTrigger asChild><Button variant="outline" className="justify-self-start" disabled={busy}><Pencil/>Edit reminder and retention</Button></DialogTrigger><EnvelopeScheduleDialog lifecycle={e.lifecycle} busy={guardedBusy} error={error} discard={scheduleDiscard} onDiscardChange={setScheduleDiscard} onDiscardClosed={releaseScheduleDiscard} onDirty={markSchedule} onCancel={()=>changeSchedule(false)} onClose={closeSchedule} onClosed={releaseSchedule} onSave={change=>void run(async()=>{await saveLifecycle({action:"schedule",...change});closeSchedule();setNotice("Reminder and retention saved.");})}/></Dialog><div className="flex flex-wrap gap-2">{e.lifecycle?.archived_at||e.lifecycle?.deleted_at?<Button variant="outline" disabled={busy} onClick={()=>run(async()=>{const {retentionAt,restarted}=await saveLifecycle({action:"restore"});setNotice(!retentionAt?"Envelope restored. No retention date is set.":`Envelope restored. ${restarted?"Its retention date had passed, so the new one is":"Its retention date is still"} ${formatMinuteUtc(retentionAt)}.`);})}><RotateCcw/>Restore</Button>:<Button variant="outline" disabled={busy} onClick={()=>run(async()=>{await saveLifecycle({action:"archive"});setNotice("Envelope archived.");})}><Archive/>Archive</Button>}{workspace.role==="admin"&&<Button variant="destructive" disabled={busy} onClick={()=>setDeleteOpen(true)}><Trash2/>Delete</Button>}</div><p className="text-xs text-muted-foreground">Deletion is restricted, audited and keeps signed originals. Non-admins can see this schedule but cannot delete.</p></CardContent></Card>}</div>
    </div><div className="preview-column"><div className="preview-surface"><div className="preview-toolbar"><Choice label="Preview document" disabled={guardedBusy||!doc} value={doc?.id??""} onChange={v=>{setDocId(v);setPage(0);}} options={e.documents.map(d=>({value:d.id,label:d.name}))}/>{doc&&<Choice label="Preview page" disabled={guardedBusy} value={String(page)} onChange={v=>setPage(Number(v))} options={doc.geometry.map((_,i)=>({value:String(i),label:`Page ${i+1}`}))}/>}</div>{doc?<PdfPage url={`/api/envelopes/${id}/documents?file=${doc.id}`} page={page} fields={e.fields.filter(f=>f.documentId===doc.id)} selected={selected} onSelect={setSelected}/>:<div className="preview-empty"><Upload size={32}/><h3>No documents</h3><p>This draft has no documents yet.</p></div>}</div></div></div>
    </fieldset>
    <div className="envelope-wizard-footer"><Button type="button" variant="outline" disabled={position===0} onClick={()=>moveSection(-1)}>Back</Button><span><span className="step-word">Step </span>{position+1} of {sections.length}</span>{position<sections.length-1&&<Button type="button" variant="outline" onClick={()=>moveSection(1)}>Next</Button>}</div>
    </TabsContent>
    <TabsContent value="activity" forceMount data-panel-enter={switched?"forward":undefined} className="envelope-panel envelope-activity"><Card><CardHeader><CardTitle>Activity · UTC</CardTitle></CardHeader><CardContent><EnvelopeActivity key={`${e.id}:${e.events.at(-1)?.id}:${e.nextActivityCursor}`} id={e.id} initial={{events:e.events,nextActivityCursor:e.nextActivityCursor??null}}/></CardContent></Card></TabsContent>
    <Dialog open={deleteOpen} onOpenChange={open=>{if(!guardedBusy)setDeleteOpen(open);}}><DialogContent className="envelope-confirmation" closeDisabled={guardedBusy} onCloseAutoFocus={releaseDelete}><DialogHeader><DialogTitle>Delete this envelope?</DialogTitle><DialogDescription>Admin-only deletion records a reason and preserves signed originals.</DialogDescription></DialogHeader><Label htmlFor="delete-reason">Reason (minimum 3 characters)</Label><Input id="delete-reason" disabled={guardedBusy} value={deleteReason} maxLength={500} onChange={v=>{setDeleteReason(v.target.value);markExtra("delete");}}/><ErrorNotice error={error}/><DialogFooter><Button variant="outline" disabled={guardedBusy} onClick={()=>setDeleteOpen(false)}>Cancel</Button><Button variant="destructive" disabled={busy||deleteReason.trim().length<3} onClick={()=>run(async()=>{await api("/api/manage/lifecycle",{method:"POST",body:JSON.stringify({envelopeId:id,action:"delete",reason:deleteReason})});markExtra("delete",false);setDeleteOpen(false);setNotice("Restricted deletion recorded.");})}>Delete envelope</Button></DialogFooter></DialogContent></Dialog>
  </Tabs>;
}
