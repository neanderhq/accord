import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { transaction,getPool } from './db';
import { member,audit,type Principal } from './workflow';
import { hash } from './crypto';
import { fail } from './errors';
const milestoneTables=['bulk_send_batches','bulk_send_entries','completion_copies','published_signing_links','signing_link_claims'] as const;
const tables=['companies','user','memberships','envelopes','documents','source_files','recipients','envelope_shares','outputs','completion_links','audit_events','outbox','company_settings','contacts','templates','template_shares','envelope_lifecycle','action_tokens','delivery_jobs','delivery_attempts','webhook_events','webhook_attempts',...milestoneTables] as const;
type Table=typeof tables[number];
export type CompanyBackup={format:'team-esign-content-v1';companyId:string;createdAt:string;tables:Record<Table,any[]>;sha256:string;notice:string};
const scopes:Record<Table,string>={companies:'id=$1','user':'id IN (SELECT user_id FROM memberships WHERE company_id=$1)',memberships:'company_id=$1',envelopes:'company_id=$1',documents:'envelope_id IN (SELECT id FROM envelopes WHERE company_id=$1)',source_files:'document_id IN (SELECT d.id FROM documents d JOIN envelopes e ON e.id=d.envelope_id WHERE e.company_id=$1)',recipients:'envelope_id IN (SELECT id FROM envelopes WHERE company_id=$1)',envelope_shares:'envelope_id IN (SELECT id FROM envelopes WHERE company_id=$1)',outputs:'envelope_id IN (SELECT id FROM envelopes WHERE company_id=$1)',completion_links:'recipient_id IN (SELECT r.id FROM recipients r JOIN envelopes e ON e.id=r.envelope_id WHERE e.company_id=$1)',audit_events:'company_id=$1',outbox:'envelope_id IN (SELECT id FROM envelopes WHERE company_id=$1)',company_settings:'company_id=$1',contacts:'company_id=$1',templates:'company_id=$1',template_shares:'template_id IN (SELECT id FROM templates WHERE company_id=$1)',envelope_lifecycle:'envelope_id IN (SELECT id FROM envelopes WHERE company_id=$1)',action_tokens:'company_id=$1',delivery_jobs:'company_id=$1',delivery_attempts:'job_id IN (SELECT id FROM delivery_jobs WHERE company_id=$1)',webhook_events:'company_id=$1',webhook_attempts:'event_id IN (SELECT id FROM webhook_events WHERE company_id=$1)',
  bulk_send_batches:'company_id=$1',
  bulk_send_entries:'batch_id IN (SELECT id FROM bulk_send_batches WHERE company_id=$1)',
  completion_copies:'envelope_id IN (SELECT id FROM envelopes WHERE company_id=$1)',
  published_signing_links:'company_id=$1',
  signing_link_claims:'link_id IN (SELECT id FROM published_signing_links WHERE company_id=$1)',
};
const backupByteBudget = 64 * 1024 * 1024;
const binaryRows: Partial<Record<Table, { key: string; valueBytes: string }>> = {
  // Each hex byte uses two digits. Each JSON string adds quotes and an escaped \x prefix.
  documents: { key: 'id', valueBytes: '2 * (octet_length(t.original)::bigint + octet_length(t.signing)) + 10' },
  source_files: { key: 'document_id', valueBytes: '2 * octet_length(t.bytes)::bigint + 5' },
  outputs: { key: 'id', valueBytes: '2 * octet_length(t.bytes)::bigint + 5' },
};

function backupLimit(): never {
  return fail(413,'BACKUP_LIMIT','Content export exceeds 64 MB. Use the managed database backup facility.');
}

