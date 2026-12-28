"use client";
import { useRef,useState,type CSSProperties,type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ChevronDown,CircleAlert,Eye,GripVertical,LoaderCircle,Lock,LockOpen,Plus,Trash2,Upload,UserRound,X } from "lucide-react";
import { personColor } from "@/lib/avatar";
import { addPerson,copyTimeNames,newCopy,personLabel,REMINDER_DAYS,reminderDays } from "@/lib/envelope-wizard";
import { copyTimes,DOCX_NOTICE,fromDocx,MAX_COPIES,MAX_NOTE,MAX_SUBJECT,pdfNotice,usualSubject,type CopyTime } from "@/lib/model";
import { personInitials } from "@/lib/person";
import type { CopyPerson,DocumentView,EnvelopeView,RecipientView } from "@/lib/ui-types";
import type { UploadResult } from "@/lib/uploads";
import { counted } from "@/lib/utils";
import { Choice } from "./app-kit";
import { PersonInput,useContacts } from "./person-input";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";
import { useReorder } from "./use-reorder";

/** A person's colour, with the number they sign at or their initials. */
export function PersonDot({person,index,ordered}:{person:{name:string};index:number;ordered:boolean}) {
  const {background,foreground}=personColor(index);
  return <span className="avatar avatar-small" style={{"--tint":background,"--ink":foreground} as CSSProperties} aria-hidden="true">{ordered?index+1:person.name.trim()?personInitials(person.name):<UserRound size={14}/>}</span>;
}
/** Something small to recognize a file by. It never opens the file. */
export function MiniPage() {
  return <span className="file-thumb" aria-hidden="true"><svg width="50" height="62" viewBox="0 0 58 72" fill="none"><rect x=".5" y=".5" width="57" height="71" rx="2" fill="#fff" stroke="#d4d4d4"/><path d="M8 11h22" stroke="#404040" strokeWidth="3"/><path d="M8 20h42M8 27h42M8 34h38M8 41h42M8 48h40M8 55h42M8 62h24" stroke="#d4d4d4" strokeWidth="2"/></svg></span>;
}
export const fileSize=(bytes:number)=>bytes>=1024*1024?`${(bytes/1024/1024).toFixed(1)} MB`:`${Math.ceil(bytes/1024)} KB`;
/** Moves on within the press itself, so nothing typed right after it lands elsewhere and a phone opens its keyboard. */
function focusAfter(change:()=>void,id:string) {flushSync(change);document.getElementById(id)?.focus();}
const uploadStates={waiting:"Waiting…",uploading:"Uploading…",added:"Added",refused:"Not added.",unconfirmed:"Not confirmed. It may have been added all the same.","not-tried":"Not added yet. Choose it again."};
const reminders=[{value:"1",label:"Every day"},{value:"3",label:"Every 3 days"},{value:"7",label:"Every week"},{value:"0",label:"Never"}];

