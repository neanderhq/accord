import type { Field,Geometry } from "./model";
import type { Person } from "./person";
// A signing email that failed, or that may not have arrived.
export type MailProblem="failed"|"uncertain";
export type RecipientView={id:string;name:string;email:string;routing_order:number;status:string;has_access_code?:boolean;accessCode?:string|null;signed_at?:string;consent_at?:string;mail_problem?:MailProblem};
export type ReissueCodeRequirement={originalRecipientId:string;name:string;order:number;recipientId:string|null};
export type DocumentView={id:string;name:string;sha256:string;size:number;geometry:Geometry[];converted?:boolean;converter?:string};
export type OutputView={id:string;document_id?:string|null;name:string;kind:string;sha256:string;size:number};
export type EventView={id:string;actor:string;event:string;created_at:string;ip?:string;ua?:string;data:Record<string,unknown>};
export type ActivityPage={events:EventView[];nextActivityCursor:string|null};
export type EnvelopeView={id:string;owner_id?:string;title:string;state:string;version:number;routing:"parallel"|"sequential";folder:string;tags:string[];note?:string;copy_email?:string|null;fields:Field[];created_at:string;expires_at?:string;completed_at?:string|null;reason?:string|null;owner_name?:string;document_count?:number;documents:DocumentView[];recipients:RecipientView[];events:EventView[];nextActivityCursor?:ActivityPage["nextActivityCursor"];outputs:OutputView[];deliveries:{id:string;kind:string;status:string;last_error?:string}[];reissueCodeRequirements?:ReissueCodeRequirement[];mail_problem?:MailProblem;archived_at?:string|null;deleted_at?:string|null;lifecycle?:{archived_at?:string|null;deleted_at?:string|null;retention_at?:string|null;reminder_days?:number}|null};
export type WorkspaceView={company:{id:string;name:string};role:string;userId:string;user?:Person;envelopes:EnvelopeView[];verificationOnly:boolean;developmentLinks:boolean};
// What the Envelopes list shows first. Archived and deleted ones need a filter.
export function isActiveEnvelope(envelope:EnvelopeView){return !envelope.archived_at&&!envelope.deleted_at;}
export const envelopeStates=["draft","sent","viewed","part-signed","completed","declined","voided","expired"];
