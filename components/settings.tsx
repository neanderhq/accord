"use client";
import { BookUser,Download,FileText,History,Mail,Palette,Pencil,Plus,Save,Trash2,Upload,Webhook,type LucideIcon } from "lucide-react";
import { BulkSend } from "./bulk-send";
import { DeliveryLogPage,type DeliveryLog } from "./delivery-log";
export { SettingsDeliveryLog } from "./delivery-log";
import { FileField } from "./file-field";
import { InitialsAvatar } from "./initials-avatar";
import { PictureSetting } from "./picture-setting";
import { SettingRow,SettingRows } from "./setting-row";
import { TemplateLibrary,type Colleague,type Template } from "./template-library";
import { PublishedSigningLinks } from "./published-signing-links";
import { createContext, useContext, useEffect, useRef, useState,type ReactNode } from "react";
const TitleAddon=createContext<(node:ReactNode)=>void>(()=>{});
import Link from "./workspace-link";
import { ContentLoader } from "./content-loader";
import { PanelEnter,SlideMark } from "./motion";
import { useKnown } from "./workspace-context";
import { useNewest,useSavingGuard,useUnsentGuard } from "./navigation-guard";
import { savedNotRefreshed } from "@/lib/client-api";
import type { WorkspaceView } from "@/lib/ui-types";
import { settingsSections,settingsHref,canAccessSettingsSection,brandingSettingsPayload,webhookSettingsPayload,type SettingsSectionId } from "@/app/settings/sections";
import { api, useWorkspace, ErrorNotice, StatusBadge } from "./app-kit";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { SecretInput } from "./secret-input";
import { ColorField } from "./color-field";
import { Label } from "./ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "./ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";
type Contact={id:string;name:string;email:string};
type Settings={brand_name:string;brand_color:string;logo:string|null;retention_days:number;webhook_url:string|null;webhook_configured:boolean;emailConfigured:boolean;emailFrom?:string|null;emailDispatchEnabled:boolean;schedulerConfigured:boolean;webhookDispatchEnabled:boolean};
type SettingsData={settings?:Settings;log?:DeliveryLog;contacts?:Contact[];templates?:Template[];colleagues?:Colleague[]};
export async function loadSettingsSection(section:SettingsSectionId,role:string,request:<T>(path:string)=>Promise<T>=api):Promise<SettingsData>{
 if(!canAccessSettingsSection(section,role))throw new Error("Only company administrators can access this settings page.");
 switch(section){
  case "contacts":return {contacts:await request<Contact[]>("/api/manage/contacts")};
  case "branding":case "webhook":case "email-jobs":return {settings:await request<Settings>("/api/manage/settings")};
  case "delivery-log":return {log:await request<DeliveryLog>("/api/manage/deliveries")};
  case "templates":{const [templates,colleagues]=await Promise.all([request<Template[]>("/api/manage/templates"),request<Colleague[]>("/api/manage/colleagues")]);return {templates,colleagues};}
 }
}
const sectionIcons:Record<SettingsSectionId,LucideIcon>={contacts:BookUser,branding:Palette,"email-jobs":Mail,"delivery-log":History,webhook:Webhook,templates:FileText};
export function SettingsNavigation({section,role}:{section:SettingsSectionId;role:string}){
 return <nav className="settings-nav" aria-label="Settings navigation" data-slide-track=""><SlideMark className="settings-nav-mark"/>{settingsSections.filter(item=>canAccessSettingsSection(item.id,role)).map(item=>{const Icon=sectionIcons[item.id];return <Link key={item.id} href={settingsHref(item.id)} aria-current={item.id===section?"page":undefined}><Icon aria-hidden="true"/><span>{item.title}</span></Link>;})}</nav>;
}
export function sectionOrder(section:SettingsSectionId){return settingsSections.findIndex(item=>item.id===section);}
// `target` is the section just chosen, which the navigation shows before its content is ready.
export function SettingsPage({section,target=section,workspace,children}:{section:SettingsSectionId;target?:SettingsSectionId;workspace:WorkspaceView;children?:ReactNode}){
 const selected=settingsSections.find(item=>item.id===section)!,[addon,setAddon]=useState<ReactNode>(null);
 useEffect(()=>{setAddon(null);},[section]);
 return <TitleAddon.Provider value={setAddon}><div className="settings-layout"><SettingsNavigation section={target} role={workspace.role}/><div className="settings-content"><PanelEnter order={sectionOrder(section)}><div className="page-heading"><div><div className="page-title-row"><h1>{selected.title}</h1>{addon}</div><p>{selected.description}</p></div></div></PanelEnter>{canAccessSettingsSection(section,workspace.role)?children??<SettingsSection key={`${section}:${workspace.company.id}:${workspace.role}`} section={section} workspace={workspace}/>:<p role="alert" className="settings-no-access">You don’t have access to this page. Only company administrators can manage these settings. Choose Contacts or Reusable templates from the settings navigation.</p>}</div></div></TitleAddon.Provider>;
}
const dataUrl=(picture:Blob)=>new Promise<string>((done,failed)=>{const reader=new FileReader();reader.onload=()=>done(reader.result as string);reader.onerror=()=>failed(new Error("This picture couldn’t be read. Choose it again."));reader.readAsDataURL(picture);});
const brandingOf=(settings:SettingsData["settings"])=>({brandName:settings?.brand_name??"",brandColor:settings?.brand_color??"#2563eb",retentionDays:settings?.retention_days??365});
export function SettingsWorkspace({section}:{section:SettingsSectionId}){
 const w=useWorkspace();
 if(w.loading)return <ContentLoader page/>;
 return canAccessSettingsSection(section,w.workspace.role)?<SettingsSection key={`${section}:${w.workspace.company.id}:${w.workspace.role}`} section={section} workspace={w.workspace}/>:null;
}

