"use client";
import { useEffect,useState,type FormEvent } from "react";
import { announceSignOut,api,ApiError } from "@/lib/client-api";
import { changeStaffPassword,managedSignInError } from "@/lib/managed-auth-client";
import { personName } from "@/lib/person";
import { ErrorNotice,PageHeading,useWorkspace } from "./app-kit";
import { ContentLoader } from "./content-loader";
import { InitialsAvatar } from "./initials-avatar";
import { InlineText } from "./inline-text";
import { useNewest,useSavingGuard,useUnsentGuard } from "./navigation-guard";
import { PictureSetting } from "./picture-setting";
import { SecretInput } from "./secret-input";
import { SettingRow,SettingRows } from "./setting-row";
import { Button } from "./ui/button";
import { Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle } from "./ui/dialog";
import { Label } from "./ui/label";
import { Switch } from "./ui/switch";
import { useKnown } from "./workspace-context";

type Emails={signed:boolean;finished:boolean};
const patch=(body:unknown)=>api("/api/profile",{method:"PATCH",body:JSON.stringify(body)});
const roles:Record<string,string>={admin:"Administrator",sender:"Sender","read-only":"Viewer"};

/** What belongs to the person and not to the company. Signing out is beside their name, on every page. */
export function AccountPage(){
 const {workspace}=useWorkspace();
 return <><PageHeading title="Your account" description="Only yours. Everyone else in the workspace has their own."/>
  {workspace.user&&<div className="settings-cards"><Profile/>{workspace.role!=="read-only"&&<Emails/>}<Password email={workspace.user.email}/></div>}</>;
}

/** What the others see of this person. */
function Profile(){
 const {workspace:{userId,user,role,pictures},refresh}=useWorkspace(),[dirty,setDirty]=useState(false),name=personName(user!);
 useUnsentGuard(dirty,false,"Leave without saving? Your new name will be lost.");
 async function savePicture(picture:Blob|null){
  await api("/api/profile/picture",picture?{method:"PUT",body:new File([picture],"picture.jpg",{type:picture.type})}:{method:"DELETE"});
  await refresh(true);
 }
 return <SettingRows>
  <PictureSetting id="picture" label="Picture" photo help="Shown beside your name to everyone in the workspace." picture={pictures?.[userId]} empty={<InitialsAvatar id={userId} name={name}/>} onSave={savePicture}/>
  <InlineText id="name" label="Name" help="People you ask to sign see it in their email." value={name} maxLength={100} autoComplete="name" onDirty={setDirty} onSave={async text=>{await patch({name:text});await refresh(true);}}/>
  <SettingRow id="email" label="Email" help="You sign in with this address, so it can’t be changed here.">{user!.email}</SettingRow>
  <SettingRow id="role" label="Role" help="An administrator manages it on the Team page.">{roles[role]??"Member"}</SettingRow>
 </SettingRows>;
}

const kinds:{kind:keyof Emails;label:string;help:string}[]=[
 {kind:"signed",label:"Somebody signs",help:"Each time one person has signed and others still have to."},
 {kind:"finished",label:"An envelope ends",help:"Everyone has signed, somebody declined, it expired or it was cancelled."},
];
function Emails(){
 const {workspace}=useWorkspace(),{known,remember}=useKnown<Emails>("account-emails"),off=workspace.verificationOnly;
 const [emails,setEmails]=useState<Emails|null>(known??null),[error,setError]=useState<Error|null>(null),newest=useNewest();
 useEffect(()=>{const latest=newest();api<{emails:Emails}>("/api/profile").then(({emails})=>{if(latest()){setEmails(emails);remember(emails);}}).catch(error=>{if(latest())setError(error);});},[newest,remember]);
 async function change(kind:keyof Emails,on:boolean){
  const show=(value:boolean)=>setEmails(now=>{const next={...now!,[kind]:value};remember(next);return next;});
  newest();setError(null);show(on);
  try{await patch({emails:{[kind]:on}});}catch(error){show(!on);setError(error as Error);}
 }
 return <section className="settings-card" aria-labelledby="account-emails"><div className="settings-card-head"><div><h2 id="account-emails">Emails about your envelopes</h2><p>{off?"Email is not turned on here, so nobody gets one. Your choice counts as soon as it is.":`They go to ${workspace.user!.email}.`}</p></div></div>
  {error&&<div className="settings-card-body"><ErrorNotice error={error}/></div>}
  {emails?<SettingRows inset>{kinds.map(({kind,label,help})=><SettingRow key={kind} id={`email-${kind}`} control="switch" label={label} help={help}>
   <Switch id={`email-${kind}`} aria-describedby={`email-${kind}-help`} checked={emails[kind]} onCheckedChange={on=>void change(kind,on)}/>
  </SettingRow>)}</SettingRows>:!error&&<ContentLoader label="Loading your email settings"/>}
 </section>;
}

function Password({email}:{email:string}){
 const [open,setOpen]=useState(false),[current,setCurrent]=useState(""),[next,setNext]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 useSavingGuard(busy);
 const close=()=>{if(busy)return;setOpen(false);setCurrent("");setNext("");setError("");};
 async function change(event:FormEvent){
  event.preventDefault();setBusy(true);setError("");
  try{await changeStaffPassword(email,current,next);announceSignOut();location.assign("/login");}
  catch(error){
   const code=(error as {code?:string}).code??"";
   setError(["auth/invalid-credential","auth/wrong-password"].includes(code)?"The current password is wrong. Check it and try again.":error instanceof ApiError?error.message:managedSignInError(error));setBusy(false);
  }
 }
 return <SettingRows>
  <SettingRow id="password" label="Password" help="After a change you sign in again on every device."><Button type="button" variant="outline" onClick={()=>setOpen(true)}>Change password</Button></SettingRow>
  <Dialog open={open} onOpenChange={on=>{if(!on)close();}}><DialogContent className="sm:max-w-md" closeDisabled={busy}>
   <DialogHeader><DialogTitle>Change password</DialogTitle><DialogDescription>You sign in again on every device afterwards.</DialogDescription></DialogHeader>
   <form className="form-stack" onSubmit={event=>void change(event)}>
    <div className="settings-field"><Label htmlFor="current-password">Current password</Label><SecretInput what="current password" id="current-password" autoComplete="current-password" autoFocus required maxLength={128} disabled={busy} value={current} onChange={event=>setCurrent(event.target.value)}/></div>
    <div className="settings-field"><Label htmlFor="new-password">New password</Label><SecretInput what="new password" id="new-password" autoComplete="new-password" aria-describedby="new-password-help" required minLength={12} maxLength={128} disabled={busy} value={next} onChange={event=>setNext(event.target.value)}/><p id="new-password-help" className="text-sm text-muted-foreground">12 characters or more.</p></div>
    <ErrorNotice error={error||null}/>
    <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={close}>Cancel</Button><Button disabled={busy}>{busy?"Changing…":"Change password"}</Button></DialogFooter>
   </form>
  </DialogContent></Dialog>
 </SettingRows>;
}
