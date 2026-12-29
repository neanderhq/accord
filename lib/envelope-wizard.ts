import { titleFromFile } from "./file-name";
import { bySender,isEmail,MAX_NOTE,MAX_SUBJECT,type CopyTime,type Field } from "./model";
import { senderTextProblem } from "./signing";
import type { CopyPerson,EnvelopeView,RecipientView,WorkspaceView } from "./ui-types";

// A draft is made in three steps. Older addresses name steps that are now part of the first one.
export const draftSteps = {details:"Documents and people",fields:"Place fields",review:"Review and send"} as const;
export type DraftStep = keyof typeof draftSteps;
export const draftStepNames = Object.keys(draftSteps) as DraftStep[];
export const draftStepOf = (section:EnvelopeSection):DraftStep => section==="fields"||section==="review"?section:"details";
// Every step an address may name. After sending, the older ones lead to a part of the page or its menu.
export const envelopeSections = ["details","recipients","fields","signing","sharing","lifecycle","review"] as const;
export type EnvelopeSection = typeof envelopeSections[number];
export const finishedStates = ["completed","declined","expired","voided"];
/** `save` keeps what is unsaved, and says whether that worked. Without it, leaving asks first. */
export type EnvelopeGuard = { dirty:boolean; busy:boolean; save?:()=>Promise<boolean> };

export function envelopePermissions(workspace:WorkspaceView,envelope:EnvelopeView|null) {
  const canManage=!!envelope&&(workspace.role==="admin"||(workspace.role==="sender"&&envelope.owner_id===workspace.userId));
  return {canManage,editable:canManage&&envelope?.state==="draft"};
}

const newPerson = ():RecipientView => ({id:crypto.randomUUID(),name:"",email:"",routing_order:1,status:"pending"});
export const REMINDER_DAYS = 3;
export const emptyDraft = ():EnvelopeView => ({id:"",title:"",state:"draft",version:0,routing:"parallel",folder:"",tags:[],note:"",subject:"",copies:[],fields:[],created_at:"",documents:[],recipients:[newPerson()],events:[],outputs:[],deliveries:[]});
/** A saved draft as the steps show it: there is always a row to type the first person in. */
export const openDraft = (saved:EnvelopeView):EnvelopeView => saved.recipients.length?saved:{...saved,recipients:[newPerson()]};
export const addPerson = (draft:EnvelopeView):RecipientView[] => [...draft.recipients,newPerson()];
export const newCopy = ():CopyPerson => ({id:crypto.randomUUID(),name:"",email:"",gets:"signed"});
export const copyTimeNames:Record<CopyTime,string> = {signed:"When everyone has signed",sent:"When I send it",both:"Both times"};
/** The same, once it has been sent. */
export const copyTimeAfter:Record<CopyTime,string> = {signed:"When everyone has signed",sent:"When it was sent",both:"Both times"};
/** People who get a copy. A row nobody typed in doesn't count. */
export const copyPeople = (envelope:EnvelopeView) => (envelope.copies??[]).filter(copy=>copy.name.trim()||copy.email.trim());
/** The envelope's name comes from its first file until the sender types one. */
export const namedByFile = (draft:EnvelopeView) => !draft.title||draft.documents.some(document=>titleFromFile(document.name)===draft.title);

export const personLabel = (person:{name:string;email:string},index:number) => person.name.trim()||person.email.trim()||`Person ${index+1}`;
export const reminderDays = (envelope:EnvelopeView) => envelope.lifecycle?.reminder_days??REMINDER_DAYS;
/** How often people who can sign and haven’t are reminded. */
export const reminderText = (days:number) => days===0?"Never":days===1?"Every day":days===7?"Every week":`Every ${days} days`;
const tagsOf = (envelope:EnvelopeView) => envelope.tags.map(tag=>tag.trim()).filter(Boolean);
const tagsFit = (tags:string[]) => tags.length<=10&&tags.every(tag=>tag.length<=30);
const unused = (envelope:EnvelopeView,person:RecipientView) => !person.name.trim()&&!person.email.trim()&&!person.accessCode&&!person.has_access_code&&!envelope.fields.some(field=>field.recipientId===person.id);

