import { z } from 'zod';
import { workspace,audit,type Principal } from './workflow';
import { transaction } from './db';
import { knownTimeZone } from '../lib/dates';
import { envelopeFilter } from '../lib/filters';
import { csvRow } from '../lib/csv';
export async function statusExport(p:Principal,query:Record<string,string>){const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();const {timeZone:asked='UTC',...f}=z.object({from:day,to:day,recipient:z.string().max(200).optional(),search:z.string().max(200).optional(),status:z.string().max(120).optional(),folder:z.string().max(60).optional(),tag:z.string().max(30).optional(),visibility:z.enum(['active','archived','deleted']).optional(),timeZone:z.string().max(60).optional()}).parse(Object.fromEntries(Object.entries(query).filter(([,v])=>v!==''&&v!=='all')));// The days of the person who exports. Without a usable time zone they are days in UTC.
 const timeZone=knownTimeZone(asked)?asked:'UTC';const w=await workspace(p),rows=w.envelopes.filter(envelopeFilter(f,timeZone));await transaction(c=>audit(c,{company_id:p.companyId},p,'status_csv_exported',{filters:f,count:rows.length}));return [['Title','Status','Owner','Created UTC','Documents'],...rows.map(e=>[e.title,e.state,e.owner_name,e.created_at.toISOString(),e.document_count])].map(csvRow).join('\r\n');}
