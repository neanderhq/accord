"use client";
import { useEffect,useLayoutEffect,useRef,type ReactNode } from "react";
import { X } from "lucide-react";
import type { EnvelopeGuard } from "@/lib/envelope-wizard";
import { Status } from "./app-kit";
import { useStandaloneNavigationGuard,useUnloadGuard } from "./navigation-guard";
import { Button } from "./ui/button";
import { DialogDescription,DialogTitle } from "./ui/dialog";

export type Confirmation = {dismiss:()=>void};
export type ConfirmationPresence = (confirmation:Confirmation,present:boolean)=>void;
/** What the drawer around an envelope wants to know. On its own page an envelope has none of these. */
export type EditorSession = {onSaved?:(saved:boolean)=>void;onGuardChange?:(guard:EnvelopeGuard)=>void;onConfirmationPresence?:ConfirmationPresence;onDismiss?:()=>void;onCreated?:(id:string)=>void};

export function EnvelopeHeading({title,description,state,onDismiss,busy=false,children}:{title:string;description:string;state?:string;onDismiss?:()=>void;busy?:boolean;children?:ReactNode}) {
  return <header className="envelope-heading">
    <div className="envelope-heading-row"><div className="envelope-heading-copy">
      <div className="envelope-title-row">{onDismiss?<DialogTitle>{title}</DialogTitle>:<h1>{title}</h1>}{state&&<Status state={state}/>}</div>
      {onDismiss?<DialogDescription>{description}</DialogDescription>:<p className="text-sm text-muted-foreground">{description}</p>}
    </div>{onDismiss&&<CloseEnvelope busy={busy} onDismiss={onDismiss}/>}</div>
    {children}
  </header>;
}
export function CloseEnvelope({busy,onDismiss}:{busy:boolean;onDismiss:()=>void}) {
  return <Button type="button" variant="ghost" size="icon" className="envelope-close" disabled={busy} onClick={onDismiss} aria-label="Close"><X/></Button>;
}
/** One row: the name, then whatever belongs beside it. */
export function EnvelopeTopBar({title,description,busy=false,onDismiss,children,actions}:{title:string;description:string;busy?:boolean;onDismiss?:()=>void;children?:ReactNode;actions?:ReactNode}) {
  return <header className="draft-heading">
    {onDismiss?<DialogTitle title={title}>{title}</DialogTitle>:<h1 title={title}>{title}</h1>}
    {onDismiss?<DialogDescription className="sr-only">{description}</DialogDescription>:<p className="sr-only">{description}</p>}
    {children}
    <div className="draft-heading-actions">{actions}{onDismiss&&<CloseEnvelope busy={busy} onDismiss={onDismiss}/>}</div>
  </header>;
}

export function useConfirmationPresence(open:boolean,busy:boolean,onOpenChange:(open:boolean)=>void,onPresenceChange?:ConfirmationPresence) {
  const latest=useRef({open,busy,onOpenChange});
  const confirmation=useRef<Confirmation>({dismiss(){const current=latest.current;if(current.open&&!current.busy)current.onOpenChange(false);}});
  // Own Escape from the DOM commit, before Radix's passive layer registration.
  // Keep ownership throughout the exit until Radix has returned focus.
  useLayoutEffect(()=>{latest.current={open,busy,onOpenChange};if(open)onPresenceChange?.(confirmation.current,true);},[open,busy,onOpenChange,onPresenceChange]);
  useLayoutEffect(()=>()=>onPresenceChange?.(confirmation.current,false),[onPresenceChange]);
  return ()=>{if(latest.current.open)return false;onPresenceChange?.(confirmation.current,false);return true;};
}

export function useEnvelopeGuard(guard:EnvelopeGuard,onGuardChange?:EditorSession["onGuardChange"]) {
  useStandaloneNavigationGuard(guard,!onGuardChange);
  // A layout effect, so that Close right after a change already knows about it.
  useLayoutEffect(()=>{onGuardChange?.(guard);},[guard.dirty,guard.busy,onGuardChange]);
  useUnloadGuard(guard.dirty||guard.busy);
}

/** Runs `check` every so often while the page is on the screen, and at once when the person comes back to it. */
export function useWhileVisible(check:()=>void,seconds:number,enabled:boolean) {
  const latest=useRef(check);
  useLayoutEffect(()=>{latest.current=check;});
  useEffect(()=>{
    if(!enabled)return;
    const look=()=>{if(document.visibilityState==="visible")latest.current();};
    const timer=setInterval(look,seconds*1000);
    document.addEventListener("visibilitychange",look);window.addEventListener("focus",look);
    return()=>{clearInterval(timer);document.removeEventListener("visibilitychange",look);window.removeEventListener("focus",look);};
  },[seconds,enabled]);
}
