"use client";

import { use,useState } from "react";
import { AuthFrame } from "@/components/auth-frame";
import { api } from "@/lib/client-api";
import { managedSignInError,staffProof } from "@/lib/managed-auth-client";

export default function Page({params}:{params:Promise<{token:string}>}){
  const {token}=use(params);
  const [email,setEmail]=useState(""),[name,setName]=useState(""),[password,setPassword]=useState("");
  const [error,setError]=useState<string|null>(null),[status,setStatus]=useState(""),[busy,setBusy]=useState(false);
  return <AuthFrame title="Accept your invitation" description="Use the email address that received the invitation. If you already have a managed sign-in, use your existing password.">
    <form data-auth-form="" onSubmit={async event=>{
      event.preventDefault();setBusy(true);setError(null);setStatus("");
      try{
        const proof=await staffProof(email,password,true);
        if(!proof.idToken){setStatus("Verification email requested. Confirm your email and return here to accept the invitation.");return;}
        await api("/api/account/invite",{method:"POST",body:JSON.stringify({token,name,idToken:proof.idToken})});
        location.assign("/");
      }catch(error){setError(managedSignInError(error));}finally{setBusy(false);}
    }}>
      <div data-auth-field=""><label htmlFor="name">Your name</label><input id="name" autoComplete="name" maxLength={100} required value={name} onChange={e=>setName(e.target.value)}/></div>
      <div data-auth-field=""><label htmlFor="invite-email">Invited email address</label><input id="invite-email" autoComplete="username" type="email" required value={email} onChange={e=>setEmail(e.target.value)}/></div>
      <div data-auth-field=""><label htmlFor="password">Password</label><input id="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={password} onChange={e=>setPassword(e.target.value)}/></div>
      {error&&<p data-auth-message="error" role="alert">{error}</p>}
      {status&&<p data-auth-message="notice" role="status">{status}</p>}
      <button data-action="primary" disabled={busy} aria-busy={busy}>{busy?"Checking…":"Continue to workspace"}</button>
    </form>
  </AuthFrame>;
}
