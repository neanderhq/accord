"use client";
import { useLayoutEffect,useRef,useState,type RefObject } from "react";
import { Minus,Plus } from "lucide-react";

const steps=[50,75,100,125,150,200,300];
/** Shows the pages in `view` larger or smaller. What is in the middle of the screen stays there. Two fingers zoom as everywhere else. */
export function useZoom(view:RefObject<HTMLElement|null>) {
  const [zoom,setZoom]=useState(100),held=useRef<{page:Element;x:number;y:number;at:[number,number]}|null>(null);
  function change(next:number) {
    const box=view.current!.getBoundingClientRect(),at:[number,number]=[(Math.max(0,box.left)+Math.min(innerWidth,box.right))/2,(Math.max(0,box.top)+Math.min(innerHeight,box.bottom))/2];
    const [near]=Array.from(view.current!.querySelectorAll(".document-page")).map(page=>({page,box:page.getBoundingClientRect()})).sort((a,b)=>Math.max(a.box.top-at[1],at[1]-a.box.bottom)-Math.max(b.box.top-at[1],at[1]-b.box.bottom));
    held.current=near?{page:near.page,x:(at[0]-near.box.left)/near.box.width,y:(at[1]-near.box.top)/near.box.height,at}:null;
    setZoom(next);
  }
  useLayoutEffect(()=>{
    const old=held.current,area=view.current;held.current=null;
    if(!old||!area)return;
    const box=old.page.getBoundingClientRect(),up=area.scrollHeight-area.clientHeight>4?area:document.scrollingElement!;
    area.scrollLeft+=box.left+old.x*box.width-old.at[0];up.scrollTop+=box.top+old.y*box.height-old.at[1];
  },[zoom,view]);
  return {zoom,change};
}
export type Zoom=ReturnType<typeof useZoom>;
/** − 100% +, beside the pages. */
export function ZoomControl({zoom,change}:Zoom) {
  const smaller=steps.findLast(step=>step<zoom),larger=steps.find(step=>step>zoom);
  return <div className="zoom" role="group" aria-label="Zoom">
    <button type="button" aria-label="Zoom out" title="Zoom out" aria-disabled={!smaller||undefined} onClick={()=>{if(smaller)change(smaller);}}><Minus aria-hidden="true"/></button>
    <button type="button" aria-label={zoom===100?"Zoom 100%":`Zoom ${zoom}%. Back to 100%`} title={zoom===100?undefined:"Back to 100%"} aria-disabled={zoom===100||undefined} onClick={()=>{if(zoom!==100)change(100);}}>{zoom}%</button>
    <button type="button" aria-label="Zoom in" title="Zoom in" aria-disabled={!larger||undefined} onClick={()=>{if(larger)change(larger);}}><Plus aria-hidden="true"/></button>
    <span className="sr-only" role="status">{zoom===100?"":`${zoom}%`}</span>
  </div>;
}
