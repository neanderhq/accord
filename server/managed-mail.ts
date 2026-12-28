import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";

// Replies go to `replyTo`, the person who sent the envelope. Without it they go to the address the email comes from.
type Message = { replyTo?:string; email:string; subject:string; text:string; html:string };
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
  try {
    const result=await send(new SendEmailCommand({
      FromEmailAddress:process.env.NEANDER_EMAIL_FROM!,
      ConfigurationSetName:process.env.AWS_SES_CONFIGURATION_SET!,
      Destination:{ToAddresses:[message.email]},
      ...(message.replyTo?{ReplyToAddresses:[message.replyTo]}:{}),
      Content:{Simple:{
        Subject:{Data:message.subject,Charset:"UTF-8"},
        Body:{Text:{Data:message.text,Charset:"UTF-8"},Html:{Data:message.html,Charset:"UTF-8"}},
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
