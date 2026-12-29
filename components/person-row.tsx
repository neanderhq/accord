"use client";
import type { ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { PersonInput,type Contact } from "./person-input";
import { Button } from "./ui/button";

type Named={name:string;email:string};
/** One person to fill in, in every list the same: name, email address, and room for two icons, of which the last one empties or removes the row.
 * `lead` stands before the name, `lock` is the first icon, and `children` are what else belongs to this person, on a line of their own. */
export function PersonRow({id,person,placeholder="Full name",suggest,problem,said,onChange,lead,lock,remove,children}:{
  id:(field:"name"|"email")=>string;person:Named;placeholder?:string;suggest:{contacts:Contact[];taken:string[];onFocus:()=>void};
  problem:(id:string)=>object;said:(id:string)=>ReactNode;onChange:(change:Partial<Named>)=>void;lead?:ReactNode;lock?:ReactNode;
  remove:{label:string;title:string;disabled?:boolean;onClick:()=>void};children?:ReactNode;
}) {
  const [name,email]=[id("name"),id("email")],pick=({name,email}:Named)=>onChange({name,email});
  return <>
    <div className="person-row" data-ordered={lead?"":undefined}>
      <div className="person-name">{lead}<div><PersonInput {...suggest} id={name} aria-label="Name" placeholder={placeholder} maxLength={100} value={person.name} onType={name=>onChange({name})} onPick={pick} {...problem(name)}/>{said(name)}</div></div>
      <div className="person-email"><PersonInput {...suggest} id={email} aria-label="Email" type="email" placeholder="Email" maxLength={200} value={person.email} onType={email=>onChange({email})} onPick={pick} {...problem(email)}/>{said(email)}</div>
      <div className="person-buttons">{lock}<Button type="button" variant="ghost" size="icon" aria-label={remove.label} title={remove.title} disabled={remove.disabled} onClick={remove.onClick}><Trash2/></Button></div>
    </div>
    {children&&<div className="person-extra">{children}</div>}
  </>;
}
