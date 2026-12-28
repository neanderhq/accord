"use client";
import { useCallback,useEffect,useMemo,useRef,useState,type MouseEvent,type CSSProperties } from "react";
import Link from "./workspace-link";
import { usePathname,useSearchParams } from "next/navigation";
import { Plus,Search,Download,Clock3,FileCheck2,FilePenLine,Send,ChevronRight,SlidersHorizontal,Users,Check,Maximize2 } from "lucide-react";
import { useWorkspace,Status,Choice,CountBadge,Empty } from "./app-kit";
import { InitialsAvatar } from "./initials-avatar";
import { avatarColor,identityHash } from "@/lib/avatar";
import { EnvelopeRecipients } from "./envelope-recipients";
export { EnvelopeRecipients } from "./envelope-recipients";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Card,CardContent,CardHeader,CardTitle } from "./ui/card";
import { Table,TableHeader,TableBody,TableRow,TableHead,TableCell } from "./ui/table";
import { Badge } from "./ui/badge";
import { Label } from "./ui/label";
import { Popover,PopoverContent,PopoverTrigger } from "./ui/popover";
import { RangeCalendar } from "./range-calendar";
import { EnvelopeDrawer } from "./composer";
import { opensEnvelopeDrawer } from "@/lib/envelope-wizard";
import { carriesPrivateFilters,keepFilters,listCleared,listFilters,openEnvelope,pushOpenedAddress,replaceAddress,sameFilters,keptFilters,noFilters,wasOpenedHere,withEnvelope,type ListFilters } from "@/lib/envelope-address";
import { envelopeFilter } from "@/lib/filters";
import { envelopeStates } from "@/lib/ui-types";
import { formatDay,ownTimeZone } from "@/lib/dates";
import { DateField } from "./date-field";
import { counted } from "@/lib/utils";

export const statusFilterOptions=[{value:"all",label:"All statuses"},...envelopeStates.map(s=>({value:s,label:s[0].toUpperCase()+s.slice(1).replace('-',' ')}))];

// Decorative covers identify envelopes consistently; they never fetch document contents.
export function DocumentCover({id}:{id:string}) {
 const {background,foreground}=avatarColor(`document:${id}`),motif=identityHash(id)%3;
 return <svg className="document-cover" width="48" height="52" viewBox="0 0 48 52" fill="none" style={{"--tint":background,"--ink":foreground} as CSSProperties} aria-hidden="true" focusable="false">
  <rect className="document-cover-tile" width="48" height="52" rx="10"/>
  <circle cx="43" cy="6" r="17" fill={foreground} opacity=".06"/>
  <circle cx="3" cy="50" r="15" fill={foreground} opacity=".08"/>
  <path d="M14 9h15l8 8v26a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2Z" fill={foreground} opacity=".08"/>
  <path d="M13 7h15l8 8v26a2 2 0 0 1-2 2H13a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z" fill="white" opacity=".96"/>
  <path d="M28 7v6a2 2 0 0 0 2 2h6" fill={background}/>
  <g fill={foreground} opacity=".55">{motif===0?<><circle cx="20" cy="21" r="4"/><circle cx="25" cy="21" r="4" opacity=".45"/></>:motif===1?<><path d="m21 16 5 5-5 5-5-5Z"/><circle cx="28" cy="24" r="2" opacity=".45"/></>:<><rect x="16" y="19" width="5" height="7" rx="1" opacity=".5"/><rect x="23" y="16" width="6" height="10" rx="1"/></>}</g>
  <g stroke={foreground} strokeWidth="1.4" strokeLinecap="round"><path d="M16 30h14M16 33h10" opacity=".22"/><path d="m16 38 3-2-1 3 4-2 2 1h5" opacity=".6"/></g>
 </svg>;
}

type DrawerTarget={kind:"create"}|{kind:"detail";id:string};
// `address` is what opened the drawer: an envelope, or "new". A saved draft then has its own.
type Drawer={target:DrawerTarget;address:string;draft?:string;session:number};

