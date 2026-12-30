import { pgTable, uuid, text, timestamp, integer, boolean, jsonb, customType, uniqueIndex, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { user } from "./auth-schema";
export * from "./auth-schema";
const bytes=customType<{ data: Buffer }>({dataType(){return "bytea";}});
const created=()=>timestamp("created_at",{withTimezone:true}).notNull().defaultNow();
export const companies=pgTable("companies",{id:uuid().primaryKey().defaultRandom(),name:text().notNull(),createdAt:created()});
export const memberships=pgTable("memberships",{id:uuid().primaryKey().defaultRandom(),companyId:uuid("company_id").notNull().references(()=>companies.id),userId:text("user_id").notNull().references(()=>user.id),role:text().notNull(),active:boolean().notNull().default(true),emailSigned:boolean("email_signed").notNull().default(true),emailFinished:boolean("email_finished").notNull().default(true),createdAt:created()},t=>[uniqueIndex("membership_company_user").on(t.companyId,t.userId)]);
export const envelopes=pgTable("envelopes",{id:uuid().primaryKey().defaultRandom(),companyId:uuid("company_id").notNull().references(()=>companies.id),ownerId:text("owner_id").notNull().references(()=>user.id),title:text().notNull(),state:text().notNull().default("draft"),version:integer().notNull().default(1),routing:text().notNull().default("parallel"),folder:text().notNull().default(""),tags:jsonb().notNull().default([]),fields:jsonb().notNull().default([]),expiresAt:timestamp("expires_at",{withTimezone:true}),sentAt:timestamp("sent_at",{withTimezone:true}),completedAt:timestamp("completed_at",{withTimezone:true}),reason:text(),note:text().notNull().default(""),subject:text().notNull().default(""),documentOrder:uuid("document_order").array().notNull().default([]),createdAt:created()},t=>[index("envelope_company").on(t.companyId)]);
export const shares=pgTable("envelope_shares",{id:uuid().primaryKey().defaultRandom(),envelopeId:uuid("envelope_id").notNull().references(()=>envelopes.id),userId:text("user_id").notNull().references(()=>user.id)},t=>[uniqueIndex("share_envelope_user").on(t.envelopeId,t.userId)]);
export const documents=pgTable("documents",{id:uuid().primaryKey().defaultRandom(),envelopeId:uuid("envelope_id").notNull().references(()=>envelopes.id),name:text().notNull(),original:bytes().notNull(),signing:bytes().notNull(),sha256:text().notNull(),size:integer().notNull(),geometry:jsonb().notNull(),createdAt:created()});
export const recipients=pgTable("recipients",{id:uuid().primaryKey(),envelopeId:uuid("envelope_id").notNull().references(()=>envelopes.id),name:text().notNull(),email:text().notNull(),routingOrder:integer("routing_order").notNull(),status:text().notNull().default("pending"),tokenHash:text("token_hash"),accessVerifier:text("access_verifier"),attempts:integer().notNull().default(0),consentAt:timestamp("consent_at",{withTimezone:true}),signedAt:timestamp("signed_at",{withTimezone:true}),values:jsonb().notNull().default({}),submissionKey:text("submission_key"),submissionHash:text("submission_hash"),reassignedAt:timestamp("reassigned_at",{withTimezone:true}),createdAt:created()},t=>[uniqueIndex("recipient_token_hash").on(t.tokenHash),index("recipient_envelope").on(t.envelopeId)]);
export const outputs=pgTable("outputs",{id:uuid().primaryKey().defaultRandom(),envelopeId:uuid("envelope_id").notNull().references(()=>envelopes.id),documentId:uuid("document_id").references(()=>documents.id),kind:text().notNull(),name:text().notNull(),bytes:bytes().notNull(),sha256:text().notNull(),size:integer().notNull(),pages:integer(),createdAt:created()},t=>[uniqueIndex("output_document").on(t.envelopeId,t.documentId)]);
export const completionLinks=pgTable("completion_links",{id:uuid().primaryKey().defaultRandom(),recipientId:uuid("recipient_id").notNull().references(()=>recipients.id),tokenHash:text("token_hash").notNull().unique(),expiresAt:timestamp("expires_at",{withTimezone:true}).notNull(),createdAt:created()});
export const audit=pgTable("audit_events",{id:uuid().primaryKey().defaultRandom(),companyId:uuid("company_id").notNull().references(()=>companies.id),envelopeId:uuid("envelope_id").references(()=>envelopes.id),actor:text().notNull(),event:text().notNull(),ip:text(),ua:text(),data:jsonb().notNull().default({}),createdAt:created()},t=>[
  index("audit_envelope_activity").on(t.envelopeId,t.createdAt.desc(),t.id.desc()),
  index("audit_first_signer_evidence").on(t.envelopeId,t.event,t.actor,
    sql`(CASE WHEN ${t.event}='document_accessed' THEN lower(${t.data}->>'documentId') ELSE '' END)`,t.createdAt,t.id)
    .where(sql`${t.event} IN ('viewed','signing_accessed','document_accessed','consent','signed')`),
  index("audit_receipt_activity").on(t.envelopeId,
    sql`(${t.event} IN ('sent','sent_verification_only')) DESC`,t.createdAt.desc(),t.id.desc())
    .where(sql`${t.event} NOT IN ('viewed','signing_accessed','document_accessed','consent','signed') AND ${t.event}<>'completed'`),
]);
export const outbox=pgTable("outbox",{id:uuid().primaryKey().defaultRandom(),envelopeId:uuid("envelope_id").notNull().references(()=>envelopes.id),recipientId:uuid("recipient_id").references(()=>recipients.id),kind:text().notNull(),status:text().notNull().default("verification_only"),eventKey:text("event_key").notNull().unique(),payload:jsonb().notNull().default({}),attempts:integer().notNull().default(0),lastError:text("last_error"),createdAt:created()});
export const requestLimits=pgTable("request_limits",{key:text().primaryKey(),windowStart:timestamp("window_start",{withTimezone:true}).notNull().defaultNow(),count:integer().notNull().default(1)},t=>[index("request_limits_window_start").on(t.windowStart)]);

// STEP 2 additions. Existing auth schema and immutable evidence tables are retained.
export const companySettings=pgTable("company_settings",{companyId:uuid("company_id").primaryKey().references(()=>companies.id),brandName:text("brand_name").notNull().default(""),brandColor:text("brand_color").notNull().default("#2563eb"),logo:text(),logoId:uuid("logo_id").notNull().defaultRandom().unique(),retentionDays:integer("retention_days").notNull().default(365),webhookUrl:text("webhook_url"),webhookSecret:text("webhook_secret"),createdAt:created()});
/** A person's own photo: a small JPEG. Without one their initials stand there. */
export const userPictures=pgTable("user_pictures",{userId:text("user_id").primaryKey().references(()=>user.id,{onDelete:"cascade"}),id:uuid().notNull().defaultRandom().unique(),bytes:bytes().notNull(),updatedAt:timestamp("updated_at",{withTimezone:true}).notNull().defaultNow()},t=>[check("user_pictures_size",sql`octet_length(${t.bytes}) BETWEEN 1 AND 131072`)]);
export const contacts=pgTable("contacts",{id:uuid().primaryKey().defaultRandom(),companyId:uuid("company_id").notNull().references(()=>companies.id),name:text().notNull(),email:text().notNull(),createdAt:created()},t=>[uniqueIndex("contact_company_email").on(t.companyId,t.email)]);
export const templates=pgTable("templates",{id:uuid().primaryKey().defaultRandom(),companyId:uuid("company_id").notNull().references(()=>companies.id),ownerId:text("owner_id").notNull().references(()=>user.id),name:text().notNull(),sourceEnvelopeId:uuid("source_envelope_id").notNull().references(()=>envelopes.id),roles:jsonb().notNull(),snapshot:jsonb().notNull(),deletedAt:timestamp("deleted_at",{withTimezone:true}),createdAt:created()});
export const templateShares=pgTable("template_shares",{id:uuid().primaryKey().defaultRandom(),templateId:uuid("template_id").notNull().references(()=>templates.id),userId:text("user_id").notNull().references(()=>user.id)},t=>[uniqueIndex("template_share_user").on(t.templateId,t.userId)]);
export const envelopeLifecycle=pgTable("envelope_lifecycle",{envelopeId:uuid("envelope_id").primaryKey().references(()=>envelopes.id),predecessorId:uuid("predecessor_id").references(()=>envelopes.id),archivedAt:timestamp("archived_at",{withTimezone:true}),deletedAt:timestamp("deleted_at",{withTimezone:true}),retentionAt:timestamp("retention_at",{withTimezone:true}),reminderDays:integer("reminder_days").notNull().default(3),createdAt:created()});
export const sourceFiles=pgTable("source_files",{documentId:uuid("document_id").primaryKey().references(()=>documents.id),name:text().notNull(),bytes:bytes().notNull(),sha256:text().notNull(),convertedSha256:text("converted_sha256").notNull(),converter:text().notNull(),createdAt:created()});
export const actionTokens=pgTable("action_tokens",{id:uuid().primaryKey().defaultRandom(),companyId:uuid("company_id").references(()=>companies.id),kind:text().notNull(),email:text().notNull(),userId:text("user_id").references(()=>user.id),role:text(),tokenHash:text("token_hash").notNull().unique(),expiresAt:timestamp("expires_at",{withTimezone:true}).notNull(),usedAt:timestamp("used_at",{withTimezone:true}),ended:text(),createdAt:created()});
export const deliveryJobs=pgTable("delivery_jobs",{id:uuid().primaryKey().defaultRandom(),companyId:uuid("company_id").notNull().references(()=>companies.id),envelopeId:uuid("envelope_id").references(()=>envelopes.id),recipientId:uuid("recipient_id").references(()=>recipients.id),kind:text().notNull(),eventKey:text("event_key").notNull().unique(),status:text().notNull().default("pending"),payload:text().notNull(),attempts:integer().notNull().default(0),nextAt:timestamp("next_at",{withTimezone:true}).notNull().defaultNow(),lastError:text("last_error"),providerId:text("provider_id"),createdAt:created()},t=>[
  index("public_verification_mail_created").on(t.createdAt).where(sql`${t.kind}='signing_start_verification'`),
  index("public_verification_mail_pending").on(t.id).where(sql`${t.kind}='signing_start_verification' AND ${t.attempts}<5
    AND ${t.status} IN ('pending','retry','not_configured','disabled','waiting','processing')`),
]);
export const deliveryAttempts=pgTable("delivery_attempts",{id:uuid().primaryKey().defaultRandom(),jobId:uuid("job_id").notNull().references(()=>deliveryJobs.id),status:text().notNull(),detail:text().notNull(),createdAt:created()});
export const webhookEvents=pgTable("webhook_events",{id:uuid().primaryKey().defaultRandom(),companyId:uuid("company_id").notNull().references(()=>companies.id),envelopeId:uuid("envelope_id").notNull().references(()=>envelopes.id),event:text().notNull(),payload:text().notNull(),endpoint:text().notNull(),secret:text().notNull(),attempts:integer().notNull().default(0),status:text().notNull().default("pending"),nextAt:timestamp("next_at",{withTimezone:true}).notNull().defaultNow(),lastError:text("last_error"),createdAt:created()});
export const webhookAttempts=pgTable("webhook_attempts",{id:uuid().primaryKey().defaultRandom(),eventId:uuid("event_id").notNull().references(()=>webhookEvents.id),status:text().notNull(),createdAt:created()});
export const jobRuns=pgTable("job_runs",{id:uuid().primaryKey().defaultRandom(),result:jsonb().notNull(),createdAt:created()});
export const webhookReceipts=pgTable("webhook_receipts",{eventId:uuid("event_id").primaryKey(),bodyHash:text("body_hash").notNull(),createdAt:created()});

export const bulkSendBatches=pgTable("bulk_send_batches",{
  id:uuid().defaultRandom().primaryKey(),
  companyId:uuid("company_id").notNull().references(()=>companies.id),
  ownerId:text("owner_id").notNull().references(()=>user.id),
  templateId:uuid("template_id").notNull().references(()=>templates.id),
  requestKey:uuid("request_key").notNull(),
  requestHash:text("request_hash").notNull(),
  createdAt:created(),
},t=>[uniqueIndex("bulk_send_request").on(t.companyId,t.ownerId,t.requestKey)]);
export const bulkSendEntries=pgTable("bulk_send_entries",{
  batchId:uuid("batch_id").notNull().references(()=>bulkSendBatches.id),
  rowNumber:integer("row_number").notNull(),
  envelopeId:uuid("envelope_id").notNull().unique().references(()=>envelopes.id),
},t=>[uniqueIndex("bulk_send_row").on(t.batchId,t.rowNumber)]);

export const completionCopies=pgTable("completion_copies",{
  id:uuid().primaryKey().defaultRandom(),
  envelopeId:uuid("envelope_id").notNull().references(()=>envelopes.id),
  name:text().notNull().default(""),
  email:text().notNull(),
  position:integer().notNull().default(0),
  gets:text().notNull().default("signed"),
  sentTokenHash:text("sent_token_hash").unique(),
  generation:integer().notNull().default(0),
  tokenHash:text("token_hash").unique(),
  expiresAt:timestamp("expires_at",{withTimezone:true}),
  revokedAt:timestamp("revoked_at",{withTimezone:true}),
  createdAt:created(),
});

export const publishedSigningLinks=pgTable("published_signing_links",{
  id:uuid().defaultRandom().primaryKey(),
  companyId:uuid("company_id").notNull().references(()=>companies.id),
  ownerId:text("owner_id").notNull().references(()=>user.id),
  templateId:uuid("template_id").notNull().unique().references(()=>templates.id),
  templateFingerprint:text("template_fingerprint").notNull(),
  title:text().notNull(),
  active:boolean().notNull().default(true),
  createdAt:created(),
});
export const signingLinkClaims=pgTable("signing_link_claims",{
  id:uuid().defaultRandom().primaryKey(),
  linkId:uuid("link_id").notNull().references(()=>publishedSigningLinks.id),
  name:text().notNull(),
  email:text().notNull(),
  tokenHash:text("token_hash").notNull().unique(),
  expiresAt:timestamp("expires_at",{withTimezone:true}).notNull(),
  usedAt:timestamp("used_at",{withTimezone:true}),
  cancelledAt:timestamp("cancelled_at",{withTimezone:true}),
  envelopeId:uuid("envelope_id").unique().references(()=>envelopes.id),
  createdAt:created(),
},t=>[index("signing_claim_link_email").on(t.linkId,t.email)]);

export const staffIdentities=pgTable("staff_identities",{
  userId:text("user_id").primaryKey().references(()=>user.id),
  tenantId:text("tenant_id").notNull(),
  providerUid:text("provider_uid").notNull(),
},t=>[uniqueIndex("staff_identity_native_user").on(t.tenantId,t.providerUid)]);