export async function backupExport(p:Principal):Promise<CompanyBackup> {
  const testBudget = process.env.NODE_ENV === 'test' ? Number(process.env.ACCORD_BACKUP_TEST_BUDGET_BYTES) : NaN;
  const budget = Number.isSafeInteger(testBudget) && testBudget > 0 ? Math.min(testBudget, backupByteBudget) : backupByteBudget;
  return transaction(async c => {
    await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const m = await member(c,p);
    if(m.role!=='admin')fail(403,'ADMIN_REQUIRED','Only administrators can export recovery data.');
    await c.query("SET LOCAL bytea_output = 'hex'");

    const data = {} as CompanyBackup['tables'];
    for (const t of tables) data[t] = [];
    // The empty tables object accounts for every key, bracket, and table separator.
    let remaining = budget - Buffer.byteLength(JSON.stringify(data));
    if (remaining < 0) backupLimit();
    for (const t of tables) {
      const binary = binaryRows[t];
      const batchSize = binary ? 1 : 16;
      const projection = binary ? `t.${binary.key} AS row_key, ${binary.valueBytes} AS binary_bytes` : 'to_jsonb(t) AS row';
      const scopedTable = `FROM "${t}" t WHERE ${scopes[t]}`;
      await c.query(`DECLARE backup_rows NO SCROLL CURSOR FOR SELECT ${projection} ${scopedTable}`,[p.companyId]);
      const rows = data[t];
      for (;;) {
        const batch = (await c.query(`FETCH FORWARD ${batchSize} FROM backup_rows`)).rows;
        for (const entry of batch) {
          const separatorBytes = rows.length ? 1 : 0;
          let row = entry.row;
          if (binary) {
            // Look up the byte length without encoding the payload. The full row uses the same snapshot.
            if (Number(entry.binary_bytes) + separatorBytes > remaining) backupLimit();
            const result = await c.query(`SELECT to_jsonb(t) AS row ${scopedTable} AND t.${binary.key}=$2`,[p.companyId,entry.row_key]);
            row = result.rows[0].row;
          }
          remaining -= Buffer.byteLength(JSON.stringify(row)) + separatorBytes;
          if (remaining < 0) backupLimit();
          rows.push(row);
        }
        if (batch.length < batchSize) break;
      }
      await c.query('CLOSE backup_rows');
      rows.sort((a,b)=>String(a.id??a.envelope_id??a.company_id).localeCompare(String(b.id??b.envelope_id??b.company_id)));
    }
    const sha256 = hash(JSON.stringify(data));
    await audit(c,{company_id:p.companyId},p,'recovery_exported',{tables:tables.length,sha256});
    return {format:'team-esign-content-v1',companyId:p.companyId,createdAt:new Date().toISOString(),tables:data,sha256,notice:'Confidential content export; excludes passwords, sessions and platform configuration. Keep the stable encryption secret separately. Full disaster recovery requires managed database facilities.'};
  });
}
function verifyBytes(data:CompanyBackup){for(const d of data.tables.documents){const b=Buffer.from(d.original.slice(2),'hex'),s=Buffer.from(d.signing.slice(2),'hex');if(hash(b)!==d.sha256||hash(s)!==d.sha256||b.length!==d.size)throw new Error('Document integrity mismatch');}for(const o of data.tables.outputs)if(hash(Buffer.from(o.bytes.slice(2),'hex'))!==o.sha256)throw new Error('Output integrity mismatch');for(const s of data.tables.source_files)if(hash(Buffer.from(s.bytes.slice(2),'hex'))!==s.sha256)throw new Error('Source integrity mismatch');}
// Development-only verifier: restores into an isolated schema in a transaction,
// validates real rows and constraints, then rolls back ONLY its own schema.
export async function restoreTest(data:CompanyBackup){const u=new URL(process.env.DATABASE_URL??'');if(process.env.TEAM_ESIGN_DEV_DATABASE!=='1'||process.env.NODE_ENV==='production'||u.hostname!=='127.0.0.1'||u.port!=='55429')fail(403,'RESTORE_DEV_ONLY','Recovery verification requires the owner-authorized isolated loopback development database.');if(data.format!=='team-esign-content-v1'||hash(JSON.stringify(data.tables))!==data.sha256)throw new Error('Backup digest invalid');z.uuid().parse(data.companyId);verifyBytes(data);
 const rows={...data.tables};
 for(const table of milestoneTables)if(rows[table]===undefined)rows[table]=[];
 const name='esign_restore_'+randomUUID().replaceAll('-',''),c=await getPool().connect();try{await c.query('BEGIN');await c.query(`CREATE SCHEMA "${name}"`);for(const t of tables)await c.query(`CREATE TABLE "${name}"."${t}" (LIKE public."${t}" INCLUDING ALL)`);for(const t of tables)for(const row of rows[t])await c.query(`INSERT INTO "${name}"."${t}" SELECT * FROM jsonb_populate_record(NULL::"${name}"."${t}",$1::jsonb)`,[JSON.stringify(row)]);
 const constraints=(await c.query("SELECT conrelid::regclass::text AS tab,conname,pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace")).rows;
 for(const item of constraints){const table=item.tab.replaceAll('"','');if(!tables.includes(table as Table))continue;let def=item.def as string;let matches=[...def.matchAll(/REFERENCES\s+(?:public\.)?"?(\w+)"?/g)];if(matches.some(m=>!tables.includes(m[1] as Table)))continue;def=def.replace(/REFERENCES\s+(?:public\.)?"?(\w+)"?/g,(_m,t)=>`REFERENCES "${name}"."${t}"`);await c.query(`ALTER TABLE "${name}"."${table}" ADD CONSTRAINT "${item.conname}" ${def}`);}
 const counts:Record<string,number>={};for(const t of tables){counts[t]=(await c.query(`SELECT count(*)::int AS n FROM "${name}"."${t}"`)).rows[0].n;if(counts[t]!==rows[t].length)throw new Error('Restore row count mismatch');}
 const restored={} as Record<Table,any[]>;for(const t of tables)restored[t]=(await c.query(`SELECT to_jsonb(t) AS row FROM "${name}"."${t}" t`)).rows.map(r=>r.row);verifyBytes({...data,tables:restored});return {restored:true,tables:tables.length,counts,documentsVerified:counts.documents,outputsVerified:counts.outputs,sourceDatabaseUnchanged:true,scope:'local content restore only; managed backup and production recovery unverified'};
 }finally{await c.query('ROLLBACK');c.release();}}
