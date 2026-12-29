"use client";
import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { preload } from "react-dom";
import { ArrowRight, Check, PenLine, ShieldCheck, Signature } from "lucide-react";
import { AccordBrand } from "./accord-brand";
import { AnswerInk, SenderText } from "./answer-ink";
import { api, ApiError, ErrorNotice } from "./app-kit";
import { DocumentPages, type DocumentState } from "./document-pages";
import { useZoom,ZoomControl } from "./zoom";
import { SignatureDialog } from "./signature-dialog";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";
import { Checkbox } from "./ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./ui/dialog";
import { useUnsentGuard } from "./navigation-guard";
import { Downloads } from "./downloads";
import { dayNow, formatMinute } from "@/lib/dates";
import { displayedBox } from "@/lib/field-text";
import { CONSENT_STATEMENT, CONSENT_TEXT, bySender, SigningFieldError, validateValues, type Field } from "@/lib/model";
import { placeOnPage } from "@/lib/page-place";
import { SCRIPT_FONT } from "@/lib/script-font";
import { answerFrom, answerProblem, inReadingOrder, openFields, typable, type Answers, type Marks } from "@/lib/signing";
import type { DocumentView, OutputView } from "@/lib/ui-types";
// When the answer never arrives, tell signers how to find out. Sending the same signature again only reads back its result.
const unconfirmed:Record<string,string>={
 consent:"We couldn’t confirm that your consent was recorded. Check your connection and try again.",
 submit:"We couldn’t confirm your signature, but it may have been recorded. Check your connection, then choose “Finish” again. It can’t be recorded twice.",
 decline:"We couldn’t confirm this, but your decline may have been recorded. Check your connection, then choose “Decline” again.",
};
// A link that turns out closed after such an attempt may be closed because of it.
const closedAfter:Record<string,string>={
 submit:"This signing link is now closed. Your signature may have been recorded before it closed. Ask the sender to confirm.",
 decline:"This signing link is now closed. Your decline may have been recorded. Ask the sender to confirm.",
};
type Branding={name:string;color:string;logo:string|null};
type SigningView={branding:Branding;id:string;title:string;sender:string|null;note:string;state:string;now:string;expiresAt:string;recipient:{id:string;name:string;email:string;consented:boolean};fields:Field[];documents:DocumentView[]};
function SigningHeader({branding}:{branding?:Branding}){return <header className="signing-header" style={branding?{borderTop:`4px solid ${branding.color ?? "var(--brand-accent)"}`}:undefined}><div className="brand-link">{branding?.logo?<span className="brand"><img src={branding.logo} alt="" width="32" height="32"/><span>{branding.name}</span></span>:<AccordBrand name={branding?.name??"Neander E-Signatures"}/>}</div><span className="text-sm text-muted-foreground">Review and sign on any device</span></header>;}
const fieldNames:Record<Field["type"],string>={signature:"signature",initials:"initials",name:"name",date:"date",text:"text",checkbox:"checkbox"};
const signingSteps=["Agree","Fill in","Finish"];
/** Moves the page to an element and puts the focus there. */
function goTo(element:HTMLElement|null|undefined,block:ScrollLogicalPosition="center"){
 if(!element)return;
 element.scrollIntoView({block,behavior:matchMedia("(prefers-reduced-motion:reduce)").matches?"auto":"smooth"});
 element.focus({preventScroll:true});
}
function SigningPage({view,setView,base,code,post,busy,run,error,setError,unanswered,closed,onDone}:{view:SigningView;setView:(view:SigningView)=>void;base:string;code:string;post:(action:string,body:unknown)=>Promise<{state:string}>;busy:boolean;run:(fn:()=>Promise<void>)=>Promise<void>;error:Error|null;setError:(error:Error|null)=>void;unanswered:string;closed:boolean;onDone:(state:string)=>void}){
 // What the sender filled in is part of the document: every signer sees it and nobody can change it.
 const fields=inReadingOrder(view.fields.filter(field=>!bySender(field)),view.documents),texts=view.fields.filter(bySender),consented=view.recipient.consented;
 const [accepted,setAccepted]=useState(false),[nudge,setNudge]=useState("");
 const [marks,setMarks]=useState<Marks>({}),[making,setMaking]=useState<Field|null>(null),[touched,setTouched]=useState(false);
 const [values,setValues]=useState<Answers>(()=>Object.fromEntries(view.fields.filter(field=>field.type==="name"&&typable(view.recipient.name)).map(field=>[field.id,view.recipient.name])));
 // A document counts as shown once one of its pages was completely drawn and on this screen. It stays shown: a later failure never locks anybody out.
 const [shown,setShown]=useState<string[]>([]),[failed,setFailed]=useState<string[]>([]);
 const [declining,setDeclining]=useState(false),[reason,setReason]=useState("");
 // Dates are the day of signing by the server's clock, in the signer's time zone.
 const [ahead,setAhead]=useState(()=>Date.parse(view.now)-Date.now()),[today,setToday]=useState(()=>dayNow(ahead));
 const key=useRef<string|null>(null),consentBox=useRef<HTMLDivElement>(null),guide=useRef<HTMLElement>(null),finish=useRef<HTMLButtonElement>(null),[guideHeight,setGuideHeight]=useState(0);
 useEffect(()=>{const tick=()=>setToday(dayNow(ahead)),timer=setInterval(tick,30_000);tick();return()=>clearInterval(timer);},[ahead]);
 useEffect(()=>{const element=guide.current!,observer=new ResizeObserver(()=>setGuideHeight(element.offsetHeight));observer.observe(element);return()=>observer.disconnect();},[]);
 const pages=useRef<HTMLElement>(null),zoom=useZoom(pages);
 const page=(field:Field)=>view.documents.find(d=>d.id===field.documentId)!.geometry[field.page],rotation=(field:Field)=>page(field).rotation;
 // While an answer is missing, exactly what was sent is sent again: the server only recognises the same signature.
 const [sent,setSent]=useState<Answers|null>(null),settling=unanswered==="submit";
 const answers:Answers=settling&&sent?sent:{...values,...Object.fromEntries(fields.filter(field=>field.type==="date").map(field=>[field.id,today]))};
 const open=openFields(fields,answers,rotation),required=fields.filter(field=>field.required),done=required.filter(field=>!open.includes(field)).length;
 const unseen=view.documents.filter(d=>!shown.includes(d.id)),locked=(field:Field)=>unseen.some(d=>d.id===field.documentId);
 const next=open[0],step=!consented?0:next||unseen.length?1:2,frozen=busy||settling||closed||unanswered==="decline";
 const nameOf=(field:Field)=>view.documents.find(d=>d.id===field.documentId)!.name;
 // Answers live only on this page until they are submitted.
 useUnsentGuard(!closed&&(touched||declining&&!!reason.trim()),busy,"Leave without signing? What you filled in will be lost.");
 const state=(id:string,value:DocumentState)=>{
  if(value==="shown")setShown(old=>old.includes(id)?old:[...old,id]);
  setFailed(old=>value==="failed"?[...old.filter(other=>other!==id),id]:old.includes(id)?old.filter(other=>other!==id):old);
 };
 const element=(field:Field)=>document.getElementById(`field-${field.id}`);
 function ask(text:string){
  setNudge(text);
  if(!matchMedia("(prefers-reduced-motion:reduce)").matches)consentBox.current?.animate([{translate:"0"},{translate:"-7px"},{translate:"7px"},{translate:"0"}],{duration:400});
  document.getElementById("electronic-consent")?.focus();
 }
 function goNext(from:Answers=answers,skip?:string){
  const rest=openFields(fields,from,rotation),target=rest.find(field=>field.id!==skip)??rest[0];
  if(target){const place=element(target);if(place)goTo(place);else goTo(document.getElementById(`document-${target.documentId}`),"start");return;}
  if(unseen.length)return goTo(document.getElementById(`document-${unseen[0].id}`),"start");
  requestAnimationFrame(()=>finish.current?.focus());
 }
 function answer(field:Field,value:string|boolean){setTouched(true);setError(null);setValues(old=>({...old,[field.id]:value}));}
 function press(field:Field){
  if(!consented)return ask("Agree here first. Then you can fill in the fields.");
  if(frozen||locked(field))return;
  if(field.type==="checkbox")return answer(field,!values[field.id]);
  if(field.type!=="signature"&&field.type!=="initials")return;
  const mark=marks[field.type];if(!mark||values[field.id])return setMaking(field);
  const written=answerFrom(mark,field,rotation(field));answer(field,written);goNext({...answers,[field.id]:written});
 }
 function useMarks(made:Marks){
  // A corrected signature replaces the earlier one everywhere, so one person never signs in two ways by accident.
  const written=Object.fromEntries(fields.flatMap(field=>{const mark=field.type==="signature"?made.signature:field.type==="initials"?made.initials:undefined;return mark&&(field.id===making!.id||values[field.id])?[[field.id,answerFrom(mark,field,rotation(field))]]:[];}));
  setMarks(made);setTouched(true);setError(null);setValues(old=>({...old,...written}));setMaking(null);
  setTimeout(()=>goNext({...answers,...written}));
 }
 function closeDialog(){const field=making!;setMaking(null);setTimeout(()=>element(field)?.focus({preventScroll:true}));}
 const consent=()=>accepted?run(async()=>{await post("consent",{accepted:true,statement:CONSENT_STATEMENT});setView({...view,recipient:{...view.recipient,consented:true}});setTimeout(()=>guide.current?.querySelector<HTMLElement>("button")?.focus({preventScroll:true}));}):ask("Tick the box to agree.");
 const sign=()=>run(async()=>{
  try{validateValues(fields,answers,rotation);}catch(problem){if(problem instanceof SigningFieldError)goTo(element(view.fields.find(field=>field.id===problem.fieldId)!));throw problem;}
  key.current??=crypto.randomUUID();setSent(answers);
  try{onDone((await post("submit",{idempotencyKey:key.current,values:answers})).state);}
  catch(problem){
   if(!(problem instanceof ApiError&&problem.code==="DATE_CHANGED"))throw problem;
   const fresh=await api<SigningView>(base,{headers:code?{"x-access-code":code}:{}});setAhead(Date.parse(fresh.now)-Date.now());
   throw new Error("The day changed while this page was open. The date is now up to date. Check it, then choose Finish again.");
  }
 });
 const waiting=unseen[0],waitingText=waiting&&(failed.includes(waiting.id)?`“${waiting.name}” couldn’t be shown, so you can’t sign yet.${touched?" What you filled in is still here.":""}`:`“${waiting.name}” is loading.`);
 const nextProblem=next&&answerProblem(next,answers[next.id],rotation(next));
 const guidance=():{text:ReactNode;action?:ReactNode;line?:boolean}=>{
  if(!consented)return {text:"Read the documents, then agree at the bottom of the page."};
  if(settling&&!closed)return {text:"Your answers are locked until we know whether your signature was recorded. Choose “Finish” to check.",action:finishButton};
  if(closed)return {text:"This signing request is closed."};
  if(unanswered==="decline")return {text:"We don’t know yet whether your decline was recorded. Choose “Decline to sign” to check."};
  if(next){
   const where=`${next.label?`“${next.label}”`:fieldNames[next.type]} on page ${next.page+1}${view.documents.length>1?` of ${nameOf(next)}`:""}`,stuck=locked(next)&&failed.includes(next.documentId);
   return {line:!nextProblem&&!stuck,text:<><b>{done} of {required.length} done.</b> {nextProblem?`Check ${next.label?"":"the "}${where}. ${nextProblem}`:stuck?waitingText:`Next: ${where}`}</>,action:<Button size="lg" disabled={frozen} onClick={()=>goNext()}>Next field<ArrowRight/></Button>};
  }
  if(waiting)return {text:failed.includes(waiting.id)?waitingText:`Look at “${waiting.name}” before you finish.`,action:<Button size="lg" disabled={frozen} onClick={()=>goNext()}>Show document<ArrowRight/></Button>};
  const left=fields.filter(field=>!answers[field.id]).length;
  return {text:<><b>{left?"Everything required is filled in.":"Everything is filled in."}</b> By choosing Finish you sign {view.documents.length===1?"this document":"these documents"}.</>,action:finishButton};
 };
 const finishButton=<Button ref={finish} size="lg" disabled={busy||unanswered==="decline"} onClick={sign}>{busy?"Signing…":<><Check/>Finish</>}</Button>;
 const {text,action,line}=guidance();
 const drawField=(field:Field)=>{
  const {left,top,width,height}=placeOnPage(field,page(field)),box=displayedBox(field,rotation(field)),value=answers[field.id],filled=typeof value==="string"?!!value.trim():!!value,problem=answerProblem(field,value,rotation(field));
  const typing=field.type==="text"||field.type==="name",shut=consented&&(frozen||locked(field)),marked=consented&&!shut&&next?.id===field.id;
  const common={className:"sign-box",title:field.label,"data-type":field.type,"data-filled":filled||undefined,"data-next":marked||undefined,"data-locked":!consented||shut||undefined,"data-problem":problem?"":undefined,"data-side":left>.5?"right":undefined,style:{left:`${left*100}%`,top:`${top*100}%`,width:`${width*100}%`,height:`${height*100}%`} as CSSProperties};
  const label=`${field.label??fieldNames[field.type][0].toUpperCase()+fieldNames[field.type].slice(1)}, page ${field.page+1} of ${nameOf(field)}, ${field.required?"required":"optional"}`,flag=marked&&<span className="sign-flag" aria-hidden="true">Next</span>;
  const ink=<AnswerInk type={field.type} value={problem&&!typable(String(value))?undefined:value} box={box}/>;
  if(typing)return <div key={field.id} {...common}>{flag}{ink}<input id={`field-${field.id}`} type="text" autoComplete="off" maxLength={500} aria-label={label} aria-invalid={problem?true:undefined} aria-describedby={problem?`problem-${field.id}`:undefined} aria-disabled={shut||undefined} readOnly={!consented||shut} placeholder={field.label??(field.type==="text"?"Type here":"Name")} value={typeof value==="string"?value:""} onClick={()=>{if(!consented)press(field);}} onKeyDown={event=>{if(event.key!=="Enter")return;event.preventDefault();if(consented&&!shut)goNext(answers,field.id);else press(field);}} onChange={event=>answer(field,event.target.value)}/>{problem&&<p id={`problem-${field.id}`} role="alert" className="sign-problem">{problem}</p>}</div>;
  if(field.type==="date")return <div key={field.id} {...common} role="img" aria-label={`${label}. Filled in with today’s date: ${value}`}>{ink}</div>;
  return <button key={field.id} {...common} id={`field-${field.id}`} type="button" role={field.type==="checkbox"?"checkbox":undefined} aria-checked={field.type==="checkbox"?!!value:undefined} aria-disabled={shut||undefined} aria-label={field.type==="checkbox"?label:`${label}. ${filled?"Filled in. Press to change.":"Press to fill in."}`} onClick={()=>press(field)}>{flag}{filled?ink:field.type==="signature"?<span className="sign-hint"><Signature aria-hidden="true"/>Sign here</span>:field.type==="initials"?<span className="sign-hint"><PenLine aria-hidden="true"/>Initial</span>:null}</button>;
 };
 return <div className="signing-page" data-agreed={consented||undefined} style={{"--guide":`${guideHeight}px`} as CSSProperties}>
  <div className="signing-top">
   <header className="signing-bar" style={{borderTopColor:view.branding.color}}><div className="signing-brand">{view.branding.logo?<img src={view.branding.logo} alt="" width="32" height="32"/>:<AccordBrand markOnly/>}</div>
    <div className="signing-title"><h1>{view.title}</h1><p><span>{view.branding.name} · </span>For {view.recipient.name}<span> · Expires {formatMinute(view.expiresAt)}</span></p></div>
    <Button variant="ghost" className="min-h-11" disabled={busy||settling} onClick={()=>{setError(null);setDeclining(true);}}>Decline to sign</Button>
    {consented&&<div className="signing-progress" aria-hidden="true" style={{width:`${required.length?done/required.length*100:100}%`}}/>}</header>
   <section ref={guide} className="signing-guide" aria-label="What to do next"><div>
    <ol className="envelope-steps signing-steps">{signingSteps.map((name,index)=><li key={name} aria-current={index===step?"step":undefined} data-done={index<step||undefined}><span>{index<step?<Check aria-hidden="true"/>:index+1}</span><b>{name}</b></li>)}</ol>
    <p className="signing-say" data-line={line||undefined} aria-live="polite">{text}</p>{consented&&action}
    {consented&&!declining&&<ErrorNotice error={error}/>}
   </div></section>
   <ZoomControl {...zoom}/>
  </div>
  <main ref={pages} className="signing-documents" data-zoomed={zoom.zoom!==100||undefined} style={{"--zoom":zoom.zoom/100} as CSSProperties}>{view.note&&<section className="signing-note" aria-label="Note"><b>{view.sender?`Note from ${view.sender}`:"Note"}</b><p>{view.note}</p></section>}{view.documents.map(d=><DocumentPages key={d.id} id={`document-${d.id}`} name={d.name} url={`${base}/document?file=${d.id}`} code={code} geometry={d.geometry} onState={value=>state(d.id,value)}>{index=><>{texts.filter(field=>field.documentId===d.id&&field.page===index).map(field=><SenderText key={field.id} field={field} page={page(field)}/>)}{fields.filter(field=>field.documentId===d.id&&field.page===index).map(drawField)}</>}</DocumentPages>)}</main>
  {!consented&&<footer className="signing-consent" aria-label="Your consent"><div ref={consentBox}>
   <div className="signing-agree"><div className="flex items-start gap-3"><Checkbox id="electronic-consent" className="mt-0.5 size-5" checked={accepted} disabled={!shown.length||busy||unanswered==="decline"} aria-describedby={nudge?"consent-nudge":undefined} onCheckedChange={value=>{setAccepted(value===true);setNudge("");}}/><Label htmlFor="electronic-consent" className="leading-5">{CONSENT_STATEMENT}</Label></div>
    <details><summary>What this means</summary><p>{CONSENT_TEXT}</p></details>
    <div role="status">{!shown.length&&<p className="text-sm text-muted-foreground">{waitingText}{!failed.includes(waiting?.id??"")&&" You can agree once it is on screen."}</p>}</div>
    {nudge&&<p id="consent-nudge" role="alert" className="text-sm text-destructive">{nudge}</p>}{!declining&&<ErrorNotice error={error}/>}</div>
   <Button size="lg" className="min-h-11" disabled={!shown.length||busy||unanswered==="decline"} onClick={consent}>{busy?"Saving…":"Continue"}</Button>
  </div></footer>}
  {making&&<SignatureDialog kind={making.type==="initials"?"initials":"signature"} name={view.recipient.name} marks={marks} filled={!!values[making.id]} onUse={useMarks} onEmpty={()=>{answer(making,"");closeDialog();}} onClose={closeDialog}/>}
  <Dialog open={declining} onOpenChange={value=>{if(!busy)setDeclining(value);}}><DialogContent closeDisabled={busy}><DialogHeader><DialogTitle>Decline to sign?</DialogTitle><DialogDescription>This closes signing for everyone. The sender sees your reason, and it is kept in the activity record.</DialogDescription></DialogHeader><Label htmlFor="decline-reason">Reason</Label><Textarea id="decline-reason" disabled={busy} maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/><ErrorNotice error={error}/><DialogFooter><Button variant="outline" className="min-h-11" disabled={busy} onClick={()=>setDeclining(false)}>Keep reading</Button><Button variant="destructive" className="min-h-11" disabled={busy||reason.trim().length<3} onClick={()=>run(async()=>{await post("decline",{reason});onDone("declined");})}>Decline</Button></DialogFooter></DialogContent></Dialog>
 </div>;
}
const outcomes:Record<string,[string,string]>={
 completed:["You’re done","Your signature is recorded. Everyone has signed, so the signed copies are ready. The sender can give you a link to download yours."],
 declined:["You declined to sign","Signing is closed and your reason has been recorded for the sender."],
 signed:["You’re done","Your signature is recorded. When everyone has signed, you can get your copy from the sender."],
};
// Nothing to fill in here: the person can only wait or ask the sender.
const closedTitles:Record<string,string>={WAITING_FOR_RECIPIENT:"It is not your turn yet",CODE_LOCKED:"Signing is locked"};
export function Signing({token}:{token:string}) {
 const [view,setView]=useState<SigningView|null>(null),[error,setError]=useState<Error|null>(null),[code,setCode]=useState(""),[activeCode,setActiveCode]=useState(""),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[done,setDone]=useState("");
 const base=`/api/sign/${token}`;
 preload(`/${SCRIPT_FONT}`,{as:"font",type:"font/ttf",crossOrigin:"anonymous"});
 async function load(value: string, signal?: AbortSignal) {
   setBusy(true);
   setError(null);
   try {
     const next = await api<SigningView>(base, { signal, headers: value ? { "x-access-code": value } : {} });
     if (signal?.aborted) return;
     setView(next);
     setActiveCode(value);
   } catch (error) {
     if (!signal?.aborted) setError(error as Error);
   } finally {
     if (!signal?.aborted) {
       setBusy(false);
       setLoading(false);
     }
   }
 }
 const open=useEffectEvent((signal:AbortSignal)=>load("",signal));
 useEffect(() => {
   const controller = new AbortController();
   void open(controller.signal);
   return () => controller.abort();
 }, [token]); // Tokens are route-local, never stored in localStorage.
 // The attempt whose answer is still missing. Until the server settles it, nothing it sent may change.
 const [unanswered,setUnanswered]=useState(""),[closed,setClosed]=useState(false);
 async function post(action:string,body:unknown){
   const again=unanswered===action;
   try{const answer=await api<{state:string;consented?:boolean}>(`${base}/${action}`,{method:"POST",headers:activeCode?{"x-access-code":activeCode}:{},body:JSON.stringify(body)});setUnanswered("");return answer;}
   catch(error){
     if(!(error instanceof ApiError))throw error;
     const {status,code}=error,lost=["NO_ANSWER","BAD_RESPONSE"].includes(code);
     // The server looks for an earlier signature or decline before it gives these, so there was none.
     const refused=["CODE_LOCKED","INTEGRITY_FAILED"].includes(code);
     setClosed([404,410].includes(status));
     if(again&&[404,410].includes(status))throw new ApiError(closedAfter[action]??error.message,code,status);
     // Offline, busy or failing: this try says nothing about the one before it.
     if(lost||again&&!refused&&(status===0||status===408||status===429||status>=500)){setUnanswered(action);throw new ApiError(unconfirmed[action]??error.message,code,status);}
     if(again)setUnanswered("");
     throw error;
   }
 }
 async function run(fn:()=>Promise<void>){setBusy(true);setError(null);try{await fn();}catch(e){setError(e as Error);}finally{setBusy(false);}}
 if(view&&!done)return <SigningPage view={view} setView={setView} base={base} code={activeCode} post={post} busy={busy} run={run} error={error} setError={setError} unanswered={unanswered} closed={closed} onDone={setDone}/>;
 const problem=error instanceof ApiError?error.code:"",[title,text]=outcomes[done]??outcomes.signed,gone=error instanceof ApiError&&(error.code==="SIGNING_CLOSED"||error.status===404||error.status===410);
 return <div className="signing-layout"><SigningHeader branding={view?.branding}/><main className="signing-content">{loading?<p role="status">Checking your private signing link…</p>:done?<Card className="max-w-xl mx-auto"><CardHeader><ShieldCheck className="text-primary" size={32} aria-hidden="true"/><CardTitle><h1 ref={heading=>heading?.focus()} tabIndex={-1} className="outline-none">{title}</h1></CardTitle></CardHeader><CardContent><p>{text}</p><p className="mt-4 text-muted-foreground">You may close this page.</p></CardContent></Card>:gone?<><ErrorNotice error={error}/><Card className="max-w-lg mx-auto mt-6"><CardHeader><CardTitle>This signing link is no longer active</CardTitle></CardHeader><CardContent><p>You may already have signed it. Otherwise the envelope was completed, declined, voided or has expired, or a newer link replaced this one. Contact the sender if you still need to sign.</p></CardContent></Card></>
  :["CODE_REQUIRED","CODE_INVALID"].includes(problem)?<Card className="max-w-lg mx-auto mt-6"><CardHeader><CardTitle><h1>Enter your access code</h1></CardTitle></CardHeader><CardContent><form className="form-stack" onSubmit={v=>{v.preventDefault();void load(code);}}><p>The sender protected this request with a code and told you what it is, separately from the link.</p><Label htmlFor="access-code">Access code</Label><Input id="access-code" type="password" maxLength={64} autoComplete="off" value={code} onChange={v=>setCode(v.target.value)}/>{problem==="CODE_INVALID"&&<ErrorNotice error={error}/>}<Button disabled={busy||!code}>{busy?"Checking…":"Continue"}</Button></form></CardContent></Card>
  :<Card className="max-w-lg mx-auto mt-6"><CardHeader><CardTitle><h1>{closedTitles[problem]??"Your signing request couldn’t be opened"}</h1></CardTitle></CardHeader><CardContent className="form-stack">{closedTitles[problem]?<p role="status">{error?.message}</p>:<ErrorNotice error={error}/>}<Button variant="outline" className="min-h-11 justify-self-start" disabled={busy} onClick={()=>void load(problem==="CODE_LOCKED"?"":code)}>{busy?"Checking…":closedTitles[problem]?"Check again":"Try again"}</Button></CardContent></Card>}</main></div>;
}
export function Completion({token}:{token:string}) {
 return <CompletionAccess key={token} token={token}/>;
}

