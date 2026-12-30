"use client";
import { useCallback,useEffect,useRef,useState } from "react";
import { useRouter,useSearchParams } from "next/navigation";
import { openEnvelope,replaceAddress,withEnvelope,withEnvelopeStep } from "@/lib/envelope-address";
import { underWay } from "@/lib/envelope-story";
import { envelopePermissions,type EnvelopeGuard } from "@/lib/envelope-wizard";
import type { EnvelopeView as Envelope,WorkspaceView } from "@/lib/ui-types";
import { api,ErrorNotice,useWorkspace } from "./app-kit";
import { ContentLoader } from "./content-loader";
import { useKnown } from "./workspace-context";
import { DraftEditor } from "./draft-editor";
import { EnvelopeTopBar,useConfirmationPresence,useWhileVisible,type Confirmation,type ConfirmationPresence,type EditorSession } from "./envelope-frame";
import { EnvelopeView } from "./envelope-view";
import { useDrawerNavigationGuard } from "./navigation-guard";
import { EnvelopeSent } from "./signing-progress";
import { TabTitle } from "./tab-title";
import { AlertDialog,AlertDialogAction,AlertDialogCancel,AlertDialogContent,AlertDialogDescription,AlertDialogFooter,AlertDialogHeader,AlertDialogTitle } from "./ui/alert-dialog";
import { Dialog,DialogContent } from "./ui/dialog";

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

export function CreateEnvelope() {
  // Once there is a draft, the address names it, so a reload or Back opens it again.
  const w=useWorkspace(),query=useSearchParams(),[id]=useState(()=>openEnvelope(query));
  return <EnvelopeEditor id={id??undefined} workspace={w.workspace} onSaved={w.refresh} onCreated={made=>replaceAddress(withEnvelope(location.href,made))}/>;
}
export function Composer({id}:{id:string}) {
  const w=useWorkspace();
  return <EnvelopeEditor key={id} id={id} workspace={w.workspace} onSaved={w.refresh}/>;
}

/** An envelope at any stage: a new one or a draft in three steps, and everything else as it was sent. */
export function EnvelopeEditor({id,initialEnvelope,...props}:{id?:string;workspace:WorkspaceView;initialEnvelope?:Envelope;embedded?:boolean}&EditorSession) {
  const {workspace,onDismiss,onSaved}=props,router=useRouter();
  const {known,remember}=useKnown<Envelope>(`envelope:${id}`);
  // Opened before and not changed since, it shows at once and is read again behind it. A draft waits: it is typed in.
  const [e,setE]=useState<Envelope|null>(()=>initialEnvelope??(id&&known&&known.state!=="draft"&&workspace.envelopes.some(row=>row.id===known.id&&row.version===known.version&&row.state===known.state)?known:null)),[error,setError]=useState<Error|null>(null),[sent,setSent]=useState<{problem:Error|null}|null>(null),[passed,setPassed]=useState(false);
  useEffect(()=>{if(initialEnvelope||!id)return;let active=true;api<Envelope>(`/api/envelopes/${id}`).then(next=>{if(active)setE(old=>old&&next.version<old.version?old:next);}).catch(err=>{if(active)setError(err);});return()=>{active=false;};},[id,initialEnvelope]);
  useEffect(()=>{if(id&&e)remember(e);},[id,e,remember]);
  const {canManage,editable}=envelopePermissions(workspace,e),creating=!id&&!initialEnvelope&&!e,waiting=!!e&&underWay(e);
  // Others sign while this is open.
  useWhileVisible(()=>{if(e)api<Envelope>(`/api/envelopes/${e.id}`).then(next=>setE(old=>old&&next.version>=old.version?next:old)).catch(()=>{/* The next look may work. */});},20,waiting);
  if(creating&&!["admin","sender"].includes(workspace.role))return <div className="draft-editor"><EnvelopeTopBar title="Send for signature" description="You can’t send envelopes." onDismiss={onDismiss}/><div className="draft-body"><div className="draft-form"><p>Your role can open envelopes, but not send new ones. Ask an administrator to change your role.</p></div></div></div>;
  if(creating||(e&&editable&&!e.lifecycle?.deleted_at))return <DraftEditor {...props} initial={e??undefined} onSent={(envelope,problem)=>{
    setE(envelope);setSent({problem});
    replaceAddress(withEnvelopeStep(location.href,"details"));
  }} onDeleted={()=>{onSaved?.(true);if(onDismiss)onDismiss();else router.push("/envelopes");}}/>;
  const listed=workspace.envelopes.find(envelope=>envelope.id===id)?.title;
  if(!e)return <div className="draft-editor">{!onDismiss&&error&&<TabTitle name="Envelope unavailable"/>}{onDismiss&&<EnvelopeTopBar title={listed??(error?"Envelope unavailable":"Loading envelope…")} tab={listed??(error?"Envelope unavailable":"")} description={error?"This envelope could not be opened.":"Loading saved documents and recipients."} onDismiss={onDismiss}/>}<div className="envelope-loading"><ErrorNotice error={error}/>{!error&&<ContentLoader size={onDismiss?"small":undefined} label="Loading envelope"/>}</div></div>;
  if(sent)return <EnvelopeSent envelope={e} workspace={workspace} canManage={canManage} error={sent.problem} onDismiss={onDismiss} onDetails={()=>{setPassed(true);setSent(null);}}/>;
  return <EnvelopeView {...props} envelope={e} setEnvelope={setE} addressed={!!id||!!onDismiss} arrived={passed}/>;
}
