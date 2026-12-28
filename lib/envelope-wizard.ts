import { titleFromFile } from "./file-name";
import { isEmail,MAX_NOTE,type Field } from "./model";
import type { EnvelopeView,RecipientView,WorkspaceView } from "./ui-types";

// A draft is made in three steps. Older addresses name steps that are now part of the first one.
export const draftSteps = {details:"Documents and people",fields:"Place fields",review:"Review and send"} as const;
export type DraftStep = keyof typeof draftSteps;
export const draftStepNames = Object.keys(draftSteps) as DraftStep[];
export const draftStepOf = (section:EnvelopeSection):DraftStep => section==="fields"||section==="review"?section:"details";
// A sent envelope, one section at a time.
export const envelopeSections = {details:"Documents & details",recipients:"Recipients & order",fields:draftSteps.fields,signing:"Signing & evidence",sharing:"Sharing & template",lifecycle:"Lifecycle & retention",review:draftSteps.review} as const;
export type EnvelopeSection = keyof typeof envelopeSections;
export const finishedStates = ["completed","declined","expired","voided"];

export function envelopeSectionsFor(state:string,canManage:boolean):EnvelopeSection[] {
  if(state==="draft")return ["details","recipients"];
  return ["details","recipients","signing",...(canManage?["sharing" as const]:[]),...(canManage&&finishedStates.includes(state)?["lifecycle" as const]:[])];
}
/** `save` keeps what is unsaved, and says whether that worked. Without it, leaving asks first. */
export type EnvelopeGuard = { dirty:boolean; busy:boolean; save?:()=>Promise<boolean> };

export function envelopePermissions(workspace:WorkspaceView,envelope:EnvelopeView|null) {
  const canManage=!!envelope&&(workspace.role==="admin"||(workspace.role==="sender"&&envelope.owner_id===workspace.userId));
  return {canManage,editable:canManage&&envelope?.state==="draft"};
}

const newPerson = ():RecipientView => ({id:crypto.randomUUID(),name:"",email:"",routing_order:1,status:"pending"});
export const REMINDER_DAYS = 3;
export const emptyDraft = ():EnvelopeView => ({id:"",title:"",state:"draft",version:0,routing:"parallel",folder:"",tags:[],note:"",copy_email:null,fields:[],created_at:"",documents:[],recipients:[newPerson()],events:[],outputs:[],deliveries:[]});
/** A saved draft as the steps show it: there is always a row to type the first person in. */
export const openDraft = (saved:EnvelopeView):EnvelopeView => saved.recipients.length?saved:{...saved,recipients:[newPerson()]};
export const addPerson = (draft:EnvelopeView):RecipientView[] => [...draft.recipients,newPerson()];
/** The envelope's name comes from its first file until the sender types one. */
export const namedByFile = (draft:EnvelopeView) => !draft.title||draft.documents.some(document=>titleFromFile(document.name)===draft.title);

export const personLabel = (person:{name:string;email:string},index:number) => person.name.trim()||person.email.trim()||`Person ${index+1}`;
export const reminderDays = (envelope:EnvelopeView) => envelope.lifecycle?.reminder_days??REMINDER_DAYS;
const tagsOf = (envelope:EnvelopeView) => envelope.tags.map(tag=>tag.trim()).filter(Boolean);
const tagsFit = (tags:string[]) => tags.length<=10&&tags.every(tag=>tag.length<=30);
const unused = (envelope:EnvelopeView,person:RecipientView) => !person.name.trim()&&!person.email.trim()&&!person.accessCode&&!person.has_access_code&&!envelope.fields.some(field=>field.recipientId===person.id);

/** What a save sends. A value that can't be kept yet stays as `saved` has it, so the rest is still kept. */
export function envelopeDraftPayload(draft:EnvelopeView,saved:EnvelopeView=draft) {
  const copy=(draft.copy_email??"").trim().toLowerCase(),tags=tagsOf(draft),files=draft.documents.map(document=>document.id);
  return {
    title:draft.title.trim()||saved.title,routing:draft.routing,folder:draft.folder.trim(),tags:tagsFit(tags)?tags:saved.tags,
    fields:draft.fields.map(({id,documentId,recipientId,type,page,x,y,width,height,required}):Field=>({id,documentId,recipientId,type,page,x,y,width,height,required})),
    recipients:draft.recipients.filter(person=>!unused(draft,person)).map((person,index):{id:string;name:string;email:string;order:number;accessCode?:string|null}=>({
      id:person.id,name:person.name.trim(),email:person.email.trim().toLowerCase(),order:index+1,
      // A code is sent once. Null takes the saved one away.
      ...(person.accessCode===null&&saved.recipients.some(old=>old.id===person.id&&old.has_access_code)?{accessCode:null}
        :person.accessCode&&person.accessCode.length>=6&&person.accessCode!==saved.recipients.find(old=>old.id===person.id)?.accessCode?{accessCode:person.accessCode}:{}),
    })),
    note:(draft.note??"").trim().slice(0,MAX_NOTE),reminderDays:reminderDays(draft),copyEmail:!copy?null:isEmail(copy)?copy:saved.copy_email??null,
    ...(files.length===saved.documents.length&&files.some((file,index)=>file!==saved.documents[index].id)?{documentOrder:files}:{}),
  };
}
export const unsaved = (draft:EnvelopeView,saved:EnvelopeView) => JSON.stringify(envelopeDraftPayload(draft,saved))!==JSON.stringify(envelopeDraftPayload(saved));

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
  if(!draft.title.trim())problems.push(["envelope-title","Enter a name for the envelope."]);
  if(draft.copy_email?.trim()&&!isEmail(draft.copy_email))problems.push(["copy-email","Enter a full email address."]);
  if(!tagsFit(tagsOf(draft)))problems.push(["tags","Use up to 10 tags of up to 30 characters."]);
  return problems;
}
/** Who has no signature field yet, and which files have no field at all. */
export function missingFields(draft:EnvelopeView) {
  return {
    people:draft.recipients.filter(person=>!draft.fields.some(field=>field.recipientId===person.id&&field.type==="signature"&&field.required)),
    documents:draft.documents.filter(document=>!draft.fields.some(field=>field.documentId===document.id)),
  };
}
/** Whether this person can sign now, or who has to sign before. */
export function signingTurn(envelope:EnvelopeView,person:RecipientView):RecipientView|null {
  return envelope.routing==="sequential"?envelope.recipients.filter(other=>other.routing_order<person.routing_order&&other.status!=="signed").at(-1)??null:null;
}

export function opensEnvelopeDrawer(event:{button:number;metaKey:boolean;ctrlKey:boolean;shiftKey:boolean;altKey:boolean;defaultPrevented:boolean}) {
  return !event.defaultPrevented&&event.button===0&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey;
}
