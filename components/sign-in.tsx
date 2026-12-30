"use client";

import { useEffect,useRef,useState } from "react";
import { AuthFrame } from "./auth-frame";
import { AuthMessage } from "./auth-message";
import { PasswordField } from "./password-field";
import { api } from "@/lib/client-api";
import { managedSignInError,recoverStaff,staffProof } from "@/lib/managed-auth-client";
import { useEarlyTyping } from "@/lib/early-typing";
import { withLoginTimeout } from "@/lib/login-feedback";
import { parseUrl } from "@/lib/login-return";

export function SignIn({onSignedIn}:{onSignedIn:()=>void}){
  const [email,setEmail]=useState(""),[password,setPassword]=useState("");
  const [mode,setMode]=useState<"login"|"staff"|"setup">("login");
  const [company,setCompany]=useState(""),[name,setName]=useState(""),[code,setCode]=useState("");
  const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[status,setStatus]=useState("");
  const {form,ready}=useEarlyTyping({email:setEmail,password:setPassword});
  const emailRef=useRef<HTMLInputElement>(null);
  const titleRef=useRef<HTMLHeadingElement>(null);
  const errorRef=useRef<HTMLParagraphElement>(null);
  const restoreFocus=useRef(false);
  const setup=mode==="setup";
  useEffect(()=>{
    const link=new URL(location.href),code=link.searchParams.get("oobCode");
    if(!code)return;
    const continuation=parseUrl(link.searchParams.get("continueUrl")??"");
    if(link.searchParams.get("entry")!=="setup"&&continuation?.href!==`${link.origin}/login?entry=setup`)return;
    history.replaceState(null,"",link.pathname);
    queueMicrotask(()=>{
      restoreFocus.current=true;
      setMode("setup");
      setCode(code);
    });
  },[]);
  // A new installation has nobody who could sign in yet. The answer can come late, so it never replaces a form somebody already uses.
  const chosen=useRef(false),[first,setFirst]=useState(false);
  useEffect(()=>{
    let active=true;
    api<{firstCompany?:boolean}>("/api/setup").then(({firstCompany})=>{if(!active||!firstCompany||chosen.current)return;setFirst(true);setMode("setup");}).catch(()=>{/* Sign-in works without it. */});
    return()=>{active=false;};
  },[]);
  useEffect(()=>{
    if(!restoreFocus.current)return;
    restoreFocus.current=false;
    titleRef.current?.focus();
  },[mode,code]);
  useEffect(()=>{
    if(error&&setup)errorRef.current?.focus();
  },[error,setup]);
  function toggle(next:typeof mode){chosen.current=true;restoreFocus.current=true;setMode(current=>current===next?"login":next);setCode("");setError(null);setStatus("");}

  return <AuthFrame titleRef={titleRef}
    title={setup?"Set up your company":mode==="staff"?"Set up staff sign-in":"Welcome back"}
    tab={setup||mode==="staff"?undefined:"Sign in"}
    description={setup?(code?"Enter the email that received the link and create your admin password.":first?"Nobody uses this workspace yet. Enter the email address you published with in Neander, and we send you a link to begin.":"Use the email address you published with in Neander."):mode==="staff"?"Use the email address already on your company’s staff list.":"Sign in to your company workspace."}
    options={<>
      <button type="button" data-action="secondary" disabled={busy} onClick={()=>toggle("setup")}>{setup?"Back to sign in":"Set up a new company"}</button>
      {!setup&&<button type="button" data-action="secondary" disabled={busy} onClick={()=>toggle("staff")}>{mode==="staff"?"Back to sign in":"Set up staff sign-in"}</button>}
    </>}>
    <form ref={form} method="post" data-auth-form="" onInput={()=>{chosen.current=true;}} onSubmit={async event=>{
      event.preventDefault();chosen.current=true;setBusy(true);setError(null);setStatus("");
      try{
        if(setup){
          const body=code?{action:"claim",email,company,name,password,code}:{action:"request-link",email};
          await withLoginTimeout(signal=>api("/api/company-setup",{method:"POST",signal,body:JSON.stringify(body)}));
          if(!code){setStatus("If this is the publisher’s address, check your email for a sign-in link.");return;}
          onSignedIn();
          return;
        }
        const proof=await staffProof(email,password,mode!=="login");
        if(!proof.idToken){
          setStatus("Verification email requested. Open the message and confirm your email, then return here and continue.");
          return;
        }
        await withLoginTimeout(signal=>api("/api/auth/managed",{
          method:"POST",signal,body:JSON.stringify({idToken:proof.idToken}),
        }));
        onSignedIn();
      }catch(error){setError(managedSignInError(error));}finally{setBusy(false);}
    }}>
      {setup&&code&&<>
        <div data-auth-field=""><label htmlFor="company">Company name</label><input id="company" required maxLength={100} value={company} onChange={e=>setCompany(e.target.value)}/></div>
        <div data-auth-field=""><label htmlFor="name">Your name</label><input id="name" required maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></div>
      </>}
      <div data-auth-field=""><label htmlFor="email">Email address</label><input ref={emailRef} id="email" type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/></div>
      {(!setup||code)&&<PasswordField key={mode} autoComplete={mode==="login"?"current-password":"new-password"} minLength={mode==="login"?undefined:12} maxLength={128} required value={password} onChange={e=>setPassword(e.target.value)}>
        {!setup&&<button type="button" data-auth-link="" disabled={busy} onClick={async()=>{
          setError(null);setStatus("");
          if(!email||!emailRef.current?.validity.valid){setError("Enter a valid email address before requesting password recovery.");emailRef.current?.focus();return;}
          setBusy(true);
          try{await recoverStaff(email);setStatus("If this address has a managed account, check its inbox for recovery instructions.");}
          catch(error){setError(managedSignInError(error));}finally{setBusy(false);}
        }}>Forgot password?</button>}
      </PasswordField>}
      {error&&<AuthMessage ref={errorRef} tabIndex={-1}>{error}</AuthMessage>}
      {status&&<AuthMessage kind="notice">{status}</AuthMessage>}
      <button data-action="primary" style={ready?undefined:{opacity:1}} disabled={busy||!ready} aria-busy={busy}>{busy?"Checking…":setup?(code?"Create company and admin":"Send sign-in link"):mode==="staff"?"Continue with work email":"Sign in"}</button>
    </form>
  </AuthFrame>;
}
