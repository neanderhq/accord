"use client";
import { Link2 } from "lucide-react";

import { useEffect, useState } from "react";
import { api, ErrorNotice } from "./app-kit";
import { useNewest,useSavingGuard } from "./navigation-guard";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

type Template={id:string;name:string;roles:unknown[]};
type Publication={id:string;template_id:string;template_name:string;title:string;active:boolean;publisher_active:boolean;titleHint?:string};

export function PublishedSigningLinks({templates,emailOff}:{templates:Template[];emailOff:boolean}) {
  const [links,setLinks]=useState<Publication[]>([]);
  const [templateId,setTemplateId]=useState("");
  const [title,setTitle]=useState("");
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState<Error|null>(null);
  const url="/api/manage/signing-links";
  const newest=useNewest();useSavingGuard(busy);
  useEffect(()=>{const latest=newest();api<Publication[]>(url).then(next=>{if(latest())setLinks(next);}).catch(e=>{if(latest())setError(e);});},[newest]);
  const choices=templates.filter(template=>template.roles.length===1);
  async function change(body:unknown,message:string){
    setBusy(true);setError(null);setNotice("");
    try{const next=await api<Publication[]>(url,{method:"POST",body:JSON.stringify(body)});newest();setLinks(next);setNotice(message);}
    catch(err){setError(err as Error);}finally{setBusy(false);}
  }
  return <Card><CardHeader><CardTitle>Self-service signing links</CardTitle><p className="card-subtitle">A public link that creates a new envelope for each visitor after they verify their email.</p></CardHeader>
    <CardContent className="form-stack">
      {emailOff?<p className="text-sm text-muted-foreground">Visitors confirm their email address before they sign, so this needs email. Email is off in this workspace. You can publish a link once it is on.</p>:!choices.length&&<p className="text-sm text-muted-foreground">Needs a template with one signer.</p>}
      {!emailOff&&!!choices.length&&<form className="form-stack" onSubmit={event=>{
        event.preventDefault();void change({action:"publish",templateId,title},"Signing link published.");
      }}>
        <Label htmlFor="public-template">Signing link template</Label>
        <select id="public-template" className="h-(--control) w-full rounded-md border bg-background px-3" required disabled={busy} value={templateId} onChange={event=>setTemplateId(event.target.value)}>
          <option value="">Choose a template</option>
          {choices.map(template=><option key={template.id} value={template.id}>{template.name}</option>)}
        </select>
        <Label htmlFor="public-title">Public title</Label>
        <Input id="public-title" disabled={busy} required maxLength={120} value={title} onChange={event=>setTitle(event.target.value)}/>
        <Button disabled={busy||!templateId||!title.trim()}><Link2/>Publish signing link</Button>
      </form>}
      {links.map(link=>{
        const startPath=`/start/${link.id}${link.titleHint?`?hint=${link.titleHint}`:""}`;
        return <div key={link.id} className="form-stack rounded-md border p-3">
        <strong className="break-words">{link.title}</strong>
        <p className="text-sm text-muted-foreground">{link.template_name} · {link.active?(link.publisher_active?emailOff?"Published, but nobody can finish it while email is off":"Published":"Publisher inactive"):"Disabled"}</p>
        {link.active&&link.publisher_active&&<a className="break-all text-sm text-primary underline" href={startPath} target="_blank" rel="noreferrer">{typeof location!=="undefined"?location.origin:""}{startPath}</a>}
        {link.active&&<Button variant="outline" disabled={busy} onClick={()=>void change({action:"disable",linkId:link.id},"Signing link disabled.")}>Disable signing link</Button>}
      </div>;})}
      <ErrorNotice error={error}/>
      <p role="status" className="text-sm text-muted-foreground">{notice}</p>
    </CardContent>
  </Card>;
}
