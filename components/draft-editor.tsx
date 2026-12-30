"use client";
import { useEffect,useEffectEvent,useLayoutEffect,useRef,useState,type DragEvent } from "react";
import { flushSync } from "react-dom";
import { useSearchParams } from "next/navigation";
import { Check,Send } from "lucide-react";
import { savedNotRefreshed } from "@/lib/client-api";
import { envelopeStep,replaceAddress,withEnvelopeStep } from "@/lib/envelope-address";
import { changedParts,detailsProblems,draftStepNames,draftStepOf,draftSteps,emptyDraft,envelopeDraftPayload,missingFields,namedByFile,personLabel,reminderDays,sameSaved,unsaved,type DraftStep } from "@/lib/envelope-wizard";
import { titleFromFile } from "@/lib/file-name";
import type { DocumentView,EnvelopeView,RecipientView,WorkspaceView } from "@/lib/ui-types";
import { uploadEach,type UploadResult } from "@/lib/uploads";
import { counted } from "@/lib/utils";
import { api,ApiError,ErrorNotice } from "./app-kit";
import { bySender } from "@/lib/model";
import { toLookAt } from "./document-pages";
import { DocumentPreview,PageFields } from "./document-preview";
import { DraftDetails } from "./draft-details";
import { DraftFields,type Placing } from "./draft-fields";
import { DraftMenu } from "./draft-menu";
import { codesDecided,codesToDecide,DraftReview,readyToReview,type CodeDecision } from "./draft-review";
import { EnvelopeTopBar,useConfirmationPresence,useEnvelopeGuard,type EditorSession } from "./envelope-frame";
import { Button } from "./ui/button";
import { AlertDialog,AlertDialogAction,AlertDialogCancel,AlertDialogContent,AlertDialogDescription,AlertDialogFooter,AlertDialogHeader,AlertDialogTitle } from "./ui/alert-dialog";

type Busy=""|"upload"|"remove"|"step"|"send"|"menu";
type Removal={document:DocumentView}|{person:RecipientView;index:number};
const code=(error:unknown)=>error instanceof ApiError?error.code:"";
const uploadType=(file:File)=>file.name.toLowerCase().endsWith(".docx")?"application/vnd.openxmlformats-officedocument.wordprocessingml.document":"application/pdf";

