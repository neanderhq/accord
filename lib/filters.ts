import { dayIn } from "./dates";
export type Filters={from?:string;to?:string;recipient?:string;search?:string;status?:string;folder?:string;tag?:string;visibility?:string};
type Row={created_at:string|Date;title:string;state:string;folder:string;tags:string[];owner_name?:string;recipients?:{name:string;email:string}[]|null;deleted_at?:string|Date|null;archived_at?:string|Date|null};
const chosen=(value?:string)=>value&&value!=="all"?value:"";
/** One rule for the list and its CSV export. A day is a day in `timeZone`, which is the browser's own when left out. */
export function envelopeFilter(f:Filters,timeZone?:string):(e:Row)=>boolean{
 const dayOf=dayIn(timeZone),search=(f.search??"").toLowerCase(),recipient=chosen(f.recipient).toLowerCase(),statuses=chosen(f.status).split(",").filter(Boolean),folder=chosen(f.folder),tag=chosen(f.tag);
 return e=>{
  const day=f.from||f.to?dayOf(e.created_at):"";
  return (!f.from||day>=f.from)&&(!f.to||day<=f.to)&&(!statuses.length||statuses.includes(e.state))&&(!folder||e.folder===folder)&&(!tag||e.tags.includes(tag))
   &&(!recipient||!!e.recipients?.some(r=>`${r.name} ${r.email}`.toLowerCase().includes(recipient)))
   &&(!search||`${e.title} ${e.owner_name??""} ${e.recipients?.map(r=>`${r.name} ${r.email}`).join(" ")??""}`.toLowerCase().includes(search))
   &&(f.visibility==="deleted"?!!e.deleted_at:f.visibility==="archived"?!!e.archived_at&&!e.deleted_at:!e.deleted_at&&!e.archived_at);
 };
}
