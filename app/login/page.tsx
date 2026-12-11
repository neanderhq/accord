"use client";

import { useEffect,useRef,useState } from "react";
import Link from "next/link";
import { api,ErrorNotice } from "@/components/app-kit";
import { AuthFrame } from "@/components/auth-frame";
import { managedSignInError,recoverStaff,staffProof } from "@/lib/managed-auth-client";
import { withLoginTimeout } from "@/lib/login-feedback";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card,CardHeader,CardDescription,CardContent } from "@/components/ui/card";

export default function Page(){
  const [email,setEmail]=useState(""),[password,setPassword]=useState("");
  const [mode,setMode]=useState<"login"|"staff"|"setup">("login");
  const [company,setCompany]=useState(""),[name,setName]=useState(""),[code,setCode]=useState("");
  const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[status,setStatus]=useState("");
  const emailRef=useRef<HTMLInputElement>(null);
  const titleRef=useRef<HTMLHeadingElement>(null);
  const errorRef=useRef<HTMLDivElement>(null);
  const restoreFocus=useRef(false);
  const setup=mode==="setup";
  useEffect(()=>{
    const link=new URL(location.href),code=link.searchParams.get("oobCode");
    if(!code)return;
    const continuation=URL.parse(link.searchParams.get("continueUrl")??"");
    if(link.searchParams.get("entry")!=="setup"&&continuation?.href!==`${link.origin}/login?entry=setup`)return;
    history.replaceState(null,"",link.pathname);
    queueMicrotask(()=>{
      restoreFocus.current=true;
      setMode("setup");
      setCode(code);
    });
  },[]);
  useEffect(()=>{
    if(!restoreFocus.current)return;
    restoreFocus.current=false;
    titleRef.current?.focus();
  },[mode,code]);
  useEffect(()=>{
    if(error&&setup)errorRef.current?.focus();
  },[error,setup]);
  function toggle(next:typeof mode){restoreFocus.current=true;setMode(current=>current===next?"login":next);setCode("");setError(null);setStatus("");}

  return <AuthFrame footerLeading={<Link className="auth-link" href="/settings">Setup Guide →</Link>}>
    <Card>
      <CardHeader>
        <h1 ref={titleRef} tabIndex={-1} data-slot="card-title">{setup?"Set up your company":mode==="staff"?"Set up staff sign-in":"Welcome back"}</h1>
        <CardDescription>{setup?(code?"Enter the email that received the link and create your admin password.":"Use the email address you published with in Neander."):mode==="staff"?"Use the email address already on your company’s staff list.":"Sign in to your company workspace."}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="form-stack" onSubmit={async event=>{
          event.preventDefault();setBusy(true);setError(null);setStatus("");
          try{
            if(setup){
              const body=code?{action:"claim",email,company,name,password,code}:{action:"request-link",email};
              await withLoginTimeout(signal=>api("/api/company-setup",{method:"POST",signal,body:JSON.stringify(body)}));
              if(!code){setStatus("If this is the publisher’s address, check your email for a sign-in link.");return;}
              location.assign("/");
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
            location.assign("/");
          }catch(error){setError(managedSignInError(error));}finally{setBusy(false);}
        }}>
          {setup&&code&&<>
            <div className="auth-field"><Label htmlFor="company">Company name</Label><Input id="company" required maxLength={100} value={company} onChange={e=>setCompany(e.target.value)}/></div>
            <div className="auth-field"><Label htmlFor="name">Your name</Label><Input id="name" required maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></div>
          </>}
          <div className="auth-field"><Label htmlFor="email">Email address</Label><Input ref={emailRef} id="email" type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/></div>
          {(!setup||code)&&<div className="auth-field">
            <div className="auth-label-row">
              <Label htmlFor="password">Password</Label>
              {!setup&&<button type="button" className="auth-link" disabled={busy} onClick={async()=>{
                setError(null);setStatus("");
                if(!email||!emailRef.current?.validity.valid){setError("Enter a valid email address before requesting password recovery.");emailRef.current?.focus();return;}
                setBusy(true);
                try{await recoverStaff(email);setStatus("If this address has a managed account, check its inbox for recovery instructions.");}
                catch(error){setError(managedSignInError(error));}finally{setBusy(false);}
              }}>Forgot password?</button>}
            </div>
            <Input id="password" type="password" autoComplete={mode==="login"?"current-password":"new-password"} minLength={mode==="login"?undefined:12} maxLength={128} required value={password} onChange={e=>setPassword(e.target.value)}/>
          </div>}
          {error&&<div className="auth-error" ref={errorRef} tabIndex={-1}><ErrorNotice error={error}/></div>}
          {status&&<p role="status" className="text-sm">{status}</p>}
          <Button size="lg" disabled={busy}>{busy?"Checking…":setup?(code?"Create company and admin":"Send sign-in link"):mode==="staff"?"Continue with work email":"Sign in"}</Button>
        </form>
        <div className="auth-secondary form-stack">
          <Button type="button" variant="secondary" disabled={busy} onClick={()=>toggle("setup")}>{setup?"Back to sign in":"Set up a new company"}</Button>
          {!setup&&<Button type="button" variant="ghost" disabled={busy} onClick={()=>toggle("staff")}>{mode==="staff"?"Back to sign in":"Set up staff sign-in"}</Button>}
        </div>
      </CardContent>
    </Card>
  </AuthFrame>;
}
