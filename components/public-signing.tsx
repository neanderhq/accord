"use client";

import { useEffect, useState } from "react";
import { AuthFrame } from "./auth-frame";
import { api, ApiError, ErrorNotice } from "./app-kit";
import { StartLoader } from "./content-loader";
import { useSavingGuard } from "./navigation-guard";

const progress:Record<string,string>={
  pending:"Verification email queued. Check your inbox in a moment.",
  processing:"Verification email is being processed.",
  provider_accepted:"Accepted by the email provider. Check your inbox or spam folder.",
  failed:"Delivery failed. Correct your address or request another email.",
  retry:"Delivery hit a temporary problem. A retry is queued.",
  uncertain:"Delivery is uncertain. Check your inbox before requesting another email.",
  verification_only:"Verification queued in this test workspace. Email delivery is off.",
  qa_blocked:"No email is sent to this test address.",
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
  if(!title&&!titleError)return <StartLoader label="Opening signing link"/>;
  const titleBusy=titleError instanceof ApiError&&titleError.code==="SIGNING_BUSY";
  return <AuthFrame title={title||"Start signing"} description={title||titleBusy?"Enter your name and email. After you confirm your email, you’ll open your own copy for signing.":undefined}>
    {titleBusy&&<p role="status">The document title is temporarily unavailable. You can still request email verification.</p>}
    {!title&&!titleBusy&&titleError instanceof ApiError&&titleError.status===503&&
      <button type="button" data-action="secondary" onClick={()=>{setTitleError(null);setTitleAttempt((attempt)=>attempt+1);}}>
        Try opening the link again
      </button>}
    {(title||titleBusy)&&<>
      <form data-auth-form="" onSubmit={event=>{event.preventDefault();void request();}}>
        <div data-auth-field=""><label htmlFor="public-name">Full name</label><input id="public-name" disabled={busy} autoComplete="name" required maxLength={100} value={name} onChange={event=>setName(event.target.value)}/></div>
        <div data-auth-field=""><label htmlFor="public-email">Email address</label><input id="public-email" disabled={busy} type="email" autoComplete="email" required maxLength={200} value={email} onChange={event=>setEmail(event.target.value)}/></div>
        <button data-action="primary" disabled={busy} aria-busy={busy}>{status==="failed"?"Request another verification email":"Request verification email"}</button>
      </form>
      {status&&<p role="status">{progress[status]}</p>}
      {receipt&&status!=="verification_only"&&<button type="button" data-action="secondary" disabled={busy} onClick={()=>void refresh()}>Check delivery status</button>}
    </>}
    <ErrorNotice error={error??(titleBusy?null:titleError)}/>
  </AuthFrame>;
}

export function VerifySigning({token}:{token:string}) {
  const [error,setError]=useState<Error|null>(null);
  const [busy,setBusy]=useState(false);
  const [path,setPath]=useState("");
  const [unanswered,setUnanswered]=useState(false);
  // The link works once and its answer holds the only way into the document, so wait for it here.
  useSavingGuard(busy&&!path);
  useEffect(()=>{if(path)location.replace(path);},[path]);
  return <AuthFrame title="Confirm your email" description="Continue to create your private copy and open it for signing. This email link works once and expires after 15 minutes.">
    <button type="button" data-action="primary" disabled={busy} aria-busy={busy} onClick={async()=>{
      setBusy(true);setError(null);
      try {
        setPath((await api<{path:string}>(`/api/public-signing/verify/${token}`,{method:"POST"})).path);
      }catch(err){
        const lost=err instanceof ApiError&&(err.code==="NO_ANSWER"||unanswered&&err.code==="NO_CONNECTION");
        setUnanswered(lost);
        setError(lost?new ApiError("We couldn’t confirm that your document opened. Check your connection and try again. If this link was already used, request a new one from the signing page.",err.code,0):err as Error);setBusy(false);
      }
    }}>{busy?"Opening document…":"Continue to signing"}</button>
    <ErrorNotice error={error}/>
  </AuthFrame>;
}
