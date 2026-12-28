"use client";
import { useRef,type CSSProperties,type ReactNode } from "react";
import { personColor } from "@/lib/avatar";
import type { Field } from "@/lib/model";
import { placeOnPage } from "@/lib/page-place";
import type { DocumentView,RecipientView } from "@/lib/ui-types";
import { counted } from "@/lib/utils";
import { DocumentPages } from "./document-pages";
import { fieldKinds } from "./draft-fields";
import { useConfirmationPresence,type ConfirmationPresence } from "./envelope-frame";
import { Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle } from "./ui/dialog";

/** The fields on one page, to look at. */
export function PageFields({file,page,fields,recipients}:{file:DocumentView;page:number;fields:Field[];recipients:RecipientView[]}) {
  return <>{fields.filter(field=>field.documentId===file.id&&field.page===page).map(field=>{
    const index=recipients.findIndex(person=>person.id===field.recipientId),{background,foreground}=personColor(Math.max(0,index)),{label,icon:Icon}=fieldKinds[field.type],{left,top,width,height}=placeOnPage(field,file.geometry[page]);
    return <div key={field.id} className="place-box place-shown" role="img" aria-label={`${label} for ${recipients[index]?.name.trim()||`Person ${index+1}`}`} style={{"--tint":background,"--ink":foreground,left:`${left*100}%`,top:`${top*100}%`,width:`${width*100}%`,height:`${height*100}%`} as CSSProperties}><Icon aria-hidden="true"/>{field.type!=="checkbox"&&<span>{label}</span>}</div>;
  })}</>;
}
/** One document in a large window, with all its pages under each other. It is open while there is a `file`. */
export function DocumentPreview({file,url,onClose,onConfirmationPresence,children}:{file:DocumentView|null;url:(file:DocumentView)=>string;onClose:()=>void;onConfirmationPresence?:ConfirmationPresence;children?:(file:DocumentView,page:number)=>ReactNode}) {
  // The last one stays while the window closes.
  const last=useRef(file),opener=useRef<HTMLElement|null>(null);
  if(file)last.current=file;
  const release=useConfirmationPresence(!!file,false,open=>{if(!open)onClose();},onConfirmationPresence),shown=file??last.current;
  return <Dialog open={!!file} onOpenChange={open=>{if(!open)onClose();}}>{shown&&<DialogContent className="document-preview" onOpenAutoFocus={event=>{opener.current=document.activeElement as HTMLElement;event.preventDefault();(event.currentTarget as HTMLElement).querySelector<HTMLElement>(".document-preview-pages")?.focus();}} onCloseAutoFocus={event=>{event.preventDefault();if(release()&&opener.current?.isConnected)opener.current.focus({preventScroll:true});}}>
    <DialogHeader><DialogTitle title={shown.name}>{shown.name}</DialogTitle><DialogDescription>{counted(shown.geometry.length,"page")}</DialogDescription></DialogHeader>
    <div className="document-preview-pages" tabIndex={0} role="region" aria-label="Pages"><DocumentPages key={shown.id} id={`preview-${shown.id}`} name={shown.name} url={url(shown)} geometry={shown.geometry}>{page=>children?.(shown,page)}</DocumentPages></div>
  </DialogContent>}</Dialog>;
}
