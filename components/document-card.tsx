"use client";
import { useId,type ReactNode } from "react";
import { Eye,FileText,GripVertical } from "lucide-react";
import { buttonVariants } from "./ui/button";
import type { useReorder } from "./use-reorder";

type Grip=ReturnType<ReturnType<typeof useReorder>["grip"]>;
/** Something small to recognize a file by. It never opens the file. */
export function MiniPage() {
  return <span className="file-thumb" aria-hidden="true"><svg width="50" height="62" viewBox="0 0 58 72" fill="none"><rect x=".5" y=".5" width="57" height="71" rx="2" fill="#fff" stroke="#d4d4d4"/><path d="M8 11h22" stroke="#404040" strokeWidth="3"/><path d="M8 20h42M8 27h42M8 34h38M8 41h42M8 48h40M8 55h42M8 62h24" stroke="#d4d4d4" strokeWidth="2"/></svg></span>;
}
export const fileSize=(bytes:number)=>bytes>=1024*1024?`${(bytes/1024/1024).toFixed(1)} MB`:`${Math.ceil(bytes/1024)} KB`;
/** The one control that opens a document. It lies over everything around it, so a press anywhere opens, and the eye is part of it. */
function OpenDocument({name,about,onView,grip}:{name:string;about:string;onView:()=>void;grip?:Grip}) {
  return <button type="button" className="document-open" aria-label={`View ${name}`} aria-describedby={about} data-hint={`View ${name}`} onClick={onView} {...grip}>
    {/* A finger drags from the picture only, so that it can scroll the page from the rest. */}
    {grip&&<span className="document-hold" aria-hidden="true"/>}
    <span className={buttonVariants({variant:"outline",size:"icon-sm",className:"document-eye"})} data-variant="outline" data-hint-at="" aria-hidden="true"><Eye/></span>
  </button>;
}
/** A document as a card. With `onView` a press anywhere on it opens the document; without it there is no eye. `children` are the buttons that do something else. */
export function DocumentCard({name,title=name,picture=<MiniPage/>,facts,state,sort,grip,onView,children}:{name:string;title?:string;picture?:ReactNode;facts:ReactNode;state?:string;sort?:string;grip?:Grip;onView?:()=>void;children?:ReactNode}) {
  const about=useId();
  return <li data-state={state} data-sort={sort}>
    {picture}{grip&&<GripVertical className="document-grip" aria-hidden="true"/>}
    <b title={title}>{name}</b><span id={about}>{facts}{grip&&<span className="sr-only">. Drag it or use the arrow keys to change the order.</span>}</span>
    {onView&&<OpenDocument name={name} about={about} onView={onView} grip={grip}/>}
    {children&&<div className="file-buttons" data-beside={onView?"":undefined}>{children}</div>}
  </li>;
}
/** The same as one line of a list. */
export function DocumentRow({name,facts,onView}:{name:string;facts:string;onView?:()=>void}) {
  const about=useId();
  return <li className="document-row"><FileText size={16} aria-hidden="true"/><span><b title={name}>{name}</b><small id={about}>{facts}</small></span>{onView&&<OpenDocument name={name} about={about} onView={onView}/>}</li>;
}
