"use client";

import { useRef,useState } from "react";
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
  const [company,setCompany]=useState(""),[name,setName]=useState(""),[key,setKey]=useState("");
  const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[status,setStatus]=useState("");
  const emailRef=useRef<HTMLInputElement>(null);
  const setup=mode==="setup";
  function toggle(next:typeof mode){setMode(current=>current===next?"login":next);setError(null);setStatus("");}

  return <AuthFrame footerLeading={<Link className="auth-link" href="/settings">Setup Guide →</Link>}>
    <Card>
      <CardHeader>
        <h1 data-slot="card-title">{setup?"Set up your company":mode==="staff"?"Set up staff sign-in":"Welcome back"}</h1>
        <CardDescription>{setup?"Create your first administrator with verified email and your workspace setup key.":mode==="staff"?"Use the email address already on your company’s staff list.":"Sign in to your company workspace."}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="form-stack" onSubmit={async event=>{
          event.preventDefault();setBusy(true);setError(null);setStatus("");
          try{
            const proof=await staffProof(email,password,mode!=="login");
            if(!proof.idToken){
              setStatus("Verification email requested. Open the message and confirm your email, then return here and continue.");
              return;
            }
            await withLoginTimeout(signal=>api(setup?"/api/company-setup":"/api/auth/managed",{
              method:"POST",signal,body:JSON.stringify(setup?{company,name,key,idToken:proof.idToken}:{idToken:proof.idToken}),
            }));
            location.assign("/");
          }catch(error){setError(managedSignInError(error));}finally{setBusy(false);}
        }}>
          {setup&&<>
            <div className="auth-field"><Label htmlFor="company">Company name</Label><Input id="company" required maxLength={100} value={company} onChange={e=>setCompany(e.target.value)}/></div>
            <div className="auth-field"><Label htmlFor="name">Your name</Label><Input id="name" required maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></div>
          </>}
          <div className="auth-field"><Label htmlFor="email">Email address</Label><Input ref={emailRef} id="email" type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/></div>
          <div className="auth-field">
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
          </div>
          {setup&&<div className="auth-field"><Label htmlFor="setup-key">Workspace setup key</Label><Input id="setup-key" type="password" autoComplete="off" required minLength={32} maxLength={1024} value={key} onChange={e=>setKey(e.target.value)}/></div>}
          <ErrorNotice error={error}/>
          {status&&<p role="status" className="text-sm">{status}</p>}
          <Button size="lg" disabled={busy}>{busy?"Checking…":setup?"Create company and admin":mode==="staff"?"Continue with work email":"Sign in"}</Button>
        </form>
        <div className="auth-secondary form-stack">
          <Button type="button" variant="secondary" disabled={busy} onClick={()=>toggle("setup")}>{setup?"Back to sign in":"Set up a new company"}</Button>
          {!setup&&<Button type="button" variant="ghost" disabled={busy} onClick={()=>toggle("staff")}>{mode==="staff"?"Back to sign in":"Set up staff sign-in"}</Button>}
        </div>
      </CardContent>
    </Card>
  </AuthFrame>;
}
