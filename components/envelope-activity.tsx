"use client";
import { useEffect,useRef,useState } from "react";
import { formatSecondUtc } from "@/lib/dates";
import type { ActivityPage } from "@/lib/ui-types";
import { api,ApiError,ErrorNotice } from "./app-kit";
import { Button } from "./ui/button";

export function EnvelopeActivity({id,initial}:{id:string;initial:ActivityPage}) {
  const [activity,setActivity]=useState<ActivityPage|null>(initial);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState<Error|null>(null);
  const [status,setStatus]=useState("");
  const request=useRef<AbortController|null>(null);
  const list=useRef<HTMLUListElement>(null);
  useEffect(()=>()=>request.current?.abort(),[]);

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

  return <>
      {activity?.nextActivityCursor&&<Button type="button" variant="outline" className="mb-4" aria-disabled={loading} onClick={loadOlder}>{loading?"Loading older activity…":"Load older activity"}</Button>}
      <span className="sr-only" role="status">{loading?"Loading older activity":status}</span>
      <ErrorNotice error={error}/>
      {activity&&<>
        <ul ref={list} tabIndex={-1} className="audit-list" aria-label="Envelope activity">{activity.events.map(v=><li key={v.id}><strong>{v.event.replaceAll("_"," ")}</strong><span>{v.actor}</span><time dateTime={v.created_at} title={new Date(v.created_at).toISOString()}>{formatSecondUtc(v.created_at)}</time></li>)}</ul>
        {!activity.events.length&&<p>No recorded activity yet.</p>}
      </>}
  </>;
}
