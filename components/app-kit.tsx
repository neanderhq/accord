"use client";
import { useEffect,useRef,useState,type ReactElement,type ReactNode } from "react";
import Link from "./workspace-link";
import { usePathname } from "next/navigation";
import { settingsSections,settingsHref } from "@/app/settings/sections";
import { CircleUserRound,LayoutDashboard,Files,Users,Settings,ArrowUpRight,Mail,Database,LogOut,Menu,ChevronsUpDown,TriangleAlert,PanelLeftClose,PanelLeftOpen } from "lucide-react";
import { AccordBrand } from "@/components/accord-brand";
import { personName } from "@/lib/person";
import { avatarInitials,avatarStyle,PeoplePictures } from "./initials-avatar";
import { AuthFrame } from "./auth-frame";
import { SignIn } from "./sign-in";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert,AlertTitle,AlertDescription } from "@/components/ui/alert";
import { Select,SelectContent,SelectItem,SelectTrigger,SelectValue } from "@/components/ui/select";
import { DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuLabel,DropdownMenuSeparator,DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ThemeItem } from "./theme-item";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tooltip,TooltipContent,TooltipProvider,TooltipTrigger } from "@/components/ui/tooltip";
import { isActiveEnvelope,type WorkspaceView } from "@/lib/ui-types";
import { announceSignOut,api,ApiError } from "@/lib/client-api";
import { emptyWorkspace,useWorkspaceNavigation } from "./workspace-context";
import { ContentLoader } from "./content-loader";
import { PageEnter,SlideMark,useSlow } from "./motion";
export { api,ApiError } from "@/lib/client-api";
export { useWorkspace } from "./workspace-context";
export function Choice({value,onChange,options,label,disabled=false}:{disabled?:boolean;value:string;onChange:(v:string)=>void;options:{value:string;label:string}[];label:string}){return <Select value={value} onValueChange={onChange} disabled={disabled}><SelectTrigger aria-label={label} title={options.find(option=>option.value===value)?.label} className="w-full"><SelectValue placeholder={label}/></SelectTrigger><SelectContent>{options.map(o=><SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent></Select>;}
export function ErrorNotice({error}:{error:Error|string|null}){return error?<Alert variant="destructive"><TriangleAlert/><AlertTitle>Action needed</AlertTitle><AlertDescription>{typeof error==="string"?error:error.message}</AlertDescription></Alert>:null;}
/** Every status in the app: round, with a dot, and coloured by what it means. */
export function StatusBadge({tone,children}:{tone:string;children:ReactNode}){return <Badge variant="outline" className={`status status-${tone}`}><span className="status-dot" aria-hidden="true"/>{children}</Badge>;}
export function Status({state}:{state:string}){return <StatusBadge tone={state}>{({"part-signed":"Part signed",draft:"Draft",sent:"Awaiting signature",viewed:"Viewed",completed:"Completed",voided:"Voided",declined:"Declined",expired:"Expired"} as Record<string,string>)[state]??state}</StatusBadge>;}
const nav=[{label:"Overview",href:"/",icon:LayoutDashboard},{label:"Envelopes",href:"/envelopes",icon:Files},{label:"Team",href:"/team",icon:Users}];
const none={};
const sidebarPreference="accord:sidebar-collapsed";
function SidebarHint({children,label,enabled=true}:{children:ReactElement;label:string;enabled?:boolean}){return <Tooltip><TooltipTrigger asChild>{children}</TooltipTrigger>{enabled&&<TooltipContent side="right" sideOffset={12}>{label}</TooltipContent>}</Tooltip>;}
export function Shell({children,workspace=emptyWorkspace,demo=false,loading=false,error,refreshError,refreshing=false,refresh}:{children:ReactNode;workspace?:WorkspaceView;demo?:boolean;loading?:boolean;error?:ApiError|null;refreshError?:ApiError|null;refreshing?:boolean;refresh?:()=>Promise<void>}) {
 const path=usePathname(),[mobile,setMobile]=useState(false);
 const [collapsed,setCollapsed]=useState(false),[preferenceReady,setPreferenceReady]=useState(false);
 useEffect(()=>{
   // Presentation only: the server and first client render share the same state.
   try{setCollapsed(localStorage.getItem(sidebarPreference)==="true");}catch{/* Storage may be disabled. */}
   setPreferenceReady(true);
 },[]);
 const toggleSidebar=()=>{
   const next=!collapsed;setCollapsed(next);
   try{localStorage.setItem(sidebarPreference,String(next));}catch{/* Keep the in-memory preference. */}
 };
 const {pendingHref}=useWorkspaceNavigation(),routePending=!!pendingHref&&pendingHref!==path;
 // The highlight answers the click; the content follows when it is ready.
 const target=routePending?pendingHref:path;
 const settingsPending=routePending&&path.startsWith("/settings")&&pendingHref.startsWith("/settings");
 const waiting=useSlow(routePending&&!settingsPending);
 // Settings sections share one page; every other address is its own.
 const page=path.startsWith("/settings/")?"/settings":path;
 useEffect(() => {
   const desktop = window.matchMedia("(min-width: 901px)");
   const closeOnDesktop = () => { if (desktop.matches) setMobile(false); };
   desktop.addEventListener("change", closeOnDesktop);
   return () => desktop.removeEventListener("change", closeOnDesktop);
 }, []);
 const closeMenu = () => setMobile(false);
 // A press beside the open user menu closes only that menu. Noted when the press starts, because it is gone when the panel hears of it.
 const overMenu=useRef(false);
 useEffect(()=>{
   if(!mobile)return;const note=()=>{overMenu.current=!!document.querySelector('.mobile-workspace-menu [data-ui="user-menu"][aria-expanded="true"]');};
   document.addEventListener("pointerdown",note,true);return ()=>document.removeEventListener("pointerdown",note,true);
 },[mobile]);
 const signOutSent=useRef(false),personRow=useRef<HTMLButtonElement|null>(null),[signingOut,setSigningOut]=useState(false),[signOutFailed,setSignOutFailed]=useState(false),[signOutProblem,setSignOutProblem]=useState({title:"",text:""});
 async function signOut(){
   if(signOutSent.current)return;signOutSent.current=true;setSigningOut(true);
   try{await api("/api/auth/managed",{method:"DELETE"});announceSignOut();location.href="/login";}
   catch(error){
     signOutSent.current=false;setSigningOut(false);
     // Without an answer the server may have signed the person out already, so do not promise either.
     setSignOutProblem((error as ApiError).code==="NO_ANSWER"?{title:"Sign out wasn’t confirmed",text:"The connection was lost, so you may still be signed in. Check your connection and try again."}
       :{title:"You’re still signed in",text:(error as ApiError).code==="NO_CONNECTION"?"There is no connection. Check it and try signing out again.":"The server couldn’t sign you out. Try again."});setSignOutFailed(true);
   }
 }
 const inSettings=(href:string)=>href==="/settings"||href.startsWith("/settings/");
 const settingsActive = inSettings(path),settingsTarget = inSettings(target);
 const settingsSection = settingsSections.find(section=>path===settingsHref(section.id));
 // Phones show a page and its parent, so with three steps the first one is left out there.
 const parentPage=!!settingsSection||path.startsWith("/envelopes/");
 // Until a workspace has loaded, its name, role and counts are left out rather than guessed.
 const known=!error||!!workspace.company.id,activeEnvelopes=workspace.envelopes.filter(isActiveEnvelope).length;
 const companyName = workspace.company.name.replace(" (Synthetic)","");
 const roleLabel = ({admin:"Administrator",sender:"Sender","read-only":"Viewer"} as Record<string,string>)[workspace.role]??"Member";
 // The URL never changes, so signing in returns to the page that was requested.
 if(error?.status===401)return <SignIn onSignedIn={()=>location.reload()}/>;
 if(error?.code==="MEMBERSHIP_REQUIRED")return <AuthFrame title="You no longer have access" description="Your access to this workspace was removed. If that is a mistake, ask one of its administrators.">
  <button type="button" data-action="primary" disabled={signingOut} aria-busy={signingOut} onClick={()=>void signOut()}>{signingOut?"Signing out…":"Sign out"}</button>
  <button type="button" data-action="secondary" onClick={()=>void refresh?.()}>Check again</button>
  {signOutFailed&&<p data-auth-message="error" role="alert">{signOutProblem.text}</p>}
 </AuthFrame>;
 const sidebar = (mobileMenu=false) => {
 const compact=collapsed&&!mobileMenu;
 // Until the workspace has loaded the row keeps its size, without a name, and the menu still works.
 const person=demo?"Synthetic preview":workspace.user&&personName(workspace.user);
 const picture=demo?undefined:workspace.pictures?.[workspace.userId];
 // Whose place this is: their logo, or the first letter. It keeps its size while the workspace loads.
 const workspaceIcon=(className="")=><span className={`workspace-icon ${className}`.trim()} data-logo={workspace.company.logo?"":undefined} aria-hidden="true">{workspace.company.logo?<img src={workspace.company.logo} alt=""/>:known&&companyName.trim().slice(0,1).toUpperCase()}</span>;
 return <aside id={mobileMenu?undefined:"desktop-workspace-navigation"} aria-label={mobileMenu?"Workspace menu":"Workspace sidebar"} data-collapsed={compact} className={`app-sidebar${mobileMenu?" mobile-open":""}`} data-slide-track="">
 <SlideMark className="nav-mark"/>
 <div className="sidebar-header"><Link href="/" className="workspace-home" onClick={closeMenu} aria-label={known&&companyName?`${companyName} overview`:"Overview"} aria-hidden={compact||undefined} inert={compact} tabIndex={compact?-1:undefined}>{workspaceIcon()}{known&&<strong title={companyName}>{companyName}</strong>}</Link>
 {!mobileMenu&&<SidebarHint label={compact?"Expand sidebar":"Collapse sidebar"}><Button variant="ghost" size="icon" className="sidebar-toggle" data-slot="button" aria-label={compact?"Expand sidebar":"Collapse sidebar"} aria-expanded={!compact} aria-controls="desktop-workspace-navigation" onClick={toggleSidebar}>{workspaceIcon("sidebar-toggle-mark")}<PanelLeftOpen className="sidebar-expand-icon" aria-hidden="true"/><PanelLeftClose className="sidebar-collapse-icon" aria-hidden="true"/></Button></SidebarHint>}</div>
 <p className="nav-caption" aria-hidden={compact||undefined}>Workspace</p><nav aria-label="Main navigation">{nav.map(n=>{const active=target===n.href||(n.href==="/envelopes"&&target.startsWith("/envelopes/"));return <SidebarHint key={n.href} enabled={compact} label={n.label==="Envelopes"&&known?`Envelopes · ${activeEnvelopes}`:n.label}><Link onClick={closeMenu} href={n.href} aria-label={n.label==="Envelopes"&&known&&!compact?`Envelopes ${activeEnvelopes}`:n.label} aria-current={active?"page":undefined} className={active?"active":""}><n.icon size={18} aria-hidden="true"/><span className="sidebar-label">{n.label}</span>{" "}{n.label==="Envelopes"&&known&&<CountBadge value={activeEnvelopes}/>}</Link></SidebarHint>;})}</nav>
 <div className="sidebar-bottom"><p className="nav-caption" aria-hidden={compact||undefined}>Manage</p><SidebarHint enabled={compact} label="Settings & integrations"><Link href={settingsHref("contacts")} aria-label="Settings & integrations" aria-current={settingsTarget?"page":undefined} className={`settings-link${settingsTarget?" active":""}`} onClick={closeMenu}><Settings size={18} aria-hidden="true"/><span className="sidebar-label">Settings & integrations</span></Link></SidebarHint><div className="user-block" data-ui="account"><DropdownMenu modal={false}><SidebarHint enabled={compact} label={person||"User menu"}><DropdownMenuTrigger asChild><button type="button" data-side-person="" data-ui="user-menu">
 {picture?<span data-avatar="" data-ui="avatar" aria-hidden="true"><img src={picture} alt=""/></span>:<span data-avatar="" data-ui="avatar" aria-hidden="true" style={avatarStyle(person?workspace.userId:"",person||"")}>{person&&avatarInitials(person)}</span>}
 <span className="sidebar-user-copy"><span className="sr-only">{person?"User menu for ":"User menu"}</span>{person?<><strong data-account-name="" title={person}>{person}</strong><small data-account-role="">{demo?"Display only":roleLabel}</small></>:<><strong className="user-placeholder" aria-hidden="true">&nbsp;</strong><small className="user-placeholder" aria-hidden="true">&nbsp;</small></>}</span>
 <ChevronsUpDown aria-hidden="true"/></button></DropdownMenuTrigger></SidebarHint><DropdownMenuContent data-side-menu="" data-motion="popup" side={compact?"right":"top"} align={compact?"end":"start"} sideOffset={compact?20:8} collisionPadding={8}>{workspace.user&&<><DropdownMenuLabel data-account-email="" title={workspace.user.email}>{workspace.user.email}</DropdownMenuLabel><DropdownMenuSeparator/>{!demo&&<DropdownMenuItem asChild><Link href="/account" onClick={closeMenu}><CircleUserRound aria-hidden="true"/><span>Your account</span></Link></DropdownMenuItem>}</>}<ThemeItem/>{!demo&&<><DropdownMenuSeparator/><DropdownMenuItem data-ui="sign-out" disabled={signingOut} onSelect={()=>{personRow.current=document.querySelector<HTMLButtonElement>(`${mobileMenu?".mobile-workspace-menu":"#desktop-workspace-navigation"} [data-ui="user-menu"]`);void signOut();}}><LogOut aria-hidden="true"/><span>{signingOut?"Signing out…":"Sign out"}</span></DropdownMenuItem></>}</DropdownMenuContent></DropdownMenu></div><div className="sidebar-product"><AccordBrand/></div></div></aside>;
 };
 return <PeoplePictures value={workspace.pictures??none}><TooltipProvider delayDuration={150} disableHoverableContent><div className="app-layout" data-sidebar-collapsed={collapsed} data-sidebar-ready={preferenceReady}>{sidebar()}
 <div className="app-main"><header className="topbar"><Dialog open={mobile} onOpenChange={setMobile}>
   <DialogTrigger asChild><Button variant="ghost" size="icon" className="mobile-menu" aria-label="Toggle menu"><Menu/></Button></DialogTrigger>
   <DialogContent variant="menu" onPointerDownOutside={event=>{if(overMenu.current)event.preventDefault();}} onOpenAutoFocus={event=>{event.preventDefault();(event.currentTarget as HTMLElement).focus();}} onKeyDown={event=>{if(event.key==="Escape"&&!(event.target as Element).closest("[role=menu]"))closeMenu();}} className="mobile-workspace-menu top-0 left-0 flex h-dvh w-[min(280px,100vw)] max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-y-auto rounded-none border-0 p-0 sm:max-w-none">
     <DialogTitle className="sr-only">Workspace menu</DialogTitle>
     <DialogDescription className="sr-only">Navigate your Neander E-Signatures workspace.</DialogDescription>
     {sidebar(true)}
   </DialogContent>
 </Dialog><span className="breadcrumb"><span className={parentPage?"breadcrumb-older":"breadcrumb-root"}>Workspace <span>/</span> </span>{settingsActive?<><Link href={settingsHref("contacts")}>Settings</Link>{settingsSection&&<><span>/</span><strong>{settingsSection.title}</strong></>}</>:(path.startsWith("/envelopes/")?<><Link href="/envelopes">Envelopes</Link><span>/</span><strong>{path==="/envelopes/new"?"New envelope":"Envelope details"}</strong></>:<strong>{path.startsWith("/envelopes")?"Envelopes":path==="/"?"Overview":path==="/team"?"Team":path==="/account"?"Your account":"Page not found"}</strong>)}</span></header>
 <main className="content-area" aria-busy={loading||refreshing||routePending}>
 {known&&workspace.verificationOnly&&<div className="email-setup-note" role="status"><Mail size={16} aria-hidden="true"/><p><strong>Email delivery is off.</strong> Nobody gets an email from this workspace. You can still send: copy each person’s link and pass it on yourself.</p>{workspace.role==="admin"?<Link href="/settings/email-jobs" aria-label="What to do while email is off">What to do <ArrowUpRight size={12} aria-hidden="true"/></Link>:<p className="email-setup-hint">An administrator can see how to turn it on.</p>}</div>}
 {error?<CardSetup error={error} onRetry={refresh}/>:loading?<ContentLoader page/>:<>{refreshError&&<div className="workspace-refresh-error"><ErrorNotice error={refreshError}/><Button variant="outline" onClick={()=>void refresh?.()}>Try again</Button></div>}<div hidden={waiting}><PageEnter page={page}>{children}</PageEnter></div>{waiting&&<div className="route-waiting"><ContentLoader page/></div>}</>}</main><footer className="app-footer"><span>Neander E-Signatures</span><span>Private documents. Clear evidence.</span></footer></div></div>
 <Dialog open={signOutFailed} onOpenChange={open=>{if(!signingOut)setSignOutFailed(open);}}><DialogContent className="sm:max-w-md" closeDisabled={signingOut} onCloseAutoFocus={event=>{event.preventDefault();personRow.current?.focus();}}><DialogHeader><DialogTitle>{signOutProblem.title}</DialogTitle><DialogDescription role="alert">{signOutProblem.text}</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" disabled={signingOut} onClick={()=>setSignOutFailed(false)}>Cancel</Button><Button disabled={signingOut} onClick={()=>void signOut()}>{signingOut?"Signing out…":"Try again"}</Button></DialogFooter></DialogContent></Dialog></TooltipProvider></PeoplePictures>;
}
// The number is decoration for people who see it; the label carries it for everyone else.
export function CountBadge({value}:{value:number}){return <span data-count-badge="" aria-hidden="true">{value>99?"99+":value}</span>;}
export function PageHeading({eyebrow,title,description,action}:{eyebrow?:string;title:string;description:string;action?:ReactNode}){return <div className="page-heading"><div>{eyebrow&&<p className="eyebrow">{eyebrow}</p>}<h1>{title}</h1><p>{description}</p></div>{action}</div>;}
export function Empty({title,children}:{title:string;children:ReactNode}){return <div className="empty-state"><Files/><h3>{title}</h3><p>{children}</p></div>;}

function CardSetup({error,onRetry}:{error:ApiError;onRetry?:()=>Promise<void>}){return <section className="setup-state"><Database size={32}/><p className="eyebrow">Workspace</p><h1>{error.code==="DATABASE_SETUP_REQUIRED"?"Your workspace needs a database":"Your workspace couldn’t be opened"}</h1><p>{error.code==="DATABASE_SETUP_REQUIRED"?"Private documents and signing records are kept in the project’s PostgreSQL database. Nothing is saved until it is connected.":"Your documents and envelopes are safe. Try again in a moment."}</p><ErrorNotice error={error}/><div className="flex flex-wrap gap-3"><Button onClick={()=>void onRetry?.()}>Check again</Button></div><p className="text-sm text-muted-foreground">If it stays like this, tell the person who runs this workspace.</p></section>;}
