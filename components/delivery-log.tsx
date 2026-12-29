"use client";
import { useState,type MouseEvent } from "react";
import { useSearchParams } from "next/navigation";
import { formatMinute } from "@/lib/dates";
import { deliveryText } from "@/lib/delivery-text";
import { replaceAddress,withDeliveryLog } from "@/lib/envelope-address";
import { StatusBadge } from "./app-kit";
import Link from "./workspace-link";
import { Button } from "./ui/button";
import { useEnvelopeDrawer } from "./use-envelope-drawer";
import { Tabs,TabsContent,TabsList,TabsTrigger } from "./ui/tabs";
import { Table,TableBody,TableCell,TableHead,TableHeader,TableRow } from "./ui/table";

type Delivery={id:string;envelope_id:string|null;title?:string|null;name?:string|null;email?:string|null;kind:string;status:string;attempts:number;last_error:string|null;created_at:string};
type Event={id:string;event:string;envelope_id:string;title?:string|null;status:string;attempts:number;last_error:string|null;created_at:string};
export type DeliveryLog={mail:Delivery[];mailAttempts:{id:string;job_id:string;status:string;detail:string;created_at:string}[];webhooks:Event[];webhookAttempts:{id:string;event_id:string;status:string;created_at:string}[]};
const mailKinds:Record<string,string>={signing_request:"Request to sign",link_reissue:"New link to sign",reminder:"Reminder",completion_copy:"Signed copy",external_completion_copy:"Signed copy",sent_copy:"Copy of what was sent",signing_cancelled:"No signature needed",sender_notification:"News for the sender",staff_invite:"Invitation to the workspace",signing_start_verification:"Email check for a signing link"};
const kindText=(kind:string)=>mailKinds[kind]??kind.replaceAll("_"," ").replace(/^./,letter=>letter.toUpperCase());
const tone=(status:string)=>["sent","delivered","accepted","provider_accepted","succeeded","success"].includes(status)?"completed":["failed","dead","exhausted"].includes(status)?"declined":["cancelled","qa_blocked"].includes(status)?"voided":"sent";
/** What the technical answer means for the person who reads it. */
const details:Record<string,string>={
  "Neander managed email is not provisioned":"Goes out when email is turned on.","Not delivered yet":"It is next in line.","Waiting for earlier recipient":"Goes out when it is their turn.","Request no longer eligible":"Not needed any more.",
  "Accepted by SES; inbox delivery unverified":"The mail service took it.","SES throttled the request":"The mail service was busy.","SES outcome unknown; automatic resend stopped":"The mail service didn’t answer, so it may have arrived.",
  "Worker interrupted; reconcile with provider before any resend":"Sending was interrupted, so it may have arrived.","Worker could not finalize this delivery; reconcile before resend":"Sending was interrupted, so it may have arrived.",
};
type Kind="mail"|"webhook";
type LogProps={log:DeliveryLog|undefined;role:string;busy:boolean;onRetry:(kind:Kind,id:string)=>void};
type OpenEnvelope=(event:MouseEvent<HTMLAnchorElement>,target:{kind:"detail";id:string})=>void;
const EnvelopeLink=({id,title,onOpen}:{id:string|null;title?:string|null;onOpen?:OpenEnvelope})=>id&&title?<Link className="underline underline-offset-3" href={`/envelopes/${id}`} onClick={event=>onOpen?.(event,{kind:"detail",id})}>{title}</Link>:<span className="text-muted-foreground">—</span>;
/** The page: the address names the list, and envelopes open over it. */
export function DeliveryLogPage({onChanged,...props}:LogProps&{onChanged:()=>void}) {
  const named:Kind=useSearchParams()?.get("log")==="webhooks"?"webhook":"mail",[shown,setShown]=useState<{tab:Kind;named:Kind;moved:boolean}>({tab:named,named,moved:false});
  if(shown.named!==named)setShown({tab:named,named,moved:true});
  // What was done in the drawer may have sent another email.
  const {open,drawer}=useEnvelopeDrawer({home:".delivery-tabs [aria-selected=true]",onClosed:onChanged});
  return <><SettingsDeliveryLog {...props} tab={shown.tab} moved={shown.moved} onOpen={open} onTab={tab=>{setShown(old=>({...old,tab,moved:true}));replaceAddress(withDeliveryLog(location.href,tab==="webhook"));}}/>{drawer}</>;
}
export function SettingsDeliveryLog({log,role,busy,onRetry,tab="mail",moved=false,onTab,onOpen}:LogProps&{tab?:Kind;moved?:boolean;onTab?:(tab:Kind)=>void;onOpen?:OpenEnvelope}) {
  const enter=(back:boolean)=>moved?back?"back":"forward":undefined,waitsForMail=log?.mail.some(job=>job.status==="not_configured");
  const retry=(kind:Kind,item:{id:string;status:string;attempts:number},what:string)=>role!=="admin"?<span className="text-muted-foreground">Admin only</span>:["retry","failed"].includes(item.status)&&item.attempts<5?<Button size="sm" variant="outline" disabled={busy} aria-label={`Retry ${what}`} onClick={()=>onRetry(kind,item.id)}>Retry</Button>:<span className="text-muted-foreground" aria-hidden="true">—</span>;
  const status=(item:{status:string;last_error:string|null})=><><StatusBadge tone={tone(item.status)}>{deliveryText(item.status)}</StatusBadge>{/* The badge says it, and the line above the list says the rest once. */}{item.last_error&&item.status!=="not_configured"&&<small className="delivery-detail">{details[item.last_error]??item.last_error}</small>}</>;
  return <Tabs value={tab} onValueChange={next=>onTab?.(next as Kind)} className="delivery-tabs">
    <div className="delivery-head"><TabsList className="envelope-tabs" aria-label="What was sent"><TabsTrigger value="mail">Email</TabsTrigger><TabsTrigger value="webhook">Webhooks</TabsTrigger></TabsList>
      <p>{tab==="mail"?`The last 200 emails, newest first.${waitsForMail?" What is waiting goes out when email is turned on.":""}`:"The last 200 events sent to your webhook endpoint, newest first."}</p></div>
    <TabsContent value="mail" forceMount tabIndex={-1}><div className="settings-card" data-panel-enter={enter(true)}><div className="overflow-auto"><Table className="settings-table delivery-table"><TableHeader><TableRow><TableHead>Email</TableHead><TableHead>Envelope</TableHead><TableHead>Status</TableHead><TableHead>Created</TableHead><TableHead><span className="sr-only">Retry</span></TableHead></TableRow></TableHeader><TableBody>
      {log?.mail.map(job=><TableRow key={job.id}><TableCell><span className="font-medium">{kindText(job.kind)}</span>{(job.name||job.email)&&<small className="delivery-detail">To {job.name&&job.email?`${job.name}, ${job.email}`:job.name||job.email}</small>}</TableCell><TableCell className="delivery-envelope"><EnvelopeLink id={job.envelope_id} title={job.title} onOpen={onOpen}/></TableCell><TableCell>{status(job)}</TableCell><TableCell className="whitespace-nowrap text-muted-foreground">{formatMinute(job.created_at)}</TableCell><TableCell>{retry("mail",job,`${kindText(job.kind)} to ${job.name??job.email??"this person"}`)}</TableCell></TableRow>)}
      {log?.mail.length===0&&<TableRow><TableCell colSpan={5} className="text-muted-foreground">No mail deliveries yet.</TableCell></TableRow>}</TableBody></Table></div></div></TabsContent>
    <TabsContent value="webhook" forceMount tabIndex={-1}><div className="settings-card" data-panel-enter={enter(false)}><div className="overflow-auto"><Table className="settings-table delivery-table"><TableHeader><TableRow><TableHead>Event</TableHead><TableHead>Envelope</TableHead><TableHead>Status</TableHead><TableHead>Created</TableHead><TableHead><span className="sr-only">Retry</span></TableHead></TableRow></TableHeader><TableBody>
      {log?.webhooks.map(event=><TableRow key={event.id}><TableCell className="font-medium">{event.event}</TableCell><TableCell className="delivery-envelope"><EnvelopeLink id={event.envelope_id} title={event.title} onOpen={onOpen}/></TableCell><TableCell>{status(event)}</TableCell><TableCell className="whitespace-nowrap text-muted-foreground">{formatMinute(event.created_at)}</TableCell><TableCell>{retry("webhook",event,event.event)}</TableCell></TableRow>)}
      {log?.webhooks.length===0&&<TableRow><TableCell colSpan={5} className="text-muted-foreground">No webhook deliveries yet.</TableCell></TableRow>}</TableBody></Table></div></div></TabsContent>
  </Tabs>;
}
