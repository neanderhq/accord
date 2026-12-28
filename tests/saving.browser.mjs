// What happens while a save is slow, lost or only half answered. Every write is
// a made-up answer on the fictional fixture; nothing reaches the database.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { PDFDocument } from "pdf-lib";
import { navigationFixture } from "./navigation.browser.mjs";

// Refuses where a browser does: beneath Next.js, which writes history too.
async function refusing(page){await page.addInitScript(()=>{window.refusals=0;for(const kind of ["pushState","replaceState"]){const real=History.prototype[kind];History.prototype[kind]=function(...args){if(window.refuse){window.refusals++;throw new DOMException("Too many calls","SecurityError");}return real.apply(this,args);};}});}
async function pdf(){const file=await PDFDocument.create();file.addPage([600,800]).drawText("Fictional agreement");return file.save({useObjectStreams:false});}
function gate(){let release;const promise=new Promise(resolve=>{release=resolve;});return {promise,release};}
const contact={id:"c1",name:"Avery Morgan",email:"avery@client.test"};
const members=[{id:"m1",user_id:"fixture-owner",name:"Alex Rivera",email:"alex@accord.test",role:"admin",active:true,envelopes:1},{id:"m2",user_id:"u2",name:"Sam Okafor",email:"sam@accord.test",role:"sender",active:true,envelopes:0},{id:"m3",user_id:"u3",name:"Kim Duarte",email:"kim@accord.test",role:"sender",active:true,envelopes:0}];
const offline="Couldn’t save. Check your connection and try again.",lost="The connection was lost. Your change may have been saved, so check before trying again.";
const saved=/Your change was saved, but the latest details couldn’t load\./;

