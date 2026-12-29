"use client";
import { useEffect,useRef,useState } from "react";
import { activityRow } from "@/lib/activity-text";
import { formatSecondUtc } from "@/lib/dates";
import type { ActivityPage } from "@/lib/ui-types";
import { api,ApiError,ErrorNotice } from "./app-kit";
import { Button } from "./ui/button";
import { Table,TableBody,TableCell,TableHead,TableHeader,TableRow } from "./ui/table";

/** What happened, newest first, as a table. In a narrow place each entry is a block of its own. */
export function EnvelopeActivity({id,initial}:{id:string;initial:ActivityPage}) {
  const [activity,setActivity]=useState<ActivityPage|null>(initial);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState<Error|null>(null);
  const [status,setStatus]=useState("");
  const request=useRef<AbortController|null>(null);
  const table=useRef<HTMLTableElement>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const newest=initial.events.at(-1)?.id,seen=useRef(newest);
  // New entries join what is already shown. When they don't meet it, the list starts again rather than hide a gap.
  useEffect(()=>{
    if(seen.current===newest)return;
    seen.current=newest;
    setActivity(old=>{const at=old?.events.findIndex(entry=>entry.id===initial.events[0]?.id)??-1;return old&&at>=0?{events:[...old.events.slice(0,at),...initial.events],nextActivityCursor:old.nextActivityCursor}:initial;});
  },[newest,initial]);

  async function loadOlder() {
    if(!activity?.nextActivityCursor||request.current)return;
    const controller=new AbortController();
    request.current=controller;
    setLoading(true);
    setError(null);
    setStatus("");
    try {
      const query=new URLSearchParams({before:activity.nextActivityCursor});
      const older=await api<ActivityPage>(`/api/envelopes/${id}/activity?${query}`,{signal:controller.signal});
      if(controller.signal.aborted)return;
      if(!older.nextActivityCursor)table.current?.focus({preventScroll:true});
      setActivity({events:[...older.events,...activity.events],nextActivityCursor:older.nextActivityCursor});
      setStatus(`${older.events.length} older activity entries loaded.`);
    } catch(err) {
      if(controller.signal.aborted)return;
      if(err instanceof ApiError&&[401,403,404].includes(err.status))setActivity(null);
      setError(err as Error);
    } finally {
      request.current=null;
      if(!controller.signal.aborted)setLoading(false);
    }
  }

  const entries=activity?.events.toReversed()??[];
  return <div className="activity">
      {/* The roles stay when the rows are drawn as blocks, which would otherwise end the table for a screen reader. */}
      {entries.length>0&&<Table ref={table} role="table" tabIndex={-1} className="settings-table activity-table" aria-label="Envelope activity"><TableHeader role="rowgroup"><TableRow role="row"><TableHead role="columnheader">What happened</TableHead><TableHead role="columnheader">Who</TableHead><TableHead role="columnheader">Details</TableHead><TableHead role="columnheader">Time (UTC)</TableHead></TableRow></TableHeader>
        <TableBody role="rowgroup">{entries.map(entry=>{const {what,who,details}=activityRow(entry);return <TableRow role="row" key={entry.id}><TableCell role="cell">{what}</TableCell><TableCell role="cell">{who}</TableCell><TableCell role="cell">{details.map(detail=><span key={detail}>{detail}</span>)}</TableCell><TableCell role="cell"><time dateTime={entry.created_at} title={new Date(entry.created_at).toISOString()}>{formatSecondUtc(entry.created_at)}<span className="activity-utc"> UTC</span></time></TableCell></TableRow>;})}</TableBody></Table>}
      {activity&&!entries.length&&<p className="draft-help">No recorded activity yet.</p>}
      {activity?.nextActivityCursor&&<Button type="button" variant="outline" className="activity-more" aria-disabled={loading} onClick={loadOlder}>{loading?"Loading older activity…":"Load older activity"}</Button>}
      <span className="sr-only" role="status">{loading?"Loading older activity":status}</span>
      <ErrorNotice error={error}/>
  </div>;
}
