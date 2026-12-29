"use client";
import { useRef,type CSSProperties,type ReactNode } from "react";
import { personColor } from "@/lib/avatar";
import { displayedBox } from "@/lib/field-text";
import { bySender,type Field } from "@/lib/model";
import { placeOnPage } from "@/lib/page-place";
import type { DocumentView,RecipientView } from "@/lib/ui-types";
import { counted } from "@/lib/utils";
import { AnswerInk } from "./answer-ink";
import { DocumentPages } from "./document-pages";
import { fieldKinds,fieldName } from "./draft-fields";
import { useConfirmationPresence,type ConfirmationPresence } from "./envelope-frame";
import { useZoom,ZoomControl } from "./zoom";
import { Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle } from "./ui/dialog";

/** The fields on one page, to look at. */
export function PageFields({file,page,fields,recipients}:{file:DocumentView;page:number;fields:Field[];recipients:RecipientView[]}) {
  return <>{fields.filter(field=>field.documentId===file.id&&field.page===page).map(field=>{
    const index=recipients.findIndex(person=>person.id===field.recipientId),{background,foreground}=personColor(Math.max(0,index)),{icon:Icon}=fieldKinds[field.type],label=fieldName(field),mine=bySender(field),{left,top,width,height}=placeOnPage(field,file.geometry[page]);
    return <div key={field.id} className="place-box place-shown" role="img" data-mine={mine||undefined} title={field.label||undefined} aria-label={mine?`Filled in before sending: ${field.value}`:`${label} for ${recipients[index]?.name.trim()||`Person ${index+1}`}`} style={{...(mine?{}:{"--tint":background,"--ink":foreground}),left:`${left*100}%`,top:`${top*100}%`,width:`${width*100}%`,height:`${height*100}%`} as CSSProperties}>{field.value?<AnswerInk type="text" value={field.value} box={displayedBox(field,file.geometry[page].rotation)}/>:<><Icon aria-hidden="true"/>{field.type!=="checkbox"&&<span>{label}</span>}</>}</div>;
  })}</>;
}
function PreviewPages({children}:{children:ReactNode}) {
  const pages=useRef<HTMLDivElement>(null),zoom=useZoom(pages);
  return <><div ref={pages} className="document-preview-pages" tabIndex={0} role="region" aria-label="Pages" style={{"--zoom":zoom.zoom/100} as CSSProperties}>{children}</div><ZoomControl {...zoom}/></>;
}
/** One document in a large window, with all its pages under each other. It is open while there is a `file`. `name` and `choice` are for a file with a signed version. */
export function DocumentPreview({file,url,code,name,choice,onClose,onConfirmationPresence,children}:{file:DocumentView|null;url:(file:DocumentView)=>string;code?:string;name?:string;choice?:ReactNode;onClose:()=>void;onConfirmationPresence?:ConfirmationPresence;children?:(file:DocumentView,page:number)=>ReactNode}) {
  // The last one stays while the window closes.
  const last=useRef(file),opener=useRef<HTMLElement|null>(null);
  if(file)last.current=file;
  const release=useConfirmationPresence(!!file,false,open=>{if(!open)onClose();},onConfirmationPresence),shown=file??last.current,title=name??shown?.name;
  return <Dialog open={!!file} onOpenChange={open=>{if(!open)onClose();}}>{shown&&<DialogContent className="document-preview" onOpenAutoFocus={event=>{opener.current=document.activeElement as HTMLElement;event.preventDefault();(event.currentTarget as HTMLElement).querySelector<HTMLElement>(".document-preview-pages")?.focus();}} onCloseAutoFocus={event=>{event.preventDefault();if(release()&&opener.current?.isConnected)opener.current.focus({preventScroll:true});}}>
    <DialogHeader><DialogTitle title={title}>{title}</DialogTitle><DialogDescription>{counted(shown.geometry.length,"page")}</DialogDescription>{choice}</DialogHeader>
    <PreviewPages key={shown.id}><DocumentPages key={url(shown)} id={`preview-${shown.id}`} name={title!} url={url(shown)} code={code} geometry={shown.geometry}>{page=>children?.(shown,page)}</DocumentPages></PreviewPages>
  </DialogContent>}</Dialog>;
}
