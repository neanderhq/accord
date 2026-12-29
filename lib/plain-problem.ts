import type { z } from "zod";

// What a refused value is called where people can read it.
const names:Record<string,string>={
 email:"email address",name:"name",title:"name of the envelope",note:"message",subject:"email subject",accessCode:"access code",folder:"folder",tags:"tags",reason:"reason",
 label:"name of the field",value:"text",expiresInDays:"number of days to sign",reminderDays:"reminder",retentionDays:"number of days to keep",brandName:"brand name",brandColor:"brand color",
 logo:"logo",webhookUrl:"webhook address",webhookSecret:"webhook secret",company:"company name",password:"password",role:"role",from:"start date",to:"end date",search:"search text",recipient:"recipient",csv:"list",
};
const groups:Record<string,string>={recipients:"Person",assignments:"Person",copies:"Copy",fields:"Field",tags:"Tag",roles:"Role",documents:"File"};
/** One refused value in a plain sentence, without the names the program uses. */
export function plainProblem(issue:z.core.$ZodIssue):string {
 const path=issue.path.map(String),index=path.findIndex((part,at)=>at>0&&/^\d+$/.test(part)&&!!groups[path[at-1]]),place=index>0?`${groups[path[index-1]]} ${Number(path[index])+1}: `:"";
 const known=path.findLast(part=>names[part]),name=known?names[known]:"",say=(text:string)=>place?place+text[0].toLowerCase()+text.slice(1):text;
 if(issue.code==="custom"||issue.code==="invalid_format"&&issue.format==="regex"&&known==="accessCode")return say(issue.code==="custom"?issue.message:"Use 6 to 64 characters for the access code.");
 if(!name)return say("Something in this request isn’t right. Reload the page and try again.");
 if(issue.code==="invalid_format"&&known==="email")return say("Enter a full email address.");
 if(issue.code==="too_small"){
  if(issue.origin!=="string")return say(issue.origin==="number"?`The ${name} must be ${issue.minimum} or more.`:`Add at least ${issue.minimum} to the ${name}.`);
  return say(issue.minimum===1?`Enter ${/^[aeiou]/.test(name)?"an":"a"} ${name}.`:`Use ${issue.minimum} characters or more for the ${name}.`);
 }
 if(issue.code==="too_big")return say(issue.origin==="string"?`Use ${issue.maximum} characters or fewer for the ${name}.`:issue.origin==="number"?`The ${name} must be ${issue.maximum} or less.`:`Use ${issue.maximum} ${name} or fewer.`);
 return say(`Check the ${name}.`);
}
/** Everything that was refused, each sentence once. */
export const plainProblems=(error:z.core.$ZodError)=>[...new Set(error.issues.map(plainProblem))].slice(0,5).join(" ");
