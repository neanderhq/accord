"use client";
import { useEffect,useRef,useState } from "react";
import { formatSecondUtc } from "@/lib/dates";
import type { ActivityPage } from "@/lib/ui-types";
import { api,ApiError,ErrorNotice } from "./app-kit";
import { Button } from "./ui/button";

const FEW=5;
/** What a line says beyond its name, where the name alone leaves the main thing out. */
function detail({event,data}:ActivityPage["events"][number]) {
  if(event!=="recipient_corrected")return null;
  const {from,to}=data as {from?:{name:string;email:string};to?:{name:string;email:string}};
  if(!from||!to)return null;
  return `${from.name===to.name?from.name:`${from.name} → ${to.name}`} · ${from.email===to.email?to.email:`${from.email} → ${to.email}`}`;
}
/** What happened, newest first. With `onAll` only the last few show until the person asks for the rest. */
export function EnvelopeActivity({id,initial,all=true,onAll}:{id:string;initial:ActivityPage;all?:boolean;onAll?:()=>void}) {
  const [activity,setActivity]=useState<ActivityPage|null>(initial);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState<Error|null>(null);
  const [status,setStatus]=useState("");
  const request=useRef<AbortController|null>(null);
  const list=useRef<HTMLUListElement>(null);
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
      if(!older.nextActivityCursor)list.current?.focus({preventScroll:true});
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

  const entries=activity?.events.toReversed()??[],few=!all&&(entries.length>FEW||!!activity?.nextActivityCursor);
  return <>
      {activity&&<>
        <ul ref={list} tabIndex={-1} className="audit-list" aria-label="Envelope activity">{(few?entries.slice(0,FEW):entries).map(v=><li key={v.id}><strong>{v.event.replaceAll("_"," ")}</strong>{detail(v)&&<span className="audit-detail">{detail(v)}</span>}<span>{v.actor}</span><time dateTime={v.created_at} title={new Date(v.created_at).toISOString()}>{formatSecondUtc(v.created_at)}</time></li>)}</ul>
        {!entries.length&&<p>No recorded activity yet.</p>}
        {few&&<Button type="button" variant="outline" className="activity-more" onClick={()=>{onAll?.();list.current?.focus({preventScroll:true});}}>Show all</Button>}
      </>}
      {!few&&activity?.nextActivityCursor&&<Button type="button" variant="outline" className="activity-more" aria-disabled={loading} onClick={loadOlder}>{loading?"Loading older activity…":"Load older activity"}</Button>}
      <span className="sr-only" role="status">{loading?"Loading older activity":status}</span>
      <ErrorNotice error={error}/>
  </>;
}
