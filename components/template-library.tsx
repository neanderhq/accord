"use client";
import { useRef,useState,useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ellipsis,FilePlus2,Pencil,Trash2,Users } from "lucide-react";
import { formatDay } from "@/lib/dates";
import type { WorkspaceView } from "@/lib/ui-types";
import { api,Choice,useWorkspace } from "./app-kit";
import { ButtonPopover } from "./button-popover";
import { useSavingGuard } from "./navigation-guard";
import { PersonInput,useContacts,type Contact } from "./person-input";
import { TaskAnswer,useTask } from "./use-task";
import { Button } from "./ui/button";
import { Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle } from "./ui/dialog";
import { DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuSeparator,DropdownMenuTrigger } from "./ui/dropdown-menu";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

type Role={recipientId:string;name:string;order:number};
export type Template={id:string;name:string;roles:Role[];owner_id:string;created_at:string;can_manage?:boolean;shares?:{id:string;name:string}[];published?:boolean};
export type Colleague={id:string;name:string;email:string;role:string};
type Assignment={roleId:string;name:string;email:string;accessCode?:string};
type Part="use"|"share"|"rename"|"delete";
/** The saved templates: use one, and for one's own share it, name it or take it away. */
export function TemplateLibrary({templates,colleagues,workspace,busy,reload,onBusy}:{templates:Template[];colleagues:Colleague[];workspace:WorkspaceView;busy:boolean;reload:()=>Promise<void>;onBusy:(busy:boolean)=>void}) {
  const router=useRouter(),{refresh}=useWorkspace(),task=useTask({onBusy}),[leaving,startLeaving]=useTransition(),off=busy||task.busy||leaving,canWrite=workspace.role!=="read-only";
  const [part,setPart]=useState<{name:Part;id:string}|null>(null),[title,setTitle]=useState(""),[name,setName]=useState(""),[people,setPeople]=useState<Assignment[]>([]);
  // The dialog keeps its template while it closes.
  const [last,setLast]=useState<Template|null>(null),chosen=templates.find(template=>template.id===part?.id)??last;
  // Sharing opens at the button of the template’s menu.
  const menus=useRef(new Map<string,HTMLButtonElement>()),at=useRef<HTMLElement|null>(null);
  useSavingGuard(task.busy||leaving);
  function open(next:Part,template:Template) {
    task.clear();setLast(template);at.current=menus.current.get(template.id)??null;setName(template.name);setTitle(`${template.name} envelope`);setPeople(template.roles.map(role=>({roleId:role.recipientId,name:"",email:""})));setPart({name:next,id:template.id});
  }
  const close=()=>{task.clear();setPart(null);};
  const post=<T,>(action:string,body:unknown)=>api<T>(`/api/manage/${action}`,{method:"POST",body:JSON.stringify(body)});
  const finish=(work:()=>Promise<string>)=>task.run("",async()=>{const done=await work();await reload();setPart(null);return done;});
  const change=(index:number,values:Partial<Assignment>)=>setPeople(old=>old.map((person,at)=>at===index?{...person,...values}:person));
  const {contacts,load}=useContacts(),suggest=(index:number)=>({contacts,onFocus:load,taken:people.filter((_,at)=>at!==index).map(person=>person.email),onPick:({name,email}:Contact)=>change(index,{name,email})});
  const shares=chosen?.shares??[],free=colleagues.filter(other=>other.id!==workspace.userId&&other.id!==chosen?.owner_id&&!shares.some(share=>share.id===other.id));
  const cancel=<Button type="button" variant="outline" disabled={off} onClick={close}>Cancel</Button>;
  return <div className="settings-card" data-task-area="" tabIndex={-1}><div className="settings-card-head"><div><h2>Templates</h2><p>Start a new envelope from a saved setup.</p></div></div>
    {!part&&<TaskAnswer task={task}/>}
    {templates.length?<ul className="template-list">{templates.map(template=><li key={template.id}><div className="template-info"><strong>{template.name}</strong><span>{template.roles.map(role=>role.name).join(", ")} · {formatDay(template.created_at)}</span>{!!template.shares?.length&&<span>Shared with {template.shares.map(share=>share.name).join(", ")}</span>}</div>
      {canWrite&&<div className="template-actions"><Button size="sm" disabled={off} onClick={()=>open("use",template)}><FilePlus2/>Use template</Button>
        {template.can_manage&&<DropdownMenu modal={false}><DropdownMenuTrigger asChild><Button ref={button=>{if(button)menus.current.set(template.id,button);else menus.current.delete(template.id);}} variant="ghost" size="icon" disabled={off} aria-label={`More for ${template.name}`}><Ellipsis/></Button></DropdownMenuTrigger><DropdownMenuContent align="end" onCloseAutoFocus={event=>{if(part)event.preventDefault();}}>
          <DropdownMenuItem onSelect={()=>open("share",template)}><Users/>Share</DropdownMenuItem><DropdownMenuItem onSelect={()=>open("rename",template)}><Pencil/>Rename</DropdownMenuItem><DropdownMenuSeparator/><DropdownMenuItem variant="destructive" onSelect={()=>open("delete",template)}><Trash2/>Delete</DropdownMenuItem>
        </DropdownMenuContent></DropdownMenu>}</div>}</li>)}</ul>
      :<p className="settings-card-empty">No templates yet. Open an envelope and choose Save as a template in its menu.</p>}
    <ButtonPopover open={part?.name==="share"} onOpenChange={next=>{if(!next)close();}} button={at} busy={off} title={`Share ${chosen?.name??"template"}`} description="Colleagues you add can make envelopes from this template. They can’t change it.">
      <div className="form-stack" data-task-area="" tabIndex={-1}>{free.length>0?<Choice label="Add a colleague" value="" disabled={off} onChange={userId=>task.run("",async()=>{await post("template-share",{templateId:chosen!.id,userId});await reload();return `${free.find(other=>other.id===userId)?.name} can use it now.`;})} options={free.map(other=>({value:other.id,label:other.name}))}/>:<p className="text-sm text-muted-foreground">{shares.length?"Everyone in the workspace has it already.":"There is nobody else in this workspace yet."}</p>}
          {shares.length?<ul className="share-list" aria-label="Shared with">{shares.map(share=><li key={share.id}><span>{share.name}</span><Button type="button" variant="ghost" size="sm" disabled={off} aria-label={`Stop sharing with ${share.name}`} onClick={()=>task.run("",async()=>{await post("template-share",{templateId:chosen!.id,userId:share.id,remove:true});await reload();return `${share.name} can’t use it any more.`;})}>Remove</Button></li>)}</ul>:<p className="text-sm text-muted-foreground">Not shared with anyone. Administrators can always use it.</p>}
          <TaskAnswer task={task}/></div>
    </ButtonPopover>
    <Dialog open={!!part&&part.name!=="share"} onOpenChange={next=>{if(!next&&!off)close();}}><DialogContent className={part?.name==="use"?undefined:"sm:max-w-md"} closeDisabled={off}>
      {part?.name==="use"&&chosen&&<><DialogHeader><DialogTitle>Use template</DialogTitle><DialogDescription>Say who takes each part.{workspace.developmentLinks?" In development, only .test addresses can be used.":""}</DialogDescription></DialogHeader>
        <form className="form-stack" onSubmit={event=>{event.preventDefault();task.run("",async()=>{const created=await post<{id:string}>("template-use",{templateId:chosen.id,title,assignments:people});void refresh(true);startLeaving(()=>router.push(`/envelopes/${encodeURIComponent(created.id)}`));});}}>
          <div className="settings-field"><Label htmlFor="use-title">Envelope name</Label><Input id="use-title" disabled={off} required maxLength={160} value={title} onChange={event=>setTitle(event.target.value)}/></div>
          {chosen.roles.map((role,index)=><fieldset key={role.recipientId} className="form-stack" disabled={off}><legend>{chosen.roles.length>1?`${index+1}. `:""}{role.name}</legend>
            <Label htmlFor={`role-name-${index}`}>Name</Label><PersonInput {...suggest(index)} id={`role-name-${index}`} required maxLength={100} value={people[index]?.name??""} onType={name=>change(index,{name})}/>
            <Label htmlFor={`role-email-${index}`}>Email</Label><PersonInput {...suggest(index)} id={`role-email-${index}`} required type="email" maxLength={200} value={people[index]?.email??""} onType={email=>change(index,{email})}/>
            <Label htmlFor={`role-code-${index}`}>Access code (optional)</Label><Input id={`role-code-${index}`} autoComplete="off" minLength={6} maxLength={64} value={people[index]?.accessCode??""} onChange={event=>change(index,{accessCode:event.target.value||undefined})}/></fieldset>)}
          <TaskAnswer task={task}/><DialogFooter>{cancel}<Button type="submit" disabled={off}>{off?"Creating…":"Create envelope"}</Button></DialogFooter></form></>}
      {part?.name==="rename"&&chosen&&<><DialogHeader><DialogTitle>Rename template</DialogTitle><DialogDescription>Envelopes that were made from it keep their names.</DialogDescription></DialogHeader>
        <form className="form-stack" onSubmit={event=>{event.preventDefault();finish(async()=>{await post("template-rename",{templateId:chosen.id,name:name.trim()});return "Template renamed.";});}}><div className="settings-field"><Label htmlFor="rename-template">Template name</Label><Input id="rename-template" autoComplete="off" disabled={off} required maxLength={120} value={name} onChange={event=>setName(event.target.value)}/></div><TaskAnswer task={task}/><DialogFooter>{cancel}<Button disabled={off||!name.trim()||name.trim()===chosen.name}>{task.busy?"Saving…":"Save name"}</Button></DialogFooter></form></>}
      {part?.name==="delete"&&chosen&&<><DialogHeader><DialogTitle>Delete {chosen.name}?</DialogTitle><DialogDescription>{shares.length?`Nobody can use it any more. It is shared with ${shares.map(share=>share.name).join(", ")}.`:"Nobody can use it any more."} Envelopes that were made from it stay. This can’t be undone.</DialogDescription></DialogHeader>
        {chosen.published&&<p className="draft-problem">People can still sign through its public link. Disable that link first.</p>}<TaskAnswer task={task}/><DialogFooter>{cancel}<Button type="button" variant="destructive" disabled={off||chosen.published} onClick={()=>finish(async()=>{await post("template-delete",{templateId:chosen.id});return `${chosen.name} was deleted.`;})}>{task.busy?"Deleting…":"Delete template"}</Button></DialogFooter></>}
    </DialogContent></Dialog>
  </div>;
}
