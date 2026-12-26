"use client";
import { MoreHorizontal,Send,UserCheck,UserMinus,UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { api, useWorkspace, Choice, ErrorNotice } from "@/components/app-kit";
import { ContentLoader } from "@/components/content-loader";
import { useKnown } from "@/components/workspace-context";
import { InitialsAvatar } from "@/components/initials-avatar";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
type Member={id:string;user_id:string;name:string;email:string;role:string;active:boolean;envelopes:number};
type InviteResult={queued:boolean; message:string; path?:string};
const roleLabel:Record<string,string>={admin:"Admin",sender:"Sender","read-only":"Read-only"};
const roleOptions=["admin","sender","read-only"].map(v=>({value:v,label:roleLabel[v]??v}));
export default function Page(){
 const w=useWorkspace(),{known,remember}=useKnown<Member[]>("team"),[members,setMembers]=useState<Member[]>(known??[]),[error,setError]=useState<Error|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(!known);
 const [filter,setFilter]=useState("all"),[inviteOpen,setInviteOpen]=useState(false),[invite,setInvite]=useState({email:"",role:"sender"}),[inviteResult,setInviteResult]=useState<InviteResult|null>(null);
 const [removing,setRemoving]=useState<Member|null>(null),[reassign,setReassign]=useState("none");
 async function load(){try{const next=await api<Member[]>("/api/team");setMembers(next);remember(next);}finally{setLoading(false);}}
 useEffect(()=>{if(w.workspace.role!=="admin"){setLoading(false);return;}let active=true;api<Member[]>("/api/team").then(next=>{if(active){setMembers(next);remember(next);}}).catch(e=>{if(active)setError(e);}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[w.workspace.role,remember]);
 async function change(m:Member,active:boolean,role=m.role,reassignTo="none"){setBusy(true);setError(null);try{await api("/api/team",{method:"PATCH",body:JSON.stringify({memberId:m.id,active,role,...(reassignTo!=="none"?{reassignTo}:{})})});await load();await w.refresh();return true;}catch(e){setError(e as Error);return false;}finally{setBusy(false);}}
 async function sendInvite(){setBusy(true);setError(null);try{setInviteResult(await api<InviteResult>("/api/manage/invite",{method:"POST",body:JSON.stringify(invite)}));await load();await w.refresh();}catch(e){setError(e as Error);}finally{setBusy(false);}}
 const shown=members.filter(m=>filter==="all"||(filter==="active"?m.active:!m.active));
 return <><h1 className="sr-only">Team</h1><ErrorNotice error={error}/>
 {w.workspace.role!=="admin"?<p role="alert">Only company administrators can manage the team.</p>:loading&&!error?<ContentLoader page label="Loading team"/>:<>
 {error&&<Button variant="outline" onClick={()=>{setError(null);setLoading(true);void load().catch(setError);}}>Try again</Button>}
 <Card className="team-section">
  <div className="team-toolbar"><div><h2>Team members</h2><p>{members.length} {members.length===1?"person":"people"} with access to this workspace.</p></div>
   <div className="team-toolbar-actions"><Choice label="Filter members" value={filter} onChange={setFilter} options={[{value:"all",label:"All members"},{value:"active",label:"Active"},{value:"removed",label:"Access removed"}]}/><Button onClick={()=>{setInviteResult(null);setInviteOpen(true);}}><UserPlus/>Invite teammate</Button></div></div>
  <Table className="team-table"><TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Envelopes</TableHead><TableHead>Status</TableHead><TableHead>Role</TableHead><TableHead><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
  <TableBody>{shown.length===0?<TableRow><TableCell colSpan={5} className="team-empty">No members match this filter.</TableCell></TableRow>:shown.map(m=>{const self=m.user_id===w.workspace.userId;return <TableRow key={m.id}>
   <TableCell><div className="team-person"><InitialsAvatar id={m.user_id} name={m.name} size="small"/><div><strong>{m.name}{self&&<span className="team-you"> (you)</span>}</strong><span>{m.email}</span></div></div></TableCell>
   <TableCell className="team-count">{m.envelopes} {m.envelopes===1?"envelope":"envelopes"}</TableCell>
   <TableCell><span className={`status ${m.active?"status-completed":"status-voided"}`}>{m.active?"Active":"Access removed"}</span></TableCell>
   <TableCell className="team-role"><Choice label={`Role for ${m.name}`} disabled={busy||self} value={m.role} onChange={role=>{if(!busy&&!self)void change(m,m.active,role);}} options={roleOptions}/></TableCell>
   <TableCell className="team-actions"><DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`More actions for ${m.name}`} disabled={busy||self}><MoreHorizontal/></Button></DropdownMenuTrigger><DropdownMenuContent align="end">{m.active?<DropdownMenuItem variant="destructive" onSelect={()=>{setReassign("none");setRemoving(m);}}><UserMinus/>Remove access</DropdownMenuItem>:<DropdownMenuItem onSelect={()=>void change(m,true)}><UserCheck/>Reactivate</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu></TableCell>
  </TableRow>;})}</TableBody></Table>
 </Card>
 <Dialog open={inviteOpen} onOpenChange={setInviteOpen}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>Invite a teammate</DialogTitle><DialogDescription>They get an email with a link to join this workspace. In development, only .test addresses can be invited.</DialogDescription></DialogHeader>
  <form className="form-stack" onSubmit={e=>{e.preventDefault();void sendInvite();}}><div className="team-field"><Label htmlFor="invite-email">Email address</Label><Input id="invite-email" type="email" placeholder="name@company.test" value={invite.email} onChange={e=>setInvite({...invite,email:e.target.value})}/></div><div className="team-field"><Label>Role</Label><Choice label="Invite role" value={invite.role} onChange={role=>setInvite({...invite,role})} options={roleOptions}/></div>
  {inviteResult&&<p role="status" className="text-sm text-muted-foreground">{inviteResult.message}{inviteResult.path?` · Development link: ${inviteResult.path}`:""}</p>}
  <DialogFooter><Button type="button" variant="outline" onClick={()=>setInviteOpen(false)}>Close</Button><Button type="submit" disabled={busy||invite.email.length<5}><Send/>Send invitation</Button></DialogFooter></form></DialogContent></Dialog>
 <Dialog open={!!removing} onOpenChange={open=>{if(!open)setRemoving(null);}}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>Remove access for {removing?.name}?</DialogTitle><DialogDescription>This takes effect immediately, and signing in again won’t restore it. Their history is kept.</DialogDescription></DialogHeader>
  <div className="team-field"><Label>Move their envelopes to</Label><Choice label="Reassign ownership" value={reassign} onChange={setReassign} options={[{value:"none",label:"Nobody (keep current owner)"},...members.filter(m=>m.active&&m.role!=="read-only"&&m.id!==removing?.id).map(m=>({value:m.user_id,label:m.name+" · "+m.email}))]}/></div>
  <DialogFooter><Button variant="outline" onClick={()=>setRemoving(null)}>Cancel</Button><Button variant="destructive" disabled={busy} onClick={async()=>{if(removing&&await change(removing,false,removing.role,reassign))setRemoving(null);}}><UserMinus/>Remove access</Button></DialogFooter></DialogContent></Dialog>
 </>}</>;
}
