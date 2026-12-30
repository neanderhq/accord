import { z } from "zod";
import { isSignatureImage,parseSignatureImage } from "./signature-image";
import { isDrawing,parseDrawing } from "./drawing";
import { displayedBox,tooLong } from "./field-text";
export const DOCX_NOTICE="DOCX is converted to A4 PDF pages. Kept: paragraphs, headings, bulleted and numbered lists, tables (borders, column widths, cells merged across columns), explicit page breaks and Western European characters. Not reproduced: images, headers, footers, footnotes, bold/italic/underline, fonts, sizes, colours, alignment, cells merged down rows (shown as separate cells), text boxes, shapes, charts, comments, multiple columns, clickable links (link text is kept) and exact Word pagination. Documents with other scripts (for example Greek, Cyrillic, Arabic or Asian) or unresolved tracked deletions are refused. Review every converted page before placing fields or sending; for an exact layout, upload a PDF exported from Word.";
// How an uploaded PDF was prepared is kept with the document, as "pdf-page-copy-v1+marks+notes+links".
export const PDF_COPY="pdf-page-copy-v1";
export const fromDocx=(document:{converted?:boolean;converter?:string})=>!!document.converted&&!document.converter?.startsWith(PDF_COPY);
/** What the sender should know about a prepared PDF, or null when nothing visible or useful changed. */
export function pdfNotice(converter=""){
  const [copy,...parts]=converter.split("+");
  if(copy!==PDF_COPY)return null;
  const sentences=[
    parts.includes("notes")?"Form entries and comments are now part of the page; the text inside pop-up notes was left out."
      :parts.includes("marks")?"Form entries and comments are now part of the page.":"",
    parts.includes("links")?"Web, mail and page links still work; other kinds of links were switched off.":"",
  ].filter(Boolean);
  return sentences.join(" ")||null;
}
export const terminal = ["completed", "declined", "expired", "voided"];
export const fieldTypes = ["signature", "initials", "name", "date", "text", "checkbox"] as const;
export type Geometry = { x: number; y: number; width: number; height: number; rotation: number };
export const recipientInput = z.object({ id: z.uuid(), name: z.string().trim().min(1).max(100), email: z.email().max(200).refine(v => process.env.NODE_ENV==="production" || v.toLowerCase().endsWith(".test"), "This test workspace accepts only addresses that end with .test."), order: z.number().int().min(1).max(10), accessCode: z.string().regex(/^.{6,64}$/).optional() });
export const MAX_LABEL = 60;
const oneLine = /^[^\r\n]*$/;
export const fieldInput = z.object({ id: z.uuid(), documentId: z.uuid(), recipientId: z.uuid(), type: z.enum(fieldTypes), page: z.number().int().min(0).max(49), x: z.number().finite(), y: z.number().finite(), width: z.number().finite().min(12).max(2000), height: z.number().finite().min(12).max(2000), required: z.boolean(),
  // What the signer is asked for, such as "Job title". `value` is text that the sender fills in before sending: every signer sees it, nobody can change it.
  label: z.string().trim().max(MAX_LABEL).regex(oneLine).optional(), value: z.string().trim().max(500).regex(oneLine).optional() }).refine(field => field.value === undefined || field.type === "text", "Only a text field can be filled in before sending");
