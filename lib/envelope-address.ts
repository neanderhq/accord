// An envelope opened over a list is ?envelope=<id> on that list, and its
// Activity tab adds &tab=activity. The full page uses the same tab name.
type Query={get(name:string):string|null}|null;

// Set on history entries that a click on the list added, so Close can go back to it.
type Entry={envelopeOpened?:boolean}|null;
export const openedEntry={envelopeOpened:true};
export function wasOpenedHere(){return !!(history.state as Entry)?.envelopeOpened;}
// Next.js keeps its own values and learns the address only when they are not passed in.
export function replaceAddress(url:string){history.replaceState(wasOpenedHere()?{...openedEntry}:null,"",url);}

// The id becomes part of a request path, so only plain ids are read.
export function openEnvelope(query:Query):string|null{
 const id=query?.get("envelope");
 return id&&/^[\w-]+$/.test(id)?id:null;
}
export function envelopeTab(query:Query):"details"|"activity"{return query?.get("tab")==="activity"?"activity":"details";}

export function withEnvelope(href:string,id:string|null):string{
 const url=new URL(href);url.searchParams.delete("tab");
 if(id)url.searchParams.set("envelope",id);else url.searchParams.delete("envelope");
 return url.pathname+url.search+url.hash;
}
export function withEnvelopeTab(href:string,tab:string):string{
 const url=new URL(href);
 if(tab==="activity")url.searchParams.set("tab",tab);else url.searchParams.delete("tab");
 return url.pathname+url.search+url.hash;
}
