import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";

export type PdfAttachment = { name:string; bytes:Buffer };
// Replies go to the person who sent the envelope.
type Message = { replyTo?:string; email:string; subject:string; text:string; html:string; attachments?:PdfAttachment[] };
// Leave headroom below SES's 40 MB MIME limit, including base64 line wrapping.
export const maxMailBytes=35_000_000;
export function attachmentBytes(size:number){return Math.ceil(size/3)*4*78/76+2048;}
export function pdfAttachmentName(name:string,index:number){
  const stem=name.replace(/\.pdf$/i,"").replace(/[^a-zA-Z0-9._ -]/g,"_").replace(/^[. ]+/,"").slice(0,100)||"signed-document";
  return `${index+1}-${stem}.pdf`;
}
type Send = (command:SendEmailCommand) => Promise<{ MessageId?:string }>;
let ses:SESv2Client|undefined;

export function mailConfigured() {
  return Boolean(process.env.AWS_REGION && process.env.NEANDER_EMAIL_FROM && process.env.AWS_SES_CONFIGURATION_SET);
}

function sendNative(command:SendEmailCommand) {
  // SES has no operation idempotency token. Let the durable outbox classify outcomes.
  ses ??= new SESv2Client({maxAttempts:1});
  return ses.send(command,{abortSignal:AbortSignal.timeout(10000)});
}

export async function providerSend(message:Message, send:Send=sendNative) {
  if(!mailConfigured())return {status:"not_configured",detail:"Neander managed email is not provisioned"};
  if(message.email.toLowerCase().endsWith(".test"))return {status:"qa_blocked",detail:"Test address, so nothing was sent"};
  const size=attachmentBytes(Buffer.byteLength(message.subject+message.text+message.html))+(message.attachments??[]).reduce((total,a)=>total+attachmentBytes(a.bytes.length),0);
  if(size>maxMailBytes)return {status:"failed",detail:"Email exceeds the managed email size limit; required PDFs were not sent"};
  try {
    const result=await send(new SendEmailCommand({
      FromEmailAddress:process.env.NEANDER_EMAIL_FROM!,
      ConfigurationSetName:process.env.AWS_SES_CONFIGURATION_SET!,
      Destination:{ToAddresses:[message.email]},
      ...(message.replyTo?{ReplyToAddresses:[message.replyTo]}:{}),
      Content:{Simple:{
        Subject:{Data:message.subject,Charset:"UTF-8"},
        Body:{Text:{Data:message.text,Charset:"UTF-8"},Html:{Data:message.html,Charset:"UTF-8"}},
        ...(message.attachments?.length?{Attachments:message.attachments.map((a,index)=>({
          RawContent:a.bytes,FileName:pdfAttachmentName(a.name,index),ContentType:"application/pdf",
          ContentDisposition:"ATTACHMENT" as const,ContentTransferEncoding:"BASE64" as const,
        }))}:{}),
      }},
    }));
    if(result.MessageId)return {status:"provider_accepted",detail:"Accepted by SES; inbox delivery unverified",providerId:result.MessageId};
  }catch(error){
    const name=(error as {name?:string}).name;
    if(name==="TooManyRequestsException")return {status:"retry",detail:"SES throttled the request"};
    if(name&&["BadRequestException","MessageRejected","MailFromDomainNotVerifiedException","NotFoundException","AccountSuspendedException","SendingPausedException","AccessDeniedException"].includes(name)){
      return {status:"failed",detail:`SES rejected the request (${name})`};
    }
  }
  return {status:"uncertain",detail:"SES outcome unknown; automatic resend stopped"};
}
