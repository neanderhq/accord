"use client";
import { useRef,useState } from "react";
import { Button } from "./ui/button";
import { Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { SecretInput } from "./secret-input";
import { Label } from "./ui/label";
import { useWorkspace } from "./workspace-context";
import { api } from "@/lib/client-api";
import { withLoginTimeout } from "@/lib/login-feedback";
import { managedSignInError,staffProof } from "@/lib/managed-auth-client";

/** Opens over the page when a session ends. The page and everything typed on it stay until the same person signs in again. */
export function SessionEnded(){
 const {workspace,resume}=useWorkspace(),[email,setEmail]=useState(workspace.user?.email??""),[password,setPassword]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
 const passwordInput=useRef<HTMLInputElement>(null);
 async function signIn(){
  setBusy(true);setError(null);
  try{
   const proof=await staffProof(email,password,false);
   if(!proof.idToken){setError("Confirm your email address first. We sent you a new message with a link.");return;}
   await withLoginTimeout(signal=>api("/api/auth/managed",{method:"POST",signal,body:JSON.stringify({idToken:proof.idToken})}));
   await resume();
  }catch(problem){setError(managedSignInError(problem));}
  finally{setPassword("");setBusy(false);}
 }
 return <Dialog open><DialogContent className="sm:max-w-md" showCloseButton={false} onOpenAutoFocus={event=>{event.preventDefault();passwordInput.current?.focus();}}>
  <DialogHeader><DialogTitle>You were signed out</DialogTitle><DialogDescription>Sign in to continue. Your work is still here.</DialogDescription></DialogHeader>
  <form className="form-stack" onSubmit={event=>{event.preventDefault();if(!busy)void signIn();}}>
   <div className="team-field"><Label htmlFor="session-email">Email address</Label><Input id="session-email" type="email" autoComplete="username" required disabled={busy} value={email} onChange={event=>setEmail(event.target.value)}/></div>
   <div className="team-field"><Label htmlFor="session-password">Password</Label><SecretInput ref={passwordInput} id="session-password" autoComplete="current-password" required disabled={busy} value={password} onChange={event=>setPassword(event.target.value)}/></div>
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
   <DialogFooter><Button type="submit" disabled={busy}>{busy?"Signing in…":"Sign in"}</Button></DialogFooter>
  </form>
 </DialogContent></Dialog>;
}
