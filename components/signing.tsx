"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { AccordBrand } from "./accord-brand";
import { api, ApiError, Choice, ErrorNotice } from "./app-kit";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";
import { Checkbox } from "./ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./ui/dialog";
import { useUnsentGuard } from "./navigation-guard";
import { PdfPage } from "./pdf-page";
import { Downloads } from "./downloads";
import { formatMinute } from "@/lib/dates";
import { CONSENT_TEXT, SigningFieldError, validateValues, type Field } from "@/lib/model";
import { displayedBox, tooLong } from "@/lib/field-text";
import { DRAW_PREFIX } from "@/lib/drawing";
import { parseDrawing } from "@/lib/drawing";
import type { DocumentView, OutputView } from "@/lib/ui-types";
// When the answer never arrives, tell signers how to find out. Sending the same signature again only reads back its result.
const unconfirmed:Record<string,string>={
 consent:"We couldn’t confirm that your consent was recorded. Check your connection and try again.",
 submit:"We couldn’t confirm your signature, but it may have been recorded. Check your connection, then choose “Confirm & sign” again. It can’t be recorded twice.",
 decline:"We couldn’t confirm this, but your decline may have been recorded. Check your connection, then choose “Confirm decline” again.",
};
// A link that turns out closed after such an attempt may be closed because of it.
const closedAfter:Record<string,string>={
 submit:"This signing link is now closed. Your signature may have been recorded before it closed. Ask the sender to confirm.",
 decline:"This signing link is now closed. Your decline may have been recorded. Ask the sender to confirm.",
};
type Branding={name:string;color:string;logo:string|null};
type SigningView={branding:Branding;id:string;title:string;state:string;expiresAt:string;recipient:{id:string;name:string;email:string;consented:boolean};fields:Field[];documents:DocumentView[]};
function SigningHeader({branding}:{branding?:Branding}){return <header className="signing-header" style={branding?{borderTop:`4px solid ${branding.color ?? "var(--brand-accent)"}`}:undefined}><Link href="/" className="brand-link">{branding?.logo?<span className="brand"><img src={branding.logo} alt="" width="32" height="32"/><span>{branding.name}</span></span>:<AccordBrand name={branding?.name??"Neander E-Signatures"}/>}</Link><span className="text-sm text-muted-foreground">Review and sign on any device</span></header>;}
function DrawingPad({fieldId,disabled,value,onChange}:{fieldId:string;disabled:boolean;value:string|undefined;onChange:(value:string)=>void}) {
 const canvasRef=useRef<HTMLCanvasElement|null>(null),drawing=useRef(false),points=useRef<[number,number][][]>([]);
 function render(){const canvas=canvasRef.current;if(!canvas)return;const context=canvas.getContext("2d");if(!context)return;context.clearRect(0,0,canvas.width,canvas.height);context.strokeStyle=getComputedStyle(canvas).color||"#0f172a";context.lineWidth=3;context.lineCap="round";context.lineJoin="round";for(const stroke of points.current){if(stroke.length<2)continue;context.beginPath();stroke.forEach(([x,y],index)=>{const px=x*canvas.width,py=(1-y)*canvas.height;if(index)context.lineTo(px,py);else context.moveTo(px,py);});context.stroke();}}
 function position(event:PointerEvent){const canvas=canvasRef.current!;const rect=canvas.getBoundingClientRect();return [Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width)),Math.max(0,Math.min(1,(1-(event.clientY-rect.top)/rect.height)))] as [number,number];}
 function start(event:React.PointerEvent<HTMLCanvasElement>) {if(disabled)return;drawing.current=true;points.current=[...points.current,[position(event.nativeEvent)]];render();}
 function move(event:React.PointerEvent<HTMLCanvasElement>) {if(!drawing.current)return;const last=points.current.at(-1)!;const next=position(event.nativeEvent);if(Math.hypot(next[0]-last.at(-1)![0],next[1]-last.at(-1)![1])<.005)return;points.current=[...points.current.slice(0,-1),[...last,next]];render();if(points.current.at(-1)!.length>=2)onChange(DRAW_PREFIX+JSON.stringify(points.current));}
 function end(){drawing.current=false;if(points.current.at(-1)?.length===1){points.current=points.current.slice(0,-1);render();}}
 return <div className="drawing-pad"><canvas data-paper="" ref={canvasRef} width={640} height={180} aria-label="Draw your signature with touch, pen or mouse" onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerLeave={end} onPointerCancel={end}/><div className="drawing-actions"><span>Draw with your finger, stylus or mouse. Lift between strokes.</span><Button type="button" variant="ghost" size="sm" disabled={disabled||!value} onClick={()=>{points.current=[];render();onChange("");}}>Clear drawing</Button></div></div>;}