type CompletionView={title:string;outputs:OutputView[];pdfsOnly?:boolean;asSent?:boolean;sender?:string|null};
function CompletionAccess({token}:{token:string}) {
 const [value,setValue]=useState<(CompletionView&{code:string})|null>(null);
 const [error,setError]=useState<Error|null>(null),[busy,setBusy]=useState(true);
 const base=`/api/complete/${token}`;
 async function load(code:string,signal?:AbortSignal) {
   setBusy(true);
   try {
     const next=await api<CompletionView>(base,{signal,headers:code?{"x-access-code":code}:{}});
     if(!signal?.aborted){setValue({...next,code});setError(null);}
   } catch(error) {
     if(!signal?.aborted)setError(error as Error);
   } finally {
     if(!signal?.aborted)setBusy(false);
   }
 }
 useEffect(()=>{
   const controller=new AbortController();
   void load("",controller.signal);
   return ()=>controller.abort();
 },[token]);
 const needsCode=error instanceof ApiError&&(error.code==="CODE_REQUIRED"||error.code==="CODE_INVALID");
 return <div className="signing-layout"><SigningHeader/><main className="signing-content max-w-3xl">
   <p className="eyebrow">{value?.asSent?"Your copy":"Completion record"}</p><h1>{value?.title??"Completed documents"}</h1>
   <p className="my-4">{value?.asSent?`${value.sender??"The sender"} sent these documents to be signed. This is your copy, before anyone’s signature. You don’t have to do anything.`:value?.pdfsOnly?"Read-only access to the signed PDFs.":"Read-only access to the flattened PDFs and evidence receipt."} Every download is checked against its SHA-256 digest.</p>
   <ErrorNotice error={error}/>
   {value?<Downloads outputs={value.outputs} url={o=>`${base}?file=${o.id}`} code={value.code}/>:needsCode?
     <form method="post" className="form-stack" onSubmit={event=>{event.preventDefault();if(!busy)void load(String(new FormData(event.currentTarget).get("code")??""));}}>
       <Label htmlFor="completion-code">Recipient access code</Label>
       <Input id="completion-code" name="code" type="password" maxLength={64} autoComplete="off" required/>
       <Button disabled={busy}>{busy?"Checking…":"Open completed documents"}</Button>
     </form>:busy&&<p role="status">Checking your download link…</p>}
 </main></div>;
}
