"use client";
import { Copy,MailX,MoreHorizontal,RotateCcw,Send,UserCheck,UserMinus,UserPlus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, useWorkspace, Choice, ErrorNotice, StatusBadge } from "@/components/app-kit";
import { ContentLoader } from "@/components/content-loader";
import { useKnown } from "@/components/workspace-context";
import { useNewest,useSavingGuard } from "@/components/navigation-guard";
import { savedNotRefreshed } from "@/lib/client-api";
import { copyText } from "@/lib/copy-text";
import { formatMinute } from "@/lib/dates";
import { CopiedLinkNotice,type CopiedLink } from "@/components/copied-link";
import { InitialsAvatar } from "@/components/initials-avatar";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
type Member={id:string;user_id:string;name:string;email:string;role:string;active:boolean;envelopes:number};
type InviteResult={id:string;email:string;message:string};
type Invitation={id:string;email:string;role:string;created_at:string;expires_at:string;expired:boolean;invited_by:string|null};
const roleLabel:Record<string,string>={admin:"Admin",sender:"Sender","read-only":"Read-only"};
const roleNames:Record<string,string>={admin:"an admin",sender:"a sender","read-only":"read-only"};
const roleOptions=["admin","sender","read-only"].map(v=>({value:v,label:roleLabel[v]??v}));
export default function Page(){
 const w=useWorkspace(),{known,remember}=useKnown<Member[]>("team"),[members,setMembers]=useState<Member[]>(known??[]),[error,setError]=useState<Error|null>(null),[failure,setFailure]=useState<Error|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(!known);
 const [filter,setFilter]=useState("all"),[inviteOpen,setInviteOpen]=useState(false),[invite,setInvite]=useState({email:"",role:"sender"}),[inviteResult,setInviteResult]=useState<InviteResult|null>(null);
 const [removing,setRemoving]=useState<Member|null>(null),[reassign,setReassign]=useState("none");
 const waiting=useKnown<Invitation[]>("invites"),[invites,setInvites]=useState<Invitation[]>(waiting.known??[]),[invitesError,setInvitesError]=useState<Error|null>(null),[cancelling,setCancelling]=useState<Invitation|null>(null);
 const [copied,setCopied]=useState<(CopiedLink&{id:string})|null>(null),[notice,setNotice]=useState(""),[saved,setSaved]=useState("");
 const newest=useNewest(),newestInvites=useNewest(),rememberInvites=waiting.remember;useSavingGuard(busy);
 const loadInvites=useCallback(async()=>{const latest=newestInvites();try{const next=await api<Invitation[]>("/api/manage/invites");if(latest()){setInvites(next);rememberInvites(next);setInvitesError(null);}}catch(e){if(latest())setInvitesError(e as Error);}},[newestInvites,rememberInvites]);
 useEffect(()=>{if(w.workspace.role==="admin")void loadInvites();},[w.workspace.role,loadInvites]);
 async function load(){const latest=newest();try{const next=await api<Member[]>("/api/team");if(latest()){setMembers(next);remember(next);setError(null);}}finally{setLoading(false);}}
 // `error` is about the list, `failure` about the last save. After a save, a failed list says the change is safe.
 async function reload(){try{await Promise.all([load(),loadInvites()]);}catch(e){const problem=savedNotRefreshed(e);setError(problem);setFailure(problem);}await w.refresh(true);}
 useEffect(()=>{if(w.workspace.role!=="admin"){setLoading(false);return;}let active=true;const latest=newest();api<Member[]>("/api/team").then(next=>{if(active&&latest()){setMembers(next);remember(next);}}).catch(e=>{if(active&&latest())setError(e);}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[w.workspace.role,remember,newest]);
 async function change(m:Member,active:boolean,role=m.role,reassignTo="none"){setBusy(true);setFailure(null);setSaved("");try{await api("/api/team",{method:"PATCH",body:JSON.stringify({memberId:m.id,active,role,...(reassignTo!=="none"?{reassignTo}:{})})});await reload();setSaved(!active?`${m.name} no longer has access.`:!m.active?`${m.name} has access again.`:`${m.name} is now ${roleNames[role]??role}.`);return true;}catch(e){setFailure(e as Error);return false;}finally{setBusy(false);}}
 async function run(fn:()=>Promise<void>){setBusy(true);setFailure(null);setNotice("");setSaved("");setCopied(null);try{await fn();return true;}catch(e){setFailure(e as Error);return false;}finally{setBusy(false);}}
 const post=<T,>(action:string,body:unknown)=>api<T>(`/api/manage/${action}`,{method:"POST",body:JSON.stringify(body)});
 async function sendInvite(){setInviteResult(null);await run(async()=>{const email=invite.email.trim();setInviteResult({...await post<{id:string;message:string}>("invite",invite),email});setInvite(old=>({...old,email:""}));await reload();});}
 const copyLink=(target:{id:string;email:string})=>run(async()=>{const link=await copyText(post<{url:string}>("invite-link",{id:target.id}).then(value=>value.url));setCopied({...link,to:target.email,id:target.id});});
 const resend=(target:Invitation)=>run(async()=>{const {message}=await post<{message:string}>("invite",{email:target.email,role:target.role});await reload();setNotice(`${message} The earlier link no longer works.`);});
 const having=members.filter(m=>m.active).length,shown=members.filter(m=>filter==="all"||(filter==="active"?m.active:!m.active));
 return <><h1 className="sr-only">Team</h1><ErrorNotice error={error}/>{!inviteOpen&&!removing&&!cancelling&&failure!==error&&<ErrorNotice error={failure}/>}
 {w.workspace.role!=="admin"?<p role="alert">Only company administrators can manage the team.</p>:loading&&!error?<ContentLoader label="Loading team"/>:<>
 {error&&<Button variant="outline" onClick={()=>{setError(null);setFailure(null);setLoading(true);void load().catch(setError);}}>Try again</Button>}
 <Card className="team-section">
  <div className="team-toolbar"><div><h2>Team members</h2><p>{having} {having===1?"person has":"people have"} access to this workspace.</p></div>
   <div className="team-toolbar-actions"><Choice label="Filter members" value={filter} onChange={setFilter} options={[{value:"all",label:"All members"},{value:"active",label:"Active"},{value:"removed",label:"Access removed"}]}/><Button disabled={busy} onClick={()=>{setFailure(null);setInviteResult(null);setCopied(null);setNotice("");setInviteOpen(true);}}><UserPlus/>Invite teammate</Button></div></div>
  <div className="task-done team-saved" role="status">{saved&&<p className="notice">{saved}</p>}</div>
  <Table className="team-table"><TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Envelopes</TableHead><TableHead>Status</TableHead><TableHead>Role</TableHead><TableHead><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
  <TableBody>{shown.length===0?<TableRow><TableCell colSpan={5} className="team-empty">No members match this filter.</TableCell></TableRow>:shown.map(m=>{const self=m.user_id===w.workspace.userId;return <TableRow key={m.id}>
   <TableCell><div className="team-person"><InitialsAvatar id={m.user_id} name={m.name} size="small"/><div><strong>{m.name}{self&&<span className="team-you"> (you)</span>}</strong><span>{m.email}</span></div></div></TableCell>
   <TableCell className="team-count">{m.envelopes} {m.envelopes===1?"envelope":"envelopes"}</TableCell>
   <TableCell><StatusBadge tone={m.active?"completed":"voided"}>{m.active?"Active":"Access removed"}</StatusBadge></TableCell>
   <TableCell className="team-role"><Choice label={`Role for ${m.name}`} disabled={busy||self} value={m.role} onChange={role=>{if(!busy&&!self)void change(m,m.active,role);}} options={roleOptions}/></TableCell>
   <TableCell className="team-actions"><DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" data-hint="More actions" aria-label={`More actions for ${m.name}`} disabled={busy||self}><MoreHorizontal/></Button></DropdownMenuTrigger><DropdownMenuContent align="end">{m.active?<DropdownMenuItem variant="destructive" onSelect={()=>{setFailure(null);setReassign("none");setRemoving(m);}}><UserMinus/>Remove access</DropdownMenuItem>:<DropdownMenuItem onSelect={()=>void change(m,true)}><UserCheck/>Reactivate</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu></TableCell>
  </TableRow>;})}</TableBody></Table>
 </Card>
 {(invites.length>0||invitesError||notice)&&<Card className="team-section team-invitations">
  <div className="team-toolbar"><div><h2>Waiting invitations</h2><p>These people can join until their link expires, 7 days after it was sent.</p></div></div>
  <div className="team-invitations-notice"><ErrorNotice error={invitesError}/>{invitesError&&<Button variant="outline" onClick={()=>void loadInvites()}>Try again</Button>}<div role="status">{notice&&<p>{notice}</p>}</div>{!inviteOpen&&<CopiedLinkNotice id="invitation-link" link={copied}/>}</div>
  {invites.length>0&&<Table className="team-table"><TableHeader><TableRow><TableHead>Email</TableHead><TableHead>Role</TableHead><TableHead>Status</TableHead><TableHead><span className="sr-only">Link</span></TableHead><TableHead><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
  <TableBody>{invites.map(i=><TableRow key={i.id}>
   <TableCell><div className="team-person"><div><strong>{i.email}</strong><span>{i.invited_by?`Invited by ${i.invited_by} · `:""}{formatMinute(i.created_at)}</span></div></div></TableCell>
   <TableCell className="team-count">{roleLabel[i.role]??i.role}</TableCell>
   <TableCell><StatusBadge tone={i.expired?"voided":"sent"}>{i.expired?"Expired":"Waiting"}</StatusBadge></TableCell>
   <TableCell>{i.expired?<Button variant="outline" size="sm" disabled={busy} aria-label={`Resend the invitation for ${i.email}`} onClick={()=>void resend(i)}><RotateCcw/>Resend</Button>:<Button variant="outline" size="sm" disabled={busy} aria-label={`Copy the invitation link for ${i.email}`} onClick={()=>void copyLink(i)}><Copy/>Copy link</Button>}</TableCell>
   <TableCell className="team-actions"><DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" data-hint="More actions" aria-label={`More actions for ${i.email}`} disabled={busy}><MoreHorizontal/></Button></DropdownMenuTrigger><DropdownMenuContent align="end">{!i.expired&&<DropdownMenuItem onSelect={()=>void resend(i)}><RotateCcw/>Resend</DropdownMenuItem>}<DropdownMenuItem variant="destructive" onSelect={()=>{setFailure(null);setNotice("");setCopied(null);setCancelling(i);}}><MailX/>Cancel invitation</DropdownMenuItem></DropdownMenuContent></DropdownMenu></TableCell>
  </TableRow>)}</TableBody></Table>}
 </Card>}
 <Dialog open={!!cancelling} onOpenChange={open=>{if(!open&&!busy)setCancelling(null);}}><DialogContent className="sm:max-w-md" closeDisabled={busy}><DialogHeader><DialogTitle>Cancel this invitation?</DialogTitle><DialogDescription>The link for {cancelling?.email} stops working. You can invite them again later.</DialogDescription></DialogHeader>
  <ErrorNotice error={failure}/><DialogFooter><Button variant="outline" disabled={busy} onClick={()=>setCancelling(null)}>Keep invitation</Button><Button variant="destructive" disabled={busy} onClick={async()=>{const target=cancelling;if(target&&await run(async()=>{await post("invite-cancel",{id:target.id});await reload();setNotice(`The invitation for ${target.email} was cancelled.`);}))setCancelling(null);}}><MailX/>{busy?"Cancelling…":"Cancel invitation"}</Button></DialogFooter></DialogContent></Dialog>
 <Dialog open={inviteOpen} onOpenChange={open=>{if(!busy)setInviteOpen(open);}}><DialogContent className="sm:max-w-md" closeDisabled={busy}><DialogHeader><DialogTitle>Invite a teammate</DialogTitle><DialogDescription>{w.workspace.verificationOnly?"Email delivery is off. After you add them, copy their link and send it yourself.":"They get an email with a link to join this workspace."}{w.workspace.developmentLinks?" In development, only .test addresses can be invited.":""}</DialogDescription></DialogHeader>
  <form className="form-stack" onSubmit={e=>{e.preventDefault();void sendInvite();}}><div className="team-field"><Label htmlFor="invite-email">Email address</Label><Input id="invite-email" type="email" placeholder="name@company.test" disabled={busy} value={invite.email} onChange={e=>setInvite({...invite,email:e.target.value})}/></div><div className="team-field"><Label>Role</Label><Choice label="Invite role" disabled={busy} value={invite.role} onChange={role=>setInvite({...invite,role})} options={roleOptions}/></div>
  <div role="status">{inviteResult&&<p className="text-sm text-muted-foreground">{inviteResult.message}</p>}</div>{inviteResult&&<><Button type="button" variant="outline" disabled={busy} onClick={()=>void copyLink(inviteResult)}><Copy/>Copy link</Button><CopiedLinkNotice id="new-invitation-link" link={copied?.id===inviteResult.id?copied:null}/></>}
  <ErrorNotice error={failure}/><DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={()=>setInviteOpen(false)}>Close</Button><Button type="submit" disabled={busy||invite.email.length<5}><Send/>{busy?"Sending…":"Send invitation"}</Button></DialogFooter></form></DialogContent></Dialog>
 <Dialog open={!!removing} onOpenChange={open=>{if(!open&&!busy)setRemoving(null);}}><DialogContent className="sm:max-w-md" closeDisabled={busy}><DialogHeader><DialogTitle>Remove access for {removing?.name}?</DialogTitle><DialogDescription>This takes effect immediately, and signing in again won’t restore it. Their history is kept.</DialogDescription></DialogHeader>
  <div className="team-field"><Label>Move their envelopes to</Label><Choice label="Reassign ownership" disabled={busy} value={reassign} onChange={setReassign} options={[{value:"none",label:"Nobody (keep current owner)"},...members.filter(m=>m.active&&m.role!=="read-only"&&m.id!==removing?.id).map(m=>({value:m.user_id,label:m.name+" · "+m.email}))]}/></div>
  <ErrorNotice error={failure}/><DialogFooter><Button variant="outline" disabled={busy} onClick={()=>setRemoving(null)}>Cancel</Button><Button variant="destructive" disabled={busy} onClick={async()=>{if(removing&&await change(removing,false,removing.role,reassign))setRemoving(null);}}><UserMinus/>{busy?"Removing…":"Remove access"}</Button></DialogFooter></DialogContent></Dialog>
 </>}</>;
}
