"use client";
import { useCallback,useEffect,useLayoutEffect,useRef } from "react";
import type { EnvelopeGuard } from "@/lib/envelope-wizard";

// Asks before Back and Forward, which never fire beforeunload. Refusing keeps the address.
function useTraversalGuard(allow:()=>boolean,enabled:boolean){
 const latest=useRef(allow),entry=useRef({url:"",state:null as unknown});
 useLayoutEffect(()=>{latest.current=allow;});
 useEffect(()=>{entry.current={url:location.href,state:history.state};});
 useLayoutEffect(()=>{
  if(!enabled)return;
  // Navigation API cancellation runs before the App Router's popstate handler.
  // Browsers without it, or that refuse to cancel, are put back afterwards.
  const navigation=(window as Window&{navigation?:EventTarget}).navigation;
  let asked=false;
  const traverse=(event:Event)=>{
   if((event as Event&{navigationType?:string}).navigationType!=="traverse"||!event.cancelable)return;
   if(latest.current())asked=true;else event.preventDefault();
  };
  const pop=(event:PopStateEvent)=>{
   const allowed=asked||latest.current();asked=false;
   if(!allowed){event.stopImmediatePropagation();history.pushState(entry.current.state,"",entry.current.url);}
  };
  navigation?.addEventListener("navigate",traverse);window.addEventListener("popstate",pop,true);
  return()=>{navigation?.removeEventListener("navigate",traverse);window.removeEventListener("popstate",pop,true);};
 },[enabled]);
}

// The drawer asks with its own discard dialog.
export function useDrawerNavigationGuard(allow:()=>boolean){useTraversalGuard(allow,true);}

// Standalone editors also need to protect client links.
export function useStandaloneNavigationGuard(guard:EnvelopeGuard,enabled:boolean,question="Discard unsaved changes? Your saved draft and uploaded documents will remain."){
 const latest=useRef(guard);
 useLayoutEffect(()=>{latest.current=guard;},[guard.dirty,guard.busy]);
 const left=useRef(false);
 const allow=()=>left.current||(!latest.current.busy&&(!latest.current.dirty||window.confirm(question)));
 useTraversalGuard(allow,enabled);
 useLayoutEffect(()=>{
  if(!enabled)return;
  const click=(event:MouseEvent)=>{
   if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
   const anchor=(event.target as Element).closest?.("a[href]");
   if(!(anchor instanceof HTMLAnchorElement)||anchor.hasAttribute("download")||(anchor.target&&anchor.target!=="_self"))return;
   const url=new URL(anchor.href);if(url.href===location.href||url.origin!==location.origin)return;
   const {dirty,busy,save}=latest.current;
   // What can be saved is saved first. Only when that fails is it a question.
   if(dirty&&!busy&&save&&!left.current){
    event.preventDefault();event.stopImmediatePropagation();
    void save().then(saved=>{if(saved||window.confirm(question)){left.current=true;anchor.click();left.current=false;}});
   }else if(!allow()){event.preventDefault();event.stopImmediatePropagation();}
  };
  document.addEventListener("click",click,true);
  return()=>document.removeEventListener("click",click,true);
 },[enabled]);
}

// Leaving a page would drop the answer to a save that is still running.
export function useSavingGuard(saving:boolean){
 useStandaloneNavigationGuard({dirty:false,busy:saving},saving);useUnloadGuard(saving);
}

// A page whose answers exist only in this tab until they are sent.
export function useUnsentGuard(dirty:boolean,busy:boolean,question:string){
 useStandaloneNavigationGuard({dirty,busy},dirty||busy,question);useUnloadGuard(dirty||busy);
}

// Reload, closing the tab and leaving the app get the browser's own question.
export function useUnloadGuard(enabled:boolean){
 useEffect(()=>{
  if(!enabled)return;
  const protect=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue="";};
  window.addEventListener("beforeunload",protect);
  return()=>window.removeEventListener("beforeunload",protect);
 },[enabled]);
}

// Marks a request as the newest of its kind, so an older answer that arrives late is ignored.
export function useNewest(){
 const turn=useRef(0);
 return useCallback(()=>{const mine=++turn.current;return()=>mine===turn.current;},[]);
}
