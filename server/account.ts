import { z } from "zod";
import { getPool,transaction } from "./db";
import { fail } from "./errors";
import { audit,member,type Principal } from "./workflow";

// What belongs to the signed-in person. Nobody changes it for somebody else.

const maxBytes=128*1024,maxSide=512;
/** Width and height as a JPEG's frame header has them. */
function jpegSize(bytes:Buffer){
  if(bytes.length<12||bytes.readUInt16BE(0)!==0xffd8||bytes.readUInt16BE(bytes.length-2)!==0xffd9)return null;
  for(let at=2;at+9<bytes.length;at+=2+bytes.readUInt16BE(at+2)){
    if(bytes[at]!==0xff)return null;
    while(bytes[at+1]===0xff)at+=1;
    const marker=bytes[at+1];
    if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker))return [bytes.readUInt16BE(at+7),bytes.readUInt16BE(at+5)];
  }
  return null;
}

export async function account(p:Principal){return transaction(async c=>{
  await member(c,p);
  const m=(await c.query("SELECT email_signed,email_finished FROM memberships WHERE company_id=$1 AND user_id=$2",[p.companyId,p.userId])).rows[0];
  return {emails:{signed:m.email_signed as boolean,finished:m.email_finished as boolean}};
});}
const changes=z.object({
  name:z.string().trim().min(1,"Enter your name").max(100).regex(/^\P{Cc}*$/u,"Write your name on one line"),
  emails:z.object({signed:z.boolean(),finished:z.boolean()}).partial().strict(),
}).partial().strict();
export async function saveAccount(p:Principal,input:unknown){
  const {name,emails}=changes.parse(input);
  return transaction(async c=>{
    await member(c,p);
    if(name){
      const old=(await c.query<{name:string}>('SELECT name FROM "user" WHERE id=$1 FOR UPDATE',[p.userId])).rows[0].name;
      if(old!==name){
        await c.query('UPDATE "user" SET name=$2,updated_at=clock_timestamp() WHERE id=$1',[p.userId,name]);
        await audit(c,{company_id:p.companyId},p,"account_name_changed",{from:old,to:name});
      }
    }
    if(emails)await c.query("UPDATE memberships SET email_signed=coalesce($3,email_signed),email_finished=coalesce($4,email_finished) WHERE company_id=$1 AND user_id=$2",[p.companyId,p.userId,emails.signed??null,emails.finished??null]);
    return {saved:true};
  });
}
export async function savePicture(p:Principal,bytes:Buffer|null){
  if(bytes){
    if(bytes.length>maxBytes)fail(413,"PICTURE_INVALID","The picture must be 128 KB or smaller.");
    const size=jpegSize(bytes);
    if(!size||size.some(side=>!side||side>maxSide))fail(400,"PICTURE_INVALID",`The picture must be a JPEG of at most ${maxSide} × ${maxSide} pixels.`);
  }
  return transaction(async c=>{
    await member(c,p);
    if(bytes)await c.query("INSERT INTO user_pictures(user_id,bytes) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET bytes=$2,updated_at=clock_timestamp()",[p.userId,bytes]);
    else await c.query("DELETE FROM user_pictures WHERE user_id=$1",[p.userId]);
    return {saved:true};
  });
}
const picture=(bytes:Buffer,type:string,cache:string)=>new Response(new Uint8Array(bytes),{headers:{"Content-Type":type,"Content-Length":String(bytes.length),"X-Content-Type-Options":"nosniff","Cache-Control":cache}});
const known=(id:string)=>{const checked=z.uuid().safeParse(id);return checked.success?checked.data:fail(404,"NOT_FOUND","Picture not found.");};
/** A person's picture, for the people of their company only. */
export async function readPicture(p:Principal,id:string){return transaction(async c=>{
  await member(c,p);
  const row=(await c.query<{bytes:Buffer}>("SELECT i.bytes FROM user_pictures i JOIN memberships m ON m.user_id=i.user_id WHERE i.id=$1 AND m.company_id=$2",[known(id),p.companyId])).rows[0];
  return row?picture(row.bytes,"image/jpeg","private, max-age=31536000, immutable"):fail(404,"NOT_FOUND","Picture not found.");
});}
/** Public, because an email, an invitation or a signing link is opened without a sign-in. */
export async function readLogo(id:string){
  const logo=(await getPool().query<{logo:string|null}>("SELECT logo FROM company_settings WHERE logo_id=$1",[known(id)])).rows[0]?.logo;
  if(!logo)return fail(404,"NOT_FOUND","Picture not found.");
  return picture(Buffer.from(logo.slice(logo.indexOf(",")+1),"base64"),"image/png","public, max-age=86400");
}
