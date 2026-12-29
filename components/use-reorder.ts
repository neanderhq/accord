"use client";
import { useEffect,useRef,type KeyboardEvent,type PointerEvent } from "react";
import { flushSync } from "react-dom";

type Box={left:number;top:number;width:number;height:number};
const still=()=>matchMedia("(prefers-reduced-motion:reduce)").matches;
const itemsIn=(list:Element)=>[...list.querySelectorAll<HTMLElement>("[data-sort]")];
const within=(list:Element,item:Element):Box=>{const outer=list.getBoundingClientRect(),box=item.getBoundingClientRect();return {left:box.left-outer.left,top:box.top-outer.top,width:box.width,height:box.height};};
/** The nearest thing around the list that scrolls. */
function scrollerOf(list:Element){for(let up=list.parentElement;up;up=up.parentElement)if(/auto|scroll/.test(getComputedStyle(up).overflowY)&&up.scrollHeight>up.clientHeight)return up;return null;}
/** Changes the order and lets every item glide from where it is on the screen to its new place, a little past it and back. */
function settle(list:Element,change:()=>void,lifted?:string){
 const before=new Map(itemsIn(list).map(item=>[item.dataset.sort!,within(list,item)]));
 for(const item of itemsIn(list))item.style.transform="";
 list.removeAttribute("data-sorting");
 flushSync(change);
 for(const item of itemsIn(list)){
  item.removeAttribute("data-dragging");
  const was=before.get(item.dataset.sort!),now=within(list,item);if(!was||still())continue;
  const x=was.left-now.left,y=was.top-now.top;if(Math.abs(x)<1&&Math.abs(y)<1)continue;
  if(item.dataset.sort===lifted)item.setAttribute("data-landing","");
  item.animate([{transform:`translate(${x}px,${y}px)`},{transform:"none"}],{duration:380,easing:"cubic-bezier(.22,1.35,.36,1)"}).finished.catch(()=>{}).finally(()=>item.removeAttribute("data-landing"));
 }
}

/** A press that dragged something opens nothing when it ends, also not after Escape. */
function noClick(){
 const swallow=(event:Event)=>{event.preventDefault();event.stopPropagation();},released=()=>{window.removeEventListener("pointerup",released,true);window.removeEventListener("pointercancel",released,true);setTimeout(()=>window.removeEventListener("click",swallow,true),60);};
 window.addEventListener("click",swallow,true);window.addEventListener("pointerup",released,true);window.addEventListener("pointercancel",released,true);
}

/** Sorting by a grip: drag it, or use the arrow keys on it. A grip may also be a button: a press that doesn’t move is its click. The list carries data-sort-list, its items data-sort={id}, grips the returned props.
 * While an item is dragged the others make room and a slot shows where it lands. The order changes when it is let go. */
