"use client";
import { useEffect,useEffectEvent,useRef,useState,type CSSProperties,type ReactNode } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Geometry } from "@/lib/model";
import { ApiError,readFile,reportWorkspaceAccess,request } from "@/lib/client-api";
import { loadPdfjs } from "@/lib/pdfjs";
import { pageSize } from "@/lib/page-place";
import { ErrorNotice } from "./app-kit";
import { Button } from "./ui/button";

const MAX_PIXELS=12_000_000;
export type DocumentState="loading"|"shown"|"failed";
/** Whether the element is within `margin` of the screen. Stays false until the browser has looked. */
function useNear(target:{current:HTMLElement|null},margin:string,enabled=true){
 const [near,setNear]=useState(false);
 useEffect(()=>{
  // Pages may scroll inside a panel, which has a margin of its own.
  if(!enabled||!target.current)return;
  const observer=new IntersectionObserver(entries=>setNear(entries.at(-1)!.isIntersecting),{rootMargin:margin,...(margin.startsWith("-")?{}:{scrollMargin:margin})});
  observer.observe(target.current);return()=>observer.disconnect();
 },[target,margin,enabled]);
 return near;
}
// Reads a document only when it comes near, so the record of opened documents stays true.
/** The address of a file that is only looked at. Without this the server takes it for a download. */
export const toLookAt=(url:string)=>`${url}&for=view`;
function useDocument(url:string,code:string|undefined,near:boolean){
 const [file,setFile]=useState<PDFDocumentProxy|null>(null),[error,setError]=useState<Error|null>(null),[attempt,setAttempt]=useState(0),[wanted,setWanted]=useState(false);
 if(near&&!wanted)setWanted(true);
 useEffect(()=>{
  if(!wanted)return;
  let closed=false,task:{destroy:()=>Promise<void>}|undefined;const controller=new AbortController();setError(null);setFile(null);
  (async()=>{
   const pdfjs=await loadPdfjs();if(closed)return;
   const bytes=await request(url,{signal:controller.signal,headers:code?{"x-access-code":code}:{}},async(r,arriving)=>{if(!r.ok){const v=await r.json();const problem=new ApiError(v.error??"Document unavailable",v.code??"DOCUMENT_UNAVAILABLE",r.status);reportWorkspaceAccess(url,problem);throw problem;}return readFile(r,arriving);});
   if(closed)return;
   const opening=pdfjs.getDocument({data:new Uint8Array(bytes),cMapUrl:"/pdfjs/cmaps/",cMapPacked:true,standardFontDataUrl:"/pdfjs/standard_fonts/",wasmUrl:"/pdfjs/wasm/"});task=opening;
   const next=await opening.promise;if(!closed)setFile(next);
  })().catch(problem=>{if(!closed)setError(problem instanceof ApiError?problem:new Error("This document couldn’t be shown."));});
  return()=>{closed=true;controller.abort();void task?.destroy();};
 },[url,code,wanted,attempt]);
 return {file,error,retry:()=>setAttempt(value=>value+1)};
}
function Page({file,index,count,geometry,onShown,onFailed,children}:{file:PDFDocumentProxy|null;index:number;count:number;geometry:Geometry;onShown:()=>void;onFailed:()=>void;children?:ReactNode}){
 const frame=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),size=pageSize(geometry);
 // Drawn a little ahead, and given back when it is far away: a long file would otherwise fill a phone's memory.
 const near=useNear(frame,"1200px 0px"),seen=useNear(frame,"-20% 0px -20% 0px"),[drawn,setDrawn]=useState(false),[failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0),[width,setWidth]=useState(0);
 const shown=useEffectEvent(onShown),lost=useEffectEvent(onFailed);
 useEffect(()=>{
  const element=frame.current!,observer=new ResizeObserver(()=>setWidth(Math.ceil(element.clientWidth/160)*160));
  observer.observe(element);return()=>observer.disconnect();
 },[]);
 useEffect(()=>{
  const target=canvas.current!;
  if(!near||!file||!width)return;
  let closed=false,drawing:{cancel:()=>void}|undefined;setFailed(false);
  (async()=>{
   const page=await file.getPage(index+1);if(closed)return;
   const natural=page.getViewport({scale:1}),sharp=width/natural.width*Math.min(2,window.devicePixelRatio||1);
   // Phones refuse a picture that is too large, which a page can become when it is shown larger.
   const viewport=page.getViewport({scale:Math.min(sharp,Math.sqrt(MAX_PIXELS/(natural.width*natural.height)))});
   const next=document.createElement("canvas");next.width=Math.round(viewport.width);next.height=Math.round(viewport.height);
   const task=page.render({canvas:next,viewport});drawing=task;await task.promise;if(closed)return;
   target.width=next.width;target.height=next.height;target.getContext("2d")!.drawImage(next,0,0);next.width=next.height=0;setDrawn(true);
  })().catch(()=>{if(!closed){setFailed(true);lost();}});
  return()=>{closed=true;drawing?.cancel();};
 },[file,index,near,width,attempt]);
 useEffect(()=>{if(!near&&drawn){canvas.current!.width=canvas.current!.height=0;setDrawn(false);}},[near,drawn]);
 useEffect(()=>{if(drawn&&seen)shown();},[drawn,seen]);
 return <div ref={frame} className="document-page" data-paper="" role="group" aria-label={`Page ${index+1} of ${count}`} data-drawn={drawn||undefined} style={{aspectRatio:`${size.width}/${size.height}`,"--pt":`calc(100cqw / ${size.width})`} as CSSProperties}>
  <canvas ref={canvas} aria-hidden="true"/>
  {!drawn&&near&&(failed?<div className="document-page-note"><p role="alert">This page couldn’t be shown.</p><Button type="button" variant="outline" className="min-h-(--control)" onClick={()=>setAttempt(value=>value+1)}>Try again</Button></div>:<div className="document-page-note"><p>Loading the page…</p></div>)}
  {children}
 </div>;
}
/** A document with all its pages under each other. `onState` says "shown" once a page was completely drawn and on the screen. */
export function DocumentPages({id,name,url,code,geometry,onState,children}:{id:string;name:string;url:string;code?:string;geometry:Geometry[];onState?:(state:DocumentState)=>void;children?:(page:number)=>ReactNode}){
 const section=useRef<HTMLElement>(null),near=useNear(section,"900px 0px"),{file,error,retry}=useDocument(url,code,near);
 const report=useEffectEvent((state:DocumentState)=>onState?.(state)),closed=error instanceof ApiError&&[404,410].includes(error.status);
 useEffect(()=>{report(error?"failed":"loading");},[error]);
 return <section ref={section} id={id} tabIndex={-1} className="document" aria-label={name} aria-busy={!file&&!error}>
  <h2>{name}</h2>
  {error?<div className="document-problem"><ErrorNotice error={error}/>{!closed&&<Button type="button" variant="outline" className="min-h-(--control)" onClick={()=>{section.current?.focus();retry();}}>Try again</Button>}</div>
   :geometry.map((page,index)=><Page key={index} file={file} index={index} count={geometry.length} geometry={page} onShown={()=>onState?.("shown")} onFailed={()=>onState?.("failed")}>{children?.(index)}</Page>)}
 </section>;
}