/** Makes a new envelope or finishes a draft, in three steps. The draft saves itself. */
export function DraftEditor({initial,workspace,onSent,onDeleted,...session}:{initial?:EnvelopeView;workspace:WorkspaceView;onSent:(envelope:EnvelopeView,problem:Error|null)=>void;onDeleted:()=>void}&EditorSession) {
  const query=useSearchParams(),[view,setView]=useState(()=>{const saved=initial??emptyDraft();return {draft:saved,saved};}),{draft,saved}=view,live=useRef(view);
  const [step,setStep]=useState<DraftStep>(()=>{const asked=initial?draftStepOf(envelopeStep(query)):"details";return asked==="details"||detailsProblems(view.draft,workspace.developmentLinks).length?"details":asked==="review"&&!readyToReview(view.draft)?"fields":asked;}),[entered,setEntered]=useState<"forward"|"back">();
  const [busy,setBusy]=useState<Busy>(""),running=useRef<Busy>(""),[state,setState]=useState<"idle"|"saving"|"saved"|"failed">("idle"),[problem,setProblem]=useState<Error|null>(null);
  // Only what was wrong on the last Continue is marked, not a field that has just appeared.
  const [marked,setMarked]=useState<string[]>([]),[uploads,setUploads]=useState<UploadResult[]>([]),[fileProblems,setFileProblems]=useState<Record<string,string>>({}),[removal,setRemoval]=useState<Removal|null>(null),[asking,setAsking]=useState(false),[viewing,setViewing]=useState<DocumentView|null>(null);
  const [placing,setPlacing]=useState<Placing>({person:"",tool:null,selected:""}),[days,setDays]=useState(7),[decision,setDecision]=useState<CodeDecision>({removed:{},reason:""}),[said,setSaid]=useState(""),[over,setOver]=useState(false),[latest,setLatest]=useState<EnvelopeView|null>(null);
  const named=useRef(!!initial&&!namedByFile(initial)),tail=useRef<Promise<unknown>>(Promise.resolve()),body=useRef<HTMLDivElement>(null),heading=useRef<HTMLHeadingElement>(null),problemRegion=useRef<HTMLDivElement>(null),leaving=useRef(false),asker=useRef<HTMLElement|null>(null),acted=useRef(false);
  const waiting=!!draft.id&&unsaved(draft,saved),typed=!draft.id&&unsaved(draft,saved);
  const emailOff=workspace.verificationOnly,conflict=code(problem)==="VERSION_CONFLICT"||code(problem)==="FROZEN";
  useEnvelopeGuard({dirty:!leaving.current&&(waiting||typed),busy:!!busy,...(draft.id?{save:saveAll}:{})},session.onGuardChange);
  const release=useConfirmationPresence(asking,false,setAsking,session.onConfirmationPresence),releaseLatest=useConfirmationPresence(!!latest,false,open=>{if(!open)setLatest(null);},session.onConfirmationPresence);

  function put(next:{draft:EnvelopeView;saved:EnvelopeView}){live.current=next;setView(next);}
  function change(values:Partial<EnvelopeView>){if(running.current==="send")return;acted.current=false;put({...live.current,draft:{...live.current.draft,...values}});}
  function begin(next:Busy){if(running.current)return false;running.current=next;acted.current=true;setBusy(next);return true;}
  function end(){running.current="";setBusy("");}
  /** Requests go one after another, because each one needs the version the last one left. */
  function queue<T>(work:()=>Promise<T>):Promise<T>{const next=tail.current.then(work,work);tail.current=next.catch(()=>{});return next;}

  /** Takes over what the server knows better, and leaves what is typed alone. */
  function adopt(answer:EnvelopeView,sent?:EnvelopeView){
    const {draft}=live.current,place=new Map(draft.documents.map((file,index)=>[file.id,index])),documents=sent?.documents===draft.documents||!draft.documents.length?answer.documents:[...answer.documents].sort((a,b)=>(place.get(a.id)??99)-(place.get(b.id)??99));
    put({
      saved:{...answer,recipients:answer.recipients.map(person=>({...person,accessCode:sent?.recipients.find(other=>other.id===person.id)?.accessCode??undefined}))},
      draft:{...draft,id:answer.id,owner_id:answer.owner_id,version:answer.version,documents,reissueCodeRequirements:answer.reissueCodeRequirements,lifecycle:{...answer.lifecycle,reminder_days:reminderDays(draft)},
        title:named.current?draft.title:documents[0]?titleFromFile(documents[0].name):draft.title,
        fields:draft.fields.filter(field=>documents.some(file=>file.id===field.documentId)),
        recipients:draft.recipients.map(person=>({...person,has_access_code:answer.recipients.find(other=>other.id===person.id)?.has_access_code??false}))},
    });
  }
  /** After a lost answer: whether the change reached the server all the same. */
  async function arrived(matches:(now:EnvelopeView)=>boolean,sent?:EnvelopeView){
    try{
      const {draft,saved}=live.current,now=await api<EnvelopeView>(`/api/envelopes/${draft.id}`);
      if(now.version!==saved.version+1||!matches(now))return false;
      adopt(now,sent);return true;
    }catch{return false;}
  }
  function save():Promise<boolean>{return queue(async()=>{
    const {draft,saved}=live.current;
    if(!draft.id)return false;
    if(unsaved(draft,saved)){
      const payload=envelopeDraftPayload(draft,saved);setState("saving");
      try{adopt(await api<EnvelopeView>(`/api/envelopes/${draft.id}`,{method:"PATCH",body:JSON.stringify({...payload,version:saved.version})}),draft);}
      catch(error){if(code(error)!=="NO_ANSWER"||!await arrived(now=>sameSaved(payload,now),draft)){setState("failed");setProblem(error as Error);return false;}}
      setState("saved");
    }else setState(old=>old==="failed"?"saved":old);
    setProblem(null);return true;
  });}
  // What is typed while the first save is under way goes along before the editor closes.
  async function saveAll(){return await save()&&await save();}
  const autosave=useEffectEvent(()=>{if(!running.current)void save();});
  useEffect(()=>{if(!waiting||busy)return;const timer=setTimeout(()=>autosave(),1500);return()=>clearTimeout(timer);},[draft,waiting,busy]);
  useEffect(()=>{if(state!=="failed")return;const back=()=>autosave();window.addEventListener("online",back);return()=>window.removeEventListener("online",back);},[state]);
  // Somebody else changed the draft. What is typed here gives way to it, so say first what that is.
  async function openLatest(){
    try{
      const latest=await queue(()=>api<EnvelopeView>(`/api/envelopes/${draft.id}`));
      if(latest.state==="draft"&&changedParts(live.current.draft,live.current.saved).length){asker.current=document.activeElement as HTMLElement;setLatest(latest);}else takeLatest(latest);
    }catch(error){setProblem(error as Error);}
  }
  function takeLatest(latest:EnvelopeView){
    if(latest.state!=="draft"){leaving.current=true;onSent(latest,null);return;}
    named.current=!namedByFile(latest);put({draft:latest,saved:latest});setState("idle");setProblem(null);requestAnimationFrame(()=>heading.current?.focus({preventScroll:true}));
  }

  async function upload(files:File[]){
    if(!begin("upload"))return;
    setProblem(null);
    try{
      const results=await uploadEach(files,file=>queue(async()=>{
        const {draft,saved}=live.current,request={method:"POST",body:file,headers:{"Content-Type":uploadType(file),"x-file-name":encodeURIComponent(file.name)}};
        // The first file makes the draft, so a form that is closed again leaves nothing behind.
        if(!draft.id){const made=await api<EnvelopeView>("/api/envelopes",request);adopt(made);session.onCreated?.(made.id);session.onSaved?.(true);return;}
        try{adopt(await api<EnvelopeView>(`/api/envelopes/${draft.id}/documents`,{...request,headers:{...request.headers,"x-envelope-version":String(saved.version)}}));}
        catch(error){if(code(error)!=="NO_ANSWER"||!await arrived(now=>now.documents.length===saved.documents.length+1))throw error;}
      }),results=>setUploads(results.filter(result=>result.state!=="added")));
      const added=results.filter(result=>result.state==="added").length;setSaid(added?`${counted(added,"file")} added.`:"");
    }catch(error){setProblem(error as Error);}
    finally{end();}
  }
  async function removeDocument(file:DocumentView){
    if(!begin("remove"))return;
    setFileProblems(({[file.id]:_,...rest})=>rest);
    try{await queue(async()=>{const {draft,saved}=live.current;adopt(await api<EnvelopeView>(`/api/envelopes/${draft.id}/remove-document`,{method:"POST",body:JSON.stringify({version:saved.version,documentId:file.id})}));});setSaid(`${file.name} removed.`);}
    catch(error){if(["VERSION_CONFLICT","FROZEN","NO_ANSWER","NO_CONNECTION"].includes(code(error)))setProblem(error as Error);else setFileProblems(old=>({...old,[file.id]:(error as Error).message}));}
    finally{end();requestAnimationFrame(()=>document.getElementById("choose-files")?.focus());}
  }
  function removePerson(person:RecipientView,index:number){
    const {recipients,fields}=live.current.draft,rest=recipients.filter(other=>other.id!==person.id);
    // Text that the sender filled in belongs to the document, so it stays while there is somebody it can be kept with.
    change({recipients:rest,fields:fields.flatMap(field=>field.recipientId!==person.id?[field]:bySender(field)&&rest.length?[{...field,recipientId:rest[0].id}]:[])});setSaid(`${personLabel(person,index)} removed.`);
    requestAnimationFrame(()=>document.getElementById(rest.length?`name-${rest[Math.min(index,rest.length-1)].id}`:"add-person")?.focus());
  }
  const fieldsOf=(what:Removal)=>draft.fields.filter(field=>"document" in what?field.documentId===what.document.id:field.recipientId===what.person.id&&!(bySender(field)&&draft.recipients.length>1)).length;
  function remove(what:Removal){if("document" in what)void removeDocument(what.document);else removePerson(what.person,what.index);}
  // Fields take work to place, so what would take them along asks first.
  function askToRemove(what:Removal){if(!fieldsOf(what))return remove(what);asker.current=document.activeElement as HTMLElement;setRemoval(what);setAsking(true);}

  function show(next:DraftStep,focus=""){
    setEntered(draftStepNames.indexOf(next)<draftStepNames.indexOf(step)?"back":"forward");
    flushSync(()=>setStep(next));
    // A reload opens the same step.
    replaceAddress(withEnvelopeStep(location.href,next));
    if(body.current)body.current.scrollTop=0;
    const target=focus?document.getElementById(focus):null;
    if(target){target.scrollIntoView({block:"center"});if(target.matches("h2"))target.tabIndex=-1;target.focus({preventScroll:true});}else heading.current?.focus({preventScroll:true});
  }
  /** Opens a step, after checking the steps before it. */
  async function openStep(next:DraftStep,focus=""){
    if(next===step&&!focus)return;
    const forward=draftStepNames.indexOf(next)>draftStepNames.indexOf(step);
    if(!forward){setProblem(null);show(next,focus);if(waiting)void save();return;}
    const wrong=detailsProblems(live.current.draft,workspace.developmentLinks);
    if(wrong.length){setMarked(wrong.map(([id])=>id));if(step!=="details")show("details");requestAnimationFrame(()=>{const target=document.getElementById(wrong[0][0]);target?.scrollIntoView({block:"center"});target?.focus({preventScroll:true});});return;}
    const missing=missingFields(live.current.draft);
    if(next==="review"&&(missing.people.length||missing.documents.length||missing.texts.length)){
      if(step!=="fields"){if(!begin("step"))return;const kept=await save();end();if(!kept)return;show("fields");}
      if(missing.people.length){const [person]=missing.people;setPlacing({person:person.id,tool:"signature",selected:""});setSaid(`${personLabel(person,live.current.draft.recipients.indexOf(person))} still needs a signature field.`);requestAnimationFrame(()=>body.current?.querySelector<HTMLElement>("[data-tool=signature]")?.focus({preventScroll:true}));}
      else if(missing.texts.length){const [field]=missing.texts;setPlacing({person:field.recipientId,tool:null,selected:field.id});setSaid("Check the text you filled in.");requestAnimationFrame(()=>{body.current?.querySelector(`[data-field="${field.id}"]`)?.scrollIntoView({block:"center"});document.getElementById("field-value")?.focus({preventScroll:true});});}
      else{const [file]=missing.documents;setSaid(`${file.name} still needs a field.`);document.getElementById(`draft-document-${file.id}`)?.scrollIntoView({block:"start"});}
      return;
    }
    if(!begin("step"))return;
    const kept=await save();end();if(!kept)return;
    if(next==="fields"&&!draft.recipients.some(person=>person.id===placing.person))setPlacing({person:(missing.people[0]??live.current.draft.recipients[0]).id,tool:null,selected:""});
    show(next);
  }
  async function send(){
    if(!begin("send"))return;
    try{
      if(!await save())return;
      const {draft}=live.current,open=codesToDecide(draft);
      try{await api(`/api/envelopes/${draft.id}/send`,{method:"POST",body:JSON.stringify({version:live.current.saved.version,confirmed:true,expiresInDays:days,...(open.length?{reissueCodeDecisions:open.map(({originalRecipientId})=>({originalRecipientId,recipientId:null})),reissueCodeRemovalReason:decision.reason.trim()}:{})})});}
      catch(error){
        // Without an answer it may have been sent. Sending twice is not possible, so look.
        if(code(error)!=="NO_ANSWER")throw error;
        const now=await api<EnvelopeView>(`/api/envelopes/${draft.id}`).catch(()=>null);if(!now||now.state==="draft")throw error;
      }
      let sent:EnvelopeView={...draft,state:"sent"},unread:Error|null=null;
      try{sent=await api<EnvelopeView>(`/api/envelopes/${draft.id}`);}catch(error){unread=savedNotRefreshed(error);}
      leaving.current=true;onSent(sent,unread);session.onSaved?.(true);
    }catch(error){setProblem(error as Error);}
    finally{end();}
  }
  // An automatic save that fails is announced, but never takes the focus from someone who is typing.
  useLayoutEffect(()=>{if(problem&&acted.current)problemRegion.current?.focus();},[problem]);

  const position=draftStepNames.indexOf(step),problems=Object.fromEntries(detailsProblems(draft,workspace.developmentLinks).filter(([id])=>marked.includes(id)).reverse()),missing=missingFields(draft),undecided=!codesDecided(codesToDecide(draft),decision);
  const index=(person:RecipientView)=>draft.recipients.indexOf(person);
  const saying=busy==="step"||state==="saving"?"Saving…":state==="failed"?"Not saved yet.":state==="saved"&&!waiting?"Your draft is saved.":"Your draft is saved as you go.";
  const message=step==="fields"?missing.people.length?`Still needs a signature field: ${missing.people.map(person=>personLabel(person,index(person))).join(", ")}`:missing.texts.length?"Check the text you filled in.":missing.documents.length?`Still needs a field: ${missing.documents.map(file=>file.name).join(", ")}`:recipientsReady(draft):step==="review"&&undecided?"Decide about the access codes first.":saying;
  const drop=step==="details"?{onDragOver:(event:DragEvent)=>{if(!event.dataTransfer.types.includes("Files"))return;event.preventDefault();event.dataTransfer.dropEffect=busy?"none":"copy";setOver(!busy);},onDragLeave:(event:DragEvent)=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setOver(false);},onDrop:(event:DragEvent)=>{if(!event.dataTransfer.types.includes("Files"))return;event.preventDefault();setOver(false);const files=Array.from(event.dataTransfer.files);if(files.length)void upload(files);}}:{};
  return <div className="draft-editor" data-draft="" aria-busy={!!busy}>
    <EnvelopeTopBar title={step==="details"||!draft.title.trim()?"Send for signature":draft.title} tab={draft.title.trim()||"New envelope"} description={`Step ${position+1} of 3: ${draftSteps[step]}`} busy={!!busy} onDismiss={session.onDismiss} actions={draft.id&&<DraftMenu envelope={draft} busy={!!busy} save={save} onBusy={on=>{if(on)begin("menu");else end();}} onDeleted={()=>{leaving.current=true;session.onGuardChange?.({dirty:false,busy:false});onDeleted();}} onConfirmationPresence={session.onConfirmationPresence}/>}>
      <ol className="envelope-steps" aria-label="Steps">{draftStepNames.map((name,at)=><li key={name} data-done={at<position||undefined}><button type="button" aria-current={at===position?"step":undefined} disabled={!!busy} onClick={()=>void openStep(name)}><span aria-hidden="true">{at<position?<Check size={14}/>:at+1}</span><b>{draftSteps[name]}</b></button></li>)}</ol>
    </EnvelopeTopBar>
    {problem&&<div ref={problemRegion} tabIndex={-1} className="draft-error"><ErrorNotice error={problem}/>{conflict?<Button type="button" variant="outline" onClick={()=>void openLatest()}>Open the latest version</Button>:state==="failed"&&<Button type="button" variant="outline" onClick={()=>void save()}>Try again</Button>}</div>}
    <div ref={body} className="draft-body" data-step={step} data-over={over||undefined} {...drop}>
      <h2 ref={heading} tabIndex={-1} className="sr-only">{draftSteps[step]}</h2>
      <div key={step} className="draft-step" data-draft-enter={entered}>
        {step==="details"?<DraftDetails draft={draft} mine={!draft.owner_id||draft.owner_id===workspace.userId} problems={problems} busy={!!busy} uploads={uploads} fileProblems={fileProblems} emailOff={emailOff} say={setSaid} onChange={change} onTitle={title=>{named.current=!!title;change({title});}} onFiles={files=>void upload(files)} onForget={at=>setUploads(old=>old.filter((_,index)=>index!==at))} onView={setViewing} onRemoveFile={document=>askToRemove({document})} onRemovePerson={(person,index)=>askToRemove({person,index})}/>
          :step==="fields"?<DraftFields draft={draft} placing={placing} onPlacing={next=>setPlacing(old=>({...old,...next}))} onFields={fields=>change({fields})} say={setSaid}/>
          :<DraftReview draft={draft} busy={!!busy} emailOff={emailOff} days={days} onDays={setDays} decision={decision} onDecision={setDecision} onView={setViewing} onChange={(next,focus)=>void openStep(next,focus)}/>}
      </div>
    </div>
    <p className="sr-only" role="status">{said}</p>
    <footer className="draft-footer">{position>0&&<Button type="button" variant="outline" disabled={!!busy} onClick={()=>void openStep(draftStepNames[position-1])}>Back</Button>}<p title={message}>{message}</p>{step==="review"?<Button type="button" disabled={!!busy||undecided} onClick={()=>void send()}><Send/>{busy==="send"?"Sending…":"Send"}</Button>:<Button type="button" disabled={!!busy} onClick={()=>void openStep(draftStepNames[position+1])}>{busy==="step"?"Saving…":"Continue"}</Button>}</footer>
    <DocumentPreview file={viewing} url={file=>toLookAt(`/api/envelopes/${draft.id}/documents?file=${file.id}`)} onClose={()=>setViewing(null)} onConfirmationPresence={session.onConfirmationPresence}>{(file,page)=><PageFields file={file} page={page} fields={draft.fields} recipients={draft.recipients}/>}</DocumentPreview>
    <AlertDialog open={asking} onOpenChange={setAsking}><AlertDialogContent onCloseAutoFocus={event=>{event.preventDefault();if(release()&&asker.current?.isConnected)asker.current.focus({preventScroll:true});}}><AlertDialogHeader><AlertDialogTitle>{removal&&`Remove ${"document" in removal?removal.document.name:personLabel(removal.person,removal.index)}?`}</AlertDialogTitle><AlertDialogDescription>{removal&&`${counted(fieldsOf(removal),"field")} placed ${"document" in removal?"on this file":"for this person"} will be removed too.`}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Keep</AlertDialogCancel><AlertDialogAction onClick={()=>{if(removal)remove(removal);}}>Remove</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    <AlertDialog open={!!latest} onOpenChange={open=>{if(!open)setLatest(null);}}><AlertDialogContent onCloseAutoFocus={event=>{event.preventDefault();if(releaseLatest()&&asker.current?.isConnected)asker.current.focus({preventScroll:true});}}><AlertDialogHeader><AlertDialogTitle>Open the latest version?</AlertDialogTitle><AlertDialogDescription>This draft was changed somewhere else. Your last changes aren’t saved and will be lost: {changedParts(draft,saved).join(", ")}.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Keep my changes here</AlertDialogCancel><AlertDialogAction onClick={()=>{if(latest)takeLatest(latest);}}>Open the latest version</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </div>;
}
const recipientsReady=(draft:EnvelopeView)=>draft.recipients.length>1?"Everyone has a signature field.":"The signature field is there.";
