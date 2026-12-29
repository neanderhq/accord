import { envelopeSections,type EnvelopeSection } from "./envelope-wizard";
import { parseCalendarDay } from "./dates";
import { refusedWrites } from "./history-guard";
import { envelopeStates } from "./ui-types";

// An envelope opened over a list is ?envelope=<id> on that list. Its Activity tab
// adds &tab=activity and the open step of a draft &step=<name>, on the full page too.
// The list keeps its status, visibility and dates beside them, named as in the CSV
// export. Search text, recipient, folder and tag can name a client, so they stay out
// of the address, which links, browser history and server logs keep. They live in the
// history entry, so reload, Back and Forward bring them back and a copied link does not.
type Query={get(name:string):string|null}|null;

// Set on history entries that a click on the list added, so Close can go back to it.
type PrivateFilters=Pick<ListFilters,typeof privateNames[number]>;
// `list` names the person and page the filters belong to, so nobody else gets them back.
type Entry={envelopeOpened?:boolean;privateFilters?:PrivateFilters&{list:string}}|null;
const entry=()=>typeof history==="undefined"?null:history.state as Entry;
export function wasOpenedHere(){return !!entry()?.envelopeOpened;}
// Next.js keeps its own values and learns the address only when they are not passed in.
function entryState(opened:boolean){const privateFilters=entry()?.privateFilters;return {...(opened?{envelopeOpened:true}:{}),...(privateFilters?{privateFilters}:{})};}
// The browser may refuse a write (see history-guard). Callers learn that it was not kept.
function write(kind:"pushState"|"replaceState",state:object,url:string){const before=refusedWrites();history[kind](state,"",url);return refusedWrites()===before;}
export function replaceAddress(url:string){return write("replaceState",entryState(wasOpenedHere()),url);}
export function pushOpenedAddress(url:string){return write("pushState",entryState(true),url);}

// The id becomes part of a request path, so only plain ids are read.
export function openEnvelope(query:Query):string|null{
 const id=query?.get("envelope");
 return id&&/^[\w-]+$/.test(id)?id:null;
}

export function withEnvelope(href:string,id:string|null):string{
 const url=new URL(href);url.searchParams.delete("tab");url.searchParams.delete("step");
 if(id)url.searchParams.set("envelope",id);else url.searchParams.delete("envelope");
 return url.pathname+url.search+url.hash;
}
export function withEnvelopeTab(href:string,tab:string):string{
 const url=new URL(href);
 if(tab==="activity")url.searchParams.set("tab",tab);else url.searchParams.delete("tab");
 return url.pathname+url.search+url.hash;
}
// The delivery log names its second list the same way: ?log=webhooks. It stays while an envelope is open over it.
export function withDeliveryLog(href:string,webhooks:boolean):string{
 const url=new URL(href);
 if(webhooks)url.searchParams.set("log","webhooks");else url.searchParams.delete("log");
 return url.pathname+url.search+url.hash;
}
export function envelopeStep(query:Query):EnvelopeSection{
 const step=query?.get("step");
 return envelopeSections.find(name=>name===step)??"details";
}
export function withEnvelopeStep(href:string,step:EnvelopeSection):string{
 const url=new URL(href);
 if(step==="details")url.searchParams.delete("step");else url.searchParams.set("step",step);
 return url.pathname+url.search+url.hash;
}

export const noFilters={search:"",status:"all",visibility:"active",folder:"all",tag:"all",from:"",to:"",recipient:"all"};
export type ListFilters=typeof noFilters;
const filterNames=Object.keys(noFilters) as (keyof ListFilters)[];
const privateNames=["search","recipient","folder","tag"] as const;
// Several statuses stand in one value, "draft,sent", in the order of the list.
export function chosenStatuses(value:string):string[]{const asked=value.split(",");return envelopeStates.filter(state=>asked.includes(state));}
// Values the list does not know fall back to showing everything. Older links still carry the private ones.
export function listFilters(query:Query,kept:Partial<PrivateFilters>={}):ListFilters{
 const read=Object.fromEntries(filterNames.map(name=>[name,query?.get(name)||noFilters[name]])) as ListFilters;
 for(const name of privateNames)if(!query?.get(name)&&typeof kept[name]==="string")read[name]=kept[name]||noFilters[name];
 return {...read,status:chosenStatuses(read.status).join(",")||"all",visibility:["archived","deleted"].includes(read.visibility)?read.visibility:"active",from:parseCalendarDay(read.from),to:parseCalendarDay(read.to)};
}
export function sameFilters(a:ListFilters,b:ListFilters){return filterNames.every(name=>a[name]===b[name]);}
export function withFilters(href:string,filters:ListFilters):string{
 const url=new URL(href);
 for(const name of filterNames)if(filters[name]===noFilters[name]||(privateNames as readonly string[]).includes(name))url.searchParams.delete(name);else url.searchParams.set(name,filters[name]);
 return url.pathname+url.search+url.hash;
}
export function keptFilters(list:string):Partial<PrivateFilters>{const kept=entry()?.privateFilters;return kept?.list===list?kept:{};}
export function keepFilters(filters:ListFilters,list:string){
 const {search,recipient,folder,tag}=filters,any=privateNames.some(name=>filters[name]!==noFilters[name]);
 return write("replaceState",{...entryState(wasOpenedHere()),privateFilters:any?{search,recipient,folder,tag,list}:undefined},withFilters(location.href,filters));
}
export function carriesPrivateFilters(query:URLSearchParams){return privateNames.some(name=>query.has(name));}

// Choosing the page's own link clears the list, also when the address stays the same.
export const listCleared="accord:list-cleared";
export function clearList(href:string){const next=new URL(href,location.href);if(next.pathname===location.pathname&&!next.search)window.dispatchEvent(new Event(listCleared));}
