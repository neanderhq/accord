"use client";
import { useEffect,useRef,useState } from "react";

// People and password managers fill an account form before the scripts are ready. Keep that, and only then let the form go.
export function useEarlyTyping(keep:Record<string,(value:string)=>void>){
  const form=useRef<HTMLFormElement>(null),[ready,setReady]=useState(false),fields=useRef(keep);
  useEffect(()=>{
    for(const [id,set] of Object.entries(fields.current)){
      const typed=(form.current?.elements.namedItem(id) as HTMLInputElement|null)?.value;
      if(typed)set(typed);
    }
    setReady(true);
  },[]);
  return {form,ready};
}
