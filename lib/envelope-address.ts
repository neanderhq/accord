import { envelopeSections,type EnvelopeSection } from "./envelope-wizard";
import { parseCalendarDay } from "./dates";
import { envelopeStates } from "./ui-types";

// An envelope opened over a list is ?envelope=<id> on that list. Its Activity tab
// adds &tab=activity and its open step &step=<name>, on the full page too.
// The list keeps its filters beside them, named as in the CSV export. What someone
// typed, a name or an email, stays out of the address, which links, browser history
// and server logs keep. It lives in the history entry, so reload, Back and Forward
// bring it back and a copied link does not.
type Query={get(name:string):string|null}|null;

// Set on history entries that a click on the list added, so Close can go back to it.
type ListText={search:string;recipient:string};
// `list` names the person and page the text belongs to, so nobody else gets it back.
type Entry={envelopeOpened?:boolean;listText?:ListText&{list:string}}|null;
const entry=()=>typeof history==="undefined"?null:history.state as Entry;
export function wasOpenedHere(){return !!entry()?.envelopeOpened;}
// Next.js keeps its own values and learns the address only when they are not passed in.
function entryState(opened:boolean){const listText=entry()?.listText;return {...(opened?{envelopeOpened:true}:{}),...(listText?{listText}:{})};}
export function replaceAddress(url:string){history.replaceState(entryState(wasOpenedHere()),"",url);}
export function pushOpenedAddress(url:string){history.pushState(entryState(true),"",url);}

// The id becomes part of a request path, so only plain ids are read.
export function openEnvelope(query:Query):string|null{
 const id=query?.get("envelope");
 return id&&/^[\w-]+$/.test(id)?id:null;
}
export function envelopeTab(query:Query):"details"|"activity"{return query?.get("tab")==="activity"?"activity":"details";}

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
export function envelopeStep(query:Query):EnvelopeSection{
 const step=query?.get("step");
 return step&&Object.hasOwn(envelopeSections,step)?step as EnvelopeSection:"details";
}
export function withEnvelopeStep(href:string,step:EnvelopeSection):string{
 const url=new URL(href);
 if(step==="details")url.searchParams.delete("step");else url.searchParams.set("step",step);
 return url.pathname+url.search+url.hash;
}

export const noFilters={search:"",status:"all",visibility:"active",folder:"all",tag:"all",from:"",to:"",recipient:"all"};
export type ListFilters=typeof noFilters;
const filterNames=Object.keys(noFilters) as (keyof ListFilters)[];
const typedNames=["search","recipient"] as const;
// Values the list does not know fall back to showing everything. Older links still carry the typed text.
export function listFilters(query:Query,typed:Partial<ListText>={}):ListFilters{
 const read=Object.fromEntries(filterNames.map(name=>[name,query?.get(name)||noFilters[name]])) as ListFilters;
 for(const name of typedNames)if(!query?.get(name)&&typeof typed[name]==="string")read[name]=typed[name]||noFilters[name];
 return {...read,status:envelopeStates.includes(read.status)?read.status:"all",visibility:["archived","deleted"].includes(read.visibility)?read.visibility:"active",from:parseCalendarDay(read.from),to:parseCalendarDay(read.to)};
}
export function sameFilters(a:ListFilters,b:ListFilters){return filterNames.every(name=>a[name]===b[name]);}
export function withFilters(href:string,filters:ListFilters):string{
 const url=new URL(href);
 for(const name of filterNames)if(filters[name]===noFilters[name]||(typedNames as readonly string[]).includes(name))url.searchParams.delete(name);else url.searchParams.set(name,filters[name]);
 return url.pathname+url.search+url.hash;
}
export function typedText(list:string):Partial<ListText>{const text=entry()?.listText;return text?.list===list?text:{};}
export function keepFilters(filters:ListFilters,list:string){
 const {search,recipient}=filters,typed=search!==noFilters.search||recipient!==noFilters.recipient;
 history.replaceState({...entryState(wasOpenedHere()),listText:typed?{search,recipient,list}:undefined},"",withFilters(location.href,filters));
}
export function carriesTypedText(query:URLSearchParams){return typedNames.some(name=>query.has(name));}

// Choosing the page's own link clears the list, also when the address stays the same.
export const listCleared="accord:list-cleared";
export function clearTypedText(){if(!entry()?.listText)return;history.replaceState({...entryState(wasOpenedHere()),listText:undefined},"",location.href);window.dispatchEvent(new Event(listCleared));}
