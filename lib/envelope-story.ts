import { formatDay,formatMinute } from "./dates";
import { envelopePermissions,finishedStates,signingTurn } from "./envelope-wizard";
import type { EnvelopeView,RecipientView,WorkspaceView } from "./ui-types";

export const underWay=(envelope:EnvelopeView)=>["sent","viewed","part-signed"].includes(envelope.state);
const answered=(person:RecipientView)=>["signed","declined"].includes(person.status);
/** The people who can sign at this moment. */
export const canSignNow=(envelope:EnvelopeView)=>underWay(envelope)?envelope.recipients.filter(person=>!answered(person)&&!signingTurn(envelope,person)):[];
// A date in a sentence stays on one line.
const whole=(text:string)=>text.replaceAll(" ","\u00a0"),day=(time:string)=>whole(formatDay(time));
export const eventTime=(envelope:EnvelopeView,name:string)=>envelope.events.findLast(entry=>entry.event===name)?.created_at;

/** "Avery, Jordan and 3 others" */
export function names(people:{name:string}[]):string {
  const shown=people.length>3?[...people.slice(0,2).map(person=>person.name),`${people.length-2} others`]:people.map(person=>person.name);
  return shown.length<2?shown[0]??"":`${shown.slice(0,-1).join(", ")} and ${shown.at(-1)}`;
}
/** What is happening with an envelope, in a sentence or two. */
export function envelopeStory(envelope:EnvelopeView):string {
  const {recipients,state}=envelope,signed=recipients.filter(person=>person.status==="signed"),several=recipients.length>1;
  if(envelope.lifecycle?.deleted_at)return state==="draft"?"This draft was deleted.":"This envelope was deleted. The signed originals are kept.";
  if(state==="draft")return "This draft hasn’t been sent yet.";
  if(state==="completed") {
    const last=envelope.completed_at??signed.map(person=>person.signed_at??"").sort().at(-1),when=last?` on ${day(last)}`:"";
    return several?`Everyone has signed. It was completed${when}.`:`${signed[0]?.name??"The signer"} signed${when}.`;
  }
  const count=several?signed.length?` ${signed.length} of ${recipients.length} people had signed.`:" Nobody had signed.":"";
  if(state==="declined") {
    const person=recipients.find(other=>other.status==="declined"),time=eventTime(envelope,"declined");
    return `${person?.name??"Someone"} declined to sign${time?` on ${day(time)}`:""}.${count}`;
  }
  if(state==="expired")return `The time to sign ended${envelope.expires_at?` on ${whole(formatMinute(envelope.expires_at)).replace("\u00a0at"," at")}`:""}.${count}`;
  if(state==="voided") {const time=eventTime(envelope,"voided");return `This envelope was voided${time?` on ${day(time)}`:""}. Nobody can sign it any more.`;}
  const now=canSignNow(envelope),next=envelope.routing==="sequential"?recipients.filter(person=>!answered(person)&&!now.includes(person))[0]:undefined;
  const one=signed.length===1?signed[0]:null;
  return `Waiting for ${names(now)}.${next?` ${next.name} signs next.`:""}${one?` ${one.name} signed${one.signed_at?` on ${day(one.signed_at)}`:""}.`:signed.length?` ${signed.length} of ${recipients.length} people have signed.`:""}`;
}

/** People whose name and address can still be put right. Someone who started the envelope confirmed their own address. */
export const canCorrect=(envelope:EnvelopeView,person:RecipientView)=>underWay(envelope)&&!answered(person)&&!envelope.started_by_signer;
export type EnvelopePart="correct"|"share"|"template"|"schedule"|"copy"|"evidence"|"links"|"archive"|"restore"|"void"|"reissue"|"delete";
/** What the menu of an envelope that was sent offers this person, in groups. */
export function envelopeParts(workspace:WorkspaceView,envelope:EnvelopeView):EnvelopePart[][] {
  if(envelope.state==="draft")return [];
  const {canManage}=envelopePermissions(workspace,envelope),finished=finishedStates.includes(envelope.state),away=!!(envelope.lifecycle?.archived_at||envelope.lifecycle?.deleted_at);
  const open=underWay(envelope),groups:EnvelopePart[][]=[
    canManage?["share","template","schedule",...(envelope.copies?.length?["copy" as const]:[])]:[],
    ["evidence",...(canManage&&workspace.developmentLinks&&(open||envelope.state==="completed")?["links" as const]:[])],
    canManage?[...(finished?[away?"restore" as const:"archive" as const]:[]),...(open?["void" as const]:[]),...(finished&&workspace.role==="admin"&&!envelope.lifecycle?.deleted_at?["delete" as const]:[])]:[],
  ];
  return groups.filter(group=>group.length);
}

export type Arrival={area?:"people"|"documents"|"activity";part?:EnvelopePart};
/** Where an address leads. Older ones name a tab, or a section that has since moved to a part of the page or to the menu. */
export function envelopeArrival(query:{get(name:string):string|null}|null,workspace:WorkspaceView,envelope:EnvelopeView):Arrival {
  if(query?.get("tab")==="activity")return {area:"activity"};
  const step=query?.get("step"),part=step==="sharing"?"share":step==="lifecycle"?"schedule":undefined;
  if(part)return envelopeParts(workspace,envelope).flat().includes(part)?{part}:{};
  return step==="recipients"||step==="signing"?{area:"people"}:step==="fields"?{area:"documents"}:{};
}
/** What deleting an envelope does to the templates that were made from it. */
export function templatesStop({templates=[]}:Pick<EnvelopeView,"templates">):string {
  if(!templates.length)return "";
  const named=names(templates.map(name=>({name:`“${name}”`})));
  return `The ${templates.length===1?"template":"templates"} ${named} ${templates.length===1?"uses":"use"} its files, so ${templates.length===1?"it":"they"} can’t be used until the envelope is restored.`;
}
