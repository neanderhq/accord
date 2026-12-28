"use client";
import { useState } from "react";
import { ErrorNotice } from "./app-kit";
import { REMINDER_DAYS } from "@/lib/envelope-wizard";
import type { EnvelopeView } from "@/lib/ui-types";
import { Button } from "./ui/button";
import { DialogFooter } from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

type Lifecycle=EnvelopeView["lifecycle"];
export type ScheduleChange={reminderDays?:number;retentionDays?:number};

// Mounted inside the dialog, so each opening starts from the saved values.
export function ScheduleFields({lifecycle,busy,error,onDirty,onCancel,onSave}:{lifecycle:Lifecycle;busy:boolean;error:Error|null;onDirty:(dirty:boolean)=>void;onCancel:()=>void;onSave:(change:ScheduleChange)=>void}){
 const [initial]=useState(()=>({reminder:String(lifecycle?.reminder_days??REMINDER_DAYS),retention:lifecycle?.retention_at?String(Math.min(3650,Math.max(1,Math.ceil((Date.parse(lifecycle.retention_at)-Date.now())/86400000)))):""}));
 const [values,setValues]=useState(initial),{reminder,retention}=values;
 const changed=(next:typeof initial)=>next.reminder!==initial.reminder||next.retention!==initial.retention,dirty=changed(values);
 // Report from the edit itself, so an Escape right behind it still asks.
 function edit(part:Partial<typeof initial>){const next={...values,...part};setValues(next);onDirty(changed(next));}
 // Send only what changed: saving retention restarts its count from today.
 return <form className="form-stack" onSubmit={event=>{event.preventDefault();if(dirty)onSave({...(reminder!==initial.reminder?{reminderDays:Number(reminder)}:{}),...(retention!==initial.retention?{retentionDays:Number(retention)}:{})});}}>
  <div className="settings-field"><Label htmlFor="reminder-days">Reminder days</Label><Input id="reminder-days" type="number" required min={0} max={30} disabled={busy} aria-describedby="reminder-days-help" value={reminder} onChange={event=>edit({reminder:event.target.value})}/><p id="reminder-days-help" className="field-help">0 turns reminders off. They go out only while an envelope waits for signatures, so a finished envelope sends none.</p></div>
  <div className="settings-field"><Label htmlFor="retention-days">Retention days</Label><Input id="retention-days" type="number" required={!!initial.retention} min={1} max={3650} placeholder="e.g. 365" disabled={busy} aria-describedby="retention-days-help" value={retention} onChange={event=>edit({retention:event.target.value})}/><p id="retention-days-help" className="field-help">{lifecycle?.archived_at?"This envelope is already archived. The date still counts if you restore it.":"Counted from today. A finished envelope then moves to Archived; nothing is deleted."}</p></div>
  <ErrorNotice error={error}/>
  <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button><Button disabled={busy||!dirty}>{busy?"Saving…":"Save"}</Button></DialogFooter>
 </form>;
}
