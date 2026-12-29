import { reminderText } from "./envelope-wizard";
import type { EventView } from "./ui-types";
import { counted } from "./utils";

type Person={name:string;email:string};
export type ActivityRow={what:string;who:string;details:string[]};
const APP="The app";
/** Who did something, as a person can read it. An older entry may only hold an id. */
function actorOf({actor,actor_name}:EventView) {
  if(actor_name)return actor_name;
  if(["scheduler","system"].includes(actor))return APP;
  const [,kind,name]=/^(recipient|copy|completion):(.+)$/.exec(actor)??[];
  if(["recipient","self-service-signer"].includes(actor)||kind&&/^[0-9a-f-]{36}$/.test(name))return kind==="copy"?"Someone who gets a copy":"A signer";
  return name??(/^[\w-]{20,}$/.test(actor)?"A former colleague":actor);
}
// What the app does by itself. The entry can name whoever happened to open the page at that moment.
const byItself:Record<string,string>={completed:"Everyone has signed, and the signed files were made",expired:"The time to sign ended",retention_archived:"Archived on the planned day"};
const deeds:Record<string,string>={
  draft_created:"Made the draft",draft_saved:"Saved the draft",document_added:"Added a file",document_uploaded:"Added a file",document_removed:"Removed a file",
  completion_copy_configured:"Chose who gets a copy",completion_copy_removed:"Took everyone off the list of copies",completion_copy_renewed:"Sent a new link to a copy",completion_copy_revoked:"Stopped a copy",copy_link_copied:"Copied the link to a copy",
  sent:"Sent the envelope",sent_verification_only:"Made the envelope ready to sign",signing_link_verified:"Confirmed their email address",
  signing_accessed:"Opened the signing page",viewed:"Saw the documents for the first time",document_accessed:"Opened a file",consent:"Agreed to sign electronically",consented:"Agreed to sign electronically",signed:"Signed",declined:"Declined to sign",code_failed:"Entered a wrong access code",
  voided:"Voided the envelope",reminder_queued:"Sent a reminder",recipient_link_reissued:"Made a new signing link",signing_link_copied:"Copied a signing link",signing_email_queued_again:"Sent the email again",
  sender_opened:"Opened a file",copy_opened:"Opened their copy",copy_downloaded:"Downloaded their copy",completion_opened:"Opened a signed file",completion_downloaded:"Downloaded a signed file",
  verification_links_rotated:"Made new test links",shared:"Shared the envelope",share_revoked:"Stopped sharing the envelope",owner_reassigned:"Gave the envelope to a colleague",
  template_created:"Saved the envelope as a template",template_used:"Made this from a template",envelope_reissued:"Made a corrected copy",predecessor_linked:"Made this as a corrected copy of an earlier envelope",reissue_access_code_requirements_removed:"Sent it without some of the earlier access codes",
  envelope_schedule:"Changed the reminders or how long it is kept",envelope_archive:"Archived the envelope",envelope_restore:"Restored the envelope",envelope_delete:"Deleted the envelope",
};
/** One entry as a row: what happened, who did it, and what is known about it. */
export function activityRow(entry:EventView):ActivityRow {
  const {event,actor_email,about,about_email,file}=entry,data=entry.data??{},text=(key:string)=>typeof data[key]==="string"?(data[key] as string).trim():"",number=(key:string)=>typeof data[key]==="number"?data[key] as number:null;
  if(byItself[event])return {what:byItself[event],who:APP,details:[]};
  const [from,to]=correction(entry)??[],changed=from&&to?changes(from,to):[],self=event==="sent"&&data.delivery==="mailbox_verified";
  let what=deeds[event]??event.replaceAll("_"," ").replace(/^./,first=>first.toUpperCase());
  if(self)what="Made for the person who started it";
  // Entries from before the two were told apart don’t say which it was.
  if(event==="sender_downloaded")what=data.purpose==="download"?"Downloaded a file":"Opened or downloaded a file";
  if(event==="recipient_corrected")what=from&&to&&!changed.length?"Set a new access code":"Changed who signs";
  const days=number("reminderDays"),kept=number("retentionDays"),people=number("people");
  const details=[
    file,...changed,
    ...(changed.length?[]:[about,about_email||text("email")]),
    event==="completion_copy_configured"&&people&&(people===1?"1 person":`${people} people`),
    event==="sent_verification_only"&&"No email was sent",
    event==="code_failed"&&Number(data.attempt)>=5&&"Fifth time, so they are locked out",
    event==="envelope_schedule"&&days!==null&&`Reminders: ${reminderText(days).toLowerCase()}`,event==="envelope_schedule"&&kept!==null&&`Kept for ${counted(kept,"day")}`,
    // The app fills this one in by itself, so it tells nobody anything.
    event!=="recipient_link_reissued"&&text("reason")&&`Reason: ${text("reason")}`,
    actor_email,
  ].filter((part,index,all):part is string=>!!part&&all.indexOf(part)===index);
  return {what,who:self?APP:actorOf(entry),details};
}
const correction=({event,data}:EventView):[Person,Person]|null=>{const {from,to}=(data??{}) as {from?:Person;to?:Person};return event==="recipient_corrected"&&from&&to?[from,to]:null;};
/** Which details of a person were changed, from what to what. */
function changes(from:Person,to:Person):string[] {
  if(from.name===to.name&&from.email===to.email)return [];
  return [from.name===to.name?to.name:`${from.name} → ${to.name}`,from.email===to.email?to.email:`${from.email} → ${to.email}`];
}
