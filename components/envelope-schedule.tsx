"use client";
import { useEffect,useRef,useState } from "react";
import { ErrorNotice } from "./app-kit";
import { counted } from "@/lib/utils";
import type { EnvelopeView } from "@/lib/ui-types";
import { AlertDialog,AlertDialogAction,AlertDialogCancel,AlertDialogContent,AlertDialogDescription,AlertDialogFooter,AlertDialogHeader,AlertDialogTitle } from "./ui/alert-dialog";
import { Button } from "./ui/button";
import { DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

type Lifecycle=EnvelopeView["lifecycle"];
export type ScheduleChange={reminderDays?:number;retentionDays?:number};
export const utcMinute=(date:string)=>`${new Date(date).toISOString().replace("T"," ").slice(0,16)} UTC`;
// The scheduler waits three days when an envelope has no setting of its own.
const reminderDays=(lifecycle:Lifecycle)=>lifecycle?.reminder_days??3;

export function EnvelopeScheduleValues({lifecycle}:{lifecycle:Lifecycle}){
 const days=reminderDays(lifecycle);
 return <dl className="envelope-schedule"><dt>Reminder</dt><dd>{days?`After ${counted(days,"day")}`:"Off"}</dd><dt>Retention date</dt><dd>{lifecycle?.retention_at?utcMinute(lifecycle.retention_at):<span className="text-muted-foreground">Not set</span>}</dd></dl>;
}

// Mounted inside the dialog, so each opening starts from the saved values.
function ScheduleFields({lifecycle,busy,error,onDirty,onCancel,onSave}:{lifecycle:Lifecycle;busy:boolean;error:Error|null;onDirty:(dirty:boolean)=>void;onCancel:()=>void;onSave:(change:ScheduleChange)=>void}){
 const [initial]=useState(()=>({reminder:String(reminderDays(lifecycle)),retention:lifecycle?.retention_at?String(Math.min(3650,Math.max(1,Math.ceil((Date.parse(lifecycle.retention_at)-Date.now())/86400000)))):""}));
 const [values,setValues]=useState(initial),{reminder,retention}=values;
 const changed=(next:typeof initial)=>next.reminder!==initial.reminder||next.retention!==initial.retention,dirty=changed(values);
 // Report from the edit itself, so an Escape right behind it still asks.
 function edit(part:Partial<typeof initial>){const next={...values,...part};setValues(next);onDirty(changed(next));}
 // Send only what changed: saving retention restarts its count from today.
 return <form className="form-stack" onSubmit={event=>{event.preventDefault();if(dirty)onSave({...(reminder!==initial.reminder?{reminderDays:Number(reminder)}:{}),...(retention!==initial.retention?{retentionDays:Number(retention)}:{})});}}>
  <div className="settings-field"><Label htmlFor="reminder-days">Reminder days</Label><Input id="reminder-days" type="number" required min={0} max={30} disabled={busy} aria-describedby="reminder-days-help" value={reminder} onChange={event=>edit({reminder:event.target.value})}/><p id="reminder-days-help" className="field-help">0 turns reminders off. They go out only while an envelope waits for signatures, so a finished envelope sends none.</p></div>
  <div className="settings-field"><Label htmlFor="retention-days">Retention days</Label><Input id="retention-days" type="number" required={!!initial.retention} min={1} max={3650} placeholder="e.g. 365" disabled={busy} aria-describedby="retention-days-help" value={retention} onChange={event=>edit({retention:event.target.value})}/><p id="retention-days-help" className="field-help">{lifecycle?.archived_at?"This envelope is already archived, and restoring it clears the date.":"Counted from today. The envelope then moves to Archived; nothing is deleted."}</p></div>
  <ErrorNotice error={error}/>
  <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button><Button disabled={busy||!dirty}>{busy?"Saving…":"Save"}</Button></DialogFooter>
 </form>;
}

export function EnvelopeScheduleDialog({discard,onDiscardChange,onDiscardClosed,onClose,onClosed,...fields}:React.ComponentProps<typeof ScheduleFields>&{discard:boolean;onDiscardChange:(open:boolean)=>void;onDiscardClosed:()=>void;onClose:()=>void;onClosed:()=>void}){
 const returnTo=useRef<HTMLElement|null>(null);
 useEffect(()=>{if(discard)returnTo.current=document.activeElement as HTMLElement;},[discard]);
 return <DialogContent className="envelope-confirmation sm:max-w-md" closeDisabled={fields.busy} onCloseAutoFocus={onClosed}>
  <DialogHeader><DialogTitle>Edit reminder and retention</DialogTitle><DialogDescription>These settings apply to this envelope only. Signed originals are always kept.</DialogDescription></DialogHeader>
  <ScheduleFields {...fields}/>
  <AlertDialog open={discard} onOpenChange={onDiscardChange}><AlertDialogContent onCloseAutoFocus={event=>{event.preventDefault();onDiscardClosed();returnTo.current?.focus({preventScroll:true});}}><AlertDialogHeader><AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle><AlertDialogDescription>The reminder and retention settings stay as they were.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Keep editing</AlertDialogCancel><AlertDialogAction onClick={onClose}>Discard changes</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
 </DialogContent>;
}