export type Field = z.infer<typeof fieldInput>;
export const bySender = (field: Field) => field.value !== undefined;
export const isEmail = (value: string) => z.email().max(200).safeParse(value.trim()).success;
export const MAX_NOTE = 500;
export const MAX_SUBJECT = 150;
/** The subject of the email that asks people to sign, unless the sender writes one. */
export const usualSubject = (title: string) => `Signature requested: ${title}`;
// A draft keeps what has been typed so far. Sending checks each person with `recipientInput`.
export const draftRecipientInput = z.object({ id: z.uuid(), name: z.string().trim().max(100).regex(oneLine), email: z.string().trim().max(200).regex(oneLine), order: z.number().int().min(1).max(10), accessCode: z.string().regex(/^.{6,64}$/).nullable().optional() });
/** Every page of a certificate, A4 upright. */
export const CERTIFICATE_PAGE = { x: 0, y: 0, width: 595.28, height: 841.89, rotation: 0 };
/** When someone who doesn’t sign gets the documents: as they are sent, signed by everyone, or both times. */
export const copyTimes = ["signed", "sent", "both"] as const;
export type CopyTime = typeof copyTimes[number];
export const MAX_COPIES = 10;
export const copyInput = z.object({ id: z.uuid(), name: z.string().trim().max(100).regex(oneLine), email: z.string().trim().toLowerCase().max(200).regex(oneLine), gets: z.enum(copyTimes) });
// Left out means unchanged: the note, the email subject, the order of the files, the reminder and who gets a copy.
export const draftInput = z.object({ version: z.number().int().positive(), title: z.string().trim().min(1).max(160), routing: z.enum(["parallel", "sequential"]), folder: z.string().trim().max(60).default(""), tags: z.array(z.string().trim().min(1).max(30)).max(10).default([]), recipients: z.array(draftRecipientInput).max(10), fields: z.array(fieldInput).max(200), note: z.string().trim().max(MAX_NOTE).optional(), subject: z.string().trim().max(MAX_SUBJECT).regex(oneLine).optional(), documentOrder: z.array(z.uuid()).max(10).optional(), reminderDays: z.number().int().min(0).max(30).optional(), copies: z.array(copyInput).max(MAX_COPIES).optional() });
export function fieldInside(f: Field, p: Geometry) { return f.x >= p.x && f.y >= p.y && f.x + f.width <= p.x + p.width + 0.01 && f.y + f.height <= p.y + p.height + 0.01; }
// The characters the signed PDF can print.
export const TYPABLE=/^[\x20-\x7e\u00a0-\u00ff\u2018\u2019\u201c\u201d\u2013\u2014\u2026\u20ac]*$/;
// Transport checks only: raster/drawing validation belongs after signing admission and assignment checks.
export const valuesInput = z.record(z.string(), z.union([z.string().max(20000).refine(v=>isSignatureImage(v)||isDrawing(v)||v.length<=500&&TYPABLE.test(v),"Use Western European characters (letters with accents are fine) or a valid bounded drawn or uploaded signature"), z.boolean()])).refine(values=>Object.keys(values).length<=200,"Submit no more than 200 field answers");
export class SigningFieldError extends Error {
  constructor(public readonly fieldId: string, message: string) {
    super(message);
    this.name = "SigningFieldError";
  }
}

/** A signing date is the day of signing. Somewhere on earth it is one of these days now. */
export function isTodaySomewhere(day: string, now: Date) {
  const at = (hours: number) => new Date(now.getTime() + hours * 3600_000).toISOString().slice(0, 10);
  return day >= at(-12) && day <= at(14);
}

export function validateValues(fields: Field[], values: Record<string, string | boolean>, rotation: (field: Field) => number = () => 0) {
  if (Object.keys(values).length > 200) throw new Error("Submit no more than 200 field answers");
  if (Object.keys(values).some(id => !fields.some(field => field.id === id))) {
    throw new Error("A field is not assigned to this recipient");
  }
  valuesInput.parse(values);
  // Request-local only: the same applied mark may appear in all 200 fields. Never cache untrusted values across requests.
  const images = new Set<string>();
  for (const field of fields) {
    const value = values[field.id];
    if ((field.type==="signature"||field.type==="initials") && typeof value==="string" && isSignatureImage(value)) {
      try{if(!images.has(value)){parseSignatureImage(value);images.add(value);}}catch{throw new SigningFieldError(field.id,"This signature picture couldn’t be read. Upload it again.");}
      continue;
    }
    if (typeof value === "string" && isDrawing(value)) {
      if (field.type !== "signature" && field.type !== "initials") {
        throw new SigningFieldError(field.id, "Drawings are only valid for signatures and initials");
      }
      try {
        parseDrawing(value);
      } catch (error) {
        throw new SigningFieldError(field.id, error instanceof Error ? error.message : "Enter a valid drawing");
      }
      continue;
    }
    if (value === undefined && !field.required) continue;
    if (field.type === "checkbox") {
      if (typeof value !== "boolean" || (field.required && !value)) {
        throw new SigningFieldError(field.id, "Required checkbox must be checked");
      }
      continue;
    }
    if (typeof value !== "string" || (field.required && !value.trim()) ||
        (field.type === "date" && value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
          Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value))) {
      throw new SigningFieldError(field.id, "Complete all required fields with valid values");
    }
    if (value.length > 500 || !TYPABLE.test(value)) {
      throw new SigningFieldError(field.id, "Use up to 500 Western European characters");
    }
    const problem = field.type === "text" && tooLong(value, displayedBox(field, rotation(field)));
    if (problem) throw new SigningFieldError(field.id, problem);
  }
}

// Next to the checkbox. The full text opens under it, and both are kept as evidence.
export const CONSENT_STATEMENT = "I agree to use electronic records and signatures";
export const CONSENT_TEXT = "I agree to review these documents electronically and use my typed, drawn or uploaded signature or initials for my assigned fields. I can review all pages before submitting. After all recipients sign, the sender can provide signed copies and a completion receipt. I may decline before signing.";
