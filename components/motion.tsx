"use client";

import { useEffect,useLayoutEffect,useRef,useState,type ReactNode } from "react";

// Styles and timing live in app/motion.css.

// Around the content only, inside the persistent shell. `page` names the
// destination or record; drawers, tabs, filters and searches stay out of it.
export function PageEnter({page,children}:{page:string;children:ReactNode}){
 return <div key={page} data-page-enter="">{children}</div>;
}

// Tab content slides from the side it sits on. `order` is the tab's position.
export function PanelEnter({order,children}:{order:number;children:ReactNode}){
 const [seen,setSeen]=useState({order,from:""});
 if(seen.order!==order)setSeen({order,from:order<seen.order?"back":"forward"});
 // No motion on first show: the page or drawer is already moving.
 return <div key={order} data-panel-enter={seen.from||undefined}>{children}</div>;
}

// The highlight that glides between destinations or tabs. Make it the first child
// of an element with data-slide-track and give it the selected item's surface.
export function SlideMark({className}:{className:string}){
 const ref=useRef<HTMLSpanElement>(null);
 useLayoutEffect(()=>{
  const mark=ref.current!,track=mark.parentElement!;
  const place=()=>{
   const on=[...track.querySelectorAll<HTMLElement>("[aria-current]:not([aria-current=false]),[aria-selected=true],[aria-pressed=true]")].find(item=>item.offsetWidth);
   mark.hidden=!on;
   if(!on)return;
   const a=on.getBoundingClientRect(),b=track.getBoundingClientRect();
   Object.assign(mark.style,{width:a.width+"px",height:a.height+"px",
    transform:`translate(${a.left-b.left-track.clientLeft+track.scrollLeft}px, ${a.top-b.top-track.clientTop+track.scrollTop}px)`});
  };
  place();
  // The first placement does not glide in from the corner.
  const frame=requestAnimationFrame(()=>{track.dataset.slideReady="";});
  // While the container resizes, the mark follows its item exactly. A glide already under way continues.
  const follow=()=>{
   if(mark.getAnimations().length)return place();
   mark.style.transition="none";
   place();
   void mark.offsetWidth;
   mark.style.transition="";
  };
  const changes=new MutationObserver(place),size=new ResizeObserver(follow);
  changes.observe(track,{subtree:true,childList:true,attributeFilter:["aria-current","aria-selected","aria-pressed"]});
  size.observe(track);
  // A font that arrives late widens the items while the track keeps its size.
  document.fonts?.addEventListener("loadingdone",follow);
  return()=>{cancelAnimationFrame(frame);document.fonts?.removeEventListener("loadingdone",follow);changes.disconnect();size.disconnect();delete track.dataset.slideReady;};
 },[]);
 return <span ref={ref} hidden aria-hidden="true" data-slide-mark="" className={className}/>;
}

// True once a wait is long enough to need a loader. Until then the current page stays.
export function useSlow(pending:boolean){
 const [slow,setSlow]=useState(false);
 useEffect(()=>{
  if(!pending)return;
  const timer=setTimeout(()=>setSlow(true),140);
  return()=>{clearTimeout(timer);setSlow(false);};
 },[pending]);
 return pending&&slow;
}
