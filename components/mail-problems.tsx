import type { ReactNode } from "react";
import { MailWarning } from "lucide-react";
import type { RecipientView } from "@/lib/ui-types";
/** Each person whose signing email did not arrive, with what can be done about it. */
export function MailProblems({recipients,actions}:{recipients:RecipientView[];actions?:(recipient:RecipientView)=>ReactNode}){
  const problems=recipients.filter(recipient=>recipient.mail_problem);
  if(!problems.length)return null;
  return <ul className="mail-problems" aria-label="Emails that did not arrive">{problems.map(recipient=><li key={recipient.id} data-problem={recipient.mail_problem}><MailWarning aria-hidden="true"/><div>
    <p>{recipient.mail_problem==="failed"?`The email to ${recipient.name} could not be delivered.`:`We don’t know whether the email to ${recipient.name} arrived. Ask them before you send it again.`}</p><p className="mail-problem-address">{recipient.email}</p>{actions?.(recipient)}
  </div></li>)}</ul>;
}
