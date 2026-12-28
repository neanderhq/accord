import type { EventView } from "./ui-types";

type Person={name:string;email:string};
/** Who did something, as a person can read it. An older entry may only hold an id. */
function actorOf({actor,actor_name}:EventView) {
  if(actor_name)return actor_name;
  if(["scheduler","system"].includes(actor))return "The app";
  const [,kind,name]=/^(recipient|copy|completion):(.+)$/.exec(actor)??[];
  if(["recipient","self-service-signer"].includes(actor)||kind&&/^[0-9a-f-]{36}$/.test(name))return kind==="copy"?"Someone who gets a copy":"A signer";
  return name??(/^[\w-]{20,}$/.test(actor)?"A former colleague":actor);
}
/** What happened, in one sentence. */
export function activityText(entry:EventView):string {
  const {event,data={}}=entry,who=actorOf(entry),about=entry.about??"someone",of=(key:string)=>typeof data[key]==="string"?data[key] as string:"";
  switch(event) {
    case "draft_created":return `${who} made the draft`;
    case "draft_saved":return `${who} saved the draft`;
    case "document_added":case "document_uploaded":return `${who} added a file`;
    case "document_removed":return `${who} removed a file`;
    case "completion_copy_configured":return `${who} chose who gets a copy`;
    case "completion_copy_removed":return `${who} took everyone off the list of copies`;
    case "completion_copy_renewed":return `${who} sent ${of("email")||"someone"} a new link to their copy`;
    case "completion_copy_revoked":return `${who} stopped the copy for ${of("email")||"someone"}`;
    case "copy_link_copied":return `${who} copied the link to a copy`;
    case "sent":return data.delivery==="mailbox_verified"?"The envelope was made for the person who started it":`${who} sent the envelope`;
    case "sent_verification_only":return `${who} made the envelope ready to sign. No email was sent`;
    case "signing_link_verified":return "The signer confirmed their email address";
    case "signing_accessed":return `${who} opened the signing page`;
    case "viewed":return `${who} saw the documents for the first time`;
    case "document_accessed":return `${who} opened a file`;
    case "consent":case "consented":return `${who} agreed to sign electronically`;
    case "signed":return `${who} signed`;
    case "declined":return `${who} declined to sign`;
    case "completed":return "Everyone has signed, and the signed files were made";
    case "voided":return `${who} voided the envelope`;
    case "expired":return "The time to sign ended";
    case "code_failed":return `${who} entered a wrong access code${Number(data.attempt)>=5?" for the fifth time and is locked out":""}`;
    case "reminder_queued":return `${who} sent ${about} a reminder`;
    case "recipient_link_reissued":return `${who} made a new link for ${about}`;
    case "signing_link_copied":return `${who} copied the link for ${about}`;
    case "signing_email_queued_again":return `${who} sent the email to ${about} again`;
    case "recipient_corrected":{const [from,to]=correction(entry)??[];return from&&to&&from.name===to.name&&from.email===to.email?`${who} set a new access code for ${to.name}`:`${who} changed who signs`;}
    case "sender_downloaded":return `${who} downloaded a file`;
    case "copy_downloaded":return `${who} downloaded their copy`;
    case "completion_downloaded":return `${who} downloaded a signed file`;
    case "verification_links_rotated":return `${who} made new test links`;
    case "shared":return `${who} shared the envelope with ${about}`;
    case "share_revoked":return `${who} stopped sharing the envelope with ${about}`;
    case "owner_reassigned":return `${who} gave the envelope to ${about}`;
    case "template_created":return `${who} saved the envelope as a template`;
    case "template_used":return `${who} made this from a template`;
    case "envelope_reissued":return `${who} made a corrected copy`;
    case "predecessor_linked":return `${who} made this as a corrected copy of an earlier envelope`;
    case "reissue_access_code_requirements_removed":return `${who} sent it without some of the earlier access codes`;
    case "envelope_schedule":return `${who} changed the reminders or how long it is kept`;
    case "envelope_archive":return `${who} archived the envelope`;
    case "envelope_restore":return `${who} restored the envelope`;
    case "envelope_delete":return `${who} deleted the envelope`;
    case "retention_archived":return "The envelope was archived on its planned day";
    default:return `${who}: ${event.replaceAll("_"," ")}`;
  }
}
const correction=({event,data}:EventView):[Person,Person]|null=>{const {from,to}=(data??{}) as {from?:Person;to?:Person};return event==="recipient_corrected"&&from&&to?[from,to]:null;};
/** Which details of a person were changed, from what to what. */
export function activityDetail(entry:EventView):string|null {
  const [from,to]=correction(entry)??[];
  if(!from||!to||from.name===to.name&&from.email===to.email)return null;
  return `${from.name===to.name?from.name:`${from.name} → ${to.name}`} · ${from.email===to.email?to.email:`${from.email} → ${to.email}`}`;
}