export function DraftDetails({draft,mine,problems,busy,uploads,fileProblems,emailOff,onChange,onTitle,onFiles,onForget,onView,onRemoveFile,onRemovePerson,say}:{
  draft:EnvelopeView;mine:boolean;problems:Record<string,string>;busy:boolean;uploads:UploadResult[];fileProblems:Record<string,string>;emailOff:boolean;
  onChange:(change:Partial<EnvelopeView>)=>void;onTitle:(title:string)=>void;onFiles:(files:File[])=>void;onForget:(index:number)=>void;
  onView:(document:DocumentView)=>void;onRemoveFile:(document:DocumentView)=>void;onRemovePerson:(person:RecipientView,index:number)=>void;say:(text:string)=>void;
}) {
  const input=useRef<HTMLInputElement>(null),{documents,recipients}=draft,ordered=recipients.length>1&&draft.routing==="sequential";
  const byId=<T extends {id:string}>(list:T[],ids:string[])=>ids.map(id=>list.find(item=>item.id===id)!);
  const files=useReorder(documents.map(file=>file.id),ids=>onChange({documents:byId(documents,ids)}),(id,place)=>say(`${documents.find(file=>file.id===id)!.name} is now file ${place} of ${documents.length}.`));
  const people=useReorder(recipients.map(person=>person.id),ids=>onChange({recipients:byId(recipients,ids)}),(id,place)=>say(`${personLabel(recipients.find(person=>person.id===id)!,place-1)} now signs as number ${place} of ${recipients.length}.`));
  const [more]=useState(()=>!!(draft.folder||draft.tags.length||reminderDays(draft)!==REMINDER_DAYS));
  const copies=draft.copies??[],patchCopy=(id:string,change:Partial<CopyPerson>)=>onChange({copies:copies.map(copy=>copy.id===id?{...copy,...change}:copy)});
  const addCopy=()=>{const copy=newCopy();focusAfter(()=>onChange({copies:[...copies,copy]}),`copy-name-${copy.id}`);};
  const removeCopy=(copy:CopyPerson,index:number)=>{const rest=copies.filter(other=>other.id!==copy.id);focusAfter(()=>onChange({copies:rest}),rest.length?`copy-name-${rest[Math.min(index,rest.length-1)].id}`:"add-copy");say(`${copy.name.trim()||copy.email.trim()||"The empty row"} removed.`);};
  // Nobody is offered twice, except in the row where they already are.
  const {contacts,load}=useContacts(),suggest=(own:string)=>({contacts,onFocus:load,taken:[...recipients,...copies].map(person=>person.email).filter(email=>email!==own)});
  const patch=(id:string,change:Partial<RecipientView>)=>onChange({recipients:recipients.map(person=>person.id===id?{...person,...change}:person)});
  const problem=(id:string)=>problems[id]?{"aria-invalid":true,"aria-describedby":`${id}-problem`}:{};
  const said=(id:string)=>problems[id]&&<p className="draft-problem" id={`${id}-problem`}>{problems[id]}</p>;
  const shown=documents.length+uploads.length,choose=()=>input.current?.click(),days=String(reminderDays(draft));
  // The cards have one size, so what went wrong is said in full under them.
  const wrong=[...documents.flatMap(file=>fileProblems[file.id]?[{id:file.id,name:file.name,problem:fileProblems[file.id]}]:[]),...uploads.flatMap((file,index)=>file.state==="waiting"||file.state==="uploading"?[]:[{id:`upload-${index}`,name:file.name,problem:file.problem??uploadStates[file.state]}])];
  const add=(label:string,className:string,children?:ReactNode)=><Button type="button" id="choose-files" variant={children?"outline":"default"} className={className} disabled={busy} onClick={choose} {...problem("choose-files")}>{children}{label}</Button>;
  return <div className="draft-form">
    <section aria-labelledby="draft-documents"><h2 id="draft-documents">Documents</h2>
      <input ref={input} id="pdf-upload" className="upload-input" tabIndex={-1} aria-hidden="true" type="file" accept="application/pdf,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx" multiple disabled={busy} onChange={event=>{const chosen=Array.from(event.target.files??[]);event.target.value="";if(chosen.length)onFiles(chosen);}}/>
      {!shown?<div className="file-drop" data-problem={problems["choose-files"]?"":undefined} onClick={event=>{if(!(event.target as Element).closest("button")&&!busy)choose();}}>
        <Upload aria-hidden="true"/><strong>Drop your files here</strong><p>PDF or Word, up to 8 MB each</p>{add("Choose files","min-h-11")}
      </div>:<ul className="file-tiles" data-sort-list="">
        {documents.map(file=><li key={file.id} data-sort={file.id}>
          {documents.length>1?<button type="button" className="file-grip" disabled={busy} aria-label={`Move ${file.name}. Use the arrow keys.`} {...files.grip(file.id)}><MiniPage/><GripVertical aria-hidden="true"/></button>:<MiniPage/>}
          <b title={file.name}>{file.name}</b><small>{counted(file.geometry.length,"page")} · {fileSize(file.size)}</small>
          <div className="file-buttons"><Button type="button" variant="outline" size="icon" aria-label={`View ${file.name}`} title="View" onClick={()=>onView(file)}><Eye/></Button><Button type="button" variant="outline" size="icon" disabled={busy} aria-label={`Remove ${file.name}`} title="Remove" onClick={()=>onRemoveFile(file)}><X/></Button></div>
        </li>)}
        {uploads.map((file,index)=>{const waiting=file.state==="waiting"||file.state==="uploading";return <li key={`upload-${index}`} data-state={file.state}>
          <span className="file-thumb" aria-hidden="true">{waiting?<LoaderCircle className={file.state==="uploading"?"animate-spin":undefined}/>:<CircleAlert/>}</span>
          <b title={file.name}>{file.name}</b><small>{waiting?uploadStates[file.state]:file.state==="unconfirmed"?"Not confirmed":"Not added"}</small>
          {!waiting&&<div className="file-buttons"><Button type="button" variant="outline" size="icon" disabled={busy} aria-label={`Close the message about ${file.name}`} title="Close" onClick={()=>onForget(index)}><X/></Button></div>}
        </li>;})}
        {documents.length<10&&<li className="file-add">{add("Add file","",<Plus/>)}</li>}
      </ul>}
      {wrong.map(({id,name,problem})=><p key={id} className="draft-problem" role="alert">{problem.includes(name)?problem:<><b>{name}:</b> {problem}</>}</p>)}
      {said("choose-files")}
      {documents.length>1&&<p className="draft-help">Drag to change the order.</p>}
      {documents.map(file=>pdfNotice(file.converter)&&<p key={file.id} className="draft-help"><b>{file.name}:</b> {pdfNotice(file.converter)}</p>)}
      {documents.some(fromDocx)&&<details className="draft-more"><summary><ChevronDown aria-hidden="true"/>What changes when Word files are converted</summary><p className="draft-help">{DOCX_NOTICE}</p></details>}
    </section>
    <section aria-labelledby="draft-people"><h2 id="draft-people">Who needs to sign?</h2>
      <ul className="people-rows" data-sort-list="">{recipients.map((person,index)=>{
        const name=personLabel(person,index),typed=typeof person.accessCode==="string",kept=!!person.has_access_code&&person.accessCode===undefined;
        return <li key={person.id} role="group" aria-label={name} data-sort={person.id}>
          <div className="person-row" data-ordered={ordered||undefined}>
            {ordered&&<button type="button" className="person-grip" aria-label={`Move ${name}, signs as number ${index+1}. Use the arrow keys.`} {...people.grip(person.id)}><GripVertical aria-hidden="true"/></button>}
            {ordered&&<PersonDot person={person} index={index} ordered/>}
            <div><PersonInput {...suggest(person.email)} id={`name-${person.id}`} aria-label="Name" placeholder="Full name" maxLength={100} value={person.name} onType={name=>patch(person.id,{name})} onPick={({name,email})=>patch(person.id,{name,email})} {...problem(`name-${person.id}`)}/>{said(`name-${person.id}`)}</div>
            <div className="person-email"><PersonInput {...suggest(person.email)} id={`email-${person.id}`} aria-label="Email" type="email" placeholder="Email" maxLength={200} value={person.email} onType={email=>patch(person.id,{email})} onPick={({name,email})=>patch(person.id,{name,email})} {...problem(`email-${person.id}`)}/>{said(`email-${person.id}`)}</div>
            <div className="person-buttons">
              {typed||kept?<Button type="button" variant="ghost" size="icon" data-locked="" aria-label={`Remove the access code for ${name}`} title="Remove the access code" onClick={()=>patch(person.id,{accessCode:person.has_access_code?null:undefined})}><Lock/></Button>
                :<Button type="button" variant="ghost" size="icon" aria-label={`Protect with an access code for ${name}`} title="Protect with an access code" onClick={()=>focusAfter(()=>patch(person.id,{accessCode:""}),`code-${person.id}`)}><LockOpen/></Button>}
              {recipients.length>1&&<Button type="button" variant="ghost" size="icon" aria-label={`Remove ${name}`} title="Remove" onClick={()=>onRemovePerson(person,index)}><Trash2/></Button>}
            </div>
          </div>
          {(typed||kept)&&<div className="person-code">
            {typed?<Label htmlFor={`code-${person.id}`}>Access code</Label>:<p>Protected with an access code</p>}
            <div>{typed?<Input id={`code-${person.id}`} autoComplete="off" spellCheck={false} maxLength={64} placeholder="6 characters or more" value={person.accessCode??""} onChange={event=>patch(person.id,{accessCode:event.target.value})} {...problem(`code-${person.id}`)}/>
              :<Button type="button" variant="outline" aria-label={`Change the access code for ${name}`} onClick={()=>{focusAfter(()=>patch(person.id,{accessCode:""}),`code-${person.id}`);}}>Change</Button>}</div>
            {said(`code-${person.id}`)}
            {typed&&<p className="draft-help">Tell {name} this code yourself, for example by phone.</p>}
          </div>}
        </li>;})}</ul>
      <Button type="button" variant="link" className="add-person" disabled={recipients.length>=10} onClick={()=>{const next=addPerson(draft);focusAfter(()=>onChange({recipients:next}),`name-${next.at(-1)!.id}`);}}><Plus/>Add another person</Button>
      {recipients.length>1&&<div className="draft-order"><Checkbox id="signing-order" checked={ordered} aria-describedby="signing-order-help" onCheckedChange={checked=>onChange({routing:checked===true?"sequential":"parallel"})}/><div><Label htmlFor="signing-order">They sign one after another, in this order</Label><p id="signing-order-help" className="draft-help">{ordered?"Each person is asked when the one before has signed. Drag people to change the order.":"Everyone is asked at the same time."}</p></div></div>}
      {!copies.length&&<Button type="button" id="add-copy" variant="link" className="add-person" onClick={addCopy}><Plus/>Add someone who only gets a copy</Button>}
    </section>
    {copies.length>0&&<section aria-labelledby="draft-copies"><h2 id="draft-copies">Who only gets a copy?</h2>
      <ul className="people-rows">{copies.map((copy,index)=>{const name=copy.name.trim()||copy.email.trim()||`Copy ${index+1}`;return <li key={copy.id} role="group" aria-label={`Copy for ${name}`}><div className="person-row copy-row">
        <div><PersonInput {...suggest(copy.email)} id={`copy-name-${copy.id}`} aria-label="Name" placeholder="Name (optional)" maxLength={100} value={copy.name} onType={name=>patchCopy(copy.id,{name})} onPick={({name,email})=>patchCopy(copy.id,{name,email})}/></div>
        <div className="person-email"><PersonInput {...suggest(copy.email)} id={`copy-email-${copy.id}`} aria-label="Email" type="email" placeholder="Email" maxLength={200} value={copy.email} onType={email=>patchCopy(copy.id,{email})} onPick={({name,email})=>patchCopy(copy.id,{name,email})} {...problem(`copy-email-${copy.id}`)}/>{said(`copy-email-${copy.id}`)}</div>
        <div className="copy-time"><Choice label={`When ${name} gets it`} value={copy.gets} onChange={value=>patchCopy(copy.id,{gets:value as CopyTime})} options={copyTimes.map(value=>({value,label:copyTimeNames[value]}))}/></div>
        <div className="person-buttons"><Button type="button" variant="ghost" size="icon" aria-label={`Remove ${name}`} title="Remove" onClick={()=>removeCopy(copy,index)}><Trash2/></Button></div>
      </div></li>;})}</ul>
      <Button type="button" variant="link" className="add-person" disabled={copies.length>=MAX_COPIES} onClick={addCopy}><Plus/>Add another copy</Button>
      <p className="draft-help">They get the documents by email and can’t sign or change anything.{emailOff&&" Email is switched off in this workspace, so you pass on their link yourself after sending."}</p>
    </section>}
    <section aria-labelledby="draft-message"><h2 id="draft-message">Message</h2>
      <div className="draft-field"><Label htmlFor="envelope-title">Envelope name</Label><Input id="envelope-title" maxLength={160} placeholder="Filled in from your first file" value={draft.title} onChange={event=>onTitle(event.target.value)} {...problem("envelope-title")}/>{said("envelope-title")}<p className="draft-help">People see this name in their email and when they sign.</p></div>
      <div className="draft-field"><Label htmlFor="envelope-subject">Email subject <span>(optional)</span></Label><Input id="envelope-subject" autoComplete="off" maxLength={MAX_SUBJECT} placeholder={usualSubject(draft.title.trim()||"your envelope name")} value={draft.subject??""} onChange={event=>onChange({subject:event.target.value})}/><p className="draft-help">Replies to the email go to {mine?"you":"the envelope’s owner"}.</p></div>
      <div className="draft-field"><Label htmlFor="envelope-note">Note <span>(optional)</span></Label><Textarea id="envelope-note" maxLength={MAX_NOTE} placeholder="Hi, please sign by Friday. Call me with any questions." value={draft.note??""} onChange={event=>onChange({note:event.target.value})}/></div>
      <details className="draft-more" open={more||!!problems.tags||undefined}><summary><ChevronDown aria-hidden="true"/>More options</summary><div className="draft-options">
        <div className="draft-field"><Label>Remind people who haven’t signed</Label><Choice label="Remind people who haven’t signed" value={days} onChange={value=>onChange({lifecycle:{...draft.lifecycle,reminder_days:Number(value)}})} options={reminders.some(option=>option.value===days)?reminders:[...reminders,{value:days,label:`Every ${days} days`}]}/>{emailOff&&<p className="draft-help">Email is switched off in this workspace, so nobody is reminded for now.</p>}</div>
        <div className="draft-field"><Label htmlFor="folder">Folder</Label><Input id="folder" autoComplete="off" maxLength={60} placeholder="Client contracts" value={draft.folder} onChange={event=>onChange({folder:event.target.value})}/></div>
        <div className="draft-field"><Label htmlFor="tags">Tags</Label><Input id="tags" autoComplete="off" placeholder="sales, renewal" value={draft.tags.join(",")} onChange={event=>onChange({tags:event.target.value.split(",")})} {...problem("tags")}/>{said("tags")}</div>
      </div></details>
    </section>
  </div>;
}
