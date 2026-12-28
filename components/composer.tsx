"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import Link from "./workspace-link";
import { Plus, Save, Upload, Trash2, FileCheck2, Layers, Archive, RotateCcw, Pencil, X, Info, Copy, Send } from "lucide-react";
import { api, ApiError, useWorkspace, ErrorNotice, Choice, Status } from "./app-kit";
import { ContentLoader } from "./content-loader";
import { useSearchParams } from "next/navigation";
import { savedNotRefreshed } from "@/lib/client-api";
import { useDrawerNavigationGuard,useNewest,useStandaloneNavigationGuard,useUnloadGuard } from "./navigation-guard";
import { envelopeStep,envelopeTab,replaceAddress,withEnvelopeStep,withEnvelopeTab } from "@/lib/envelope-address";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Checkbox } from "./ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Badge } from "./ui/badge";
import { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./ui/tabs";
import { PdfPage } from "./pdf-page";
import { Downloads } from "./downloads";
import { formatMinute,formatMinuteUtc,formatSecondUtc } from "@/lib/dates";
import { CompletionCopy } from "./completion-copy";
import { CopiedLinkNotice,type CopiedLink } from "./copied-link";
import { MailProblems } from "./mail-problems";
import { copyText } from "@/lib/copy-text";
import { EnvelopeScheduleDialog,EnvelopeScheduleValues,type ScheduleChange } from "./envelope-schedule";
import { counted } from "@/lib/utils";
import { uploadEach,uploadNotice,type UploadResult } from "@/lib/uploads";
import { UploadResults } from "./upload-results";
import { fieldTypes, fieldInside, fromDocx, pdfNotice, DOCX_NOTICE, type Field } from "@/lib/model";
import { Alert, AlertTitle, AlertDescription } from "./ui/alert";
import type { ActivityPage, EnvelopeView, RecipientView, WorkspaceView } from "@/lib/ui-types";
import { envelopePermissions, envelopeStepError, envelopeSteps, envelopeDraftPayload, envelopeForStep, mergeSavedEnvelopeStep, envelopeSections, envelopeSectionsFor, finishedStates, wizardSections, type EnvelopeSection, type EnvelopeStep, type EnvelopeGuard } from "@/lib/envelope-wizard";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "./ui/alert-dialog";

type Confirmation = {dismiss:()=>void};
type ConfirmationPresence = (confirmation:Confirmation,present:boolean)=>void;
type EditorSession = {onSaved?:(saved:boolean)=>void;onGuardChange?:(guard:EnvelopeGuard)=>void;onConfirmationPresence?:ConfirmationPresence;onDismiss?:()=>void;onCreated?:(id:string)=>void};
type EditorNotice = string|{unsaved:string};

export function EnvelopeNotice({notice}:{notice:EditorNotice}) {
  if(!notice)return null;
  const unsaved=typeof notice!=="string";
  return <p className={`notice${unsaved?" notice-unsaved":""}`} role="status">{unsaved&&<Info size={18} aria-hidden="true"/>}<span>{typeof notice==="string"?notice:notice.unsaved}</span></p>;
}

function EnvelopeHeading({title,description,state,actions,onDismiss,busy=false,children}:{title:string;description:string;state?:string;actions?:ReactNode;onDismiss?:()=>void;busy?:boolean;children?:ReactNode}) {
  return <header className="envelope-heading">
    <div className="envelope-heading-row"><div className="envelope-heading-copy">
      <div className="envelope-title-row">{onDismiss?<DialogTitle>{title}</DialogTitle>:<h1>{title}</h1>}{state&&<Status state={state}/>}</div>
      {onDismiss?<DialogDescription>{description}</DialogDescription>:<p className="text-sm text-muted-foreground">{description}</p>}
    </div><div className="composer-actions">{actions}{onDismiss&&<Button type="button" variant="ghost" size="icon" className="envelope-close" disabled={busy} onClick={onDismiss} aria-label="Close"><X/></Button>}</div></div>
    {children}
  </header>;
}

function useConfirmationPresence(open:boolean,busy:boolean,onOpenChange:(open:boolean)=>void,onPresenceChange?:ConfirmationPresence) {
  const latest=useRef({open,busy,onOpenChange});
  const confirmation=useRef<Confirmation>({dismiss(){const current=latest.current;if(current.open&&!current.busy)current.onOpenChange(false);}});
  // Own Escape from the DOM commit, before Radix's passive layer registration.
  // Keep ownership throughout the exit until Radix has returned focus.
  useLayoutEffect(()=>{latest.current={open,busy,onOpenChange};if(open)onPresenceChange?.(confirmation.current,true);},[open,busy,onOpenChange,onPresenceChange]);
  useLayoutEffect(()=>()=>onPresenceChange?.(confirmation.current,false),[onPresenceChange]);
  return ()=>{if(latest.current.open)return false;onPresenceChange?.(confirmation.current,false);return true;};
}

function useEnvelopeGuard(guard:EnvelopeGuard,onGuardChange?:EditorSession["onGuardChange"]) {
  useStandaloneNavigationGuard(guard,!onGuardChange);
  useEffect(()=>{onGuardChange?.(guard);},[guard.dirty,guard.busy,onGuardChange]);
  useUnloadGuard(guard.dirty||guard.busy);
}

export function EnvelopeDrawer({target,addressed,workspace,onLeave,onCreated,onClose,onSaved,returnFocus}:{target:{kind:"create"}|{kind:"detail";id:string};addressed:boolean;workspace:WorkspaceView;onLeave:()=>void;onCreated:(id:string)=>void;onClose:()=>void;onSaved:(saved:boolean)=>void;returnFocus:()=>void}) {
  const [open,setOpen]=useState(true),closing=useRef(false),closed=useRef(false),discardFocus=useRef<HTMLElement|null>(null),confirmations=useRef(new Set<Confirmation>());
  const [guard,setGuard]=useState<EnvelopeGuard>({dirty:false,busy:false}),guardRef=useRef(guard),[discard,setDiscard]=useState(false);
  const onGuardChange=useCallback((next:EnvelopeGuard)=>{guardRef.current=next;setGuard(next);},[]);
  const onConfirmationPresence=useCallback<ConfirmationPresence>((confirmation,present)=>{if(present)confirmations.current.add(confirmation);else confirmations.current.delete(confirmation);},[]);
  const releaseDiscard=useConfirmationPresence(discard,guard.busy,setDiscard,onConfirmationPresence);
  function close(){if(closing.current||guardRef.current.busy)return;closing.current=true;setOpen(false);onLeave();}
  function dismiss(){if(closing.current||guardRef.current.busy||confirmations.current.size)return;if(guardRef.current.dirty){discardFocus.current=document.activeElement as HTMLElement;setDiscard(true);}else close();}
  // Back closes the drawer, after the same question Close asks. A dialog on top closes first, like Escape.
  useDrawerNavigationGuard(()=>{if(closing.current||(!guardRef.current.dirty&&!guardRef.current.busy&&!confirmations.current.size))return true;const top=Array.from(confirmations.current).at(-1);if(top)top.dismiss();else dismiss();return false;});
  const wasAddressed=useRef(addressed);
  useEffect(()=>{if(wasAddressed.current&&!addressed)close();wasAddressed.current=addressed;},[addressed]);
  // Radix keeps Content present for its CSS exit. Only release the editor and
  // refresh the dashboard after its focus scope has actually unmounted.
  return <Dialog open={open} onOpenChange={next=>{if(!next)dismiss();}}><DialogContent variant="drawer" inert={!open} showCloseButton={false} onEscapeKeyDown={event=>{const confirmation=Array.from(confirmations.current).at(-1);if(guardRef.current.busy||confirmation)event.preventDefault();if(!guardRef.current.busy)confirmation?.dismiss();}} onInteractOutside={event=>{if(guardRef.current.busy||confirmations.current.size)event.preventDefault();}} onCloseAutoFocus={event=>{event.preventDefault();if(!closing.current||closed.current)return;closed.current=true;returnFocus();onClose();}}>
    <div className="envelope-drawer-body content-area">{target.kind==="create"?<EnvelopeCreation workspace={workspace} onDismiss={dismiss} onCreated={onCreated} onSaved={onSaved} onGuardChange={onGuardChange} onConfirmationPresence={onConfirmationPresence}/>:<EnvelopeEditor id={target.id} workspace={workspace} embedded onDismiss={dismiss} onSaved={onSaved} onGuardChange={onGuardChange} onConfirmationPresence={onConfirmationPresence}/>}</div>
    <AlertDialog open={discard} onOpenChange={setDiscard}><AlertDialogContent onCloseAutoFocus={event=>{const released=releaseDiscard();event.preventDefault();if(released&&!closing.current)discardFocus.current?.focus({preventScroll:true});}}><AlertDialogHeader><AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle><AlertDialogDescription>Your saved draft and uploaded documents will remain. Changes you haven’t saved will be discarded.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Keep editing</AlertDialogCancel><AlertDialogAction onClick={close}>Discard changes</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </DialogContent></Dialog>;
}

function WizardProgress({step}:{step:EnvelopeStep}) {
  return <ol className="envelope-steps" aria-label="Envelope creation steps">{envelopeSteps.map((label,index)=><li key={label} aria-current={index===step?"step":undefined}><span aria-hidden="true">{index+1}</span><b>{label}</b></li>)}</ol>;
}

// A saved envelope opens at any step, in any order.
function SectionSteps({sections,current,onSelect}:{sections:EnvelopeSection[];current:EnvelopeSection;onSelect:(section:EnvelopeSection)=>void}) {
  return <ol className="envelope-steps" aria-label="Envelope steps">{sections.map((section,index)=><li key={section}><button type="button" aria-current={section===current?"step":undefined} onClick={()=>onSelect(section)}><span aria-hidden="true">{index+1}</span><b>{envelopeSections[section]}</b></button></li>)}</ol>;
}

export function CreateEnvelope() {
  const w=useWorkspace();
  return <EnvelopeCreation workspace={w.workspace} onSaved={w.refresh}/>;
}

function EnvelopeCreation({workspace,...session}:{workspace:WorkspaceView}&EditorSession) {
  const [title,setTitle]=useState(""),[draft,setDraft]=useState<EnvelopeView|null>(null),[error,setError]=useState<Error|null>(null),[busy,setBusy]=useState(false),working=useRef(false);
  useEnvelopeGuard({dirty:!draft&&!!title,busy},session.onGuardChange);
  if(draft)return <EnvelopeEditor id={draft.id} initialEnvelope={draft} workspace={workspace} creation embedded {...session}/>;
  return <div className="envelope-creation"><EnvelopeHeading title="Create an envelope" description="Give your envelope a title, then add documents and recipients." onDismiss={session.onDismiss} busy={busy}/><div className="envelope-create-body"><WizardProgress step={0}/><Card className="max-w-xl"><CardContent><form id="new-envelope" className="form-stack" aria-busy={busy} onSubmit={async event=>{
    event.preventDefault();if(working.current||!["admin","sender"].includes(workspace.role))return;
    if(!title.trim()){setError(new Error("Enter an envelope title."));return;}
    working.current=true;setBusy(true);setError(null);session.onGuardChange?.({dirty:true,busy:true});
    try{const created=await api<EnvelopeView>("/api/envelopes",{method:"POST",body:JSON.stringify({title})});setDraft(created);session.onCreated?.(created.id);session.onSaved?.(true);}
    catch(err){setError(err as Error);}finally{working.current=false;setBusy(false);}
  }}><Label htmlFor="title">Envelope title</Label><Input id="title" required maxLength={160} value={title} disabled={busy} onChange={event=>setTitle(event.target.value)} placeholder="e.g. Studio services agreement"/><ErrorNotice error={error}/></form></CardContent></Card><div className="envelope-wizard-footer"><Button type="button" variant="outline" disabled>Back</Button><span><span className="step-word">Step </span>1 of {envelopeSteps.length}</span><Button type="submit" form="new-envelope" disabled={busy||!["admin","sender"].includes(workspace.role)}>{busy?"Creating…":"Continue"}</Button></div></div></div>;
}

export function Composer({id}:{id:string}) {
  const w=useWorkspace();
  return <EnvelopeEditor key={id} id={id} workspace={w.workspace} onSaved={w.refresh}/>;
}

function EnvelopeActivity({id,initial}:{id:string;initial:ActivityPage}) {
  const [activity,setActivity]=useState<ActivityPage|null>(initial);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState<Error|null>(null);
  const [status,setStatus]=useState("");
  const request=useRef<AbortController|null>(null);
  const list=useRef<HTMLUListElement>(null);
  useEffect(()=>()=>request.current?.abort(),[]);

  async function loadOlder() {
    if(!activity?.nextActivityCursor||request.current)return;
    const controller=new AbortController();
    request.current=controller;
    setLoading(true);
    setError(null);
    setStatus("");
    try {
      const query=new URLSearchParams({before:activity.nextActivityCursor});
      const older=await api<ActivityPage>(`/api/envelopes/${id}/activity?${query}`,{signal:controller.signal});
      if(controller.signal.aborted)return;
      if(!older.nextActivityCursor)list.current?.focus({preventScroll:true});
      setActivity({events:[...older.events,...activity.events],nextActivityCursor:older.nextActivityCursor});
      setStatus(`${older.events.length} older activity entries loaded.`);
    } catch(err) {
      if(controller.signal.aborted)return;
      if(err instanceof ApiError&&[401,403,404].includes(err.status))setActivity(null);
      setError(err as Error);
    } finally {
      request.current=null;
      if(!controller.signal.aborted)setLoading(false);
    }
  }

  return <Card>
    <CardHeader><CardTitle>Activity · UTC</CardTitle></CardHeader>
    <CardContent>
      {activity?.nextActivityCursor&&<Button type="button" variant="outline" className="mb-4" aria-disabled={loading} onClick={loadOlder}>{loading?"Loading older activity…":"Load older activity"}</Button>}
      <span className="sr-only" role="status">{loading?"Loading older activity":status}</span>
      <ErrorNotice error={error}/>
      {activity&&<>
        <ul ref={list} tabIndex={-1} className="audit-list" aria-label="Envelope activity">{activity.events.map(v=><li key={v.id}><strong>{v.event.replaceAll("_"," ")}</strong><span>{v.actor}</span><time dateTime={v.created_at} title={new Date(v.created_at).toISOString()}>{formatSecondUtc(v.created_at)}</time></li>)}</ul>
        {!activity.events.length&&<p>No recorded activity yet.</p>}
      </>}
    </CardContent>
  </Card>;
}

export function EnvelopeEditor({id,workspace,initialEnvelope,creation=false,embedded=false,onSaved,onGuardChange,onConfirmationPresence,onDismiss}:{id:string;workspace:WorkspaceView;initialEnvelope?:EnvelopeView;creation?:boolean;embedded?:boolean}&EditorSession) {
  const reviewButton = useRef<HTMLButtonElement>(null),uploadInput=useRef<HTMLInputElement>(null),savedEnvelope=useRef<EnvelopeView|null>(initialEnvelope??null);
  const query=useSearchParams(),[tab,setTab]=useState<string>(()=>envelopeTab(query)),[switched,setSwitched]=useState(false),[uploads,setUploads]=useState<UploadResult[]>([]);
  const [colleagues,setColleagues]=useState<{id:string;name:string;email:string;role:string}[]>([]),[shares,setShares]=useState<{user_id:string;name?:string;email?:string}[]>([]),[scheduleOpen,setScheduleOpen]=useState(false),[scheduleDiscard,setScheduleDiscard]=useState(false),[deleteOpen,setDeleteOpen]=useState(false),[deleteReason,setDeleteReason]=useState("");
  const [e,setE]=useState<EnvelopeView|null>(initialEnvelope??null),[error,setError]=useState<Error|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState<EditorNotice>(""),[selected,setSelected]=useState(""),[docId,setDocId]=useState(""),[page,setPage]=useState(0),[confirm,setConfirm]=useState(false),[preview,setPreview]=useState(false),[days,setDays]=useState(7),[reason,setReason]=useState(""),[links,setLinks]=useState<{name:string;email:string;path:string}[]>([]),[template,setTemplate]=useState({name:"",roles:""});
  const [dirty,setDirty]=useState(false),[copyGuard,setCopyGuard]=useState<EnvelopeGuard>({dirty:false,busy:false}),[extraDirty,setExtraDirty]=useState({reason:false,template:false,schedule:false,delete:false}),[step,setStep]=useState<EnvelopeStep>(1),[section,setSection]=useState<EnvelopeSection>(()=>creation?"details":envelopeStep(query)),[entered,setEntered]=useState<"forward"|"back"|undefined>(creation?"forward":undefined),working=useRef(false),stepHeading=useRef<HTMLHeadingElement>(null),panel=useRef<HTMLDivElement>(null);
  const [codeRemovals,setCodeRemovals]=useState<Record<string,boolean>>({}),[copiedLink,setCopiedLink]=useState<(CopiedLink&{recipientId:string})|null>(null);
  const [codeRemovalReason,setCodeRemovalReason]=useState("");
  const {editable,canManage}=envelopePermissions(workspace,e),wizard=creation&&editable;
  // Without email the people who manage the envelope pass the links on themselves.
  const copyLinks=workspace.verificationOnly&&canManage&&!!e&&["sent","viewed","part-signed"].includes(e.state);
  const guardedBusy=busy||copyGuard.busy,auxiliaryDirty=Object.values(extraDirty).some(Boolean),errorRegion=useRef<HTMLDivElement>(null);
  const releaseConfirmation=useConfirmationPresence(confirm,guardedBusy,setConfirm,onConfirmationPresence),releaseDelete=useConfirmationPresence(deleteOpen,guardedBusy,setDeleteOpen,onConfirmationPresence),releaseSchedule=useConfirmationPresence(scheduleOpen,guardedBusy,changeSchedule,onConfirmationPresence),releaseScheduleDiscard=useConfirmationPresence(scheduleDiscard,guardedBusy,setScheduleDiscard,onConfirmationPresence);
  const scheduleDirty=useRef(false),newestShares=useNewest(),{refreshError}=useWorkspace();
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
  async function readShares(){const newest=newestShares();await readBack<typeof shares>(`/api/envelopes/${id}/shares`,next=>{if(newest())setShares(next);});}
  async function saveLifecycle(body:{action:"archive"|"restore"|"schedule"}&ScheduleChange){
    const answer=await api<{retentionAt?:string|null;restarted?:boolean}>("/api/manage/lifecycle",{method:"POST",body:JSON.stringify({envelopeId:id,...body})});
    await readEnvelope();return answer;
  }
  function markExtra(key:keyof typeof extraDirty,value=true){setExtraDirty(old=>({...old,[key]:value}));}
  useEnvelopeGuard({dirty:dirty||copyGuard.dirty||auxiliaryDirty,busy:guardedBusy},onGuardChange);
  useEffect(()=>{if(initialEnvelope)return;let active=true;api<EnvelopeView>(`/api/envelopes/${id}`).then(next=>{if(active){setE(next);savedEnvelope.current=next;}}).catch(err=>{if(active)setError(err);});return()=>{active=false;};},[id,initialEnvelope]);
  useEffect(()=>{if(!canManage)return;let active=true;api<typeof colleagues>("/api/manage/colleagues").then(next=>{if(active)setColleagues(next);}).catch(err=>{if(active)setError(err);});const newest=newestShares();api<typeof shares>(`/api/envelopes/${id}/shares`).then(next=>{if(active&&newest())setShares(next);}).catch(err=>{if(active&&newest())setError(err);});return()=>{active=false;};},[id,canManage]);
  useEffect(()=>{if(wizard)stepHeading.current?.focus();},[step,wizard]);
  useEffect(()=>{if(error&&!confirm&&!deleteOpen&&!scheduleOpen)errorRegion.current?.focus();},[error,confirm,deleteOpen,scheduleOpen]);
  const doc=e?.documents.find(d=>d.id===docId)??e?.documents[0],field=e?.fields.find(f=>f.id===selected),geometry=doc?.geometry[page];
  function patch(v:Partial<EnvelopeView>){if(!editable||working.current||copyGuard.busy)return;setDirty(true);setE(old=>old?{...old,...v}:old);setNotice({unsaved:"Unsaved changes"});}
  function updateField(v:Partial<Field>){if(!e||!field)return;patch({fields:e.fields.map(f=>f.id===selected?{...f,...v}:f)});}
  async function run(fn:()=>Promise<void>){
    if(working.current||copyGuard.busy)return;
    working.current=true;setBusy(true);setError(null);setNotice("");onGuardChange?.({dirty:dirty||copyGuard.dirty||auxiliaryDirty,busy:true});
    let saved=false;try{await fn();saved=true;}catch(err){setError(err as Error);}finally{working.current=false;setBusy(false);onSaved?.(saved);}
  }
  async function save(savedStep?:EnvelopeStep){
    if(!e)throw new Error("Envelope unavailable");
    const values=savedStep===undefined?e:envelopeForStep(e,savedEnvelope.current??e,savedStep);
    const saved=await api<EnvelopeView>(`/api/envelopes/${id}`,{method:"PATCH",body:JSON.stringify(envelopeDraftPayload(values))});
    const local=savedStep===undefined?saved:mergeSavedEnvelopeStep(e,saved,savedStep);
    const remaining=JSON.stringify(envelopeDraftPayload(local))!==JSON.stringify(envelopeDraftPayload(saved));
    savedEnvelope.current=saved;setE(local);setDirty(remaining);setNotice(remaining?{unsaved:"Current step saved. Later steps have unsaved changes."}:"Draft saved to the database");return saved;
  }
  async function upload(files:File[]){
    if(!e)return;
    let version=e.version;
    const results=await uploadEach(files,async file=>{
      const docx=file.name.toLowerCase().endsWith(".docx");
      const saved=await api<EnvelopeView>(`/api/envelopes/${id}/documents`,{method:"POST",body:file,headers:{"Content-Type":docx?"application/vnd.openxmlformats-officedocument.wordprocessingml.document":"application/pdf","x-file-name":encodeURIComponent(file.name),"x-envelope-version":String(version)}});
      version=saved.version;setE(old=>old?{...old,documents:saved.documents,version:saved.version}:saved);
    },setUploads);
    setNotice(uploadNotice(results));
  }
  function recipient(index:number,v:Partial<RecipientView>){if(e)patch({recipients:e.recipients.map((r,i)=>i===index?{...r,...v}:r)});}
  // A reload opens the envelope at this step. The full create page has no address for its draft.
  function keepStep(next:EnvelopeSection){if(!creation||onGuardChange)replaceAddress(withEnvelopeStep(location.href,next));}
  function openStep(next:EnvelopeStep){setStep(next);keepStep(wizardSections[next]??"details");}
  function continueStep(){void run(async()=>{if(!e)return;const problem=envelopeStepError(e,step);if(problem)throw new Error(problem);await save(step);setEntered("forward");openStep(Math.min(step+1,4) as EnvelopeStep);setPreview(false);});}
  const sections=e?envelopeSectionsFor(e.state,{canManage,editable}):[];
  // Sending a draft replaces its field and review steps with the signing one.
  const current=sections.includes(section)?section:"signing",position=sections.indexOf(current),active=wizard?wizardSections[step]:current;
  function openSection(next:EnvelopeSection){
    if(next===current)return;
    setEntered(sections.indexOf(next)<position?"back":"forward");setSection(next);keepStep(next);
    if(next==="fields")setPreview(false);
  }
  // Choosing a field on the page opens its controls. On phones they sit above
  // the page, so keep the page where the person tapped.
  function selectField(fieldId:string){
    setSelected(fieldId);
    if(!editable||wizard||preview||current==="fields")return;
    const page=panel.current?.querySelector(".preview-surface"),top=page?.getBoundingClientRect().top??0;
    flushSync(()=>openSection("fields"));
    const moved=(page?.getBoundingClientRect().top??0)-top;
    if(embedded)panel.current?.scrollBy(0,moved);else window.scrollBy(0,moved);
  }
  function moveSection(by:1|-1){
    openSection(sections[position+by]);
    // Back and Next can disappear at either end, so focus goes to the step just opened.
    requestAnimationFrame(()=>panel.current?.querySelector<HTMLElement>(".envelope-steps [aria-current=step]")?.focus());
  }
  if(!e)return <>{onDismiss&&<EnvelopeHeading title={workspace.envelopes.find(envelope=>envelope.id===id)?.title??(error?"Envelope unavailable":"Loading envelope…")} description={error?"This envelope could not be opened.":"Loading saved documents and recipients."} onDismiss={onDismiss}/>}<div className="envelope-loading"><ErrorNotice error={error}/>{!error&&<ContentLoader page label="Loading envelope"/>}</div></>;
  const codeRequirements=e.reissueCodeRequirements??[];
  const needsCodeDecision=codeRequirements.filter(requirement=>!e.recipients.some(r=>
    r.id===requirement.recipientId&&(r.has_access_code||r.accessCode)));
  const removesRequirement=needsCodeDecision.some(r=>codeRemovals[r.originalRecipientId]);
  const codeDecisionsReady=needsCodeDecision.length===0||
    (needsCodeDecision.every(r=>codeRemovals[r.originalRecipientId])&&codeRemovalReason.trim().length>=3);
  function reviewDraft() {
    if(copyGuard.dirty){setError(new Error("Save or clear the completion copy email before continuing."));return;}
    setCodeRemovals({});
    setCodeRemovalReason("");
    setConfirm(true);
  }
  async function freeze() {
    const saved=await save();
    await api(`/api/envelopes/${id}/send`,{method:"POST",body:JSON.stringify({
      version:saved.version,confirmed:true,expiresInDays:days,
      ...(needsCodeDecision.length?{
        reissueCodeDecisions:needsCodeDecision.map(({originalRecipientId})=>({
          originalRecipientId,recipientId:null,
        })),
        ...(removesRequirement?{reissueCodeRemovalReason:codeRemovalReason}:{}),
      }:{}),
    })});
    await readEnvelope({state:"sent"});
    setConfirm(false);
    setPreview(true);
    setEntered("forward");setSection("signing");keepStep("signing");
    setNotice(workspace.verificationOnly?"Ready for signing. Email delivery is off, so copy each recipient’s link below and send it to them.":"Sent for signing. Signing links are emailed to recipients in routing order.");
  }
  return <Tabs value={wizard?"details":tab} onValueChange={next=>{setTab(next);setSwitched(true);replaceAddress(withEnvelopeTab(location.href,next));}} className="envelope-editor" aria-busy={guardedBusy}>
    
    <EnvelopeHeading title={e.title} description={`Version ${e.version} · ${counted(e.documents.length,"private PDF")} · ${counted(e.recipients.length,"recipient")}`} state={e.state} onDismiss={onDismiss} busy={guardedBusy} actions={editable&&<><Button variant="ghost" className="sender-preview" disabled={guardedBusy} onClick={()=>{setPreview(!preview);if(preview&&!wizard)openSection("fields");}}>{preview?"Edit fields":"Sender preview"}</Button><Button disabled={guardedBusy} onClick={()=>run(async()=>{await save(wizard?step:undefined);})}><Save/>Save draft</Button></>}>
      {!wizard&&<TabsList variant="line" className="envelope-tabs" aria-label="Envelope sections"><TabsTrigger value="details">Details</TabsTrigger><TabsTrigger value="activity">Activity</TabsTrigger></TabsList>}
    </EnvelopeHeading>
    <div className="envelope-feedback"><div ref={errorRegion} tabIndex={-1} className="envelope-error"><ErrorNotice error={error}/></div><EnvelopeNotice notice={notice}/>{/* The page’s own notice is behind the drawer. */}{onDismiss&&!error&&refreshError?.code==="SAVED_NOT_REFRESHED"&&<ErrorNotice error={refreshError}/>}</div>
    <MailProblems recipients={e.recipients} actions={canManage?r=><><div className="mail-problem-actions"><Button variant="outline" disabled={guardedBusy} aria-label={`Send the email to ${r.name} again`} onClick={()=>run(async()=>{await api("/api/manage/send-again",{method:"POST",body:JSON.stringify({envelopeId:id,recipientId:r.id})});setNotice(`The email to ${r.name} is being sent again. If it fails, you will see it here.`);await readEnvelope();})}><Send/>Send again</Button><Button variant="outline" disabled={guardedBusy} aria-label={`Copy signing link for ${r.name}`} onClick={()=>copySigningLink(r)}><Copy/>Copy signing link</Button></div><CopiedLinkNotice id={`undelivered-link-${r.id}`} link={copiedLink?.recipientId===r.id?copiedLink:null}/></>:undefined}/>
    <TabsContent ref={panel} value="details" forceMount data-panel-enter={switched?"back":undefined} className="envelope-panel">
    {wizard&&<><WizardProgress step={step}/><h2 className="envelope-step-heading" tabIndex={-1} ref={stepHeading}>{envelopeSteps[step]}</h2></>}
    {!wizard&&<SectionSteps sections={sections} current={current} onSelect={openSection}/>}
    {wizard&&step===0&&<Card className="max-w-xl" data-panel-enter="back"><CardContent className="form-stack"><Label htmlFor="wizard-title">Envelope title</Label><Input id="wizard-title" required maxLength={160} disabled={guardedBusy} value={e.title} onChange={event=>patch({title:event.target.value})}/></CardContent></Card>}
    <fieldset className="composer-controls" data-content-enter={embedded&&!creation&&!switched?"":undefined} disabled={guardedBusy}>
    <div hidden={wizard&&step===0}>
    <div className="composer-grid"><div className="composer-form form-stack" data-step-enter={entered}><div hidden={active!=="details"}><Card><CardHeader><CardTitle>Documents & details</CardTitle></CardHeader><CardContent className="form-stack"><Label htmlFor="envelope-title">Title</Label><Input id="envelope-title" value={e.title} disabled={!editable||busy} maxLength={160} onChange={v=>patch({title:v.target.value})}/><div className="two-columns"><div><Label htmlFor="folder">Folder</Label><Input id="folder" placeholder="e.g. Client contracts" value={e.folder} disabled={!editable||busy} onChange={v=>patch({folder:v.target.value})}/></div><div><Label htmlFor="tags">Tags</Label><Input id="tags" placeholder="e.g. sales, renewal" aria-describedby="tags-help" value={e.tags.join(",")} disabled={!editable||busy} onChange={v=>patch({tags:v.target.value.split(",")})}/><p id="tags-help" className="field-help">Separate with commas.</p></div></div>
    <ul className="document-list">{e.documents.map(d=><li key={d.id}><button className={doc?.id===d.id?"text-primary":""} onClick={()=>{setDocId(d.id);setPage(0);}}>{d.name} <small>{counted(d.geometry.length,"page")} · {Math.ceil(d.size/1024)} KB</small></button>{fromDocx(d)&&<Badge variant="outline">DOCX converted</Badge>}{pdfNotice(d.converter)&&<p className="field-help">{pdfNotice(d.converter)}</p>}</li>)}</ul>{e.documents.some(fromDocx)&&<Alert><AlertTitle>DOCX layout limitation</AlertTitle><AlertDescription>{DOCX_NOTICE}</AlertDescription></Alert>}
    {editable&&<div className="upload-box"><Upload/><Label htmlFor="pdf-upload">Add private PDFs or DOCX</Label><p id="upload-help">PDF · 8 MB · 50 pages · 10 documents / 32 MB per envelope. DOCX · text-only conversion with clear limits.</p><Button type="button" className="choose-files" disabled={guardedBusy} onClick={()=>uploadInput.current?.click()}><Upload/>Choose files</Button><input ref={uploadInput} id="pdf-upload" className="upload-input" tabIndex={-1} aria-describedby="upload-help upload-files" type="file" accept="application/pdf,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx" multiple disabled={busy} onChange={event=>{const files=Array.from(event.target.files??[]);event.target.value="";if(!files.length)return;void run(()=>upload(files));}}/><UploadResults results={uploads}/></div>}</CardContent></Card>
    </div><div hidden={active!=="recipients"}><Card><CardHeader><CardTitle>Recipients & routing</CardTitle></CardHeader><CardContent className="form-stack"><Choice label="Routing" disabled={!editable||guardedBusy} value={e.routing} onChange={v=>{if(editable&&!busy)patch({routing:v as EnvelopeView["routing"]});}} options={[{value:"parallel",label:"Parallel — everyone may sign"},{value:"sequential",label:"Sequential — follow recipient order"}]}/><p className="text-sm text-muted-foreground">{workspace.verificationOnly?`Email delivery is off. After you send, copy each recipient’s signing link and pass it on yourself.${workspace.developmentLinks?" In development, use .test addresses only.":""}`:"Each recipient receives a secure signing link by email, in the routing order above."}</p>
    {e.recipients.map((r,i)=><fieldset key={r.id} className="recipient-editor" disabled={!editable||busy}><legend className="recipient-editor-head"><span>Recipient {i+1}</span><span className="recipient-editor-meta"><span className={`recipient-state recipient-state-${r.status}`}>{r.status.charAt(0).toUpperCase()+r.status.slice(1)}</span><Button type="button" variant="ghost" size="icon" className="danger-action recipient-remove" aria-label="Remove recipient & their fields" onClick={()=>patch({recipients:e.recipients.filter(x=>x.id!==r.id),fields:e.fields.filter(f=>f.recipientId!==r.id)})}><Trash2/></Button></span></legend><Label htmlFor={`name-${r.id}`}>Name</Label><Input id={`name-${r.id}`} maxLength={100} value={r.name} onChange={v=>recipient(i,{name:v.target.value})}/><Label htmlFor={`email-${r.id}`}>{workspace.developmentLinks?"Synthetic email":"Email"}</Label><Input id={`email-${r.id}`} type="email" value={r.email} placeholder={workspace.verificationOnly?"avery@client.test":"name@company.com"} onChange={v=>recipient(i,{email:v.target.value})}/><div className="two-columns"><div><Label htmlFor={`order-${r.id}`}>Signing order</Label><Input id={`order-${r.id}`} type="number" min={1} max={10} value={r.routing_order} onChange={v=>recipient(i,{routing_order:Number(v.target.value)})}/></div><div><Label htmlFor={`code-${r.id}`}>Access code</Label><Input aria-describedby={`code-help-${r.id}`} id={`code-${r.id}`} type="password" autoComplete="new-password" minLength={6} maxLength={64} value={r.accessCode??""} placeholder={r.has_access_code?"Leave blank to retain":"6–64 characters"} onChange={v=>recipient(i,{accessCode:v.target.value})}/></div></div><p id={`code-help-${r.id}`} className="text-xs text-muted-foreground">{r.has_access_code?"A code is already set. Leave blank to retain it.":codeRequirements.some(requirement=>requirement.recipientId===r.id)?"Set a replacement code (6–64 characters).":"Optional · 6–64 characters."} Keep the code separately; it cannot be retrieved after saving.</p></fieldset>)}
    {editable&&<Button variant="outline" disabled={busy||e.recipients.length>=10} onClick={()=>patch({recipients:[...e.recipients,{id:crypto.randomUUID(),name:"",email:"",routing_order:e.recipients.length+1,status:"pending"}]})}><Plus/>Add recipient</Button>}</CardContent></Card>
    </div><div hidden={active!=="fields"}>{editable&&preview&&<Card><CardHeader><CardTitle>Sender preview</CardTitle></CardHeader><CardContent><p className="text-sm text-muted-foreground">Fields are locked while you preview them. Choose Edit fields to change them.</p></CardContent></Card>}{editable&&!preview&&<Card><CardHeader><CardTitle>Place signing fields</CardTitle></CardHeader><CardContent className="form-stack"><p>Fields use PDF points from the bottom-left of the unrotated crop box. Drag fields in the preview or use the precise controls below.</p><Button variant="outline" disabled={busy||!geometry||!e.recipients.length} onClick={()=>{if(!geometry||!doc)return;const f:Field={id:crypto.randomUUID(),documentId:doc.id,recipientId:e.recipients[0].id,type:"signature",page,x:geometry.x+20,y:geometry.y+20,width:Math.min(180,geometry.width-40),height:Math.min(40,geometry.height-40),required:true};patch({fields:[...e.fields,f]});setSelected(f.id);}}><Plus/>Add field on this page</Button>
    <Choice label="Select field" value={selected} onChange={setSelected} options={e.fields.map((f,i)=>({value:f.id,label:`${i+1}. ${f.type} · ${e.recipients.find(r=>r.id===f.recipientId)?.name??"Recipient"} · page ${f.page+1}`}))}/>
    {field&&<><Choice label="Field type" value={field.type} onChange={v=>updateField({type:v as Field["type"]})} options={fieldTypes.map(t=>({value:t,label:t}))}/><Choice label="Assigned recipient" value={field.recipientId} onChange={v=>updateField({recipientId:v})} options={e.recipients.map(r=>({value:r.id,label:r.name||r.email||"Unnamed recipient"}))}/><div className="two-columns">{(["x","y","width","height"] as const).map(k=><div key={k}><Label htmlFor={`field-${k}`}>{k} (pt)</Label><Input id={`field-${k}`} type="number" step="0.1" value={field[k]} onChange={v=>updateField({[k]:Number(v.target.value)})}/></div>)}</div><Label className="flex items-center gap-2"><Checkbox checked={field.required} onCheckedChange={v=>updateField({required:v===true})}/>Required</Label><Button variant="ghost" onClick={()=>{patch({fields:e.fields.filter(f=>f.id!==field.id)});setSelected("");}}><Trash2/>Remove field</Button></>}
    <p className="text-sm text-muted-foreground">Every recipient needs a required signature; every PDF needs at least one field. All bounds and assignments are checked again by the server.</p></CardContent></Card>}
    </div><div hidden={active!=="signing"}>{!editable&&<Card><CardHeader><CardTitle>Signing & evidence</CardTitle></CardHeader><CardContent className="form-stack"><p>Sent documents, fields, recipients and routing are frozen. {e.expires_at&&`Expires ${formatMinute(e.expires_at)}.`}</p>{canManage&&workspace.developmentLinks&&!['draft','declined','voided','expired'].includes(e.state)&&<><p>Development links are shown once. Generating new signing links revokes the previous links. No email is sent.</p><Button variant="outline" disabled={busy} onClick={()=>run(async()=>{const result=await api<{links:typeof links;warning:string}>(`/api/envelopes/${id}/verification-links`,{method:"POST",body:JSON.stringify({kind:e.state==="completed"?"complete":"sign"})});setLinks(result.links);setNotice(result.warning);})}>Generate / replace {e.state==="completed"?"download":"signing"} links</Button></>}{links.map(l=><div key={l.path}><strong>{l.name} · {l.email}</strong><a className="break-all text-primary block" href={l.path} target="_blank" rel="noreferrer">{l.path}</a></div>)}<Downloads outputs={e.outputs} url={o=>`/api/envelopes/${id}/outputs?file=${o.id}`}/>{canManage&&['sent','viewed','part-signed'].includes(e.state)&&<><Label htmlFor="void-reason">Reason for voiding</Label><Input id="void-reason" value={reason} maxLength={500} onChange={v=>{setReason(v.target.value);markExtra("reason");}}/><Button variant="destructive" disabled={busy||reason.trim().length<3} onClick={()=>run(async()=>{await api(`/api/envelopes/${id}/void`,{method:"POST",body:JSON.stringify({version:e.version,reason})});await readEnvelope({state:"voided"});setLinks([]);markExtra("reason",false);setNotice("Envelope voided. Signing access is revoked.");})}>Void envelope</Button></>}</CardContent></Card>}</div>
    <div hidden={active!=="review"}>{editable&&<Card><CardHeader><CardTitle>Review your envelope</CardTitle></CardHeader><CardContent className="form-stack"><p>{counted(e.documents.length,"document")} · {counted(e.recipients.length,"recipient")} · {counted(e.fields.length,"signing field")} · {e.routing} routing</p><ul>{e.documents.map(document=><li key={document.id}>{document.name}</li>)}</ul><ul>{e.recipients.map(recipient=><li key={recipient.id}>{recipient.routing_order}. {recipient.name} · {recipient.email}</li>)}</ul><p>Review each PDF and its fields before freezing this draft for signing.</p></CardContent></Card>}</div>
    <div hidden={active!=="review"&&active!=="signing"}>{canManage&&<CompletionCopy id={id} version={e.version} state={e.state} disabled={busy} onGuardChange={setCopyGuard} onSaved={({version})=>{setE(old=>old?{...old,version}:old);onSaved?.(true);}}/>}</div>
    <div hidden={active!=="signing"}>{canManage&&!["draft"].includes(e.state)&&<Card><CardHeader><CardTitle>Reminders & links</CardTitle></CardHeader><CardContent className="form-stack">{copyLinks&&<p>Email delivery is off, so nobody gets a message. Copy each person’s signing link and send it only to that person.</p>}{e.recipients.filter(r=>!["signed","declined"].includes(r.status)).map(r=><div key={r.id} className="form-stack"><strong>{r.name} · {r.email}</strong>{copyLinks&&<><Button variant="outline" disabled={busy} aria-label={`Copy signing link for ${r.name}`} onClick={()=>copySigningLink(r)}><Copy/>Copy signing link</Button><CopiedLinkNotice id={`link-${r.id}`} link={copiedLink?.recipientId===r.id?copiedLink:null}/></>}<Button variant="outline" disabled={busy} onClick={()=>run(async()=>{await api("/api/manage/reminder",{method:"POST",body:JSON.stringify({envelopeId:id,recipientId:r.id})});setNotice("Reminder queued; eligibility is rechecked before delivery.");})}>Queue reminder</Button><Button variant="outline" disabled={busy} onClick={()=>run(async()=>{await api("/api/manage/recipient-link",{method:"POST",body:JSON.stringify({envelopeId:id,recipientId:r.id,reason:"Sender reissued the signing link"})});setCopiedLink(null);setNotice(copyLinks?"New link ready to copy; the previous link was revoked.":"New link queued; the previous link was revoked.");})}>Reissue this link</Button></div>)}<Label htmlFor="void-reason2">Void / reissue</Label><Input id="void-reason2" value={reason} onChange={v=>{setReason(v.target.value);markExtra("reason");}}/><Button variant="destructive" disabled={busy||reason.trim().length<3} onClick={()=>run(async()=>{await api(`/api/envelopes/${id}/void`,{method:"POST",body:JSON.stringify({version:e.version,reason})});await api("/api/manage/reissue",{method:"POST",body:JSON.stringify({envelopeId:id,reason})}).catch(async err=>{await readEnvelope({state:"voided"});throw new Error(`The envelope was voided, but its replacement wasn’t confirmed. ${err.message}`);});await readEnvelope({state:"voided"});setLinks([]);markExtra("reason",false);setNotice("Void recorded; replacement linked to the prior envelope.");})}>Void and reissue</Button></CardContent></Card>}</div>
    <div hidden={active!=="sharing"}>{canManage&&<Card><CardHeader><CardTitle>Sharing</CardTitle></CardHeader><CardContent className="form-stack"><p className="text-sm text-muted-foreground">Share access with active colleagues. Recipients and direct links are unaffected.</p><Choice label="Share with colleague" value="" onChange={userId=>run(async()=>{await api(`/api/envelopes/${id}/share`,{method:"POST",body:JSON.stringify({userId})});await readShares();setNotice("Envelope shared.");})} options={colleagues.map(c=>({value:c.id,label:`${c.name} (${c.role})`}))}/><ul className="form-stack">{shares.map(share=><li key={share.user_id} className="flex items-center justify-between gap-2"><span>{colleagues.find(c=>c.id===share.user_id)?.name??share.name??share.user_id}<small className="block text-muted-foreground">{colleagues.find(c=>c.id===share.user_id)?.email??share.email??share.user_id}</small></span><Button variant="ghost" size="sm" disabled={busy} onClick={()=>run(async()=>{await api(`/api/envelopes/${id}/unshare`,{method:"POST",body:JSON.stringify({userId:share.user_id})});await readShares();setNotice("Sharing revoked.");})}>Revoke</Button></li>)}</ul>{!shares.length&&<p>No colleagues currently share this envelope.</p>}</CardContent></Card>}</div>
    <div hidden={active!=="sharing"}>{canManage&&<Card><CardHeader><CardTitle>Reusable template</CardTitle></CardHeader><CardContent className="form-stack"><p className="text-sm text-muted-foreground">Save this envelope as a template, then reuse its documents, fields and named roles more than once.</p>{e.documents.some(fromDocx)&&<p className="text-xs text-muted-foreground">Templates reuse the converted PDF. {DOCX_NOTICE}</p>}<Label htmlFor="template-name">Template name</Label><Input id="template-name" value={template.name} onChange={v=>{setTemplate({...template,name:v.target.value});markExtra("template");}}/><Label htmlFor="template-roles">Named roles</Label><p id="template-roles-help" className="field-help">Separate with commas, in recipient order.</p><Input id="template-roles" aria-describedby="template-roles-help" value={template.roles} onChange={v=>{setTemplate({...template,roles:v.target.value});markExtra("template");}}/><Button disabled={busy||!template.name.trim()||!template.roles.trim()} onClick={()=>run(async()=>{if(editable)await save();await api("/api/manage/template-save",{method:"POST",body:JSON.stringify({envelopeId:id,name:template.name,roles:e.recipients.map((r,i)=>({recipientId:r.id,name:template.roles.split(",")[i]?.trim()||r.name}))})});markExtra("template",false);setNotice("Template saved and reusable.");})}><Layers/>Save template</Button></CardContent></Card>}</div>
    <div hidden={active!=="lifecycle"}>{canManage&&finishedStates.includes(e.state)&&<Card><CardHeader><CardTitle>Lifecycle & retention</CardTitle></CardHeader><CardContent className="form-stack"><p className="text-sm text-muted-foreground">{e.lifecycle?.archived_at?`Archived ${formatMinuteUtc(e.lifecycle.archived_at)}. It is listed under Show: Archived envelopes; Restore returns it to the active list.`:e.lifecycle?.retention_at?"Not archived. The scheduler archives it on the retention date.":"Not archived. It stays in the active list until you archive it or set a retention date."}</p>
      <EnvelopeScheduleValues lifecycle={e.lifecycle}/>
      <Dialog open={scheduleOpen} onOpenChange={changeSchedule}><DialogTrigger asChild><Button variant="outline" className="justify-self-start" disabled={busy}><Pencil/>Edit reminder and retention</Button></DialogTrigger><EnvelopeScheduleDialog lifecycle={e.lifecycle} busy={guardedBusy} error={error} discard={scheduleDiscard} onDiscardChange={setScheduleDiscard} onDiscardClosed={releaseScheduleDiscard} onDirty={markSchedule} onCancel={()=>changeSchedule(false)} onClose={closeSchedule} onClosed={releaseSchedule} onSave={change=>void run(async()=>{await saveLifecycle({action:"schedule",...change});closeSchedule();setNotice("Reminder and retention saved.");})}/></Dialog><div className="flex flex-wrap gap-2">{e.lifecycle?.archived_at||e.lifecycle?.deleted_at?<Button variant="outline" disabled={busy} onClick={()=>run(async()=>{const {retentionAt,restarted}=await saveLifecycle({action:"restore"});setNotice(!retentionAt?"Envelope restored. No retention date is set.":`Envelope restored. ${restarted?"Its retention date had passed, so the new one is":"Its retention date is still"} ${formatMinuteUtc(retentionAt)}.`);})}><RotateCcw/>Restore</Button>:<Button variant="outline" disabled={busy} onClick={()=>run(async()=>{await saveLifecycle({action:"archive"});setNotice("Envelope archived.");})}><Archive/>Archive</Button>}{workspace.role==="admin"&&<Button variant="destructive" disabled={busy} onClick={()=>setDeleteOpen(true)}><Trash2/>Delete</Button>}</div><p className="text-xs text-muted-foreground">Deletion is restricted, audited and keeps signed originals. Non-admins can see this schedule but cannot delete.</p></CardContent></Card>}</div>
    </div><div className="preview-column"><div className="preview-surface"><div className="preview-toolbar"><Choice label="Preview document" disabled={guardedBusy||!doc} value={doc?.id??""} onChange={v=>{setDocId(v);setPage(0);}} options={e.documents.map(d=>({value:d.id,label:d.name}))}/>{doc&&<Choice label="Preview page" disabled={guardedBusy} value={String(page)} onChange={v=>setPage(Number(v))} options={doc.geometry.map((_,i)=>({value:String(i),label:`Page ${i+1}`}))}/>}</div>{doc?<PdfPage url={`/api/envelopes/${id}/documents?file=${doc.id}`} page={page} fields={e.fields.filter(f=>f.documentId===doc.id)} selected={selected} onSelect={selectField} onMove={editable&&active==="fields"&&!preview&&!guardedBusy?(fieldId,x,y)=>{const f=e.fields.find(f=>f.id===fieldId);if(!f||!geometry)return;const next={...f,x:Math.max(geometry.x,Math.min(x,geometry.x+geometry.width-f.width)),y:Math.max(geometry.y,Math.min(y,geometry.y+geometry.height-f.height))};if(fieldInside(next,geometry))patch({fields:e.fields.map(f=>f.id===fieldId?next:f)});}:undefined} onResize={editable&&active==="fields"&&!preview&&!guardedBusy?(fieldId,width,height)=>{const f=e.fields.find(f=>f.id===fieldId);if(!f||!geometry)return;const next={...f,width:Math.max(12,Math.min(width,geometry.x+geometry.width-f.x)),height:Math.max(12,Math.min(height,geometry.y+geometry.height-f.y))};patch({fields:e.fields.map(f=>f.id===fieldId?next:f)});}:undefined}/>:<div className="preview-empty"><Upload size={32}/><h3>Your private PDF preview</h3><p>Add a PDF to start placing fields.</p></div>}</div></div></div>
    </div>
    </fieldset>
    {wizard&&<div className="envelope-wizard-footer"><Button variant="outline" disabled={guardedBusy||step===0} onClick={()=>{setEntered("back");openStep(Math.max(0,step-1) as EnvelopeStep);setError(null);setPreview(false);}}>Back</Button><span><span className="step-word">Step </span>{step+1} of {envelopeSteps.length}</span>{step<4&&<Button disabled={guardedBusy} onClick={continueStep}>{busy?"Saving…":"Continue"}</Button>}{editable&&<Button type="button" hidden={active!=="review"} disabled={guardedBusy} ref={reviewButton} onClick={reviewDraft}><FileCheck2/>Review & freeze for signing</Button>}</div>}
    {!wizard&&<div className="envelope-wizard-footer"><Button type="button" variant="outline" disabled={position===0} onClick={()=>moveSection(-1)}>Back</Button><span><span className="step-word">Step </span>{position+1} of {sections.length}</span>{position<sections.length-1&&<Button type="button" variant="outline" onClick={()=>moveSection(1)}>Next</Button>}{editable&&<Button type="button" hidden={active!=="review"} disabled={guardedBusy} ref={reviewButton} onClick={reviewDraft}><FileCheck2/>Review & freeze for signing</Button>}</div>}
    </TabsContent>
    {!wizard&&<TabsContent value="activity" forceMount data-panel-enter={switched?"forward":undefined} className="envelope-panel envelope-activity"><EnvelopeActivity key={`${e.id}:${e.events.at(-1)?.id}:${e.nextActivityCursor}`} id={e.id} initial={{events:e.events,nextActivityCursor:e.nextActivityCursor??null}}/></TabsContent>}
    <Dialog open={deleteOpen} onOpenChange={open=>{if(!guardedBusy)setDeleteOpen(open);}}><DialogContent className="envelope-confirmation" closeDisabled={guardedBusy} onCloseAutoFocus={releaseDelete}><DialogHeader><DialogTitle>Delete this envelope?</DialogTitle><DialogDescription>Admin-only deletion records a reason and preserves signed originals.</DialogDescription></DialogHeader><Label htmlFor="delete-reason">Reason (minimum 3 characters)</Label><Input id="delete-reason" disabled={guardedBusy} value={deleteReason} maxLength={500} onChange={v=>{setDeleteReason(v.target.value);markExtra("delete");}}/><ErrorNotice error={error}/><DialogFooter><Button variant="outline" disabled={guardedBusy} onClick={()=>setDeleteOpen(false)}>Cancel</Button><Button variant="destructive" disabled={busy||deleteReason.trim().length<3} onClick={()=>run(async()=>{await api("/api/manage/lifecycle",{method:"POST",body:JSON.stringify({envelopeId:id,action:"delete",reason:deleteReason})});markExtra("delete",false);setDeleteOpen(false);setNotice("Restricted deletion recorded.");})}>Delete envelope</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={confirm} onOpenChange={open=>{if(!guardedBusy)setConfirm(open);}}><DialogContent className="envelope-confirmation" closeDisabled={guardedBusy} onCloseAutoFocus={event=>{
      if(!releaseConfirmation()){event.preventDefault();return;}
      const button = reviewButton.current;
      if (button && !button.disabled) {
        event.preventDefault();
        button.focus();
      }
    }}><DialogHeader><DialogTitle>Freeze this envelope for signing?</DialogTitle><DialogDescription>{counted(e.documents.length,"PDF")}, {counted(e.recipients.length,"recipient")}, {counted(e.fields.length,"field")} · {e.routing} routing. {workspace.verificationOnly?"Save and freeze the current draft. Email delivery is off: copy each recipient’s signing link afterwards.":"Save, freeze and send: signing links are emailed to recipients in routing order."}</DialogDescription></DialogHeader><ul>{e.documents.map(d=><li key={d.id}>{d.name}</li>)}</ul><ul>{e.recipients.map(r=><li key={r.id}>{r.routing_order}. {r.name} · {r.email}</li>)}</ul>
      {needsCodeDecision.length>0&&<fieldset className="form-stack" disabled={guardedBusy}>
        <legend>Inherited access-code requirements</legend>
        <p className="field-help">Removing a requirement records your reason in the activity log.</p>
        {needsCodeDecision.map(({originalRecipientId,recipientId,name,order})=><div key={originalRecipientId} className="form-stack">
          <p className="field-help">{e.recipients.some(r=>r.id===recipientId)
            ?"Use Keep editing to set a replacement code for the assigned recipient."
            :"This draft lacks a verified replacement assignment. Sending requires explicit removal of this requirement."}</p>
          <Label className="flex items-center gap-2">
            <Checkbox checked={codeRemovals[originalRecipientId]??false} disabled={guardedBusy}
              onCheckedChange={checked=>setCodeRemovals(old=>({...old,[originalRecipientId]:checked===true}))}/>
            Remove access-code requirement for {name} (original signing order {order})
          </Label>
        </div>)}
        {removesRequirement&&<>
          <Label htmlFor="reissue-code-removal-reason">Reason for removing access-code protection</Label>
          <Input id="reissue-code-removal-reason" maxLength={500} value={codeRemovalReason}
            onChange={event=>setCodeRemovalReason(event.target.value)}/>
        </>}
      </fieldset>}
      <Label htmlFor="expiry">Link expiry (days)</Label><Input id="expiry" disabled={guardedBusy} type="number" min={1} max={30} value={days} onChange={v=>setDays(Number(v.target.value))}/><ErrorNotice error={error}/><DialogFooter><Button variant="outline" disabled={guardedBusy} onClick={()=>setConfirm(false)}>Keep editing</Button><Button disabled={guardedBusy||!codeDecisionsReady} onClick={()=>run(freeze)}>{busy?"Saving…":"Confirm & freeze"}</Button></DialogFooter></DialogContent></Dialog>
  </Tabs>;
}
