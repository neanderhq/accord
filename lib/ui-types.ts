import type { CopyTime,Field,Geometry } from "./model";
import type { Person } from "./person";
// A signing email that failed, or that may not have arrived.
export type MailProblem="failed"|"uncertain";
export type RecipientView={id:string;name:string;email:string;routing_order:number;status:string;has_access_code?:boolean;accessCode?:string|null;signed_at?:string;consent_at?:string;mail_problem?:MailProblem;locked?:boolean};
export type ReissueCodeRequirement={originalRecipientId:string;name:string;order:number;recipientId:string|null};
export type DocumentView={id:string;name:string;sha256:string;size:number;geometry:Geometry[];converted?:boolean;converter?:string};
export type OutputView={id:string;document_id?:string|null;name:string;kind:string;sha256:string;size:number;pages?:number|null;geometry?:Geometry[]};
/** Someone who gets a copy and doesn’t sign. `has` is what the newest link shows. */
export type CopyPerson={id:string;name:string;email:string;gets:CopyTime};
export type CopyView=CopyPerson&{has:"sent"|"signed"|null;state:"waiting"|"active"|"revoked"|"expired"|"closed";expiresAt:string|null;delivery:string|null};
/** `actor_name` and `about` are the names people had at that moment. */
export type EventView={id:string;actor:string;actor_name?:string|null;actor_email?:string|null;about?:string|null;about_email?:string|null;file?:string|null;event:string;created_at:string;ip?:string;ua?:string;data:Record<string,unknown>};
export type ActivityPage={events:EventView[];nextActivityCursor:string|null};
export type EnvelopeView={id:string;owner_id?:string;title:string;state:string;version:number;routing:"parallel"|"sequential";folder:string;tags:string[];note?:string;subject?:string;templates?:string[];copies?:CopyPerson[];started_by_signer?:boolean;fields:Field[];created_at:string;expires_at?:string;completed_at?:string|null;reason?:string|null;owner_name?:string;document_count?:number;documents:DocumentView[];recipients:RecipientView[];events:EventView[];nextActivityCursor?:ActivityPage["nextActivityCursor"];outputs:OutputView[];deliveries:{id:string;kind:string;status:string;last_error?:string}[];reissueCodeRequirements?:ReissueCodeRequirement[];mail_problem?:MailProblem;locked?:boolean;archived_at?:string|null;deleted_at?:string|null;lifecycle?:{archived_at?:string|null;deleted_at?:string|null;retention_at?:string|null;reminder_days?:number}|null};
export type WorkspaceView={company:{id:string;name:string;logo?:string|null};role:string;userId:string;user?:Person;/** The address of each photo by the person’s id. */pictures?:Record<string,string>;envelopes:EnvelopeView[];verificationOnly:boolean;developmentLinks:boolean};
// What the Envelopes list shows first. Archived and deleted ones need a filter.
export function isActiveEnvelope(envelope:EnvelopeView){return !envelope.archived_at&&!envelope.deleted_at;}
export const envelopeStates=["draft","sent","viewed","part-signed","completed","declined","voided","expired"];