/** What a save sends. A value that can't be kept yet stays as `saved` has it, so the rest is still kept. */
export function envelopeDraftPayload(draft:EnvelopeView,saved:EnvelopeView=draft) {
  const tags=tagsOf(draft),files=draft.documents.map(document=>document.id);
  return {
    title:draft.title.trim()||saved.title,routing:draft.routing,folder:draft.folder.trim(),tags:tagsFit(tags)?tags:saved.tags,
    fields:draft.fields.map(({id,documentId,recipientId,type,page,x,y,width,height,required,label,value}):Field=>({id,documentId,recipientId,type,page,x,y,width,height,required,...(label?.trim()?{label:label.trim()}:{}),...(value===undefined?{}:{value:value.trim()})})),
    recipients:draft.recipients.filter(person=>!unused(draft,person)).map((person,index):{id:string;name:string;email:string;order:number;accessCode?:string|null}=>({
      id:person.id,name:person.name.trim(),email:person.email.trim().toLowerCase(),order:index+1,
      // A code is sent once. Null takes the saved one away.
      ...(person.accessCode===null&&saved.recipients.some(old=>old.id===person.id&&old.has_access_code)?{accessCode:null}
        :person.accessCode&&person.accessCode.length>=6&&person.accessCode!==saved.recipients.find(old=>old.id===person.id)?.accessCode?{accessCode:person.accessCode}:{}),
    })),
    note:(draft.note??"").trim().slice(0,MAX_NOTE),subject:(draft.subject??"").trim().slice(0,MAX_SUBJECT),reminderDays:reminderDays(draft),copies:copyPeople(draft).map(({id,name,email,gets}):CopyPerson=>({id,name:name.trim(),email:email.trim().toLowerCase(),gets})),
    ...(files.length===saved.documents.length&&files.some((file,index)=>file!==saved.documents[index].id)?{documentOrder:files}:{}),
  };
}
export const unsaved = (draft:EnvelopeView,saved:EnvelopeView) => JSON.stringify(envelopeDraftPayload(draft,saved))!==JSON.stringify(envelopeDraftPayload(saved));

const partNames:Record<string,string>={title:"the envelope name",routing:"the signing order",folder:"the folder",tags:"the tags",fields:"the fields",recipients:"the people",note:"the note",subject:"the email subject",reminderDays:"the reminders",copies:"who gets a copy",documentOrder:"the order of the files"};
/** The parts of a draft that differ from what is saved, by their names on the page. */
export function changedParts(draft:EnvelopeView,saved:EnvelopeView):string[] {
  const now:Record<string,unknown>=envelopeDraftPayload(draft,saved),before:Record<string,unknown>=envelopeDraftPayload(saved);
  return Object.keys(partNames).filter(name=>JSON.stringify(now[name])!==JSON.stringify(before[name])).map(name=>partNames[name]);
}

/** Whether `now` holds what `payload` sent. Codes never come back, so they are left out. */
export function sameSaved(payload:ReturnType<typeof envelopeDraftPayload>,now:EnvelopeView) {
  const plain=(value:ReturnType<typeof envelopeDraftPayload>)=>JSON.stringify({...value,documentOrder:undefined,recipients:value.recipients.map(person=>({...person,accessCode:undefined}))});
  return plain(payload)===plain(envelopeDraftPayload(now));
}

/** What the first step still needs, by the id of its control and in the order of the page. */
export function detailsProblems(draft:EnvelopeView,testAddresses=false):[string,string][] {
  const problems:[string,string][]=[];
  if(!draft.documents.length)problems.push(["choose-files","Add at least one file."]);
  for(const person of draft.recipients) {
    if(!person.name.trim())problems.push([`name-${person.id}`,"Enter a name."]);
    if(!isEmail(person.email))problems.push([`email-${person.id}`,"Enter a full email address."]);
    else if(testAddresses&&!person.email.trim().toLowerCase().endsWith(".test"))problems.push([`email-${person.id}`,"This test workspace accepts only addresses that end with .test."]);
    if(typeof person.accessCode==="string"&&person.accessCode.length<6&&(person.accessCode||!person.has_access_code))problems.push([`code-${person.id}`,"Use 6 characters or more."]);
  }
  const copies=copyPeople(draft),address=(copy:CopyPerson)=>copy.email.trim().toLowerCase();
  for(const [index,copy] of copies.entries()) {
    if(!isEmail(copy.email))problems.push([`copy-email-${copy.id}`,"Enter a full email address."]);
    else if(testAddresses&&!address(copy).endsWith(".test"))problems.push([`copy-email-${copy.id}`,"This test workspace accepts only addresses that end with .test."]);
    else if(copies.findIndex(other=>address(other)===address(copy))<index)problems.push([`copy-email-${copy.id}`,"This address is listed twice."]);
  }
  if(!draft.title.trim())problems.push(["envelope-title","Enter a name for the envelope."]);
  if(!tagsFit(tagsOf(draft)))problems.push(["tags","Use up to 10 tags of up to 30 characters."]);
  return problems;
}
/** Who has no signature field yet, which files have nothing for a signer, and which of the sender’s own texts can’t be sent as they are. */
export function missingFields(draft:EnvelopeView) {
  return {
    people:draft.recipients.filter(person=>!draft.fields.some(field=>field.recipientId===person.id&&field.type==="signature"&&field.required)),
    documents:draft.documents.filter(document=>!draft.fields.some(field=>field.documentId===document.id&&!bySender(field))),
    texts:draft.fields.filter(field=>senderTextProblem(field,draft.documents.find(document=>document.id===field.documentId)?.geometry[field.page]?.rotation)),
  };
}
/** Whether this person can sign now, or who has to sign before. */
export function signingTurn(envelope:EnvelopeView,person:RecipientView):RecipientView|null {
  return envelope.routing==="sequential"?envelope.recipients.filter(other=>other.routing_order<person.routing_order&&other.status!=="signed").at(-1)??null:null;
}

export function opensEnvelopeDrawer(event:{button:number;metaKey:boolean;ctrlKey:boolean;shiftKey:boolean;altKey:boolean;defaultPrevented:boolean}) {
  return !event.defaultPrevented&&event.button===0&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey;
}