export function Dashboard(){const path=usePathname(),overview=path==="/";const {workspace,loading,demo,refresh}=useWorkspace();const list=`${workspace.company.id}:${workspace.userId}:${path}`;const query=useSearchParams(),[filters,setFilters]=useState(()=>listFilters(query,keptFilters(list))),{search,status,folder,tag,from,to,recipient}=filters,visibility=filters.visibility==="deleted"&&workspace.role!=="admin"?"active":filters.visibility;const [advanced,setAdvanced]=useState(false);const emptyDraft={folder:"all",tag:"all",from:"",to:"",recipient:"all"};const [draft,setDraft]=useState(emptyDraft);const activeFilters=[folder!=="all",tag!=="all",!!from,!!to,recipient!=="all"].filter(Boolean).length;
function openFilters(open:boolean){if(open)setDraft({folder,tag,from,to,recipient});setAdvanced(open);}
function applyFilters(){filter(draft);setAdvanced(false);}
function clearFilters(){setDraft(emptyDraft);filter(emptyDraft);setAdvanced(false);}
// Filters live in the address, or in its history entry when they can name a client, so reload and Back bring them back.
// Typing filters at once and is written down after a pause: Safari allows few history writes.
const unwritten=useRef<{filters:ListFilters;list:string;path:string}|null>(null),writing=useRef<ReturnType<typeof setTimeout>>(undefined),readAddress=useRef(()=>{});
const keep=useCallback(()=>{
 clearTimeout(writing.current);const waiting=unwritten.current;if(!waiting)return;
 if(location.pathname!==waiting.path||keepFilters(waiting.filters,waiting.list))unwritten.current=null;else writing.current=setTimeout(keep,3000);
},[]);
function filter(part:Partial<ListFilters>,typing=false){
 const next={...filters,...part};setFilters(next);unwritten.current={filters:next,list,path};
 if(typing){clearTimeout(writing.current);writing.current=setTimeout(keep,300);}else keep();
}
// A click may open an envelope or leave, so write before anything else hears it.
useEffect(()=>{
 const leaving=["click","blur","beforeunload","pagehide"];for(const name of leaving)window.addEventListener(name,keep,true);
 // After Back or Forward another entry is showing, so what was waiting belonged to the one before.
 // Next.js may render before this runs, so it stays registered and reads the address again.
 const moved=()=>{unwritten.current=null;readAddress.current();};window.addEventListener("popstate",moved);
 return()=>{for(const name of leaving)window.removeEventListener(name,keep,true);window.removeEventListener("popstate",moved);clearTimeout(writing.current);unwritten.current=null;};
},[keep]);
// Read the bar itself: while someone types, the query can be a letter behind.
useEffect(()=>{
 const read=()=>{
  if(location.pathname!==path)return;
  // What waits to be written is newer than the address. Writing it from here would try again without a pause.
  if(unwritten.current)return;
  const query=new URLSearchParams(location.search),next=listFilters(query,keptFilters(list));setFilters(old=>sameFilters(old,next)?old:next);
  if(carriesPrivateFilters(query)){unwritten.current={filters:next,list,path};keep();}
 };
 // Nothing typed before may come back. With filters in the address a new entry follows, so the old one keeps them.
 const cleared=()=>{
  setFilters(noFilters);unwritten.current={filters:noFilters,list,path};
  if(location.search){clearTimeout(writing.current);writing.current=setTimeout(keep,3000);}else keep();
 };
 readAddress.current=read;read();window.addEventListener(listCleared,cleared);
 return()=>window.removeEventListener(listCleared,cleared);
},[query,path,list,keep]);
const address=openEnvelope(query),[drawer,setDrawer]=useState<Drawer|null>(null),drawerTrigger=useRef<HTMLAnchorElement|null>(null),drawerSession=useRef(0),left=useRef<string|null>(null);
function openDrawer(event:MouseEvent<HTMLAnchorElement>,target:DrawerTarget){if(!opensEnvelopeDrawer(event))return;event.preventDefault();drawerTrigger.current=event.currentTarget;if(!pushOpenedAddress(withEnvelope(location.href,target.kind==="create"?"new":target.id)))location.assign(event.currentTarget.href);}
// The address opens the drawer, so clicks, reloads, shared links and Forward all work the same way.
useEffect(()=>{
 if(address!==left.current)left.current=null;
 if(!address||address===left.current||(drawer&&[drawer.address,drawer.draft].includes(address)))return;
 setDrawer({target:address==="new"?{kind:"create"}:{kind:"detail",id:address},address,session:++drawerSession.current});
},[address,drawer]);
// Close returns to the list's own history entry, or clears the address when there is none.
function leaveDrawer(){
 const open=openEnvelope(new URLSearchParams(location.search));if(!open)return;
 left.current=open;
 if(wasOpenedHere())history.back();else replaceAddress(withEnvelope(location.href,null));
}
// A finished create form becomes the saved draft, which a reload can open.
function draftCreated(id:string){setDrawer(old=>old&&{...old,draft:id});replaceAddress(withEnvelope(location.href,id));}
function closeDrawer(session:number){if(session!==drawerSession.current)return;drawerTrigger.current=null;setDrawer(null);void refresh();}
const rows=useMemo(()=>workspace.envelopes.filter(envelopeFilter({search,status,folder,tag,from,to,recipient,visibility})),[workspace,search,status,folder,tag,from,to,recipient,visibility]);
const narrowed=!sameFilters({...filters,visibility:noFilters.visibility},noFilters),shownNone=visibility==="active"&&!narrowed;
const exportFilters=()=>new URLSearchParams({search,status,folder,tag,from,to,recipient,visibility,timeZone:ownTimeZone()});
const senders=new Map<string,string>();for(const e of workspace.envelopes)senders.set(e.owner_id??e.owner_name??"",e.owner_name??"Sender");
const usage=Array.from(senders,([id,name])=>{const own=workspace.envelopes.filter(e=>(e.owner_id??e.owner_name??"")===id);return {id,name,total:own.length,sent:own.filter(e=>e.state!=="draft").length,completed:own.filter(e=>e.state==="completed").length};}).sort((a,b)=>b.total-a.total);
const counters=[{label:"All envelopes",value:workspace.envelopes.length,icon:FilePenLine,help:"Including archived and deleted"},{label:"Awaiting signature",value:workspace.envelopes.filter(e=>["sent","viewed","part-signed"].includes(e.state)).length,icon:Clock3,help:"Sent and in progress"},{label:"Completed",value:workspace.envelopes.filter(e=>e.state==="completed").length,icon:FileCheck2,help:"Ready for your records"},{label:"Drafts",value:workspace.envelopes.filter(e=>e.state==="draft").length,icon:Send,help:"Not sent for signing"},{label:"Senders",value:senders.size,icon:Users,help:"People with envelopes"}];
return <>
<h1 className="sr-only">{overview?"Overview":"Envelopes"}</h1>
{overview&&<div className="stats-grid">{counters.map(c=><Card key={c.label} className="stat-card"><CardContent><div className="stat-label">{c.label}<c.icon size={17}/></div><div className="stat-value">{c.value}</div><p>{demo?"Synthetic display · ":""}{c.help}</p></CardContent></Card>)}</div>}
<Card className={`envelopes-card${overview?"":" envelopes-card-flush"}`}>
 <CardHeader className="section-header"><div><div className="section-title-row"><CardTitle>{overview?"Envelopes":"All envelopes"}</CardTitle>{overview&&<Button variant="outline" size="icon" className="section-expand" asChild><Link href="/envelopes" aria-label="Open all envelopes" title="Open all envelopes"><Maximize2/></Link></Button>}</div><p>Search and filter your workspace documents.</p></div><div className="section-actions"><Button variant="outline" disabled={demo||loading} asChild={!demo&&!loading}>{demo||loading?<span><Download/>Export CSV</span>:<a href={`/api/envelopes?${exportFilters()}`}><Download/>Export CSV</a>}</Button>{workspace.role!=="read-only"&&<Button asChild><Link href="/envelopes/new" onClick={event=>openDrawer(event,{kind:"create"})}><Plus/>Create envelope</Link></Button>}</div></CardHeader>
 <CardContent className="envelopes-content">
  <div className="filter-bar"><div className="search-input"><Search size={16}/><Input value={search} onChange={e=>filter({search:e.target.value},true)} placeholder="Search title, sender or recipient…" aria-label="Search envelopes"/></div><div className="status-filter"><Choice label="Status" value={status} onChange={status=>filter({status})} options={statusFilterOptions}/></div><div className="status-filter"><Choice label="Show" value={visibility} onChange={visibility=>filter({visibility})} options={[{value:"active",label:"Active envelopes"},{value:"archived",label:"Archived envelopes"},...(workspace.role==="admin"?[{value:"deleted",label:"Deleted envelopes"}]:[])]}/></div><Popover open={advanced} onOpenChange={openFilters}><PopoverTrigger asChild><Button variant="outline" aria-label={activeFilters?`Additional filters, ${activeFilters} applied`:"Additional filters"}><SlidersHorizontal/>Filters{activeFilters>0&&<CountBadge value={activeFilters}/>}</Button></PopoverTrigger><PopoverContent align="end" className="filter-popover" id="envelope-advanced-filters" aria-label="Additional filters"><form onSubmit={event=>{event.preventDefault();applyFilters();}}><div className="filter-popover-grid"><div className="filter-field"><span>Folder</span><Choice label="Folder" value={draft.folder} onChange={folder=>setDraft({...draft,folder})} options={[{value:"all",label:"All folders"},...Array.from(new Set([...workspace.envelopes.map(e=>e.folder),folder].filter(name=>name&&name!=="all"))).map(s=>({value:s,label:s}))]}/></div><div className="filter-field"><span>Tag</span><Choice label="Tag" value={draft.tag} onChange={tag=>setDraft({...draft,tag})} options={[{value:"all",label:"All tags"},...Array.from(new Set([...workspace.envelopes.flatMap(e=>e.tags),tag].filter(name=>name!=="all"))).map(s=>({value:s,label:s}))]}/></div><div className="filter-field filter-field-wide"><Label htmlFor="envelopes-recipient">Recipient</Label><Input id="envelopes-recipient" type="search" placeholder="Name or email" value={draft.recipient==="all"?"":draft.recipient} onChange={e=>setDraft({...draft,recipient:e.target.value||"all"})}/></div><div className="filter-field"><Label htmlFor="envelopes-from">Created from</Label><DateField id="envelopes-from" value={draft.from} onChange={from=>setDraft({...draft,from})}/><RangeCalendar label="Created from" value={draft.from} rangeStart={draft.from} rangeEnd={draft.to} onChange={from=>setDraft({...draft,from})}/></div><div className="filter-field"><Label htmlFor="envelopes-to">Created to</Label><DateField id="envelopes-to" value={draft.to} onChange={to=>setDraft({...draft,to})}/><RangeCalendar label="Created to" value={draft.to} rangeStart={draft.from} rangeEnd={draft.to} onChange={to=>setDraft({...draft,to})}/></div></div><div className="filter-popover-footer"><Button type="button" variant="ghost" onClick={clearFilters}>Clear filters</Button><Button type="submit"><Check/>Apply</Button></div></form></PopoverContent></Popover></div>
  {/* Explicit roles preserve table semantics when mobile rows use a grid layout. */}
  <Table role="table" aria-label="Envelopes"><TableHeader role="rowgroup"><TableRow role="row"><TableHead role="columnheader" scope="col">Document / envelope</TableHead><TableHead role="columnheader" scope="col">Recipients</TableHead><TableHead role="columnheader" scope="col">Status</TableHead><TableHead role="columnheader" scope="col">Created</TableHead><TableHead role="columnheader" scope="col"><span className="sr-only">Open</span></TableHead></TableRow></TableHeader><TableBody role="rowgroup">{rows.map(e=><TableRow key={e.id} role="row"><TableCell role="cell"><Link href={`/envelopes/${e.id}`} onClick={event=>openDrawer(event,{kind:"detail",id:e.id})} className="document-link"><DocumentCover id={e.id}/><span><strong>{e.title}</strong><small>{counted(e.document_count??0,"document")} <span>·</span> {e.owner_name}</small></span></Link></TableCell><TableCell role="cell"><span className="envelope-mobile-label" aria-hidden="true">Recipients</span><EnvelopeRecipients recipients={e.recipients??[]}/></TableCell><TableCell role="cell"><Status state={e.state}/>{e.mail_problem&&<Badge variant="outline" className={`status mail-problem-label${e.mail_problem==="failed"?" status-declined":""}`}>{e.mail_problem==="failed"?"Email not delivered":"Email not confirmed"}</Badge>}{e.locked&&<Badge variant="outline" className="status mail-problem-label status-declined">Signer locked out</Badge>}{e.deleted_at?<Badge variant="outline" className="ml-1">Deleted</Badge>:e.archived_at?<Badge variant="outline" className="ml-1">Archived</Badge>:null}</TableCell><TableCell role="cell" className="whitespace-nowrap text-muted-foreground"><span className="envelope-mobile-label" aria-hidden="true">Created</span>{formatDay(e.created_at)}</TableCell><TableCell role="cell"><Button variant="ghost" size="icon" asChild><Link href={`/envelopes/${e.id}`} onClick={event=>openDrawer(event,{kind:"detail",id:e.id})} aria-label={`Open ${e.title}`}><ChevronRight size={17}/></Link></Button></TableCell></TableRow>)}</TableBody></Table>
  {!rows.length&&(narrowed?<div className="no-matches"><Empty title="No matches">No envelope fits the search and filters.</Empty><Button variant="outline" onClick={()=>{setDraft(emptyDraft);filter({...noFilters,visibility});document.querySelector<HTMLElement>('[aria-label="Search envelopes"]')?.focus();}}>Clear search and filters</Button></div>:shownNone?<Empty title="No envelopes here yet">{workspace.role==="read-only"?"Envelopes that colleagues share with you appear here.":"Create an envelope to send your first document."}</Empty>:<Empty title={`No ${visibility} envelopes`}>{visibility==="archived"?"Envelopes that are archived appear here.":"Envelopes that are deleted appear here, and you can restore them."}</Empty>)}
  <div className="table-footer"><span>{counted(rows.length,"envelope")}{demo?" · synthetic display":""}</span><span>All times shown in your local timezone</span></div>
 </CardContent>
</Card>
{overview&&<Card className="sender-summary"><CardHeader><CardTitle>Sender usage</CardTitle><p className="text-sm text-muted-foreground">Envelope totals by owner, including archived and deleted records.</p></CardHeader><CardContent>{usage.length?<ul className="sender-usage">{usage.map(u=><li key={u.id}><InitialsAvatar id={u.id} name={u.name}/><div><strong>{u.name}</strong><p>{u.total} total · {u.sent} non-draft · {u.completed} completed</p></div></li>)}</ul>:<p className="text-sm text-muted-foreground">No envelopes yet.</p>}</CardContent></Card>}
{drawer&&<EnvelopeDrawer key={drawer.session} target={drawer.target} addressed={!!address} onLeave={leaveDrawer} onCreated={draftCreated} workspace={workspace} onClose={()=>closeDrawer(drawer.session)} onSaved={refresh} returnFocus={()=>{if(drawer.session!==drawerSession.current)return;const trigger=drawerTrigger.current;const target=trigger?.isConnected?trigger:document.querySelector<HTMLElement>(`.document-link[href="/envelopes/${drawer.draft??drawer.address}"]`)??document.querySelector<HTMLElement>('[aria-label="Search envelopes"]');target?.focus({preventScroll:true});}}/>}
</>;}
