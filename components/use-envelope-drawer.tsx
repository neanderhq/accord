"use client";
import { useEffect,useRef,useState,type MouseEvent } from "react";
import { useSearchParams } from "next/navigation";
import { openEnvelope,pushOpenedAddress,replaceAddress,wasOpenedHere,withEnvelope } from "@/lib/envelope-address";
import { opensEnvelopeDrawer } from "@/lib/envelope-wizard";
import { useWorkspace } from "./app-kit";
import { EnvelopeDrawer } from "./composer";

type Target={kind:"create"}|{kind:"detail";id:string};
// `address` is what opened the drawer: an envelope, or "new". A saved draft then has its own.
type Drawer={target:Target;address:string;draft?:string;session:number};

/**
 * Opens envelopes over the page they are listed on, so the page and its place stay. Links keep
 * their own address: a new tab, a copied link and a page without this hook open the full page.
 * `home` says where the focus goes when the link that opened the drawer is gone.
 */
export function useEnvelopeDrawer({home,onClosed}:{home:string;onClosed?:()=>void}) {
  const {workspace,refresh}=useWorkspace(),address=openEnvelope(useSearchParams()),[drawer,setDrawer]=useState<Drawer|null>(null),trigger=useRef<HTMLAnchorElement|null>(null),session=useRef(0),left=useRef<string|null>(null);
  function open(event:MouseEvent<HTMLAnchorElement>,target:Target){if(!opensEnvelopeDrawer(event))return;event.preventDefault();trigger.current=event.currentTarget;if(!pushOpenedAddress(withEnvelope(location.href,target.kind==="create"?"new":target.id)))location.assign(event.currentTarget.href);}
  // The address opens the drawer, so clicks, reloads, shared links and Forward all work the same way.
  useEffect(()=>{
    if(address!==left.current)left.current=null;
    if(!address||address===left.current||(drawer&&[drawer.address,drawer.draft].includes(address)))return;
    setDrawer({target:address==="new"?{kind:"create"}:{kind:"detail",id:address},address,session:++session.current});
  },[address,drawer]);
  // Close returns to the page's own history entry, or clears the address when there is none.
  function leave(){
    const shown=openEnvelope(new URLSearchParams(location.search));if(!shown)return;
    left.current=shown;
    if(wasOpenedHere())history.back();else replaceAddress(withEnvelope(location.href,null));
  }
  // A finished create form becomes the saved draft, which a reload can open.
  function created(id:string){setDrawer(old=>old&&{...old,draft:id});replaceAddress(withEnvelope(location.href,id));}
  function close(closing:number){if(closing!==session.current)return;trigger.current=null;setDrawer(null);void refresh();onClosed?.();}
  function returnFocus(from:Drawer){
    if(from.session!==session.current)return;
    const target=trigger.current?.isConnected?trigger.current:document.querySelector<HTMLElement>(`main a[href="/envelopes/${from.draft??from.address}"]`)??document.querySelector<HTMLElement>(home);
    target?.focus({preventScroll:true});
  }
  return {open,drawer:drawer&&<EnvelopeDrawer key={drawer.session} target={drawer.target} addressed={!!address} onLeave={leave} onCreated={created} workspace={workspace} onClose={()=>close(drawer.session)} onSaved={refresh} returnFocus={()=>returnFocus(drawer)}/>};
}
