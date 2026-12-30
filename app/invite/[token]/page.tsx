"use client";

import Link from "next/link";
import { use,useEffect,useState } from "react";
import { AuthFrame } from "@/components/auth-frame";
import { AuthMessage } from "@/components/auth-message";
import { PasswordField } from "@/components/password-field";
import { api,ApiError } from "@/lib/client-api";
import { useEarlyTyping } from "@/lib/early-typing";
import { managedSignInError,staffProof } from "@/lib/managed-auth-client";

type Company={name:string;logo:string|null};
export default function Page({params}:{params:Promise<{token:string}>}){
  const {token}=use(params);
  const [email,setEmail]=useState(""),[name,setName]=useState(""),[password,setPassword]=useState("");
  const [error,setError]=useState<string|null>(null),[status,setStatus]=useState(""),[busy,setBusy]=useState(false);
  const {form,ready}=useEarlyTyping({name:setName,"invite-email":setEmail,password:setPassword});
  const [closed,setClosed]=useState<string|null>(null),[company,setCompany]=useState<Company|null>(null);
  // Say at once that a link is closed. If the check itself fails, the form still works and answers for itself.
  useEffect(()=>{let active=true;api<{company?:Company}>("/api/account/invite-check",{method:"POST",body:JSON.stringify({token})}).then(answer=>{if(active)setCompany(answer.company??null);}).catch(error=>{if(active&&error instanceof ApiError&&[404,410].includes(error.status))setClosed(error.message);});return()=>{active=false;};},[token]);
  if(closed)return <AuthFrame title="This invitation can’t be used" description={closed}><Link data-action="primary" href="/login">Go to sign in</Link></AuthFrame>;
  return <AuthFrame title="Accept your invitation" description="Use the email address that received the invitation. If you already have a managed sign-in, use your existing password.">
    {company&&<div data-auth-message="notice"><p data-company=""><span data-picture="logo" aria-hidden="true">{company.logo?<img src={company.logo} alt=""/>:company.name.trim().slice(0,1).toUpperCase()}</span><strong>{company.name}</strong></p>invites you to its workspace.</div>}
    <form ref={form} method="post" data-auth-form="" onSubmit={async event=>{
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
      <PasswordField autoComplete="new-password" minLength={12} maxLength={128} required value={password} onChange={e=>setPassword(e.target.value)}/>
      {error&&<AuthMessage>{error}</AuthMessage>}
      {status&&<AuthMessage kind="notice">{status}</AuthMessage>}
      <button data-action="primary" style={ready?undefined:{opacity:1}} disabled={busy||!ready} aria-busy={busy}>{busy?"Checking…":"Continue to workspace"}</button>
    </form>
  </AuthFrame>;
}