export function Signing({token}:{token:string}) {
 const [view,setView]=useState<SigningView|null>(null),[error,setError]=useState<Error|null>(null),[code,setCode]=useState(""),[activeCode,setActiveCode]=useState(""),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[accepted,setAccepted]=useState(false),[values,setValues]=useState<Record<string,string|boolean>>({}),[docId,setDocId]=useState(""),[page,setPage]=useState(0),[selected,setSelected]=useState(""),[done,setDone]=useState(""),[confirm,setConfirm]=useState(false),[declining,setDeclining]=useState(false),[reason,setReason]=useState("");
 // A document counts as shown once one of its pages was completely drawn here. It stays shown: turning a page or a later failure never locks anybody out.
 const [shown,setShown]=useState<string[]>([]),[failed,setFailed]=useState(false),viewer=useRef<HTMLElement>(null);
 const [fieldError, setFieldError] = useState<SigningFieldError | null>(null);
 const key=useRef<string|null>(null),base=`/api/sign/${token}`;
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
 useEffect(() => {
   const controller = new AbortController();
   setAccepted(false);
   void load("", controller.signal);
   return () => controller.abort();
 }, [token]); // Tokens are route-local, never stored in localStorage.
 // The attempt whose answer is still missing. Until the server settles it, nothing it sent may change.
 const [unanswered,setUnanswered]=useState(""),[closed,setClosed]=useState(false);
 // Answers live only on this page until they are submitted. The access check also sets busy, but before there is a document.
 const typed=!done&&!closed&&(Object.values(values).some(Boolean)||declining&&!!reason.trim());
 useUnsentGuard(!!view&&typed,busy&&!!view,"Leave without signing? What you filled in will be lost.");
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
 const doc=view?.documents.find(d=>d.id===docId)??view?.documents[0],consented=!!view?.recipient.consented;
 const address=(id:string)=>`${base}/document?file=${id}`,unseen=view?.documents.filter(d=>!shown.includes(address(d.id)))??[],hidden=(field:Field)=>unseen.find(d=>d.id===field.documentId);
 function openDocument(id:string,at=0){setDocId(id);setPage(at);viewer.current?.focus();}
 function selectField(field: Field) {
   setSelected(field.id);
   setDocId(field.documentId);
   setPage(field.page);
 }
 function updateValue(fieldId: string, value: string | boolean) {
   setValues(previous => ({ ...previous, [fieldId]: value }));
   setFieldError(previous => previous?.fieldId === fieldId ? null : previous);
 }
 const rotation=(field:Field)=>view?.documents.find(d=>d.id===field.documentId)?.geometry[field.page]?.rotation??0;
 function review() {
   if (!view) return;
   try {
     validateValues(view.fields, values, rotation);
     setFieldError(null);
     setError(null);
     setConfirm(true);
   } catch (error) {
     if (error instanceof SigningFieldError) {
       setFieldError(error);
       setError(null);
       document.getElementById(`value-${error.fieldId}`)?.focus();
     } else {
       setError(error as Error);
     }
   }
 }
 return <div className="signing-layout"><SigningHeader branding={view?.branding}/><main className="signing-content">{loading?<p role="status">Checking your private signing link…</p>:done?<Card className="max-w-xl mx-auto"><CardHeader><ShieldCheck className="text-primary" size={32}/><CardTitle>{done==="declined"?"Envelope declined":"Your signature is recorded"}</CardTitle></CardHeader><CardContent><p>{done==="completed"?"All recipients have signed. The signed PDFs and completion receipt have been saved. Ask your sender for the separate read-only download link.":done==="declined"?"Signing is closed for this envelope. Your reason has been recorded.":"Your assigned fields have been saved. The remaining recipient can now continue. Completed files become available after everyone has signed."}</p><p className="mt-4 text-muted-foreground">You may close this page.</p></CardContent></Card>:<><ErrorNotice error={error}/>{!view&&error instanceof ApiError&&(error.code==="SIGNING_CLOSED"||error.status===404||error.status===410)?<Card className="max-w-lg mx-auto mt-6"><CardHeader><CardTitle>This signing link is no longer active</CardTitle></CardHeader><CardContent><p>You may already have signed it. Otherwise the envelope was completed, declined, voided or has expired, or a newer link replaced this one. Contact the sender if you still need to sign.</p></CardContent></Card>:!view?<Card className="max-w-lg mx-auto mt-6"><CardHeader><CardTitle>{error instanceof ApiError&&error.code.startsWith("CODE_")?"Recipient access code":"Open your signing request"}</CardTitle></CardHeader><CardContent><form className="form-stack" onSubmit={v=>{v.preventDefault();void load(code);}}><p>Use the code provided separately by your sender, if required. Signing is available only while your link is active and your turn has arrived.</p><Label htmlFor="access-code">Access code</Label><Input id="access-code" type="password" maxLength={64} autoComplete="off" value={code} onChange={v=>setCode(v.target.value)}/><Button disabled={busy}>{busy?"Checking…":"Check access / retry"}</Button></form></CardContent></Card>:<>
 <div className="page-heading"><div><p className="eyebrow">Review and sign</p><h1>{view.title}</h1><p>For {view.recipient.name} · {view.recipient.email}</p><p className="text-sm">{view.documents.length} {view.documents.length===1?"document":"documents"} · Expires {formatMinute(view.expiresAt)}</p></div></div>
 <div className="signing-grid"><section ref={viewer} tabIndex={-1} aria-label="Documents"><div className="preview-toolbar"><Choice label="Review document" value={doc?.id??""} onChange={v=>{setDocId(v);setPage(0);}} options={view.documents.map(d=>({value:d.id,label:d.name}))}/>{doc&&<Choice label="Review page" value={String(page)} onChange={v=>setPage(Number(v))} options={doc.geometry.map((_,i)=>({value:String(i),label:`Page ${i+1}`}))}/>}</div>{doc&&<PdfPage url={address(doc.id)} code={activeCode} page={page} onState={(file,state)=>{setFailed(state==="failed");if(state==="shown")setShown(old=>old.includes(file)?old:[...old,file]);}} fields={view.fields.filter(f=>f.documentId===doc.id)} selected={selected} onSelect={id=>{setSelected(id);document.getElementById(`value-${id}`)?.focus();}}/>}</section>
 <aside className="form-stack"><div role="status" className={doc&&unseen.includes(doc)?undefined:"sr-only"}>{doc&&unseen.includes(doc)&&<p className="notice" style={{margin:0}}>{failed?`“${doc.name}” couldn’t be shown, so you can’t sign yet.${typed?" What you filled in is still here.":""}`:`“${doc.name}” is loading. You can continue once it is on screen.`}</p>}</div><Card><CardHeader><CardTitle>Electronic consent</CardTitle></CardHeader><CardContent className="form-stack"><p>{CONSENT_TEXT}</p>{consented?<p>Consent recorded. You can complete your fields.</p>:<><div className="flex items-start gap-3"><Checkbox id="electronic-consent" checked={accepted} disabled={!shown.length||busy||unanswered==="decline"} onCheckedChange={v=>setAccepted(v===true)}/><Label htmlFor="electronic-consent">I agree to the electronic consent above.</Label></div><Button disabled={!accepted||!shown.length||busy||unanswered==="decline"} onClick={()=>run(async()=>{await post("consent",{accepted:true});setView({...view,recipient:{...view.recipient,consented:true}});})}>Confirm consent</Button></>}</CardContent></Card>
 <Card>
   <CardHeader><CardTitle>Your assigned fields</CardTitle></CardHeader>
   <CardContent className="form-stack">
     <p className="text-sm text-muted-foreground">Type or draw signatures and initials · Western European characters in typed values · * required. Only your assigned fields are editable.</p>
     <fieldset disabled={!consented||busy||unanswered==="submit"} className="form-stack">
       {view.fields.map(field => {
         const id = `value-${field.id}`;
         const value = values[field.id];
         const error = fieldError?.fieldId === field.id ? fieldError.message : field.type === "text" && typeof value === "string" ? tooLong(value, displayedBox(field, rotation(field))) : null;
         const waiting = hidden(field);
         const drawing = typeof value === "string" && value.startsWith(DRAW_PREFIX) ? value : undefined;
         const attributes = { id, disabled: !!waiting, "aria-invalid": error ? true : undefined, "aria-describedby": error ? `${id}-error` : undefined, onFocus: () => selectField(field) };
         return <div key={field.id} className={selected === field.id ? "sign-field active" : "sign-field"}>
           <Label htmlFor={id}>{field.type}{field.required ? " *" : ""} · {view.documents.find(document => document.id === field.documentId)?.name} · page {field.page + 1}</Label>
           {waiting && (waiting === doc ? <p className="text-sm text-muted-foreground">Opens when this document is on screen.</p> :
             <Button type="button" variant="outline" className="justify-self-start min-h-11" onClick={() => openDocument(field.documentId, field.page)}>Open the document to fill this in</Button>)}
           {field.type === "checkbox" ?
             <Label className="flex items-center gap-2"><Checkbox {...attributes} checked={value === true} onCheckedChange={checked => updateValue(field.id, checked === true)}/>Check to confirm</Label> :
             <Input {...attributes} type={field.type === "date" ? "date" : "text"} data-paper={field.type === "signature" || field.type === "initials" ? "" : undefined} className={field.type === "signature" ? "typed-signature" : ""} maxLength={500} value={typeof value === "string" && !drawing ? value : ""} placeholder={field.type === "signature" ? "Type your full name, or draw below" : field.type === "initials" ? "Type your initials, or draw below" : ""} onChange={event => updateValue(field.id, event.target.value)}/>}
           {error && <p id={`${id}-error`} className="text-sm text-destructive" role="alert">{error}</p>}
           {(field.type === "signature" || field.type === "initials") &&
             <DrawingPad fieldId={field.id} disabled={!consented || !!waiting || busy || unanswered==="submit"} value={drawing} onChange={value => updateValue(field.id, value)}/>}
         </div>;
       })}
     </fieldset>
     {unanswered==="submit"&&!closed&&<p className="text-sm" role="status">Your fields are locked until we know whether your signature was recorded. Choose “Review & submit signature” to check.</p>}
     <div role="status" className={consented&&unseen.length?undefined:"sr-only"}>{consented&&unseen.length>0&&<div className="form-stack text-sm"><p>{unseen.length===1&&unseen[0]===doc?"You can sign once the document is on screen.":"Open every document before you sign. Still to open:"}</p>{unseen.filter(d=>d!==doc).map(d=><Button key={d.id} type="button" variant="outline" className="justify-self-start whitespace-normal h-auto min-h-11 text-left" disabled={busy} onClick={()=>openDocument(d.id)}>{d.name}</Button>)}</div>}</div>
     <Button size="lg" disabled={!consented || unseen.length>0 || busy || unanswered==="decline"} onClick={review}>Review & submit signature</Button>
     <Button variant="ghost" disabled={busy||unanswered==="submit"} onClick={()=>setDeclining(true)}>Decline to sign</Button>
   </CardContent>
 </Card></aside></div>
 <Dialog open={confirm} onOpenChange={open=>{if(!busy)setConfirm(open);}}><DialogContent closeDisabled={busy}><DialogHeader><DialogTitle>Submit your signature?</DialogTitle><DialogDescription>Your {view.fields.length} assigned fields will be saved together. You cannot edit your signature after submission.</DialogDescription></DialogHeader><ErrorNotice error={error}/><DialogFooter><Button variant="outline" disabled={busy} onClick={()=>setConfirm(false)}>Review again</Button><Button disabled={busy} onClick={()=>run(async()=>{key.current??=crypto.randomUUID();const r=await post("submit",{idempotencyKey:key.current,values});setDone(r.state);setConfirm(false);})}>{busy?"Recording signature…":"Confirm & sign"}</Button></DialogFooter></DialogContent></Dialog>
 <Dialog open={declining} onOpenChange={open=>{if(!busy)setDeclining(open);}}><DialogContent closeDisabled={busy}><DialogHeader><DialogTitle>Decline this envelope?</DialogTitle><DialogDescription>This closes signing for everyone in the envelope. Your reason is retained in the activity record.</DialogDescription></DialogHeader><Label htmlFor="decline-reason">Reason</Label><Textarea id="decline-reason" disabled={busy} maxLength={500} value={reason} onChange={v=>setReason(v.target.value)}/><ErrorNotice error={error}/><DialogFooter><Button variant="outline" disabled={busy} onClick={()=>setDeclining(false)}>Keep reviewing</Button><Button variant="destructive" disabled={busy||reason.trim().length<3} onClick={()=>run(async()=>{await post("decline",{reason});setDone("declined");setDeclining(false);})}>Confirm decline</Button></DialogFooter></DialogContent></Dialog>
 </>}</>}</main></div>;
}
export function Completion({token}:{token:string}) {
 return <CompletionAccess key={token} token={token}/>;
}

type CompletionView={title:string;outputs:OutputView[];pdfsOnly?:boolean};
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
   <p className="eyebrow">Completion record</p><h1>{value?.title??"Completed documents"}</h1>
   <p className="my-4">{value?.pdfsOnly?"Read-only access to the signed PDFs.":"Read-only access to the flattened PDFs and evidence receipt."} Every download is checked against its SHA-256 digest.</p>
   <ErrorNotice error={error}/>
   {value?<Downloads outputs={value.outputs} url={o=>`${base}?file=${o.id}`} code={value.code}/>:needsCode?
     <form method="post" className="form-stack" onSubmit={event=>{event.preventDefault();if(!busy)void load(String(new FormData(event.currentTarget).get("code")??""));}}>
       <Label htmlFor="completion-code">Recipient access code</Label>
       <Input id="completion-code" name="code" type="password" maxLength={64} autoComplete="off" required/>
       <Button disabled={busy}>{busy?"Checking…":"Open completed documents"}</Button>
     </form>:busy&&<p role="status">Checking your download link…</p>}
 </main></div>;
}
