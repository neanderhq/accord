"use client";
import { useEffect,useRef,useState,type ReactNode } from "react";
import { ErrorNotice } from "./app-kit";

type State={busy:boolean;at:string;error:Error|null;done:ReactNode};
const idle:State={busy:false,at:"",error:null,done:null};
export type Task=State&{run:(at:string,work:()=>Promise<ReactNode|void>)=>void;fail:(error:Error)=>void;say:(done:ReactNode)=>void;clear:()=>void};
/** One change at a time. `at` names the place that shows its answer, so that it appears where the person pressed. */
export function useTask({onBusy,onSaved}:{onBusy?:(busy:boolean)=>void;onSaved?:(saved:boolean)=>void}={}):Task {
  const [state,setState]=useState(idle),working=useRef(false);
  function run(at:string,work:()=>Promise<ReactNode|void>) {
    if(working.current)return;
    const from=document.activeElement as HTMLElement|null,area=from?.closest<HTMLElement>("[data-task-area]");
    working.current=true;setState({busy:true,at,error:null,done:null});onBusy?.(true);
    void work().then(done=>({done:done??null,error:null}),(error:Error)=>({done:null,error})).then(answer=>{
      working.current=false;setState({busy:false,at,...answer});onBusy?.(false);onSaved?.(!answer.error);
      // A button that is switched off while it works loses the focus. An error takes it itself.
      if(!answer.error)requestAnimationFrame(()=>{if(document.activeElement&&document.activeElement!==document.body)return;(from?.isConnected&&!from.matches(":disabled")?from:area)?.focus({preventScroll:true});});
    });
  }
  return {...state,run,fail:error=>setState({...idle,error}),say:done=>setState({...idle,done}),clear:()=>setState(idle)};
}
/** The answer to a change. An error gets the focus, so nobody misses it. */
export function TaskAnswer({task,at=""}:{task:Task;at?:string}) {
  const region=useRef<HTMLDivElement>(null),mine=task.at===at,error=mine?task.error:null;
  useEffect(()=>{if(error)region.current?.focus();},[error]);
  return <><div ref={region} tabIndex={-1} className="task-error"><ErrorNotice error={error}/></div><div role="status" className="task-done">{mine&&task.done&&<div className="notice">{task.done}</div>}</div></>;
}