export function useReorder(ids:string[],onOrder:(ids:string[])=>void,say:(id:string,place:number)=>void){
 const latest=useRef({ids,onOrder}),stop=useRef<(()=>void)|null>(null);
 useEffect(()=>{latest.current={ids,onOrder};});
 useEffect(()=>()=>stop.current?.(),[]);
 function move(id:string,to:number){
  const {ids:list,onOrder}=latest.current,from=list.indexOf(id);
  if(from<0||to<0||to>=list.length||to===from)return false;
  const next=list.filter(other=>other!==id);next.splice(to,0,id);latest.current.ids=next;onOrder(next);return true;
 }
 return {grip:(id:string)=>({
  "data-grip":"",
  onKeyDown(event:KeyboardEvent<HTMLElement>){
   const by=({ArrowUp:-1,ArrowLeft:-1,ArrowDown:1,ArrowRight:1} as Record<string,number>)[event.key];if(!by)return;
   event.preventDefault();const list=event.currentTarget.closest("[data-sort-list]"),to=latest.current.ids.indexOf(id)+by;
   if(!list||stop.current||to<0||to>=latest.current.ids.length)return;
   settle(list,()=>move(id,to));say(id,to+1);
   // The browser drops the focus of an element that changes its place.
   requestAnimationFrame(()=>list.querySelector<HTMLElement>(`[data-sort="${id}"] [data-grip]`)?.focus());
  },
  onPointerDown(event:PointerEvent<HTMLElement>){
   const list=event.currentTarget.closest<HTMLElement>("[data-sort-list]"),own=event.currentTarget.closest<HTMLElement>("[data-sort]");
   if(event.button!==0||!event.isPrimary||!list||!own||stop.current)return;
   // Where a finger scrolls the page it drags nothing.
   if(event.pointerType==="touch"&&getComputedStyle(event.target as Element).touchAction!=="none")return;
   const pointer=event.pointerId,start={x:event.clientX,y:event.clientY},items=itemsIn(list);
   // Whatever still glides to its place is there now.
   for(const item of items)for(const gliding of item.getAnimations())gliding.finish();
   const boxes=items.map(item=>within(list,item)),from=items.indexOf(own),mine=boxes[from],origin=list.getBoundingClientRect(),scroller=scrollerOf(list);
   const column=boxes.every(box=>Math.abs(box.left-mine.left)<1),gap=boxes.length>1?boxes[1].top-boxes[0].top-boxes[0].height:0,slot=document.createElement("li");
   let at={...start},to=from,lifted=false,frame=0;
   slot.className="sort-slot";slot.setAttribute("aria-hidden","true");
   /** Where each item stands once the dragged one is at `to`. */
   const places=()=>{
    const order=items.map((_,index)=>index).filter(index=>index!==from);order.splice(to,0,from);
    let top=boxes[0].top;
    return order.reduce<Box[]>((all,index,place)=>{all[index]=column?{...boxes[index],top}:boxes[place];top+=boxes[index].height+gap;return all;},[]);
   };
   const arrange=()=>{
    const now=places();
    items.forEach((item,index)=>{if(index!==from)item.style.transform=now[index]===boxes[index]?"":`translate(${now[index].left-boxes[index].left}px,${now[index].top-boxes[index].top}px)`;});
    Object.assign(slot.style,{transform:`translate(${now[from].left}px,${now[from].top}px)`,width:`${mine.width}px`,height:`${mine.height}px`});
   };
   const draw=()=>{
    const moved=list.getBoundingClientRect(),x=column?0:at.x-start.x-(moved.left-origin.left),y=at.y-start.y-(moved.top-origin.top);
    own.style.transform=`translate(${x}px,${y}px)`;
    let next:number;
    if(column)next=boxes.filter((box,index)=>{const middle=box.top+box.height/2;return index!==from&&(index>from?mine.top+y+mine.height>middle:mine.top+y>middle);}).length;
    else{const far=(box:Box)=>Math.hypot(box.left-mine.left-x,box.top-mine.top-y);next=boxes.reduce((best,box,index)=>far(box)<far(boxes[best])?index:best,to);}
    if(next!==to){to=next;arrange();}
   };
   // Near an edge the page around the list moves along.
   const roll=()=>{
    frame=requestAnimationFrame(roll);if(!scroller)return;
    const view=scroller.getBoundingClientRect(),up=view.top+48-at.y,down=at.y-view.bottom+48,by=up>0?-Math.min(12,up/4):down>0?Math.min(12,down/4):0;
    if(by){scroller.scrollTop+=by;draw();}
   };
   const follow=(next:globalThis.PointerEvent)=>{
    if(next.pointerId!==pointer)return;
    at={x:next.clientX,y:next.clientY};
    if(!lifted){if(Math.hypot(at.x-start.x,at.y-start.y)<4)return;lifted=true;noClick();list.append(slot);list.setAttribute("data-sorting","");own.setAttribute("data-dragging","");arrange();frame=requestAnimationFrame(roll);}
    draw();
   };
   const end=(drop:boolean)=>{
    cancelAnimationFrame(frame);window.removeEventListener("pointermove",follow);window.removeEventListener("pointerup",up);window.removeEventListener("pointercancel",cancel);window.removeEventListener("keydown",key,true);
    stop.current=null;slot.remove();if(!lifted)return;
    let changed=false;settle(list,()=>{changed=drop&&move(id,Math.min(to,latest.current.ids.length-1));},id);
    if(changed)say(id,latest.current.ids.indexOf(id)+1);
   };
   const up=(next:globalThis.PointerEvent)=>{if(next.pointerId===pointer)end(true);},cancel=(next:globalThis.PointerEvent)=>{if(next.pointerId===pointer)end(false);};
   const key=(next:globalThis.KeyboardEvent)=>{if(next.key==="Escape"){next.preventDefault();next.stopPropagation();end(false);}};
   window.addEventListener("pointermove",follow);window.addEventListener("pointerup",up);window.addEventListener("pointercancel",cancel);window.addEventListener("keydown",key,true);
   // The list is going away: nothing is left to move.
   stop.current=()=>{lifted=false;end(false);};
  },
 })};
}