function SettingsSection({section,workspace}:{section:SettingsSectionId;workspace:WorkspaceView}){
 const {refresh}=useWorkspace();
 const {known,remember}=useKnown<SettingsData>(`settings:${section}`);
 // A page shows its last answer at once and refreshes quietly. In the two forms a late answer
 // never replaces what someone is typing, and saving waits for it: a save writes every field.
 const [shown]=useState(known),[current,setCurrent]=useState(!known);
 const [data,setData]=useState<SettingsData|null>(shown??null),[error,setError]=useState<Error|null>(null),[failure,setFailure]=useState<Error|null>(null),[busy,setSaving]=useState(false),[notice,setNotice]=useState(""),[removing,setRemoving]=useState<Contact|null>(null),[csv,setCsv]=useState(""),[importResult,setImportResult]=useState<{imported:number;errors:{row:number;error:string}[]}|null>(null),[branding,setBranding]=useState(()=>brandingOf(shown?.settings)),[webhook,setWebhook]=useState({url:shown?.settings?.webhook_url??"",secret:""}),[contactForm,setContactForm]=useState<{id?:string;name:string;email:string}>({name:"",email:""}),[contactOpen,setContactOpen]=useState(false),[importOpen,setImportOpen]=useState(false);
 // `error` is about the page’s own data, `failure` about the last save. A form opens without the last one’s failure.
 function openForm(open:()=>void){setFailure(null);setNotice("");open();}
 function openContact(contact?:Contact){setContactForm(contact?{id:contact.id,name:contact.name,email:contact.email}:{name:"",email:""});openForm(()=>setContactOpen(true));}
 function openImport(){setImportResult(null);setCsv("");openForm(()=>setImportOpen(true));}
 const settings=data?.settings,log=data?.log,contacts=data?.contacts??[],templates=data?.templates??[],colleagues=data?.colleagues??[],canWrite=workspace.role!=="read-only";
 // `typing` keeps each field that was changed since the last answer. After a save the saved values win.
 const answered=useRef(shown?.settings);
 function applyData(next:SettingsData,typing=false){
  const was=typing?answered.current:undefined;answered.current=next.settings;
  setData(next);remember(next);setError(null);setCurrent(true);if(!next.settings)return;
  const branding=brandingOf(next.settings),before=was&&brandingOf(was),url=next.settings.webhook_url??"";
  setBranding(old=>before?{brandName:old.brandName===before.brandName?branding.brandName:old.brandName,brandColor:old.brandColor===before.brandColor?branding.brandColor:old.brandColor,retentionDays:old.retentionDays===before.retentionDays?branding.retentionDays:old.retentionDays}:branding);
  setWebhook(old=>was?{url:old.url===(was.webhook_url??"")?url:old.url,secret:old.secret}:{url,secret:""});
 }
 const newest=useNewest(),typed=!!settings&&(section==="branding"?branding.brandName!==settings.brand_name||branding.brandColor!==settings.brand_color||branding.retentionDays!==settings.retention_days:section==="webhook"&&(webhook.url!==(settings.webhook_url??"")||!!webhook.secret));
 useSavingGuard(busy);useUnsentGuard(typed&&!busy,false,"Leave without saving? Your changes on this page will be lost.");
 async function load(typing=false){const latest=newest(),next=await loadSettingsSection(section,workspace.role);if(latest())applyData(next,typing);}
 // The change is saved by now, so this is said in a form that stays open too.
 async function reload(){try{await load();}catch(e){const problem=savedNotRefreshed(e);setError(problem);setFailure(problem);}}
 function retry(){setError(null);setFailure(null);void load(true).catch(setError);}
 useEffect(()=>{let active=true;const latest=newest();loadSettingsSection(section,workspace.role).then(next=>{if(active&&latest())applyData(next,true);}).catch(e=>{if(active&&latest())setError(e);});return ()=>{active=false;};},[section,workspace.role,newest]);
 async function run(fn:()=>Promise<string|void>){setSaving(true);setFailure(null);setNotice("");try{setNotice(await fn()??"");}catch(e){setFailure(e as Error);}finally{setSaving(false);}}
 // Saved at once. What is typed in the other fields stays.
 async function saveLogo(picture:Blob|null){
  await api("/api/manage/settings",{method:"POST",body:JSON.stringify({logo:picture&&await dataUrl(picture)})});
  await Promise.all([load(true).catch(problem=>setError(savedNotRefreshed(problem))),refresh(true)]);
 }
 const setTitleAddon=useContext(TitleAddon);
 useEffect(()=>{if(section!=="email-jobs"||!settings)return;const ready=settings.emailConfigured&&settings.emailDispatchEnabled;setTitleAddon(<StatusBadge tone={ready?"completed":"sent"}>{ready?"Email is on":"Email is off"}</StatusBadge>);return ()=>setTitleAddon(null);},[section,settings,setTitleAddon]);
 return <section className="settings-section" data-settings-section={section} data-content-enter={data&&!shown?"":undefined}><ErrorNotice error={error}/>{!contactOpen&&!importOpen&&!removing&&failure!==error&&<ErrorNotice error={failure}/>}<div role="status" className="task-done">{notice&&<p className="notice">{notice}</p>}</div>{error&&<Button variant="outline" onClick={retry}>Try again</Button>}{!data?(!error&&<ContentLoader page label={`Loading ${settingsSections.find(item=>item.id===section)!.title}`}/>):<>
 {section==="contacts"&&<div className="settings-card contacts-panel"><div className="settings-card-head"><div><h2>Saved contacts</h2><p>{contacts.length} {contacts.length===1?"contact":"contacts"}</p></div>{canWrite&&contacts.length>0&&<div className="settings-card-actions"><Button variant="outline" disabled={busy} onClick={openImport}><Upload/>Import contacts</Button><Button disabled={busy} onClick={()=>openContact()}><Plus/>Add contact</Button></div>}</div>
 {contacts.length?<><Table className="settings-table"><TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Email</TableHead>{canWrite&&<TableHead><span className="sr-only">Actions</span></TableHead>}</TableRow></TableHeader><TableBody>{contacts.map(c=><TableRow key={c.id}><TableCell><div className="team-person"><InitialsAvatar id={c.email.toLowerCase()} name={c.name} size="small"/><strong>{c.name}</strong></div></TableCell><TableCell className="text-muted-foreground">{c.email}</TableCell>{canWrite&&<TableCell className="settings-row-actions"><Button variant="ghost" size="sm" disabled={busy} aria-label={`Edit ${c.name}`} onClick={()=>openContact(c)}><Pencil/>Edit</Button><Button variant="ghost" size="sm" className="danger-action" disabled={busy} aria-label={`Remove ${c.name}`} onClick={()=>openForm(()=>setRemoving(c))}><Trash2/>Remove</Button></TableCell>}</TableRow>)}</TableBody></Table></>
 :<div className="settings-empty"><span className="settings-empty-icon" aria-hidden="true"><BookUser/></span><h2>No contacts yet</h2><p>Save the people you send to often, or import them from a CSV file.</p>{canWrite&&<div className="settings-card-actions"><Button disabled={busy} onClick={()=>openContact()}><Plus/>Add contact</Button><Button variant="outline" disabled={busy} onClick={openImport}><Upload/>Import contacts</Button></div>}</div>}
 <Dialog open={!!removing} onOpenChange={open=>{if(!open&&!busy)setRemoving(null);}}><DialogContent className="sm:max-w-md" closeDisabled={busy}><DialogHeader><DialogTitle>Remove {removing?.name}?</DialogTitle><DialogDescription>{removing?.email} is no longer suggested when you add people. Envelopes stay as they are.</DialogDescription></DialogHeader><ErrorNotice error={failure}/><DialogFooter><Button variant="outline" disabled={busy} onClick={()=>setRemoving(null)}>Keep contact</Button><Button variant="destructive" disabled={busy} onClick={()=>{const target=removing!;void run(async()=>{await api("/api/manage/contact-delete",{method:"POST",body:JSON.stringify({id:target.id})});await reload();setRemoving(null);return `${target.name} removed.`;});}}><Trash2/>{busy?"Removing…":"Remove contact"}</Button></DialogFooter></DialogContent></Dialog>
 <Dialog open={contactOpen} onOpenChange={open=>{if(!busy)setContactOpen(open);}}><DialogContent className="sm:max-w-md" closeDisabled={busy}><DialogHeader><DialogTitle>{contactForm.id?"Edit contact":"Add contact"}</DialogTitle><DialogDescription>They are suggested when you type a name or email address in a new envelope.</DialogDescription></DialogHeader><form className="form-stack" onSubmit={event=>{event.preventDefault();void run(async()=>{await api("/api/manage/contacts",{method:"POST",body:JSON.stringify(contactForm)});setContactForm({name:"",email:""});setContactOpen(false);await reload();return `${contactForm.name.trim()} saved.`;});}}><div className="settings-field"><Label htmlFor="contact-name">Contact name</Label><Input id="contact-name" disabled={busy} placeholder="e.g. Avery Morgan" required maxLength={100} value={contactForm.name} onChange={e=>setContactForm({...contactForm,name:e.target.value})}/></div><div className="settings-field"><Label htmlFor="contact-email">Contact email</Label><Input id="contact-email" disabled={busy} type="email" placeholder="name@company.com" required value={contactForm.email} onChange={e=>setContactForm({...contactForm,email:e.target.value})}/></div><ErrorNotice error={failure}/><DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={()=>setContactOpen(false)}>Cancel</Button><Button disabled={busy}>{contactForm.id?<Save/>:<Plus/>}{busy?"Saving…":contactForm.id?"Save contact changes":"Add contact"}</Button></DialogFooter></form></DialogContent></Dialog>
 <Dialog open={importOpen} onOpenChange={open=>{if(!busy)setImportOpen(open);}}><DialogContent className="sm:max-w-lg" closeDisabled={busy}><DialogHeader><DialogTitle>Import contacts</DialogTitle><DialogDescription>Upload a CSV with name and email columns, or paste the rows below.</DialogDescription></DialogHeader><div className="form-stack"><Button variant="outline" className="self-start" asChild><a href="/api/manage/contact-template"><Download/>Download CSV template</a></Button><FileField id="csv-import" label="CSV file" button="Choose a CSV file" accept=".csv,text/csv" disabled={busy} onFile={file=>{void run(async()=>{const text=await file.text();setCsv(text);setImportResult(await api("/api/manage/contact-import",{method:"POST",body:JSON.stringify({csv:text})}));await reload();});}}/><div className="settings-field"><Label htmlFor="contacts-csv">Or paste rows</Label><textarea id="contacts-csv" disabled={busy} className="settings-textarea" placeholder={"name,email\nAvery Morgan,avery@client.test"} value={csv} onChange={e=>setCsv(e.target.value)}/></div>{importResult&&<p role="status" className="text-sm">Imported {importResult.imported}{importResult.errors.length?` · ${importResult.errors.length} row errors (${importResult.errors.map(v=>`row ${v.row}: ${v.error}`).join("; ")})`:""}</p>}<ErrorNotice error={failure}/></div><DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={()=>setImportOpen(false)}>Close</Button><Button disabled={busy||!csv.trim()} onClick={()=>run(async()=>{setImportResult(await api("/api/manage/contact-import",{method:"POST",body:JSON.stringify({csv})}));await reload();})}><Upload/>{busy?"Importing…":"Import CSV"}</Button></DialogFooter></DialogContent></Dialog>
</div>}
 {section==="branding"&&settings&&<div className="settings-card"><SettingRows inset><PictureSetting id="logo" label="Logo" help="Shown in the menu, in emails, on invitations and where people sign." picture={settings.logo} empty={<span aria-hidden="true">{settings.brand_name.trim().slice(0,1).toUpperCase()}</span>} onSave={saveLogo}/></SettingRows>
 <SettingRows inset foot={<Button disabled={busy||!current}><Save/>Save workspace branding</Button>} onSubmit={event=>{event.preventDefault();void run(async()=>{await api("/api/manage/settings",{method:"POST",body:JSON.stringify(brandingSettingsPayload(branding))});/* The menu shows the name and logo too. */await Promise.all([reload(),refresh(true)]);return "Branding saved.";});}}>
 <SettingRow id="brand-name" control="field" label="Brand name" help="Shown beside the logo, everywhere your company is named."><Input id="brand-name" aria-describedby="brand-name-help" disabled={busy} placeholder="e.g. Northstar Studio" required maxLength={100} value={branding.brandName} onChange={e=>setBranding({...branding,brandName:e.target.value})}/></SettingRow>
 <SettingRow id="brand-color" control="field" label="Brand color" help="Shown at the top of the page where people sign, and in your emails."><ColorField id="brand-color" disabled={busy} label="Brand color" value={branding.brandColor} onChange={brandColor=>setBranding({...branding,brandColor})}/></SettingRow>
 <SettingRow id="retention" control="field" label="Retention days" help="So many days after an envelope is finished, it moves to the archived envelopes. Nothing is deleted."><Input id="retention" aria-describedby="retention-help" disabled={busy} placeholder="e.g. 365" required type="number" min={1} max={3650} value={branding.retentionDays} onChange={e=>setBranding({...branding,retentionDays:Number(e.target.value)})}/></SettingRow>
</SettingRows></div>}
 {section==="email-jobs"&&settings&&<SettingRows>
 <SettingRow id="email" label="Email" help={settings.emailConfigured?"Requests to sign, reminders and copies go out by themselves. The delivery log shows each one.":"Neander turns email on for this app, so there is nothing to fill in here. Ask the person who published the app in Neander to turn on email for it."}><Button variant="outline" asChild><Link href={settingsHref("delivery-log")}>Open delivery log</Link></Button></SettingRow>
 {settings.emailFrom&&<SettingRow id="email-from" label="Sent from" help="Neander gives this app its address, so it can’t be changed here. Answers go to the person who sent the envelope.">{settings.emailFrom}</SettingRow>}
 {!settings.emailConfigured&&<SettingRow id="until-email" control="wide" label="Until then" help="Teammates join the same way: invite them on the Team page and copy their link. Emails that are waiting go out by themselves once email is on, if they are still needed."><ol className="email-guide"><li>Send an envelope as usual. It is ready to sign, but nobody gets an email.</li><li>Open the envelope and choose Copy link beside each person.</li><li>Pass each link on yourself, for example in your own email. A link belongs to one person.</li><li>When everyone has signed, download the files in the envelope and send them.</li></ol></SettingRow>}
 <SettingRow id="scheduler" label="Reminders and planned work" help="Sends reminders on their day and moves finished envelopes to the archive."><StatusBadge tone={settings.schedulerConfigured?"completed":"sent"}>{settings.schedulerConfigured?"Running":"Not running"}</StatusBadge></SettingRow>
 <SettingRow id="webhooks" label="Webhooks" help="Tells your own systems what happens to an envelope."><StatusBadge tone={settings.webhookDispatchEnabled?"completed":"draft"}>{settings.webhookDispatchEnabled?"Enabled":"Off"}</StatusBadge></SettingRow>
 <SettingRow id="backup" label="Recovery export" help="A copy of this workspace’s data for safekeeping."><Button asChild variant="outline"><a href="/api/manage/backup"><Download/>Download recovery export</a></Button></SettingRow>
</SettingRows>}
 {section==="delivery-log"&&<DeliveryLogPage log={log} role={workspace.role} busy={busy} onChanged={()=>void reload()} onRetry={(kind,id)=>run(async()=>{await api("/api/manage/retry",{method:"POST",body:JSON.stringify({id,kind})});await reload();return "It is tried again within a few minutes. This page shows how it went.";})}/>}
 {section==="webhook"&&settings&&<SettingRows foot={<Button disabled={busy||!current}><Save/>Save webhook</Button>} onSubmit={event=>{event.preventDefault();void run(async()=>{const on=!!webhook.url;await api("/api/manage/settings",{method:"POST",body:JSON.stringify(webhookSettingsPayload(webhook))});await reload();return on?"Webhook saved.":"Webhook saved. No more events are sent.";});}}>
 <SettingRow id="webhook-url" control="field" label="HTTPS endpoint" help="Clear it to stop sending new events."><Input id="webhook-url" aria-describedby="webhook-url-help" disabled={busy} type="url" maxLength={2000} placeholder="https://example.com/webhook" value={webhook.url} onChange={e=>setWebhook({...webhook,url:e.target.value})}/></SettingRow>
 <SettingRow id="webhook-secret" control="field" label={settings.webhook_configured?"New secret (optional)":"Secret"} help={settings.webhook_configured?"32 characters or more. Leave it blank to keep the current secret.":"32 characters or more. It proves an event is genuine."}><SecretInput what="secret" id="webhook-secret" aria-describedby="webhook-secret-help" disabled={busy} minLength={32} maxLength={128} required={!!webhook.url&&!settings.webhook_configured} autoComplete="new-password" value={webhook.secret} onChange={e=>setWebhook({...webhook,secret:e.target.value})}/></SettingRow>
</SettingRows>}
 {section==="templates"&&<div className="settings-cards">
 <TemplateLibrary templates={templates} colleagues={colleagues} workspace={workspace} busy={busy} reload={reload} onBusy={setSaving}/>
 {canWrite&&<BulkSend templates={templates}/>}{workspace.role==="admin"&&<PublishedSigningLinks templates={templates} emailOff={workspace.verificationOnly&&!workspace.developmentLinks}/>}
</div>}
 </>}</section>;
}
