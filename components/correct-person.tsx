"use client";
import { useState } from "react";
import { ApiError } from "@/lib/client-api";
import { isEmail } from "@/lib/model";
import type { RecipientView } from "@/lib/ui-types";
import { ErrorNotice } from "./app-kit";
import { Button } from "./ui/button";
import { DialogFooter } from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

export type Correction={name:string;email:string;accessCode?:string};
/** Who is asked to sign, to put right while they have not signed. Mounted inside the dialog, so each opening starts from the saved values. */
export function CorrectPerson({person,busy,error,emailOff,waitsFor,onDirty,onCancel,onSave}:{person:RecipientView;busy:boolean;error:Error|null;emailOff:boolean;waitsFor?:string;onDirty:(dirty:boolean)=>void;onCancel:()=>void;onSave:(change:Correction)=>void}) {
  const [values,setValues]=useState({name:person.name,email:person.email,code:""}),[newCode,setNewCode]=useState(!!person.locked),[tried,setTried]=useState(false);
  const locked=!!person.locked||error instanceof ApiError&&error.code==="CODE_LOCKED",asksCode=!!person.has_access_code&&(newCode||locked);
  const name=values.name.trim(),email=values.email.trim().toLowerCase(),moved=email!==person.email.toLowerCase();
  const changed=(next:typeof values)=>next.name.trim()!==person.name||next.email.trim().toLowerCase()!==person.email.toLowerCase()||!!next.code;
  // Report from the edit itself, so an Escape right behind it still asks.
  function edit(part:Partial<typeof values>){const next={...values,...part};setValues(next);onDirty(changed(next));}
  const problems={name:name?"":"Enter a name.",email:isEmail(email)?"":"Enter a full email address.",code:asksCode&&(values.code||locked)&&values.code.length<6?"Use 6 characters or more.":""};
  const shown=(field:keyof typeof problems)=>tried?problems[field]:"";
  const field=(key:keyof typeof problems)=>({"aria-invalid":!!shown(key)||undefined,"aria-describedby":`correct-${key}-help`});
  const help=(key:keyof typeof problems,text?:string)=><p id={`correct-${key}-help`} className={shown(key)?"draft-problem":"field-help"}>{shown(key)||text}</p>;
  return <form className="form-stack" noValidate onSubmit={event=>{
    event.preventDefault();if(busy)return;setTried(true);
    const wrong=(Object.keys(problems) as (keyof typeof problems)[]).find(key=>problems[key]);
    if(wrong){document.getElementById(`correct-${wrong}`)?.focus();return;}
    if(changed(values))onSave({name,email,...(asksCode&&values.code?{accessCode:values.code}:{})});
  }}>
    <div className="draft-field"><Label htmlFor="correct-name">Name</Label><Input id="correct-name" autoComplete="off" maxLength={100} disabled={busy} value={values.name} onChange={event=>edit({name:event.target.value})} {...field("name")}/>{help("name")}</div>
    <div className="draft-field"><Label htmlFor="correct-email">Email</Label><Input id="correct-email" type="email" autoComplete="off" maxLength={200} disabled={busy} value={values.email} onChange={event=>edit({email:event.target.value})} {...field("email")}/>
      {help("email",!moved?"The same address keeps the same link.":emailOff?"You get a new link to pass on. The one before stops working.":waitsFor?`The new address gets the email when ${waitsFor} has signed.`:"The new address gets an email with a new link. The one before stops working.")}</div>
    {person.has_access_code&&(asksCode?<div className="draft-field"><Label htmlFor="correct-code">New access code</Label><Input id="correct-code" autoComplete="off" maxLength={64} disabled={busy} value={values.code} onChange={event=>edit({code:event.target.value})} {...field("code")}/>{help("code","Tell them the new code yourself. The same link works again with it.")}</div>
      :<p className="field-help">The access code stays the same. <Button type="button" variant="link" className="correct-code" disabled={busy} onClick={()=>{setNewCode(true);requestAnimationFrame(()=>document.getElementById("correct-code")?.focus());}}>Set a new one</Button></p>)}
    <ErrorNotice error={error}/>
    <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button><Button disabled={busy||!changed(values)}>{busy?"Saving…":"Save"}</Button></DialogFooter>
  </form>;
}
