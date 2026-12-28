"use client";
import { useEffect,useRef,useState,type KeyboardEvent,type PointerEvent } from "react";

/** Sorting by a grip: drag it, or use the arrow keys on it. Items carry data-sort={id}, grips the returned props. */
export function useReorder(ids:string[],onOrder:(ids:string[])=>void,say:(id:string,place:number)=>void){
 const [dragged,setDragged]=useState<string|null>(null),latest=useRef({ids,onOrder}),stop=useRef<(()=>void)|null>(null);
 useEffect(()=>{latest.current={ids,onOrder};});
 useEffect(()=>()=>stop.current?.(),[]);
 function move(id:string,to:number){
  const list=latest.current.ids,from=list.indexOf(id);
  if(from<0||to<0||to>=list.length||to===from)return false;
  const next=list.filter(other=>other!==id);next.splice(to,0,id);latest.current.ids=next;latest.current.onOrder(next);return true;
 }
 // The browser drops the focus of an element that changes its place.
 const keepFocus=(id:string)=>requestAnimationFrame(()=>document.querySelector<HTMLElement>(`[data-sort="${id}"] [data-grip]`)?.focus());
 return {dragged,grip:(id:string)=>({
  "data-grip":"",
  onKeyDown(event:KeyboardEvent){
   const by=({ArrowUp:-1,ArrowLeft:-1,ArrowDown:1,ArrowRight:1} as Record<string,number>)[event.key];if(!by)return;
   event.preventDefault();const to=latest.current.ids.indexOf(id)+by;
   if(move(id,to)){keepFocus(id);say(id,to+1);}
  },
  onPointerDown(event:PointerEvent<HTMLElement>){
   if(event.button!==0||!event.isPrimary)return;
   const pointer=event.pointerId,before=latest.current.ids,list=event.currentTarget.closest("[data-sort-list]");
   setDragged(id);
   const follow=(next:globalThis.PointerEvent)=>{
    if(next.pointerId!==pointer)return;
    const over=document.elementFromPoint(next.clientX,next.clientY)?.closest<HTMLElement>("[data-sort]"),target=over?.dataset.sort;
    if(!over||!target||target===id||!list?.contains(over))return;
    const at=latest.current.ids.indexOf(target),forward=at>latest.current.ids.indexOf(id),box=over.getBoundingClientRect(),own=list.querySelector(`[data-sort="${id}"]`)!.getBoundingClientRect();
    // Past the middle, so that two items of different sizes do not keep changing places.
    const beside=Math.abs(own.top-box.top)<Math.min(own.height,box.height)/2,past=beside?next.clientX-box.left-box.width/2:next.clientY-box.top-box.height/2;
    if(forward?past>0:past<0)move(id,at);
   };
   const end=(restore:boolean)=>{
    window.removeEventListener("pointermove",follow);window.removeEventListener("pointerup",up);window.removeEventListener("pointercancel",cancel);window.removeEventListener("keydown",key,true);
    stop.current=null;setDragged(null);
    const place=latest.current.ids.indexOf(id)+1;
    if(restore&&before.some((other,index)=>other!==latest.current.ids[index])){latest.current.ids=before;latest.current.onOrder(before);}
    else if(before.indexOf(id)+1!==place)say(id,place);
   };
   const up=(next:globalThis.PointerEvent)=>{if(next.pointerId===pointer)end(false);},cancel=(next:globalThis.PointerEvent)=>{if(next.pointerId===pointer)end(true);};
   const key=(next:globalThis.KeyboardEvent)=>{if(next.key==="Escape"){next.preventDefault();next.stopPropagation();end(true);}};
   window.addEventListener("pointermove",follow);window.addEventListener("pointerup",up);window.addEventListener("pointercancel",cancel);window.addEventListener("keydown",key,true);
   stop.current=()=>end(false);
  },
 })};
}
