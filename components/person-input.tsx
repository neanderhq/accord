"use client";
import { useEffectEvent,useId,useLayoutEffect,useRef,useState,type ComponentProps } from "react";
import { api } from "./app-kit";
import { Input } from "./ui/input";

export type Contact={id:string;name:string;email:string};
/** The saved contacts, asked for when somebody first types a person. Without them the fields work as usual. */
export function useContacts() {
  const [contacts,setContacts]=useState<Contact[]>([]),asked=useRef(false);
  return {contacts,load:()=>{if(asked.current)return;asked.current=true;api<Contact[]>("/api/manage/contacts").then(next=>{if(Array.isArray(next))setContacts(next);}).catch(()=>{asked.current=false;});}};
}
const MOST=6;
/** Contacts whose name, a word of it, or email address begins with what is typed. */
export function matchContacts(contacts:Contact[],typed:string,taken:string[]) {
  const text=typed.trim().toLowerCase(),used=new Set(taken.map(email=>email.trim().toLowerCase()));
  const fits=(contact:Contact)=>!text||contact.email.toLowerCase().startsWith(text)||contact.name.toLowerCase().startsWith(text)||contact.name.toLowerCase().split(/\s+/).some(word=>word.startsWith(text));
  const found:Contact[]=[];
  for(const contact of contacts){if(!used.has(contact.email.toLowerCase())&&fits(contact))found.push(contact);if(found.length===MOST)break;}
  return found;
}
/** A name or email field that offers saved contacts. Choosing one fills in both. */
export function PersonInput({contacts,taken,value,onType,onPick,onFocus,...props}:{contacts:Contact[];taken:string[];value:string;onType:(value:string)=>void;onPick:(contact:Contact)=>void}&Omit<ComponentProps<typeof Input>,"value"|"onChange">) {
  const [open,setOpen]=useState(false),[at,setAt]=useState(-1),list=useId(),found=open?matchContacts(contacts,value,taken):[],shown=found.length>0;
  const show=(next:boolean)=>{setOpen(next);setAt(-1);};
  const pick=(contact:Contact)=>{show(false);onPick(contact);};
  // Escape closes the list first, and the drawer only the next time. A layout effect, so that it listens from the moment the list is drawn.
  const escape=useEffectEvent((event:KeyboardEvent)=>{if(event.key!=="Escape")return;event.preventDefault();event.stopImmediatePropagation();show(false);});
  useLayoutEffect(()=>{if(!shown)return;const listen=(event:KeyboardEvent)=>escape(event);window.addEventListener("keydown",listen,true);return()=>window.removeEventListener("keydown",listen,true);},[shown]);
  return <div className="suggest">
    <Input {...props} role="combobox" aria-autocomplete="list" aria-expanded={shown} aria-controls={shown?list:undefined} aria-activedescendant={at>=0&&found[at]?`${list}-${at}`:undefined} autoComplete="off" value={value}
      onFocus={onFocus} onBlur={()=>show(false)} onChange={event=>{onType(event.target.value);setOpen(!!event.target.value.trim());setAt(-1);}}
      onKeyDown={event=>{
        if(event.nativeEvent.isComposing)return;
        if(event.key==="ArrowDown"||event.key==="ArrowUp"){event.preventDefault();if(!shown)return show(true);const step=event.key==="ArrowDown"?1:-1;setAt(old=>old<0?(step>0?0:found.length-1):(old+step+found.length)%found.length);}
        else if(event.key==="Enter"&&shown&&found[at]){event.preventDefault();pick(found[at]);}
      }}/>
    {shown&&<ul id={list} role="listbox" aria-label="Saved contacts">{found.map((contact,index)=><li key={contact.id} id={`${list}-${index}`} role="option" aria-selected={index===at} onPointerDown={event=>event.preventDefault()} onClick={()=>pick(contact)}><b>{contact.name}</b><small>{contact.email}</small></li>)}</ul>}
  </div>;
}
