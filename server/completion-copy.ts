import type { PoolClient } from "pg";
import { z } from "zod";
import type { CopyTime } from "../lib/model";
import type { CopyView } from "../lib/ui-types";
import { copyMailKey,queueCompletionCopies,queueSentCopies,sentCopyMailKey,unseal } from "./automation";
import { transaction } from "./db";
import { fail } from "./errors";
import { deliveryStatus } from "./template-send";
import { audit, envelope, isOpen, type Principal } from "./workflow";

type Row={id:string;name:string;email:string;gets:CopyTime;generation:number;sent_token_hash:string|null;expires_at:Date|null;revoked:boolean;expired:boolean};
type Status=CopyView&{mailKey:string|null};
/** What each person who gets a copy has now. A signed copy takes the place of the one they got first. */
async function copyStatus(c: PoolClient,e: {id:string;state:string}):Promise<Status[]> {
  const rows=(await c.query<Row>(`SELECT id,name,email,gets,generation,sent_token_hash,expires_at,revoked_at IS NOT NULL AS revoked,
    coalesce(expires_at<=clock_timestamp(),false) AS expired FROM completion_copies WHERE envelope_id=$1 ORDER BY position,id`,[e.id])).rows;
  const status:Status[]=[];
  for(const row of rows){
    const signed=row.generation>0,mailKey=signed?copyMailKey(row.id,row.generation):row.sent_token_hash?sentCopyMailKey(row.id,row.sent_token_hash):null;
    const job=mailKey?(await c.query<{status:string}>("SELECT status FROM delivery_jobs WHERE event_key=$1",[mailKey])).rows[0]:null;
    status.push({id:row.id,name:row.name,email:row.email,gets:row.gets,has:signed?"signed":mailKey?"sent":null,
      state:["declined","expired","voided"].includes(e.state)?"closed":row.revoked?"revoked":row.expired?"expired":mailKey?"active":"waiting",expiresAt:signed?row.expires_at?.toISOString()??null:null,
      delivery:mailKey?deliveryStatus(job?.status??null):null,mailKey});
  }
  return status;
}
const answer=(version:number,list:Status[])=>({version,copies:list.map(({mailKey:_,...copy})=>copy)});

export async function getCompletionCopies(p: Principal,id: string) {
  return transaction(async c=>{
    const e=await envelope(c,p,id,true);
    return answer(e.version,await copyStatus(c,e));
  });
}

/** Without a delivered email nobody receives their link, so the people who manage the envelope pass it on themselves. */
export async function copyPersonLink(p: Principal,id: string,copyId: unknown) {
  return transaction(async c=>{
    const e=await envelope(c,p,id,true),copy=(await copyStatus(c,e)).find(one=>one.id===z.uuid().parse(copyId));
    const job=copy?.state==="active"&&(await c.query<{payload:string}>("SELECT payload FROM delivery_jobs WHERE event_key=$1",[copy.mailKey])).rows[0];
    if(!copy||!job)fail(409,"COPY_UNAVAILABLE","There is no working link for this person now.");
    await audit(c,e,p,"copy_link_copied",{copyId:copy.id});
    return {url:unseal<{actionUrl:string}>(job.payload).actionUrl};
  });
}

const changeInput=z.object({action:z.enum(["revoke","renew"]),copyId:z.uuid()});
export async function changeCompletionCopy(p: Principal,id: string,input: unknown) {
  const v=changeInput.parse(input);
  return transaction(async c=>{
    const e=await envelope(c,p,id,true);
    if((await c.query("SELECT 1 FROM envelope_lifecycle WHERE envelope_id=$1 AND deleted_at IS NOT NULL",[e.id])).rowCount)fail(409,"COPY_UNAVAILABLE","The envelope is deleted.");
    const copy=(await copyStatus(c,e)).find(one=>one.id===v.copyId);
    if(!copy)fail(404,"NOT_FOUND","This person doesn’t get a copy of this envelope.");
    if(v.action==="revoke"){
      if(e.state==="draft")fail(409,"COPY_UNAVAILABLE","Nothing has been sent yet.");
      if((await c.query("UPDATE completion_copies SET revoked_at=clock_timestamp() WHERE id=$1 AND revoked_at IS NULL",[copy.id])).rowCount)await audit(c,e,p,"completion_copy_revoked",{copyId:copy.id,email:copy.email});
    }else{
      if(copy.state!=="expired"&&copy.state!=="revoked")fail(409,"COPY_STILL_ACTIVE","Revoke the active link before issuing a replacement.");
      if(e.state==="completed"&&copy.gets!=="sent")await queueCompletionCopies(c,e,copy.id);
      else if(isOpen(e.state)&&copy.gets!=="signed")await queueSentCopies(c,e,copy.id);
      else if(isOpen(e.state))await c.query("UPDATE completion_copies SET revoked_at=NULL WHERE id=$1",[copy.id]);
      else fail(409,"COPY_UNAVAILABLE","There is nothing to send to this person any more.");
      await audit(c,e,p,"completion_copy_renewed",{copyId:copy.id,email:copy.email});
    }
    return answer(e.version,await copyStatus(c,e));
  });
}
