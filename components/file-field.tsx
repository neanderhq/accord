"use client";
import { useRef,useState } from "react";
import { Upload } from "lucide-react";
import { Button } from "./ui/button";

/** A button with the name of the chosen file beside it, in place of the browser’s own file field. */
export function FileField({id,label,button,accept,disabled,onFile}:{id:string;label:string;button:string;accept:string;disabled:boolean;onFile:(file:File)=>void}) {
  const input=useRef<HTMLInputElement>(null),[name,setName]=useState("");
  return <div className="settings-field" role="group" aria-labelledby={`${id}-label`}><p id={`${id}-label`} className="text-sm font-medium">{label}</p>
    <input ref={input} id={id} type="file" className="upload-input" tabIndex={-1} aria-hidden="true" accept={accept} disabled={disabled} onChange={event=>{const file=event.target.files?.[0];event.target.value="";if(file){setName(file.name);onFile(file);}}}/>
    <div className="file-field"><Button type="button" variant="outline" disabled={disabled} aria-describedby={`${id}-name`} onClick={()=>input.current?.click()}><Upload/>{button}</Button><span id={`${id}-name`} role="status">{name||"No file chosen"}</span></div>
  </div>;
}
