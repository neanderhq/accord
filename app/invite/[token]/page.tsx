"use client";

import { use,useState } from "react";
import { AuthFrame } from "@/components/auth-frame";
import { api,ErrorNotice } from "@/components/app-kit";
import { managedSignInError,staffProof } from "@/lib/managed-auth-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card,CardContent,CardDescription,CardHeader } from "@/components/ui/card";

export default function Page({params}:{params:Promise<{token:string}>}){
  const {token}=use(params);
  const [email,setEmail]=useState(""),[name,setName]=useState(""),[password,setPassword]=useState("");
  const [error,setError]=useState<string|null>(null),[status,setStatus]=useState(""),[busy,setBusy]=useState(false);
  return <AuthFrame><Card>
    <CardHeader><h1 data-slot="card-title">Accept your invitation</h1><CardDescription>Use the email address that received the invitation. If you already have a managed sign-in, use your existing password.</CardDescription></CardHeader>
    <CardContent><form className="form-stack" onSubmit={async event=>{
      event.preventDefault();setBusy(true);setError(null);setStatus("");
      try{
        const proof=await staffProof(email,password,true);
        if(!proof.idToken){setStatus("Verification email requested. Confirm your email and return here to accept the invitation.");return;}
        await api("/api/account/invite",{method:"POST",body:JSON.stringify({token,name,idToken:proof.idToken})});
        location.assign("/");
      }catch(error){setError(managedSignInError(error));}finally{setBusy(false);}
    }}>
      <div className="auth-field"><Label htmlFor="name">Your name</Label><Input id="name" autoComplete="name" maxLength={100} required value={name} onChange={e=>setName(e.target.value)}/></div>
      <div className="auth-field"><Label htmlFor="invite-email">Invited email address</Label><Input id="invite-email" autoComplete="username" type="email" required value={email} onChange={e=>setEmail(e.target.value)}/></div>
      <div className="auth-field"><Label htmlFor="password">Password</Label><Input id="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={password} onChange={e=>setPassword(e.target.value)}/></div>
      <ErrorNotice error={error}/>
      {status&&<p role="status" className="text-sm">{status}</p>}
      <Button size="lg" disabled={busy}>{busy?"Checking…":"Continue to workspace"}</Button>
    </form></CardContent>
  </Card></AuthFrame>;
}