export async function runSavingTests({only}={}){
const origin=process.env.ACCORD_SAVING_ORIGIN||"http://127.0.0.1:56327";
const browser=await chromium.launch({headless:true,...(process.platform==="darwin"?{executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}:{})});
const failed=[];let passed=0;
async function check(name,run,options){
 if(only&&!name.includes(only))return;
 const f=await navigationFixture(browser,origin,options),{page,context}=f;page.setDefaultTimeout(6000);
 // `answers` maps "METHOD /path" to a function, "offline", or a held answer.
 const answers=new Map(),sent=[];
 const set=(key,value,{status=200,hold,file}={})=>answers.set(key,{value,status,hold,file});
 await context.route("**/api/**",async route=>{
  const request=route.request(),key=`${request.method()} ${new URL(request.url()).pathname}`,answer=answers.get(key);
  if(!answer)return route.fallback();
  sent.push(key);
  if(answer.hold)await answer.hold.promise;
  if(answer.value==="offline")return route.abort("internetdisconnected").catch(()=>{});
  if(answer.file)return route.fulfill({status:200,contentType:"application/pdf",body:Buffer.from(answer.file)}).catch(()=>{});
  await route.fulfill({status:answer.status,contentType:"application/json",body:JSON.stringify(typeof answer.value==="function"?answer.value(request):answer.value)}).catch(()=>{});
 });
 const back=()=>page.evaluate(()=>history.back());
 // Everything that could close a dialog must leave it alone until the answer arrives.
 async function staysOpen(dialog,address=page.url()){
  await page.keyboard.press("Escape");await page.mouse.click(4,4);await back();await page.waitForTimeout(400);
  assert.equal(await dialog.count(),1,"the form closed while its save was running");assert.equal(page.url(),address);
  for(const name of ["Close","Cancel"])for(const button of await dialog.getByRole("button",{name,exact:true}).all())assert.equal(await button.isDisabled(),true,`${name} is available while saving`);
  for(const field of await dialog.locator("input:visible,textarea:visible,select:visible,[role=combobox]:visible").all())assert.equal(await field.isDisabled(),true,"a field can be edited while saving");
 }
 try{await run({...f,set,answers,sent,back,staysOpen});await f.finish();passed++;console.log(`PASS ${name}`);}
 catch(error){failed.push(name);console.log(`FAIL ${name}\n     ${error.message.split("\n").slice(0,12).join(" ").slice(0,700)}`);await context.close();}
}
async function contacts({page,set,start}){set("GET /api/manage/contacts",[contact]);await page.goto(`${origin}/team`);await page.getByText("Team members").waitFor();await page.locator(".settings-link").click();await page.getByRole("button",{name:"Add contact"}).waitFor();void start;}
async function drawer({page,start}){await start();await page.locator('.document-link[href="/envelopes/fixture-envelope"]').click();const open=page.locator(".envelope-drawer");await open.getByLabel("Title",{exact:true}).waitFor();return open;}
async function signingAnswers({set},{consented=true}={}){
 const token="fictional-signing-token";set(`GET /api/sign/${token}`,{branding:{name:"Northstar Studio",color:"#2563eb",logo:null},id:"e1",title:"Fictional agreement",state:"sent",expiresAt:"2026-12-31T00:00:00Z",recipient:{id:"r1",name:"Avery Morgan",email:"avery@client.test",consented},fields:[{id:"f1",documentId:"d1",recipientId:"r1",type:"text",page:0,x:10,y:10,width:100,height:20,required:false}],documents:[{id:"d1",name:"a.pdf",sha256:"0",size:1,geometry:[{x:0,y:0,width:600,height:800}]}]});
 set(`GET /api/sign/${token}/document`,null,{file:await pdf()});return token;
}
async function signingPage(f,options){const token=await signingAnswers(f,options);await f.page.goto(`${origin}/sign/${token}`);await f.page.getByRole("heading",{name:"Fictional agreement"}).waitFor();return token;}
try{
// ---- Late answers
await check("contact: locked while saving, then closes itself",async f=>{
 const {page,set}=f;await contacts(f);const hold=gate();set("POST /api/manage/contacts",{},{hold});
 await page.getByRole("button",{name:"Add contact"}).click();const dialog=page.getByRole("dialog");await dialog.getByLabel("Contact name").fill("Jo Park");await dialog.getByLabel("Contact email").fill("jo@client.test");await dialog.getByRole("button",{name:"Add contact"}).click();
 await f.staysOpen(dialog);hold.release();await dialog.waitFor({state:"hidden"});
});
await check("contact: other forms wait for a running row action",async f=>{
 const {page,set}=f;await contacts(f);const hold=gate();set("POST /api/manage/contact-delete",{},{hold});await page.getByRole("button",{name:"Remove"}).click();
 for(const name of ["Add contact","Import contacts","Edit"])assert.equal(await page.getByRole("button",{name}).isDisabled(),true,`${name} is available during another save`);hold.release();
});
await check("import: locked while saving, then shows its result",async f=>{
 const {page,set}=f;await contacts(f);const hold=gate();set("POST /api/manage/contact-import",{imported:1,errors:[]},{hold});
 await page.getByRole("button",{name:"Import contacts"}).click();const dialog=page.getByRole("dialog");await dialog.getByLabel("Or paste rows").fill("name,email\nJo Park,jo@client.test");await dialog.getByRole("button",{name:"Import CSV"}).click();
 await f.staysOpen(dialog);hold.release();await dialog.getByText("Imported 1").waitFor();
});
await check("use template: locked until the new envelope opens",async f=>{
 const {page,set,state}=f;await page.goto(`${origin}/team`);await page.getByText("Team members").waitFor();await page.locator(".settings-link").click();await page.getByRole("link",{name:"Reusable templates"}).click();
 const hold=gate();set("POST /api/manage/template-use",{id:"fixture-envelope"},{hold});await page.getByRole("button",{name:"Use template"}).click();const dialog=page.getByRole("dialog");await dialog.getByRole("button",{name:"Create envelope"}).click();
 await f.staysOpen(dialog);
 // Created, and the page is on its way: nothing else can be opened and then replaced.
 const slow=gate();state.gates.set("/api/workspace",slow);state.gates.set("route:/envelopes/fixture-envelope",slow);hold.release();await page.waitForTimeout(500);
 assert.equal(await dialog.count(),1,"the form closed before its envelope opened");slow.release();state.gates.clear();await page.waitForURL("**/envelopes/fixture-envelope");await page.getByLabel("Title",{exact:true}).waitFor();
});
await check("branding: typing cannot be replaced by the answer",async f=>{
 const {page,set}=f;await page.goto(`${origin}/settings/branding`);const name=page.getByLabel("Brand name",{exact:true});await name.fill("First");const hold=gate();set("POST /api/manage/settings",{},{hold});
 await page.getByRole("button",{name:"Save workspace branding"}).click();await page.waitForTimeout(200);
 for(const field of [name,page.getByLabel("Retention days")])assert.equal(await field.isDisabled(),true,"a field can be edited while saving");hold.release();await page.waitForFunction(()=>!document.querySelector("#brand-name").disabled);
});
await check("webhook: typing cannot be replaced by the answer",async f=>{
 const {page,set}=f;await page.goto(`${origin}/settings/webhook`);const url=page.getByLabel("HTTPS endpoint");await url.waitFor();const hold=gate();set("POST /api/manage/settings",{},{hold});
 await page.getByRole("button",{name:"Save webhook"}).click();await page.waitForTimeout(200);assert.equal(await url.isDisabled(),true,"a field can be edited while saving");hold.release();
});
await check("signing link: fields wait for the answer",async f=>{
 const {page,set}=f;set("GET /api/manage/templates",[{id:"t1",name:"One signer",owner_id:"fixture-owner",created_at:"2026-11-27T00:00:00Z",roles:[{recipientId:"r1",name:"Client",order:1}]}]);await page.goto(`${origin}/settings/templates`);
 await page.getByLabel("Signing link template").selectOption("t1");await page.getByLabel("Public title").fill("Fictional link");const hold=gate();set("POST /api/manage/signing-links",[],{hold});await page.getByRole("button",{name:"Publish signing link"}).click();await page.waitForTimeout(200);
 assert.equal(await page.getByLabel("Public title").isDisabled(),true);assert.equal(await page.getByLabel("Signing link template").isDisabled(),true);hold.release();await page.getByText("Signing link published.").waitFor();
});
await check("page forms: links and Back wait for the answer",async f=>{
 const {page,set}=f;await page.goto(`${origin}/team`);await page.getByText("Team members").waitFor();await page.locator(".settings-link").click();await page.getByRole("link",{name:"Branding"}).click();await page.getByLabel("Brand name",{exact:true}).fill("First");
 const hold=gate();set("POST /api/manage/settings",{error:"Fictional branding failure."},{hold,status:503});await page.getByRole("button",{name:"Save workspace branding"}).click();await page.waitForTimeout(200);const url=page.url();
 await page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:"Team"}).click();await f.back();await page.waitForTimeout(400);assert.equal(page.url(),url,"the page was left before its save was answered");
 await page.getByRole("heading",{name:"Branding",exact:true}).click();const asked=page.waitForEvent("dialog").then(async dialog=>{assert.equal(dialog.type(),"beforeunload");await dialog.dismiss();});await Promise.all([asked,page.evaluate(()=>setTimeout(()=>location.reload()))]);
 hold.release();await page.getByText("Fictional branding failure.").waitFor();assert.equal(await page.getByLabel("Brand name",{exact:true}).inputValue(),"First");
 await page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:"Team"}).click();await page.waitForURL("**/team");
});
await check("invite: locked while sending; its error shows in the dialog",async f=>{
 const {page,set}=f;set("GET /api/team",members);await page.goto(`${origin}/settings/contacts`);await page.locator(".contacts-panel").waitFor();await page.getByRole("link",{name:"Team",exact:true}).click();const hold=gate();set("POST /api/manage/invite",{error:"Fictional invite failure."},{hold,status:503});
 await page.getByRole("button",{name:"Invite teammate"}).click();const dialog=page.getByRole("dialog");await dialog.getByLabel("Email address").fill("new@accord.test");await dialog.getByRole("button",{name:"Send invitation"}).click();
 await f.staysOpen(dialog);hold.release();await dialog.getByText("Fictional invite failure.").waitFor();assert.equal(await dialog.getByLabel("Email address").inputValue(),"new@accord.test");
});
await check("remove access: locked while saving; its error shows in the dialog",async f=>{
 const {page,set}=f;set("GET /api/team",members);await page.goto(`${origin}/settings/contacts`);await page.locator(".contacts-panel").waitFor();await page.getByRole("link",{name:"Team",exact:true}).click();const hold=gate();set("PATCH /api/team",{error:"Fictional team failure."},{hold,status:503});
 await page.getByRole("button",{name:"More actions for Sam Okafor"}).click();await page.getByRole("menuitem",{name:"Remove access"}).click();const dialog=page.getByRole("dialog");await dialog.getByRole("button",{name:"Remove access"}).click();
 await f.staysOpen(dialog);hold.release();await dialog.getByText("Fictional team failure.").waitFor();
});
await check("an older list answer does not replace a newer one",async f=>{
 const {page,set}=f;await contacts(f);await page.getByRole("link",{name:"Branding"}).click();await page.getByLabel("Brand name",{exact:true}).waitFor();
 const old=gate();set("GET /api/manage/contacts",[contact],{hold:old});await page.getByRole("link",{name:"Contacts"}).click();await page.getByRole("button",{name:"Add contact"}).click();
 const dialog=page.getByRole("dialog");await dialog.getByLabel("Contact name").fill("Jo Park");await dialog.getByLabel("Contact email").fill("jo@client.test");set("POST /api/manage/contacts",{});set("GET /api/manage/contacts",[contact,{id:"c2",name:"Jo Park",email:"jo@client.test"}]);
 await dialog.getByRole("button",{name:"Add contact"}).click();await page.getByRole("cell",{name:"Jo Park"}).waitFor();old.release();await page.waitForTimeout(400);assert.equal(await page.getByRole("cell",{name:"Jo Park"}).count(),1,"an older answer removed the new contact");
});
await check("create envelope: locked while saving",async f=>{
 const {page,set,state}=f;await f.start();await page.getByRole("link",{name:"Create envelope"}).click();const open=page.locator(".envelope-drawer");await open.getByLabel("Envelope title").fill("Fictional held envelope");
 const hold=gate();set("POST /api/envelopes",()=>{const created={...structuredClone(state.envelopes[0]),id:"fixture-draft",title:"Fictional held envelope"};state.envelopes.push(created);return created;},{hold});await open.getByRole("button",{name:"Continue"}).click();
 await f.staysOpen(open);hold.release();await open.getByText("Documents & details").first().waitFor();
});
await check("envelope step: locked while saving",async f=>{
 const {page,set,state}=f;await f.start();await page.getByRole("link",{name:"Create envelope"}).click();const open=page.locator(".envelope-drawer");await open.getByLabel("Envelope title").fill("Fictional held envelope");await open.getByRole("button",{name:"Continue"}).click();await open.locator("#folder").waitFor();await open.getByRole("button",{name:"Back"}).click();await open.locator("#wizard-title").fill("Fictional held title");
 const hold=gate();set("PATCH /api/envelopes/fixture-draft",request=>({...structuredClone(state.envelopes[0]),id:"fixture-draft",...request.postDataJSON(),version:2}),{hold});await open.getByRole("button",{name:"Continue"}).click();
 await f.staysOpen(open);hold.release();await open.getByText("2 of 5").waitFor();
});
await check("upload: locked while sending",async f=>{
 const {page,set,state}=f,open=await drawer(f),hold=gate();set("POST /api/envelopes/fixture-envelope/documents",()=>({...structuredClone(state.envelopes[0]),version:2}),{hold});
 await open.locator("#pdf-upload").setInputFiles({name:"held.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4")});await f.staysOpen(open);hold.release();await open.getByText("Documents saved privately",{exact:false}).waitFor();
});
await check("reminder dialog: locked while saving",async f=>{
 const {page,set,state}=f;state.envelopes[0].state="completed";const open=await drawer(f);await open.getByRole("button",{name:/Lifecycle/}).click();await open.getByRole("button",{name:"Edit reminder and retention"}).click();const dialog=page.getByRole("dialog",{name:"Edit reminder and retention"});await dialog.getByLabel("Retention days").fill("90");
 const hold=gate();set("POST /api/manage/lifecycle",{saved:true},{hold});await dialog.getByRole("button",{name:"Save",exact:true}).click();await f.staysOpen(dialog);hold.release();await dialog.waitFor({state:"hidden"});assert.equal(await open.count(),1);
});
await check("sending: locked while saving",async f=>{
 const {page,set,state}=f,open=await drawer(f);await open.getByRole("button",{name:/Review/}).first().click();await open.getByRole("button",{name:"Review & freeze for signing"}).click();const dialog=page.getByRole("dialog",{name:"Freeze this envelope for signing?"});
 const hold=gate();set("POST /api/envelopes/fixture-envelope/send",()=>{state.envelopes[0].state="sent";return {};},{hold});await dialog.getByRole("button",{name:"Confirm & freeze"}).click();await f.staysOpen(dialog);hold.release();await dialog.waitFor({state:"hidden"});await open.getByText("Ready for signing.",{exact:false}).waitFor();
});
await check("delete envelope: locked while saving",async f=>{
 const {page,set,state}=f;state.envelopes[0].state="completed";const open=await drawer(f);await open.getByRole("button",{name:/Lifecycle/}).click();await open.getByRole("button",{name:"Delete",exact:true}).click();const dialog=page.getByRole("dialog",{name:"Delete this envelope?"});await dialog.getByLabel(/Reason/).fill("Fictional reason");
 const hold=gate();set("POST /api/manage/lifecycle",{},{hold});await dialog.getByRole("button",{name:"Delete envelope"}).click();await f.staysOpen(dialog);hold.release();await dialog.waitFor({state:"hidden"});
});
await check("bulk send: the page waits for the answer and keeps the batch",async f=>{
 const {page,set}=f,history=gate();set("GET /api/manage/templates",[{id:"t1",name:"One signer",owner_id:"fixture-owner",created_at:"2026-11-27T00:00:00Z",roles:[{recipientId:"r1",name:"Client",order:1}]}]);set("GET /api/manage/bulk-send",[],{hold:history});await page.goto(`${origin}/settings/templates`);
 await page.getByLabel("Single-signer template").selectOption("t1");await page.getByLabel("Roster CSV",{exact:true}).fill("name,email\nJo Park,jo@client.test");set("POST /api/manage/bulk-preview",{fingerprint:"a".repeat(64),rows:[{row:1,name:"Jo Park",email:"jo@client.test"}]});await page.getByRole("button",{name:"Preview roster"}).click();
 const hold=gate(),url=page.url();set("POST /api/manage/bulk-send",{id:"b1",created_at:"2026-11-27T00:00:00Z",template_name:"One signer",entries:[{row_number:1,envelope_id:"e1",name:"Jo Park",email:"jo@client.test",state:"sent",delivery:"pending"}]},{hold});await page.getByRole("button",{name:"Confirm bulk send"}).click();
 await page.getByRole("link",{name:"Team",exact:true}).click();await page.waitForTimeout(400);assert.equal(page.url(),url,"the page was left while the batch was being sent");assert.equal(await page.getByLabel("Roster CSV",{exact:true}).isDisabled(),true);hold.release();await page.getByText("Batch saved.",{exact:false}).waitFor();
 history.release();await page.waitForTimeout(300);assert.equal(await page.getByLabel("Bulk send history").getByText("Jo Park").count(),1,"an older history answer dropped the new batch");
});
await check("copy recipient, sharing and template save: locked while saving",async f=>{
 const {page,set,answers}=f;set("GET /api/manage/colleagues",[{id:"u2",name:"Sam Okafor",email:"sam@accord.test",role:"sender"}]);const open=await drawer(f);
 for(const [step,act,key,value] of [
  [/Review/,async()=>{await open.getByLabel("Completion copy email").fill("copy@client.test");await open.getByRole("button",{name:"Save copy recipient"}).click();},"POST /api/envelopes/fixture-envelope/completion-copy",{version:1,copy:{email:"copy@client.test",state:"awaiting_completion",expiresAt:null,delivery:null}}],
  [/Sharing/,async()=>{await open.getByLabel("Share with colleague").click();await page.getByRole("option",{name:/Sam Okafor/}).click();},"POST /api/envelopes/fixture-envelope/share",{}],
  [/Sharing/,async()=>{await open.getByLabel("Template name").fill("Fictional template");await open.getByLabel("Named roles").fill("Client");await open.getByRole("button",{name:"Save template"}).click();},"POST /api/manage/template-save",{}],
 ]){await open.getByRole("button",{name:step}).first().click();const hold=gate();set(key,value,{hold});await act();await page.waitForTimeout(200);await f.staysOpen(open);hold.release();await page.waitForFunction(()=>document.querySelector(".envelope-editor").getAttribute("aria-busy")==="false");answers.delete(key);}
});
await check("full-page envelope: links and Back wait for the answer",async f=>{
 const {page,set}=f;await f.start();await page.evaluate(()=>window.next.router.push("/envelopes/new"));await page.getByLabel("Envelope title").fill("Fictional full page");const hold=gate(),url=page.url();set("POST /api/envelopes",{error:"Fictional create failure."},{hold,status:503});await page.getByRole("button",{name:"Continue"}).click();
 await page.getByRole("link",{name:"Team",exact:true}).click();await f.back();await page.waitForTimeout(400);assert.equal(page.url(),url);hold.release();await page.getByText("Fictional create failure.").waitFor();assert.equal(await page.getByLabel("Envelope title").inputValue(),"Fictional full page");
});
for(const width of [1440,390])await check(`public signing dialogs: aligned, and locked while sending (${width}px)`,async f=>{
 const {page,set}=f,token=await signingPage(f);
 for(const [open,name,leave,act,action] of [["Review & submit signature","Submit your signature?","Review again","Confirm & sign","submit"],["Decline to sign","Decline this envelope?","Keep reviewing","Confirm decline","decline"]]){
  await page.getByRole("button",{name:open}).click();const dialog=page.getByRole("dialog",{name});await dialog.waitFor();if(action==="decline")await dialog.getByLabel("Reason").fill("Fictional reason");await page.waitForTimeout(400);
  const seen=await dialog.evaluate(node=>{const title=getComputedStyle(node.querySelector("[data-slot=dialog-title]").parentElement).textAlign,box=node.getBoundingClientRect(),buttons=[...node.querySelectorAll("[data-slot=dialog-footer] button")].map(button=>({text:button.textContent,...button.getBoundingClientRect().toJSON()}));return {title,box:box.toJSON(),buttons,inside:box.left>=0&&box.right<=innerWidth&&box.bottom<=innerHeight};});
  assert.equal(seen.title,"left");assert.equal(seen.inside,true);assert.deepEqual(seen.buttons.map(button=>button.text),[leave,act]);const [cancel,confirm]=seen.buttons;assert.equal(cancel.top,confirm.top);assert.ok(cancel.right<=confirm.left);assert.ok(Math.abs(seen.box.right-confirm.right-25)<=1,"the action is not at the right edge");if(width===390)for(const button of seen.buttons)assert.ok(button.height>=44,`${button.text} is ${button.height}px high`);
  const hold=gate();set(`POST /api/sign/${token}/${action}`,{error:"Fictional signing failure."},{hold,status:503});await dialog.getByRole("button",{name:act}).click();await page.waitForTimeout(100);await page.keyboard.press("Escape");await page.mouse.click(4,4);await page.waitForTimeout(300);assert.equal(await dialog.count(),1,"the dialog closed while sending");
  for(const button of [leave,"Close"])assert.equal(await dialog.getByRole("button",{name:button,exact:true}).isDisabled(),true);hold.release();await dialog.getByText("Fictional signing failure.").waitFor();await dialog.getByRole("button",{name:leave}).click();await dialog.waitFor({state:"hidden"});
 }
},{width});
await check("public signing: leaving waits for the signature, and a lost answer can be checked safely",async f=>{
 const {page,set}=f,token=await signingPage(f),bodies=[];await page.getByRole("button",{name:"Review & submit signature"}).click();const dialog=page.getByRole("dialog");
 const hold=gate();set(`POST /api/sign/${token}/submit`,request=>{bodies.push(request.postDataJSON());return {state:"completed"};},{hold});const asked=[];page.on("dialog",box=>{asked.push(box.type());void box.dismiss();});
 await dialog.getByRole("button",{name:"Confirm & sign"}).click();await page.waitForTimeout(100);await page.reload({timeout:1500}).catch(()=>{});assert.deepEqual(asked,["beforeunload"]);assert.equal(await dialog.count(),1);
 set(`POST /api/sign/${token}/submit`,"offline");hold.release();await page.getByText("Your signature is recorded").waitFor();assert.equal(bodies.length,1);await page.reload();await page.getByRole("button",{name:"Review & submit signature"}).click();assert.deepEqual(asked,["beforeunload"]);
 const keys=[];page.on("request",request=>{if(request.url().endsWith("/submit"))keys.push(request.postDataJSON().idempotencyKey);});await dialog.getByRole("button",{name:"Confirm & sign"}).click();await dialog.getByText(/couldn’t confirm your signature, but it may have been recorded/).waitFor();
 set(`POST /api/sign/${token}/submit`,{state:"completed",idempotent:true});await dialog.getByRole("button",{name:"Confirm & sign"}).click();await page.getByText("Your signature is recorded").waitFor();assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);
});
await check("public signing: a lost decline or consent says so, and links wait",async f=>{
 const {page,set}=f,token=await signingPage(f,{consented:false}),hold=gate();set(`POST /api/sign/${token}/consent`,"offline",{hold});await page.getByRole("checkbox").first().click();await page.getByRole("button",{name:"Confirm consent"}).click();
 await page.locator(".signing-header a").click();await page.waitForTimeout(400);assert.ok(page.url().endsWith(token),"the page left while consent was being recorded");hold.release();await page.getByText(/couldn’t confirm that your consent was recorded/).waitFor();
 set(`POST /api/sign/${token}/decline`,"offline");await page.getByRole("button",{name:"Decline to sign"}).click();const dialog=page.getByRole("dialog");await dialog.getByLabel("Reason").fill("Fictional reason");await dialog.getByRole("button",{name:"Confirm decline"}).click();await dialog.getByText(/your decline may have been recorded/).waitFor();
});
await check("public signing: the one-time email link waits for its answer",async f=>{
 const {page,set}=f,path="/start/verify/fictional-verify-token",hold=gate();await signingAnswers(f);set("POST /api/public-signing/verify/fictional-verify-token",{path:"/sign/fictional-signing-token"},{hold});const asked=[];page.on("dialog",box=>{asked.push(box.type());void box.accept();});
 await page.goto(origin+path);await page.getByRole("button",{name:"Continue to signing"}).click();await page.locator("[data-ui=auth-brand]").click();await page.waitForTimeout(500);assert.equal(new URL(page.url()).pathname,path,"the page left before its answer");
 hold.release();await page.waitForURL("**/sign/fictional-signing-token");await page.getByRole("heading",{name:"Fictional agreement"}).waitFor();assert.deepEqual(asked,[],"opening the document asked whether to leave");
});
await check("public signing: the expiry reads like every other date",async f=>{
 await signingPage(f);await f.page.getByText(/ · Expires Dec 3[01], 2026 at \d{1,2}:\d\d [AP]M$/).waitFor();
});
await check("public signing: a lost email link stays unconfirmed while offline",async f=>{
 const {page,set,context}=f,maybe=page.getByText("We couldn’t confirm that your document opened.",{exact:false}),send=page.getByRole("button",{name:"Continue to signing"});await signingAnswers(f);set("POST /api/public-signing/verify/fictional-verify-token","offline");await page.goto(`${origin}/start/verify/fictional-verify-token`);
 await send.click();await maybe.waitFor();await context.setOffline(true);await send.click();await page.waitForTimeout(200);await maybe.waitFor();assert.equal(await page.getByText(/Couldn’t save/).count(),0);
});
await check("public signing: the name and email are locked while they are sent",async f=>{
 const {page,set}=f,id="11111111-1111-4111-8111-111111111111",hold=gate();set(`GET /api/public-signing/start/${id}`,{title:"Fictional agreement"});set(`POST /api/public-signing/start/${id}`,{status:"pending",receipt:"r1"},{hold});await page.goto(`${origin}/start/${id}`);
 const name=page.getByLabel("Full name"),email=page.getByLabel("Email address");await name.fill("Avery Morgan");await email.fill("avery@client.test");await page.getByRole("button",{name:"Request verification email"}).click();await page.waitForTimeout(100);for(const field of [name,email])assert.equal(await field.isDisabled(),true);
 hold.release();await page.getByText("Verification email queued.",{exact:false}).waitFor();assert.equal(await email.isEnabled(),true);assert.equal(await email.inputValue(),"avery@client.test");
});
await check("public signing: after a lost signature the fields wait until the server settles it",async f=>{
 const {page,set,context}=f,token=await signingPage(f),field=page.locator("#value-f1"),open=page.getByRole("button",{name:"Review & submit signature"}),dialog=page.getByRole("dialog"),send=dialog.getByRole("button",{name:"Confirm & sign"}),maybe=/couldn’t confirm your signature, but it may have been recorded/;
 await field.fill("First value");await open.click();set(`POST /api/sign/${token}/submit`,undefined,{status:504});await send.click();await dialog.getByText(maybe).waitFor();
 // Nothing that leaves the first attempt open may call it unsaved.
 await context.setOffline(true);set(`POST /api/sign/${token}/submit`,"offline");await send.click();await page.waitForTimeout(200);await dialog.getByText(maybe).waitFor();await context.setOffline(false);
 set(`POST /api/sign/${token}/submit`,{error:"Fictional busy server.",code:"BUSY"},{status:503});await send.click();await page.waitForTimeout(200);await dialog.getByText(maybe).waitFor();assert.equal(await page.getByText(/Couldn’t save/).count(),0);
 await dialog.getByRole("button",{name:"Review again"}).click();await dialog.waitFor({state:"hidden"});assert.equal(await field.isDisabled(),true);assert.equal(await page.getByRole("button",{name:"Decline to sign"}).isDisabled(),true);await page.getByText("Your fields are locked until we know",{exact:false}).waitFor();
 // The link closed meanwhile.
 set(`POST /api/sign/${token}/submit`,{error:"Signing is closed for this recipient or envelope.",code:"SIGNING_CLOSED"},{status:410});await open.click();await send.click();await dialog.getByText(/Your signature may have been recorded before it closed/).waitFor();assert.equal(await page.getByText("Your fields are locked until we know",{exact:false}).count(),0,"the closed link still asks to check again");assert.equal(await field.isDisabled(),true);
 // A refusal that proves nothing was recorded opens the fields again.
 set(`POST /api/sign/${token}/submit`,{error:"Fictional field problem.",code:"FIELDS_REQUIRED"},{status:400});await send.click();await dialog.getByText("Fictional field problem.").waitFor();await dialog.getByRole("button",{name:"Review again"}).click();await dialog.waitFor({state:"hidden"});assert.equal(await field.isEnabled(),true);
});
await check("public signing: a refusal that proves nothing was signed says so and unlocks the fields",async f=>{
 const {page,set}=f,token=await signingPage(f),field=page.locator("#value-f1"),open=page.getByRole("button",{name:"Review & submit signature"}),dialog=page.getByRole("dialog"),send=dialog.getByRole("button",{name:"Confirm & sign"});await field.fill("Avery Morgan");
 for(const [status,code,error] of [[429,"CODE_LOCKED","Fictional locked access code."],[500,"INTEGRITY_FAILED","Fictional failed file check."]]){
  await open.click();set(`POST /api/sign/${token}/submit`,undefined,{status:503});await send.click();await dialog.getByText(/may have been recorded/).waitFor();
  set(`POST /api/sign/${token}/submit`,{error,code},{status});await send.click();await dialog.getByText(error).waitFor();assert.equal(await dialog.getByText(/may have been recorded/).count(),0);
  await dialog.getByRole("button",{name:"Review again"}).click();await dialog.waitFor({state:"hidden"});assert.equal(await field.isEnabled(),true);
 }
});
await check("public signing: consent waits while a decline is unanswered",async f=>{
 const {page,set}=f,token=await signingPage(f,{consented:false}),dialog=page.getByRole("dialog"),agree=page.getByRole("checkbox").first(),confirm=page.getByRole("button",{name:"Confirm consent"});await agree.click();assert.equal(await confirm.isEnabled(),true);
 await page.getByRole("button",{name:"Decline to sign"}).click();await dialog.getByLabel("Reason").fill("Fictional reason");set(`POST /api/sign/${token}/decline`,"offline");await dialog.getByRole("button",{name:"Confirm decline"}).click();await dialog.getByText(/your decline may have been recorded/).waitFor();
 await page.keyboard.press("Escape");await dialog.waitFor({state:"hidden"});assert.equal(await confirm.isDisabled(),true);assert.equal(await agree.isDisabled(),true);
});
// ---- Nobody signs a document that was never on their screen
const documentPath=token=>`GET /api/sign/${token}/document`,signButton=page=>page.getByRole("button",{name:"Review & submit signature"});
for(const width of [1440,390])await check(`public signing: opens once the document is on screen, and Decline is always there (${width}px)`,async f=>{
 const {page,set}=f,token=await signingAnswers(f,{consented:false}),hold=gate(),agree=page.getByRole("checkbox").first(),field=page.locator("#value-f1");set(documentPath(token),null,{file:await pdf(),hold});set(`POST /api/sign/${token}/consent`,{consented:true});
 await page.goto(`${origin}/sign/${token}`);await page.getByRole("heading",{name:"Fictional agreement"}).waitFor();await page.waitForTimeout(500);
 for(const part of [agree,page.getByRole("button",{name:"Confirm consent"}),field,signButton(page)])assert.equal(await part.isDisabled(),true,"signing was open before the document");
 await page.getByText("“a.pdf” is loading. You can continue once it is on screen.").waitFor();await page.getByText("Loading the document…").waitFor();
 await page.getByRole("button",{name:"Decline to sign"}).click();await page.getByRole("dialog").getByRole("button",{name:"Keep reviewing"}).click();
 hold.release();await agree.click();await page.getByRole("button",{name:"Confirm consent"}).click();await field.fill("Avery Morgan");assert.equal(await page.getByText(/is loading/).count(),0);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await signButton(page).click();await page.getByRole("dialog",{name:"Submit your signature?"}).waitFor();
},{width});
await check("public signing: a document that can’t load says so and can be tried again",async f=>{
 const {page,set}=f,token=await signingAnswers(f);set(documentPath(token),"offline");await page.goto(`${origin}/sign/${token}`);const again=page.getByRole("button",{name:"Try again"});
 await page.getByText("“a.pdf” couldn’t be shown, so you can’t sign yet.").waitFor();assert.equal(await signButton(page).isDisabled(),true);
 set(documentPath(token),null,{file:Buffer.from("not a document")});await again.click();await page.getByText("This document couldn’t be shown.",{exact:true}).waitFor();assert.equal(await signButton(page).isDisabled(),true);
 set(documentPath(token),null,{file:await pdf()});await again.click();await page.locator("#value-f1:enabled").waitFor();assert.equal(await again.count(),0);assert.equal(await signButton(page).isEnabled(),true);
});
await check("public signing: with several documents every one has to be on screen first, and nothing typed is lost",async f=>{
 const {page,set}=f,token=await signingAnswers(f),view=[...f.answers.get(`GET /api/sign/${token}`).value.fields],text=(id,documentId,at)=>({...view[0],id,documentId,page:at});
 const base=f.answers.get(`GET /api/sign/${token}`).value,name=page.locator("#value-f1"),place=page.locator("#value-f2"),pages=await PDFDocument.create();pages.addPage([600,800]);pages.addPage([600,800]);const file=await pages.save();
 set(`GET /api/sign/${token}`,{...base,fields:[text("f1","d1",0),text("f2","d2",1)],documents:[base.documents[0],{...base.documents[0],id:"d2",name:"annex.pdf",geometry:[...base.documents[0].geometry,...base.documents[0].geometry]}]});
 let annex="held",release;const answer=new Promise(resolve=>{release=resolve;});await f.context.route(`**/api/sign/${token}/document?file=d2`,async route=>{if(annex==="held")await answer;if(annex==="failing")return route.fulfill({status:503,json:{error:"Fictional busy server."}});await route.fulfill({contentType:"application/pdf",body:Buffer.from(file)});});
 await page.goto(`${origin}/sign/${token}`);await name.fill("Avery Morgan");assert.equal(await place.isDisabled(),true);assert.equal(await signButton(page).isDisabled(),true);await page.getByText("Open every document before you sign. Still to open:").waitFor();
 await page.getByRole("button",{name:"Open the document to fill this in"}).click();await page.getByText("“annex.pdf” is loading. You can continue once it is on screen.").waitFor();assert.equal(await page.getByLabel("PDF page 2").count(),1);assert.equal(await place.isDisabled(),true);assert.equal(await signButton(page).isDisabled(),true);
 annex="failing";release();await page.getByText("“annex.pdf” couldn’t be shown, so you can’t sign yet. What you filled in is still here.").waitFor();assert.equal(await page.locator(".pdf-canvas").isVisible(),false,"another document stays on screen under this name");assert.equal(await name.inputValue(),"Avery Morgan");assert.equal(await name.isEnabled(),true);
 annex="ready";await page.getByRole("button",{name:"Try again"}).click();await place.fill("Harbour");assert.equal(await signButton(page).isEnabled(),true);
 // Once shown, another page that is slow or fails no longer closes anything.
 annex="failing";await page.getByRole("combobox",{name:"Review page"}).click();await page.getByRole("option",{name:"Page 1"}).click();await page.getByText("Fictional busy server.").waitFor();
 for(const part of [name,place,signButton(page)])assert.equal(await part.isEnabled(),true,"a document that was shown locked the page again");assert.equal(await place.inputValue(),"Harbour");
 await signButton(page).click();await page.getByRole("dialog",{name:"Submit your signature?"}).waitFor();
});
await check("public signing: leaving asks once something is filled in, and not after signing",async f=>{
 const {page,set}=f,token=await signingPage(f),field=page.locator("#value-f1"),asked=[];page.on("dialog",box=>{asked.push([box.type(),box.message()]);void box.dismiss();});
 await page.reload();await field.waitFor();assert.deepEqual(asked,[],"an untouched page asked");
 await field.fill("Avery Morgan");await page.reload({timeout:1500}).catch(()=>{});assert.deepEqual(asked.map(([type])=>type),["beforeunload"]);
 await page.locator(".signing-header a").click();await page.waitForTimeout(400);assert.deepEqual(asked[1],["confirm","Leave without signing? What you filled in will be lost."]);assert.ok(page.url().endsWith(token));assert.equal(await field.inputValue(),"Avery Morgan");
 await field.fill("");await page.reload();await field.waitFor();assert.equal(asked.length,2,"an emptied page asked");
 await field.fill("Avery Morgan");set(`POST /api/sign/${token}/submit`,{state:"completed"});await page.getByRole("button",{name:"Review & submit signature"}).click();await page.getByRole("dialog").getByRole("button",{name:"Confirm & sign"}).click();await page.getByText("Your signature is recorded").waitFor();await page.reload();assert.equal(asked.length,2,"a signed page asked");
});
for(const width of [1440,390])await check(`public signing: an answer that is too long for its field says so while typing (${width}px)`,async f=>{
 const {page,set}=f,token=await signingAnswers(f),field={id:"f1",documentId:"d1",recipientId:"r1",type:"text",page:0,x:60,y:100,width:160,height:36,required:true};
 set(`GET /api/sign/${token}`,{branding:{name:"Northstar Studio",color:"#2563eb",logo:null},id:"e1",title:"Fictional agreement",state:"sent",expiresAt:"2026-12-31T00:00:00Z",recipient:{id:"r1",name:"Avery Morgan",email:"avery@client.test",consented:true},fields:[field],documents:[{id:"d1",name:"agreement.pdf",size:10,sha256:"0",geometry:[{x:0,y:0,width:600,height:800,rotation:0}]}]});
 await page.goto(`${origin}/sign/${token}`);const input=page.locator("#value-f1"),warning=page.getByText(/^This answer is too long for its space in the document\. Shorten it by about \d+ characters\.$/);
 await input.fill("Unit 14, Harbour Business Park");assert.equal(await warning.count(),0);await input.fill("word ".repeat(80).trim());await warning.waitFor();assert.equal(await input.getAttribute("aria-invalid"),"true");
 await page.getByRole("button",{name:"Review & submit signature"}).click();assert.equal(await page.getByRole("dialog").count(),0);assert.equal(await input.evaluate(node=>node===document.activeElement),true);
 await input.fill("Unit 14, Harbour Business Park");await page.getByRole("button",{name:"Review & submit signature"}).click();await page.getByRole("dialog").waitFor();
},{width});
await check("public signing: a closed link says the person may already have signed",async f=>{
 const {page,set}=f,token=await signingAnswers(f);set(`GET /api/sign/${token}`,{error:"Signing is closed for this recipient or envelope.",code:"SIGNING_CLOSED"},{status:410});await page.goto(`${origin}/sign/${token}`);await page.getByText("You may already have signed it.",{exact:false}).waitFor();
});
await check("documents: open in a browser without the newest features",async f=>{
 const {page}=f,bytes=Buffer.from(await pdf());
 // What Safari 16.4 and Chrome 111 lack, taken away from the page and from the PDF worker.
 const older=()=>{
  for(const [owner,names] of [[Promise,["withResolvers","try"]],[URL,["parse"]],[AbortSignal,["any"]],[Math,["sumPrecise"]],[Array,["fromAsync"]],[Object,["groupBy"]],[Map,["groupBy"]],[Uint8Array,["fromBase64","fromHex"]],[Uint8Array.prototype,["toBase64","toHex","setFromBase64","setFromHex"]],[Map.prototype,["getOrInsert","getOrInsertComputed"]],[WeakMap.prototype,["getOrInsert","getOrInsertComputed"]],[Set.prototype,["union","intersection","difference","symmetricDifference","isSubsetOf","isSupersetOf","isDisjointFrom"]],[ReadableStream.prototype,["values",Symbol.asyncIterator]],[globalThis.Iterator?.prototype??{},["map","filter","take","drop","flatMap","reduce","toArray","forEach","some","every","find"]]])for(const name of names)delete owner[name];
  delete globalThis.Iterator;
 };
 await page.addInitScript(older);let workers=0;
 await page.route("**/pdfjs/pdf.worker.min.mjs",async route=>{workers++;const answer=await route.fetch();await route.fulfill({response:answer,body:`(${older})();\n${await answer.text()}`});});
 await page.route("**/document?**",route=>route.fulfill({contentType:"application/pdf",body:bytes}));
 await signingPage(f);await page.waitForFunction(()=>{const canvas=document.querySelector(".pdf-frame canvas");if(!canvas||canvas.width<=500||document.querySelector('.pdf-frame[aria-busy="true"]'))return false;const data=canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data;for(let index=0;index<data.length;index+=4)if(data[index]<200&&data[index+3]>0)return true;return false;});
 assert.ok(workers>0,"the PDF worker did not run");assert.equal(await page.locator(".pdf-frame").getByRole("alert").count(),0);
});
await check("public signing: a first refusal reads as before, and a lost decline explains a closed link",async f=>{
 const {page,set,context}=f,token=await signingPage(f),dialog=page.getByRole("dialog"),closed={error:"Signing is closed for this recipient or envelope.",code:"SIGNING_CLOSED"};
 set(`POST /api/sign/${token}/submit`,closed,{status:410});await page.getByRole("button",{name:"Review & submit signature"}).click();await dialog.getByRole("button",{name:"Confirm & sign"}).click();await dialog.getByText(closed.error).waitFor();await dialog.getByRole("button",{name:"Review again"}).click();await dialog.waitFor({state:"hidden"});
 await page.getByRole("button",{name:"Decline to sign"}).click();await dialog.getByLabel("Reason").fill("Fictional reason");const send=dialog.getByRole("button",{name:"Confirm decline"});set(`POST /api/sign/${token}/decline`,"offline");await send.click();await dialog.getByText(/your decline may have been recorded/).waitFor();
 await context.setOffline(true);await send.click();await page.waitForTimeout(200);await dialog.getByText(/your decline may have been recorded/).waitFor();await context.setOffline(false);set(`POST /api/sign/${token}/decline`,closed,{status:410});await send.click();await dialog.getByText(/Your decline may have been recorded\. Ask the sender/).waitFor();
});
await check("documents: a slow one keeps loading, a silent one stops",async f=>{
 const {page}=f,bytes=[...await pdf()];await page.clock.install();
 await page.addInitScript(()=>{const real=window.fetch;window.fetch=(path,init)=>{if(!String(path).includes("/document?"))return real(path,init);window.opened=(window.opened??0)+1;return Promise.resolve(new Response(new ReadableStream({start(controller){window.part=controller;init.signal.addEventListener("abort",()=>{try{controller.error(new DOMException("Stopped","AbortError"));}catch{}});}})));};});
 await signingPage(f);await page.waitForFunction(()=>window.part);const frame=page.locator(".pdf-frame"),size=Math.ceil(bytes.length/4);
 for(let part=0;part<4;part++){await page.clock.fastForward(50000);await page.evaluate(values=>window.part.enqueue(new Uint8Array(values)),bytes.slice(part*size,(part+1)*size));await page.waitForTimeout(50);}
 assert.equal(await frame.getByRole("alert").count(),0);await page.evaluate(()=>window.part.close());await page.waitForFunction(()=>document.querySelector(".pdf-frame canvas").width>500);await page.locator('.pdf-frame[aria-busy="false"]').waitFor();
 await page.reload();await page.waitForFunction(()=>window.part);await page.evaluate(()=>window.part.enqueue(new Uint8Array([1])));await page.waitForTimeout(50);await page.clock.fastForward(61000);await frame.getByText("This is taking too long to load.",{exact:false}).waitFor();
});
// ---- A closing dialog
for(const [name,prepare] of [
 ["schedule",async({page},open)=>{await open.getByRole("button",{name:/Lifecycle/}).click();await open.getByRole("button",{name:"Edit reminder and retention"}).click();const dialog=page.getByRole("dialog",{name:"Edit reminder and retention"});await dialog.getByLabel("Retention days").fill("90");return [dialog,"Save","POST /api/manage/lifecycle"];}],
 ["delete",async({page},open)=>{await open.getByRole("button",{name:/Lifecycle/}).click();await open.getByRole("button",{name:"Delete",exact:true}).click();const dialog=page.getByRole("dialog",{name:"Delete this envelope?"});await dialog.getByLabel(/Reason/).fill("Fictional reason");return [dialog,"Delete envelope","POST /api/manage/lifecycle"];}],
 ["freeze",async({page,set},open)=>{await open.getByRole("button",{name:/Review/}).first().click();await open.getByRole("button",{name:"Review & freeze for signing"}).click();set("POST /api/envelopes/fixture-envelope/send",{});return [page.getByRole("dialog",{name:"Freeze this envelope for signing?"}),"Confirm & freeze","POST /api/envelopes/fixture-envelope/send"];}],
])await check(`closing dialog: a second click or Enter does not send ${name} again`,async f=>{
 const {page,state,sent}=f;if(name!=="freeze")state.envelopes[0].state="completed";const open=await drawer(f),[dialog,button,key]=await prepare(f,open);await page.waitForTimeout(400);
 // Press again on every frame while the dialog is on its way out.
 await dialog.evaluate((node,label)=>{const action=[...node.querySelectorAll("button")].find(item=>item.textContent===label);window.pressed=0;const again=()=>{if(!node.isConnected)return;if(node.dataset.state==="closed"&&!action.disabled){window.pressed++;action.click();action.form?.requestSubmit();}requestAnimationFrame(again);};requestAnimationFrame(again);},button);
 await dialog.getByRole("button",{name:button,exact:true}).click();await dialog.waitFor({state:"detached"});await page.waitForTimeout(300);assert.ok(await page.evaluate(()=>window.pressed)>0,"the dialog closed too fast to press again");
 assert.equal([...state.requests,...sent].filter(item=>item===key).length,1);
});
// ---- Search and the browser's history
await check("search: typing filters at once, writes history once and survives a reload",async f=>{
 const {page,state,start}=f;state.envelopes.push({...structuredClone(state.envelopes[0]),id:"second",title:"Other fictional title"});await start();const search=page.getByLabel("Search envelopes");
 await page.evaluate(()=>{window.writes=0;for(const kind of ["pushState","replaceState"]){const real=history[kind];history[kind]=function(...args){window.writes++;return real.apply(this,args);};}});
 await search.pressSequentially("Fictional navigation agreement",{delay:10});assert.equal(await page.locator(".document-link").count(),1);await page.waitForTimeout(500);assert.ok(await page.evaluate(()=>window.writes)<=2,`typing wrote history ${await page.evaluate(()=>window.writes)} times`);
 await search.fill("Other");await page.reload();await page.locator(".document-link").first().waitFor();assert.equal(await search.inputValue(),"Other");
 await search.fill("Fictional nav");await page.locator(".document-link").click();await page.locator(".envelope-drawer").getByLabel("Title",{exact:true}).waitFor();await page.goBack();await page.locator(".envelope-drawer").waitFor({state:"detached"});assert.equal(await search.inputValue(),"Fictional nav");
});
await check("search: a refused history write does not stop the page",async f=>{
 const {page,state,start}=f;state.envelopes.push({...structuredClone(state.envelopes[0]),id:"second",title:"Other fictional title"});await refusing(page);await start();const search=page.getByLabel("Search envelopes");
 await page.evaluate(()=>{window.refuse=true;});
 await search.fill("Other");await page.waitForTimeout(500);assert.equal(await page.locator(".document-link").count(),1);await search.fill("Fictional nav");await page.waitForTimeout(500);assert.equal(await search.inputValue(),"Fictional nav");assert.equal(await page.locator(".document-link").innerText().then(text=>text.includes("navigation")),true);
 await page.evaluate(()=>{window.refuse=false;});await page.waitForTimeout(3300);assert.ok(await page.evaluate(()=>window.refusals)<20,"the page kept writing without a pause");await page.reload();await page.locator(".document-link").first().waitFor();assert.equal(await search.inputValue(),"Fictional nav");
});
await check("history: filters, menu links and opening an envelope work while the browser refuses writes",async f=>{
 const {page,state,start}=f;state.envelopes.push({...structuredClone(state.envelopes[0]),id:"second",title:"Other fictional title",state:"completed"});await refusing(page);await start();await page.evaluate(()=>{window.refuse=true;});
 await page.getByRole("combobox",{name:"Status"}).click();await page.getByRole("option",{name:"Completed"}).click();await page.waitForTimeout(500);assert.equal(await page.locator(".document-link").count(),1);
 await page.getByRole("link",{name:"Team",exact:true}).first().click();await page.getByRole("heading",{name:"Team",exact:true}).first().waitFor();
 await page.goto(`${origin}/envelopes`);await page.locator(".document-link").first().waitFor();await page.evaluate(()=>{window.refuse=true;});await page.locator(".document-link").first().click();await page.getByLabel("Title",{exact:true}).waitFor();
});
await check("history: an older link with search text loads while the browser refuses writes",async f=>{
 const {page}=f;await refusing(page);
 // Refuse as soon as the page is there.
 await page.addInitScript(()=>{new MutationObserver((_,watch)=>{if(document.querySelector(".app-sidebar")){window.refuse=true;watch.disconnect();}}).observe(document,{childList:true,subtree:true});});
 await page.goto(`${origin}/envelopes?search=Fictional`);await page.locator(".document-link").first().waitFor();await page.waitForTimeout(1500);assert.equal(await page.getByLabel("Search envelopes").inputValue(),"Fictional");assert.ok(await page.evaluate(()=>window.refusals)<20,`the page tried ${await page.evaluate(()=>window.refusals)} times`);
});
await check("search: choosing Envelopes clears the list, also when the browser refuses writes",async f=>{
 const {page,state,start}=f;state.envelopes.push({...structuredClone(state.envelopes[0]),id:"second",title:"Other fictional title"});await refusing(page);await start();const search=page.getByLabel("Search envelopes"),rows=page.locator(".document-link"),menu=page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:/^Envelopes/});
 // Kept in history first, then refused: neither may come back.
 await search.fill("Other");await page.waitForTimeout(500);await page.evaluate(()=>{window.refuse=true;});await menu.click();await page.waitForTimeout(500);assert.equal(await search.inputValue(),"");assert.equal(await rows.count(),2);
 await search.fill("Fictional nav");await page.waitForTimeout(500);assert.equal(await rows.count(),1);await menu.click();await page.waitForTimeout(500);assert.equal(await search.inputValue(),"");assert.equal(await rows.count(),2);
 await page.evaluate(()=>{window.refuse=false;});await page.waitForTimeout(3300);assert.equal(await search.inputValue(),"");await page.reload();await rows.first().waitFor();assert.equal(await search.inputValue(),"");
 // A status in the address goes too, and Back still returns to it.
 await page.getByRole("combobox",{name:"Status"}).click();await page.getByRole("option",{name:"Completed"}).click();await page.waitForURL("**status=completed");await search.fill("Other");await page.waitForTimeout(500);await menu.click();await page.waitForURL(url=>!url.search);assert.equal(await rows.count(),2);
 await page.goBack();await page.waitForURL("**status=completed");await page.waitForTimeout(300);assert.equal(await search.inputValue(),"Other");
 await page.evaluate(()=>{window.refuse=true;});await menu.click();await page.waitForTimeout(500);assert.equal(await search.inputValue(),"");assert.equal(await rows.count(),2);
});
// ---- Lost and late connections
await check("no connection: signing in says so plainly and keeps the email",async f=>{
 const {page,set,state}=f;state.status=401;set("GET /api/auth/managed","offline");await page.goto(`${origin}/envelopes`);await page.getByLabel(/email/i).fill("alex@accord.test");await page.getByLabel("Password",{exact:true}).fill("fictional-value");await page.getByRole("button",{name:"Sign in",exact:true}).click();
 await page.getByText("We couldn’t reach the server. Check your connection and try again.").waitFor();assert.equal(await page.getByLabel(/email/i).inputValue(),"alex@accord.test");
});
for(const [when,message] of [["before sending",offline],["after sending",lost]])await check(`no connection ${when}: a true sentence and the text stays`,async f=>{
 const {page,set,context}=f;await contacts(f);set("POST /api/manage/contacts","offline");await page.getByRole("button",{name:"Add contact"}).click();const dialog=page.getByRole("dialog");await dialog.getByLabel("Contact name").fill("Jo Park");await dialog.getByLabel("Contact email").fill("jo@client.test");await context.setOffline(when==="before sending");await dialog.getByRole("button",{name:"Add contact"}).click();
 await dialog.getByText(message).waitFor();await context.setOffline(false);assert.equal(await dialog.getByLabel("Contact name").inputValue(),"Jo Park");assert.equal(await page.getByText("Failed to fetch").count(),0);
});
for(const action of ["send","void"])await check(`connection lost after ${action}: says it may have happened`,async f=>{
 const {page,set,state}=f;if(action==="void")state.envelopes[0].state="sent";const open=await drawer(f);set(`POST /api/envelopes/fixture-envelope/${action}`,"offline");
 if(action==="send"){await open.getByRole("button",{name:/Review/}).first().click();await open.getByRole("button",{name:"Review & freeze for signing"}).click();const dialog=page.getByRole("dialog",{name:"Freeze this envelope for signing?"});await dialog.getByRole("button",{name:"Confirm & freeze"}).click();await page.getByText(lost).first().waitFor();}
 else{await open.getByRole("button",{name:/Signing/}).first().click();await open.getByLabel("Void / reissue").fill("Fictional reason");await open.getByRole("button",{name:"Void and reissue"}).click();await open.getByText(lost).waitFor();}
 assert.equal(await page.getByText(/Couldn’t save/).count(),0);
});
for(const width of [1440,390])await check(`sign out: a failure says whether the person is still signed in (${width}px)`,async f=>{
 const {page,set,context}=f;await page.goto(`${origin}/team`);await page.getByText("Team members").waitFor();
 if(width===390)await page.getByRole("button",{name:"Toggle menu"}).click();const out=page.getByRole("button",{name:"Sign out"}).filter({visible:true}),dialog=page.getByRole("dialog",{name:/still signed in|wasn’t confirmed/}),url=page.url();
 set("DELETE /api/auth/managed","offline");await context.setOffline(true);await out.click();await dialog.getByText("There is no connection. Check it and try signing out again.").waitFor();assert.equal(await dialog.getByRole("heading").innerText(),"You’re still signed in");await context.setOffline(false);
 await page.waitForTimeout(400);assert.equal(await dialog.evaluate(node=>{const box=node.getBoundingClientRect();return box.left>=0&&box.right<=innerWidth;}),true);if(width===390)for(const button of await dialog.locator("[data-slot=dialog-footer] button").all())assert.ok((await button.boundingBox()).height>=44);
 const hold=gate();set("DELETE /api/auth/managed","offline",{hold});await dialog.getByRole("button",{name:"Try again"}).click();assert.equal(await dialog.getByRole("button",{name:"Signing out…"}).isDisabled(),true);await page.keyboard.press("Escape");await page.waitForTimeout(300);assert.equal(await dialog.count(),1);hold.release();await dialog.getByText("Sign out wasn’t confirmed").waitFor();
 set("DELETE /api/auth/managed",{error:"Fictional."},{status:503});await dialog.getByRole("button",{name:"Try again"}).click();await dialog.getByText("The server couldn’t sign you out. Try again.").waitFor();await dialog.getByRole("button",{name:"Cancel"}).click();await dialog.waitFor({state:"hidden"});assert.equal(page.url(),url);
 await page.waitForFunction(()=>document.activeElement?.getAttribute("aria-label")==="Sign out");set("DELETE /api/auth/managed",{});await out.click();await page.waitForURL("**/login*");
},{width});
await check("no connection: pages, downloads and previews say so plainly",async f=>{
 const {page,set,state}=f;Object.assign(state.envelopes[0],{state:"completed",outputs:[{id:"o1",name:"signed.pdf",sha256:"0".repeat(64),size:1,kind:"document"}],documents:[{id:"d1",name:"a.pdf",size:1,geometry:[{x:0,y:0,width:600,height:800}]}]});
 set("GET /api/envelopes/fixture-envelope/outputs","offline");set("GET /api/envelopes/fixture-envelope/documents","offline");const open=await drawer(f);await open.locator(".pdf-frame").getByText("Couldn’t load this. Check your connection and try again.").waitFor();
 await open.getByRole("button",{name:/Signing/}).first().click();await open.getByRole("button",{name:"Verify bytes & download"}).click();await open.locator(".composer-form").getByText("Couldn’t load this. Check your connection and try again.").waitFor();
});
await check("no answer: times out, says it may be saved and keeps the text",async f=>{
 const {page,set}=f;await page.clock.install();const open=await drawer(f),hold=gate();await open.getByLabel("Title",{exact:true}).fill("Fictional kept title");set("PATCH /api/envelopes/fixture-envelope",{},{hold});await open.getByRole("button",{name:"Save draft"}).click();
 await page.waitForTimeout(100);assert.equal(await open.getByRole("button",{name:"Close",exact:true}).isDisabled(),true);await page.clock.fastForward(61000);
 await open.getByText("The server took too long to answer. Your change may have been saved, so check before trying again.").waitFor();assert.equal(await open.getByLabel("Title",{exact:true}).inputValue(),"Fictional kept title");assert.equal(await open.getByLabel("Title",{exact:true}).isEnabled(),true);
 hold.release();await page.waitForTimeout(300);assert.equal(await open.getByLabel("Title",{exact:true}).inputValue(),"Fictional kept title");
});
await check("no answer: a large upload is given longer",async f=>{
 const {page,set}=f;await page.clock.install();const open=await drawer(f),hold=gate();set("POST /api/envelopes/fixture-envelope/documents",{},{hold});await open.locator("#pdf-upload").setInputFiles({name:"held.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4")});await page.waitForTimeout(100);
 await page.clock.fastForward(61000);await page.waitForTimeout(200);assert.equal(await open.getByText("took too long",{exact:false}).count(),0);assert.equal(await open.getByRole("button",{name:"Close",exact:true}).isDisabled(),true);await page.clock.fastForward(240000);await open.getByText("The server took too long to answer.",{exact:false}).waitFor();hold.release();
});
// ---- Saved, but the refresh after it failed
await check("saved, refresh failed: the drawer says it was saved",async f=>{
 const {page,set}=f,open=await drawer(f);await open.getByLabel("Title",{exact:true}).fill("Fictional saved title");set("GET /api/workspace","offline");await open.getByRole("button",{name:"Save draft"}).click();await open.getByText("Draft saved to the database").waitFor();await open.getByText(saved).waitFor();
 for(const text of [offline,lost])assert.equal(await open.getByText(text).count(),0);
 assert.equal(await open.locator(".envelope-feedback").evaluate(node=>{const boxes=[...node.children].filter(child=>child.offsetHeight).map(child=>child.getBoundingClientRect());return boxes[1].top-boxes[0].bottom;}),12);
});
await check("saved, refresh failed: reminder settings close and say they were saved",async f=>{
 const {page,set,state}=f;state.envelopes[0].state="completed";const open=await drawer(f);await open.getByRole("button",{name:/Lifecycle/}).click();await open.getByRole("button",{name:"Edit reminder and retention"}).click();const dialog=page.getByRole("dialog",{name:"Edit reminder and retention"});await dialog.getByLabel("Retention days").fill("90");
 set("GET /api/envelopes/fixture-envelope","offline");await dialog.getByRole("button",{name:"Save",exact:true}).click();await dialog.waitFor({state:"hidden"});await open.getByText(saved).waitFor();await open.getByText("Reminder and retention saved.").waitFor();
});
await check("sent, refresh failed: the envelope is not offered for sending again",async f=>{
 const {page,set}=f,open=await drawer(f);await open.getByRole("button",{name:/Review/}).first().click();await open.getByRole("button",{name:"Review & freeze for signing"}).click();const dialog=page.getByRole("dialog",{name:"Freeze this envelope for signing?"});set("POST /api/envelopes/fixture-envelope/send",{});set("GET /api/envelopes/fixture-envelope","offline");
 await dialog.getByRole("button",{name:"Confirm & freeze"}).click();await dialog.waitFor({state:"hidden"});await open.getByText(saved).waitFor();assert.equal(await open.getByRole("button",{name:"Review & freeze for signing"}).count(),0);assert.equal(await open.getByRole("button",{name:"Save draft"}).count(),0);
});
await check("voided, replacement failed: says the envelope was voided",async f=>{
 const {page,set,state}=f;state.envelopes[0].state="sent";const open=await drawer(f);await open.getByRole("button",{name:/Signing/}).first().click();await open.getByLabel("Void / reissue").fill("Fictional reason");set("POST /api/envelopes/fixture-envelope/void",()=>{state.envelopes[0].state="voided";return {};});set("POST /api/manage/reissue",{error:"Fictional reissue failure."},{status:503});
 await open.getByRole("button",{name:"Void and reissue"}).click();await open.getByText("The envelope was voided, but its replacement wasn’t confirmed. Fictional reissue failure.").waitFor();void page;
});
await check("saved, refresh failed: contacts and team say it was saved",async f=>{
 const {page,set}=f;await contacts(f);await page.getByRole("button",{name:"Add contact"}).click();const dialog=page.getByRole("dialog");await dialog.getByLabel("Contact name").fill("Jo Park");await dialog.getByLabel("Contact email").fill("jo@client.test");set("POST /api/manage/contacts",{});set("GET /api/manage/contacts","offline");
 await dialog.getByRole("button",{name:"Add contact"}).click();await dialog.waitFor({state:"hidden"});await page.getByText(saved).waitFor();set("GET /api/manage/contacts",[contact]);await page.getByRole("button",{name:"Try again"}).click();await page.getByText(saved).waitFor({state:"hidden"});
 set("GET /api/team",members);await page.getByRole("link",{name:"Team",exact:true}).click();await page.getByRole("button",{name:"More actions for Sam Okafor"}).click();await page.getByRole("menuitem",{name:"Remove access"}).click();set("PATCH /api/team",{});set("GET /api/team",{error:"Fictional list failure."},{status:503});
 await dialog.getByRole("button",{name:"Remove access"}).click();await dialog.waitFor({state:"hidden"});await page.getByText(/Your change was saved, but the latest details couldn’t load\. Fictional list failure\./).waitFor();
});
await check("saved, refresh failed: a form that stays open says it was saved",async f=>{
 const {page,set}=f;await contacts(f);await page.getByRole("button",{name:"Import contacts"}).click();const dialog=page.getByRole("dialog");await dialog.getByLabel("Or paste rows").fill("name,email\nJo Park,jo@client.test");set("POST /api/manage/contact-import",{imported:1,errors:[]});set("GET /api/manage/contacts","offline");
 await dialog.getByRole("button",{name:"Import CSV"}).click();await dialog.getByText("Imported 1").waitFor();await dialog.getByText(saved).waitFor();
});
await check("a form opens without an old failure and leaves the list’s own error alone",async f=>{
 const {page,set}=f;await contacts(f);set("POST /api/manage/contacts",{error:"Fictional save failure."},{status:503});const add=page.getByRole("button",{name:"Add contact"}),dialog=page.getByRole("dialog");
 await add.click();await dialog.getByLabel("Contact name").fill("Jo Park");await dialog.getByLabel("Contact email").fill("jo@client.test");await dialog.getByRole("button",{name:"Add contact"}).click();await dialog.getByText("Fictional save failure.").waitFor();await dialog.getByRole("button",{name:"Cancel"}).click();await add.click();await dialog.waitFor();assert.equal(await dialog.getByText("Fictional save failure.").count(),0);await page.keyboard.press("Escape");
 await page.getByRole("link",{name:"Branding"}).click();await page.getByLabel("Brand name",{exact:true}).waitFor();set("GET /api/manage/contacts",{error:"Fictional list failure."},{status:503});await page.getByRole("link",{name:"Contacts"}).click();await page.getByText("Fictional list failure.").waitFor();await add.click();await dialog.waitFor();assert.equal(await dialog.getByText("Fictional list failure.").count(),0);await page.keyboard.press("Escape");await page.getByRole("button",{name:"Try again"}).waitFor();
});
// ---- What is kept between pages
await check("lost access and sign-out drop everything kept",async f=>{
 const {page,set,state}=f;await contacts(f);await page.getByRole("cell",{name:contact.email}).waitFor();state.status=403;await page.evaluate(()=>window.dispatchEvent(new Event("focus")));await page.getByText("Fictional workspace access denied.").waitFor();
 assert.equal(await page.getByText(contact.email).count(),0);state.status=200;const hold=gate();set("GET /api/manage/contacts",[contact],{hold});await page.getByRole("button",{name:/again|retry/i}).click();await page.locator(".settings-nav").waitFor();await page.waitForTimeout(300);
 assert.equal(await page.getByText(contact.email).count(),0,"the old list came back after access was lost");hold.release();await page.getByRole("cell",{name:contact.email}).waitFor();
 const stored=await page.evaluate(()=>JSON.stringify([{...localStorage},{...sessionStorage}]));for(const text of [contact.name,contact.email,"Fictional"])assert.ok(!stored.includes(text),`browser storage holds ${text}`);
 set("DELETE /api/auth/managed",{});state.status=401;const before=(await f.identity()).sentinel;await page.getByRole("button",{name:"Sign out"}).click();await page.waitForURL("**/login*");await page.goBack();await page.getByRole("heading",{name:"Welcome back"}).waitFor();
 assert.notEqual((await f.identity()).sentinel,before,"Back brought the signed-in page back");assert.equal(await page.getByText(contact.email).count(),0);
});
// ---- Private links to copy
const clipboard=page=>page.addInitScript(()=>{window.copied=[];const answer=async items=>{if(window.refuseCopy)throw new DOMException("Refused","NotAllowedError");window.copied.push(await (await items[0].getType("text/plain")).text());};Object.defineProperty(navigator,"clipboard",{value:{write:answer}});});
const fits=async(page,area)=>assert.deepEqual(await area.locator("button:visible,label:visible,input:visible").evaluateAll(all=>all.filter(e=>{const card=e.closest("[data-slot=card],section")?.getBoundingClientRect().right??innerWidth,box=e.getBoundingClientRect();return box.right>card+1||box.right>innerWidth;}).map(e=>e.textContent||e.value)),[],"something is cut off at the right edge");
for(const width of [1440,390])await check(`signing link: copy it, or show it when the browser refuses (${width}px)`,async f=>{
 const {page,set,state}=f,link=`${origin}/sign/${"fictional-link-".repeat(4)}`;await clipboard(page);const envelope=structuredClone(state.envelopes.find(e=>e.id==="fixture-envelope"));set("GET /api/envelopes/fixture-envelope",{...envelope,state:"sent",recipients:[{id:"r1",name:"Avery Morgan",email:"avery@client.test",status:"pending",routing_order:1}]});set("POST /api/manage/copy-signing-link",{url:link});
 await page.goto(`${origin}/envelopes/fixture-envelope`);await page.locator(".envelope-steps").getByRole("button",{name:/Signing & evidence/}).click();const copy=page.getByRole("button",{name:/^Copy signing link for /}).first();await copy.click();await page.getByText(/^Link copied\. Send it only to /).waitFor();assert.deepEqual(await page.evaluate(()=>window.copied),[link]);
 await page.evaluate(()=>{window.refuseCopy=true;});await copy.click();const byHand=page.getByLabel(/didn’t allow copying/);await byHand.waitFor();assert.equal(await byHand.inputValue(),link);await fits(page,page.locator(".envelope-editor"));
},{width});
for(const width of [1440,390])await check(`undelivered email: shown by name, sent again or passed on, and only readable for viewers (${width}px)`,async f=>{
 const {page,set,state}=f,link=`${origin}/sign/${"fictional-link-".repeat(4)}`;await clipboard(page);const open=state.envelopes.find(e=>e.id==="fixture-envelope"),person=(id,name,more)=>({id,name,email:`${id}@client.test`,status:"pending",routing_order:1,...more});
 let recipients=[person("avery","Avery Morgan",{mail_problem:"failed"}),person("jordan","Jordan Lee",{mail_problem:"uncertain"}),person("robin","Robin Vale")];const detail=()=>({...structuredClone(open),state:"sent",recipients});set("GET /api/envelopes/fixture-envelope",detail);
 set("POST /api/manage/copy-signing-link",{url:link});const sent=[],hold=gate();set("POST /api/manage/send-again",request=>{sent.push(request.postDataJSON());recipients=recipients.map(r=>r.id==="avery"?{...r,mail_problem:undefined}:r);return {queued:true};},{hold});
 await page.goto(`${origin}/envelopes/fixture-envelope`);const box=page.getByRole("list",{name:"Emails that did not arrive"}),avery=box.getByRole("listitem").filter({hasText:"Avery Morgan"});
 await avery.getByText("The email to Avery Morgan could not be delivered.").waitFor();await box.getByText("We don’t know whether the email to Jordan Lee arrived. Ask them before you send it again.").waitFor();assert.equal(await box.getByText("Robin Vale").count(),0);await fits(page,page.locator(".envelope-editor"));
 await avery.getByRole("button",{name:"Copy signing link for Avery Morgan"}).click();await avery.getByText("Link copied. Send it only to Avery Morgan.").waitFor();assert.deepEqual(await page.evaluate(()=>window.copied),[link]);assert.deepEqual(sent,[]);
 const button=avery.getByRole("button",{name:"Send the email to Avery Morgan again"});await button.click();await page.waitForTimeout(100);assert.equal(await button.isDisabled(),true);hold.release();
 await page.getByText("The email to Avery Morgan is being sent again. If it fails, you will see it here.").waitFor();await avery.waitFor({state:"detached"});assert.deepEqual(sent,[{envelopeId:"fixture-envelope",recipientId:"avery"}]);
 recipients=[person("avery","Avery Morgan",{mail_problem:"failed"})];open.owner_id="somebody-else";state.role="sender";await page.reload();await box.waitFor();assert.equal(await box.getByRole("button").count(),0,"a viewer got actions");
},{width});
for(const width of [1440,390])await check(`undelivered email: the list says which envelopes need attention (${width}px)`,async f=>{
 const {page,state}=f;const [first]=state.envelopes;Object.assign(first,{state:"sent",mail_problem:"failed"});await page.goto(`${origin}/envelopes`);await page.getByText("Email not delivered",{exact:true}).waitFor();assert.equal(await page.getByText("Email not delivered",{exact:true}).count(),1);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
},{width});
for(const width of [1440,390])await check(`waiting invitations: copy, resend and cancel (${width}px)`,async f=>{
 const {page,set,sent}=f,link=`${origin}/invite/fictional-invitation`,invite={id:"i1",email:"robin@accord.test",role:"sender",created_at:"2026-12-01T09:00:00Z",expires_at:"2026-12-08T09:00:00Z",expired:false,invited_by:"Alex Rivera"};let waiting=[invite,{...invite,id:"i2",email:"casey@accord.test",expired:true}];
 await clipboard(page);set("GET /api/team",members);set("GET /api/manage/invites",()=>waiting);set("POST /api/manage/invite-link",{url:link});await page.goto(`${origin}/team`);const list=page.locator(".team-invitations");await list.getByText("casey@accord.test").waitFor();
 assert.equal(await list.getByText("Expired",{exact:true}).count(),1);assert.equal(await list.getByRole("button",{name:/^Copy the invitation link/}).count(),1,"an expired link can be copied");
 await list.getByRole("button",{name:"Copy the invitation link for robin@accord.test"}).click();await list.getByText("Link copied. Send it only to robin@accord.test.").waitFor();assert.deepEqual(await page.evaluate(()=>window.copied),[link]);assert.equal(await page.getByText(link).count(),0);
 await page.evaluate(()=>{window.refuseCopy=true;});await list.getByRole("button",{name:"Copy the invitation link for robin@accord.test"}).click();const byHand=list.getByLabel(/didn’t allow copying/);await byHand.waitFor();assert.equal(await byHand.inputValue(),link);await fits(page,list);
 await list.getByRole("button",{name:"More actions for robin@accord.test"}).click();await page.getByRole("menuitem",{name:"Cancel invitation"}).click();const dialog=page.getByRole("dialog",{name:"Cancel this invitation?"});await dialog.getByRole("button",{name:"Keep invitation"}).click();await dialog.waitFor({state:"hidden"});assert.equal(sent.includes("POST /api/manage/invite-cancel"),false);
 const hold=gate();set("POST /api/manage/invite-cancel",()=>{waiting=waiting.slice(1);return {cancelled:true};},{hold});await list.getByRole("button",{name:"More actions for robin@accord.test"}).click();await page.getByRole("menuitem",{name:"Cancel invitation"}).click();await dialog.getByRole("button",{name:"Cancel invitation"}).click();await page.waitForTimeout(200);assert.equal(await dialog.count(),1);hold.release();await dialog.waitFor({state:"hidden"});await list.getByText("robin@accord.test",{exact:true}).waitFor({state:"detached"});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
},{width});
await check("a closed invitation says why before asking for anything",async f=>{
 const {page,set}=f;set("POST /api/account/invite-check",{error:"This invitation expired. Ask the person who invited you for a new one.",code:"INVITE_EXPIRED"},{status:410});await page.goto(`${origin}/invite/fictional-invitation`);await page.getByRole("heading",{name:"This invitation can’t be used"}).waitFor();
 await page.getByText("This invitation expired.",{exact:false}).waitFor();assert.equal(await page.locator("input").count(),0);assert.equal(await page.getByRole("link",{name:"Go to sign in"}).getAttribute("href"),"/login");
});
// ---- A session that ends while someone works
async function signInAnswers({page,set,context},{person="alex@accord.test"}={}){
 set("GET /api/auth/managed",{apiKey:"fictional-key",authDomain:"fictional.test",projectId:"fictional",tenantId:"fictional",emulatorUrl:origin});set("POST /api/auth/managed",{signedIn:true});
 const token=["{}",JSON.stringify({sub:"u1",exp:Math.floor(Date.now()/1000)+3600,iat:Math.floor(Date.now()/1000),firebase:{tenant:"fictional"}}),"x"].map(part=>Buffer.from(part).toString("base64url")).join(".");
 await context.route("**/identitytoolkit.googleapis.com/**",route=>{const password=route.request().postDataJSON()?.password;return route.fulfill(password==="wrong password"?{status:400,contentType:"application/json",body:JSON.stringify({error:{code:400,message:"INVALID_LOGIN_CREDENTIALS"}})}:{contentType:"application/json",body:JSON.stringify(route.request().url().includes("lookup")?{users:[{localId:"u1",email:person,emailVerified:true,tenantId:"fictional",providerUserInfo:[]}]}:{localId:"u1",email:person,idToken:token,refreshToken:"fictional-refresh",expiresIn:"3600",tenantId:"fictional"})});});
}
for(const width of [1440,390])await check(`ended session: the page and typed text stay until the same person signs in (${width}px)`,async f=>{
 const {page,set,state}=f;await signInAnswers(f);const open=await drawer(f),title=page.locator(".envelope-drawer").getByLabel("Title",{exact:true});await title.fill("Typed before the session ended");
 state.status=401;set("PATCH /api/envelopes/fixture-envelope",{error:"Sign in to your workspace.",code:"SIGN_IN_REQUIRED"},{status:401});await open.getByRole("button",{name:"Save draft"}).click();
 const dialog=page.getByRole("dialog",{name:"You were signed out"}),password=dialog.getByLabel("Password");await dialog.getByText("Sign in to continue. Your work is still here.").waitFor();
 assert.equal(await dialog.getByLabel("Email address").inputValue(),"alex@accord.test");await page.waitForFunction(()=>document.activeElement?.id==="session-password");
 await page.keyboard.press("Escape");await page.mouse.click(4,4);await page.evaluate(()=>window.dispatchEvent(new Event("focus")));await page.waitForTimeout(400);assert.equal(await dialog.count(),1);assert.equal(await title.inputValue(),"Typed before the session ended");
 const box=await dialog.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width);
 await password.fill("wrong password");await page.keyboard.press("Enter");await dialog.getByText(/Email or password could not be verified/).waitFor();assert.equal(await password.inputValue(),"");
 state.status=200;const writes=state.saves;await password.fill("a fictional password");await page.keyboard.press("Enter");await dialog.waitFor({state:"hidden"});assert.equal(await title.inputValue(),"Typed before the session ended");
 await page.waitForTimeout(300);assert.equal(f.sent.filter(key=>key.startsWith("PATCH")).length,1,"the draft was saved by itself");assert.equal(state.saves,writes);await open.getByText("You were signed out, so this wasn’t saved. Save it again.").waitFor();
 f.answers.delete("PATCH /api/envelopes/fixture-envelope");await open.getByRole("button",{name:"Save draft"}).click();await open.getByText("Draft saved to the database").waitFor();assert.equal(state.saves,writes+1);
},{width});
await check("ended session: another person gets a fresh app without the typed text",async f=>{
 const {page,state}=f,asked=[];page.on("dialog",box=>{asked.push(box.type());void box.accept();});await signInAnswers(f,{person:"sam@accord.test"});await drawer(f);await page.locator(".envelope-drawer").getByLabel("Title",{exact:true}).fill("Private words");
 state.status=401;await page.evaluate(()=>window.dispatchEvent(new Event("focus")));const dialog=page.getByRole("dialog",{name:"You were signed out"});await dialog.getByLabel("Email address").fill("sam@accord.test");await dialog.getByLabel("Password").fill("a fictional password");
 state.status=200;state.user="fixture-second-person";const before=(await f.identity()).timeOrigin;await dialog.getByRole("button",{name:"Sign in"}).click();await page.waitForURL(`${origin}/`);await page.locator(".app-sidebar").waitFor();
 assert.notEqual((await f.identity()).timeOrigin,before,"the page was not loaded again");assert.equal(await page.getByText("Private words").count(),0);assert.deepEqual(asked,[]);
});
await check("signing out in one tab clears the others",async f=>{
 const {page,set,context,state}=f;await drawer(f);const second=await context.newPage();await second.goto(`${origin}/envelopes`);await second.locator(".document-link").first().waitFor();
 set("DELETE /api/auth/managed",{});state.status=401;await second.getByRole("button",{name:"Sign out"}).click();await page.waitForURL("**/login*");assert.equal(await page.locator(".envelope-drawer").count(),0);await second.close();
});
}finally{await browser.close();}
console.log(`${passed} passed, ${failed.length} failed`);
if(failed.length)process.exitCode=1;
}
if(process.argv[1]===fileURLToPath(import.meta.url))await runSavingTests({only:process.argv[2]});
