"use client";

import { useEffect, useState } from "react";
import { AuthFrame } from "./auth-frame";
import { api, ApiError } from "@/lib/client-api";

const progress:Record<string,string>={
  pending:"Verification email queued. Check your inbox in a moment.",
  processing:"Verification email is being processed.",
  provider_accepted:"Accepted by the email provider. Check your inbox or spam folder.",
  failed:"Delivery failed. Correct your address or request another email.",
  retry:"Delivery hit a temporary problem. A retry is queued.",
  uncertain:"Delivery is uncertain. Check your inbox before requesting another email.",
  verification_only:"Verification queued in this test workspace. Email delivery is off.",
  qa_blocked:"Email delivery is off for this synthetic address.",
  not_configured:"Email delivery is currently unavailable. Try again later or contact the sender.",
  disabled:"Email delivery is currently unavailable. Try again later or contact the sender.",
  cancelled:"This verification was withdrawn. Request a fresh email from an active signing link.",
  used:"Email verified. Continue in the browser where you opened the verification link.",
};

export function PublicSigning({id,titleHint}:{id:string;titleHint?:string}) {
  const [title,setTitle]=useState("");
  const [name,setName]=useState("");
  const [email,setEmail]=useState("");
  const [status,setStatus]=useState("");
  const [receipt,setReceipt]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<Error|null>(null);
  const [titleError,setTitleError]=useState<Error|null>(null);
  const [titleAttempt,setTitleAttempt]=useState(0);
  const url=`/api/public-signing/start/${id}`;
  const titleUrl=titleHint?`${url}?hint=${titleHint}`:url;
  useEffect(()=>{
    let active=true;
    api<{title:string}>(titleUrl).then(result=>{if(active)setTitle(result.title);}).catch(err=>{if(active)setTitleError(err);});
    return()=>{active=false;};
  },[titleUrl,titleAttempt]);
  async function request() {
    setBusy(true);setError(null);
    try{
      const next=await api<{status:string;receipt?:string}>(url,{method:"POST",body:JSON.stringify({name,email,retryReceipt:status==="failed"?receipt:undefined})});
      setStatus(next.status);if(next.receipt)setReceipt(next.receipt);
    }catch(err){setError(err as Error);}finally{setBusy(false);}
  }
  async function refresh() {
    setBusy(true);setError(null);
    try{setStatus((await api<{status:string}>(`/api/public-signing/status/${receipt}`)).status);}
    catch(err){setError(err as Error);}finally{setBusy(false);}
  }
  const titleBusy=titleError instanceof ApiError&&titleError.code==="SIGNING_BUSY";
  return <AuthFrame title={title||"Start signing"} description={title||titleBusy?"Enter your name and email. After you confirm your email, you’ll open your own copy for signing.":undefined}>
    {!title&&!titleError&&<p data-auth-message="notice" role="status">Opening signing link…</p>}
    {titleBusy&&<p data-auth-message="notice" role="status">The document title is temporarily unavailable. You can still request email verification.</p>}
    {titleError&&!titleBusy&&<p data-auth-message="error" role="alert">{titleError.message}</p>}
    {!title&&!titleBusy&&titleError instanceof ApiError&&titleError.status===503&&
      <button type="button" data-action="secondary" onClick={()=>{setTitleError(null);setTitleAttempt((attempt)=>attempt+1);}}>
        Try opening the link again
      </button>}
    {(title||titleBusy)&&<>
      <form data-auth-form="" onSubmit={event=>{event.preventDefault();void request();}}>
        <div data-auth-field=""><label htmlFor="public-name">Full name</label><input id="public-name" autoComplete="name" required maxLength={100} value={name} onChange={event=>setName(event.target.value)}/></div>
        <div data-auth-field=""><label htmlFor="public-email">Email address</label><input id="public-email" type="email" autoComplete="email" required maxLength={200} value={email} onChange={event=>setEmail(event.target.value)}/></div>
        {status&&<p data-auth-message="notice" role="status">{progress[status]}</p>}
        {error&&<p data-auth-message="error" role="alert">{error.message}</p>}
        <button data-action="primary" disabled={busy} aria-busy={busy}>{status==="failed"?"Request another verification email":"Request verification email"}</button>
      </form>
      {receipt&&status!=="verification_only"&&<button type="button" data-action="secondary" disabled={busy} onClick={()=>void refresh()}>Check delivery status</button>}
    </>}
  </AuthFrame>;
}

export function VerifySigning({token}:{token:string}) {
  const [error,setError]=useState<Error|null>(null);
  const [busy,setBusy]=useState(false);
  return <AuthFrame title="Confirm your email" description="Continue to create your private copy and open it for signing. This email link works once and expires after 15 minutes.">
    {error&&<p data-auth-message="error" role="alert">{error.message}</p>}
    <button type="button" data-action="primary" disabled={busy} aria-busy={busy} onClick={async()=>{
      setBusy(true);setError(null);
      try {
        const result=await api<{path:string}>(`/api/public-signing/verify/${token}`,{method:"POST"});
        location.replace(result.path);
      }catch(err){setError(err as Error);setBusy(false);}
    }}>{busy?"Opening document…":"Continue to signing"}</button>
  </AuthFrame>;
}
