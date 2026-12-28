// Fictional envelopes after they were sent, in every state.
import { envelope,file,person,signature } from "./envelopes.mjs";

const at=(day,time="10:00:00")=>`2026-12-${String(day).padStart(2,"0")}T${time}Z`;
const event=(id,name,actor,day,time)=>({id,event:name,actor,created_at:at(day,time),data:{}});
export const signed=(name,order,day=22)=>person(name,order,{status:"signed",signed_at:at(day,"14:12:00"),consent_at:at(day,"14:10:00")});
const pair=()=>[signed("Avery Morgan",1),person("Jordan Lee",2)];
const output=(id,name,kind,document)=>({id,document_id:document?.id??null,name,kind,size:48213,sha256:"a".repeat(64)});
export const outputsOf=documents=>[...documents.map((document,index)=>output(`signed-${index}`,document.name.replace(/\.pdf$/,"-signed.pdf"),"signed_pdf",document)),{...output("certificate","certificate-of-completion.pdf","certificate"),pages:1},output("receipt","completion-receipt.json","receipt")];
const history=[event("e1","draft_created","Alex Rivera",20,"09:00:00"),event("e2","document_uploaded","Alex Rivera",20,"09:01:00"),event("e3","sent","Alex Rivera",20,"09:05:00"),event("e4","viewed","recipient:Avery Morgan",22,"14:09:00"),event("e5","consented","recipient:Avery Morgan",22,"14:10:00"),event("e6","signed","recipient:Avery Morgan",22,"14:12:00")];
/** An envelope with two files and two people, one of whom has signed where the state allows it. */
export function sentEnvelope(state,values={}) {
  const documents=values.documents??[file("Studio services agreement.pdf"),file("Price list 2027.pdf")],title=values.title??"Studio services agreement";
  const people={sent:()=>[person("Avery Morgan"),person("Jordan Lee",2)],viewed:()=>[person("Avery Morgan",1,{status:"viewed"}),person("Jordan Lee",2)],completed:()=>[signed("Avery Morgan",1),signed("Jordan Lee",2,23)],declined:()=>[signed("Avery Morgan",1),person("Jordan Lee",2,{status:"declined"})]}[state]??pair;
  const last={completed:event("e9","completed","recipient:Jordan Lee",23,"14:12:01"),declined:event("e9","declined","recipient:Jordan Lee",23,"08:00:00"),expired:event("e9","expired","system",27,"09:05:00"),voided:event("e9","voided","Alex Rivera",23,"08:00:00")}[state];
  const made=envelope(title,{state,version:3,documents,recipients:people(),expires_at:at(27,"09:05:00"),note:"Hi, please sign by Friday.",folder:"Client contracts",tags:["sales","renewal"],events:last?[...history,last]:history,lifecycle:{reminder_days:3,retention_at:"2027-12-20T09:05:00Z",archived_at:null,deleted_at:null},
    ...(state==="completed"?{outputs:outputsOf(documents),completed_at:at(23,"14:12:01")}:{}),...(state==="declined"?{reason:"The price is not the one we agreed on."}:{}),...(state==="voided"?{reason:"Wrong price list attached."}:{}),...values});
  if(!values.fields)made.fields=made.recipients.flatMap((_,index)=>[signature(made,index),signature(made,index,{type:"date",x:300,width:110,height:24})]);
  return made;
}
export const sentStates=["sent","viewed","part-signed","completed","declined","expired","voided"];
