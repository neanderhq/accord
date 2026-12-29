const words:Record<string,string>={
  pending:"On its way",processing:"Sending",provider_accepted:"Sent",accepted:"Accepted",
  not_configured:"Waiting: email is off",disabled:"Waiting: sending is off",qa_blocked:"Test address, not sent",
  retry:"Trying again",waiting:"Waiting for its turn",uncertain:"Not confirmed",failed:"Not delivered",cancelled:"Not needed any more",verification_only:"Not sent",
};
/** How far an email or a webhook event is. */
export const deliveryText=(status:string)=>words[status]??status.replaceAll("_"," ");
