// What happens while a save is slow, lost or only half answered. Every write is
// a made-up answer on the fictional fixture; nothing reaches the database.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";
import { browserChecks, choice, gate, pdf, refusing } from "./helpers/browser-checks.mjs";

const contact={id:"c1",name:"Avery Morgan",email:"avery@client.test"};
const members=[{id:"m1",user_id:"fixture-owner",name:"Alex Rivera",email:"alex@accord.test",role:"admin",active:true,envelopes:1},{id:"m2",user_id:"u2",name:"Sam Okafor",email:"sam@accord.test",role:"sender",active:true,envelopes:0},{id:"m3",user_id:"u3",name:"Kim Duarte",email:"kim@accord.test",role:"sender",active:true,envelopes:0}];
const offline="Couldn’t save. Check your connection and try again.",lost="The connection was lost. Your change may have been saved, so check before trying again.";
const saved=/Your change was saved, but the latest details couldn’t load\./;

export async function runSavingTests(options){
const origin=process.env.ACCORD_SAVING_ORIGIN||"http://127.0.0.1:56327";
const {check,finish}=await browserChecks(origin,options);
async function contacts({page,set,start}){set("GET /api/manage/contacts",[contact]);await page.goto(`${origin}/team`);await page.getByText("Team members").waitFor();await page.locator(".settings-link").click();await page.getByRole("button",{name:"Add contact"}).waitFor();void start;}
// Signing out is the last entry of the person's own menu.
async function signOut(page){await page.locator('[data-ui="user-menu"]').filter({visible:true}).click();await page.getByRole("menuitem",{name:"Sign out"}).click();}
async function drawer({page,start}){await start();await page.locator('.document-link[href="/envelopes/fixture-envelope"]').click();const open=page.locator(".envelope-drawer");await open.locator("#envelope-title,#envelope-now").waitFor();return open;}
/** Opens one part of the menu of a sent envelope. */
async function part({page},open,item,name=item){await open.getByRole("button",{name:"More for this envelope"}).click();await page.getByRole("menuitem",{name:item,exact:true}).click();const dialog=page.getByRole("dialog",{name});await dialog.waitFor();return dialog;}
/** Makes the fixture a draft that only has to be sent, and opens its last step. */
async function toSend(f){
 const [draft]=f.state.envelopes;Object.assign(draft,{documents:[{id:"d1",name:"Agreement.pdf",size:1,geometry:[{x:0,y:0,width:600,height:800,rotation:0}]}],recipients:[{id:"r1",name:"Avery Morgan",email:"avery@client.test",routing_order:1,status:"pending"}],fields:[{id:"f1",documentId:"d1",recipientId:"r1",type:"signature",page:0,x:60,y:300,width:180,height:40,required:true}]});
 f.set("GET /api/envelopes/fixture-envelope/documents",{},{file:await pdf()});const open=await drawer(f);for(let step=0;step<2;step++)await open.getByRole("button",{name:"Continue",exact:true}).click();await open.locator(".draft-summary").waitFor();return open;
}
try{
// ---- Late answers
await check("contact: locked while saving, then closes itself",async f=>{
 const {page,set}=f;await contacts(f);const hold=gate();set("POST /api/manage/contacts",{},{hold});
 await page.getByRole("button",{name:"Add contact"}).click();const dialog=page.getByRole("dialog");await dialog.getByLabel("Contact name").fill("Jo Park");await dialog.getByLabel("Contact email").fill("jo@client.test");await dialog.getByRole("button",{name:"Add contact"}).click();
 await f.staysOpen(dialog);hold.release();await dialog.waitFor({state:"hidden"});
});
await check("contact: other forms wait for a running row action",async f=>{
 const {page,set}=f;await contacts(f);const hold=gate();set("POST /api/manage/contact-delete",{},{hold});await page.getByRole("button",{name:/^Remove/}).click();const ask=page.getByRole("dialog",{name:/^Remove .*\?$/});await ask.getByRole("button",{name:"Remove contact"}).click();
 await f.staysOpen(ask);for(const name of ["Add contact","Import contacts",/^Edit/])assert.equal(await page.getByRole("button",{name,includeHidden:true}).isDisabled(),true,`${name} is available during another save`);hold.release();await ask.waitFor({state:"hidden"});await page.getByText(`${contact.name} removed.`).waitFor();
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
 assert.equal(await dialog.count(),1,"the form closed before its envelope opened");slow.release();state.gates.clear();await page.waitForURL("**/envelopes/fixture-envelope");await page.locator("#envelope-title").waitFor();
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
 const {page,set}=f;f.state.email=true;set("GET /api/manage/templates",[{id:"t1",name:"One signer",owner_id:"fixture-owner",created_at:"2026-11-27T00:00:00Z",roles:[{recipientId:"r1",name:"Client",order:1}]}]);await page.goto(`${origin}/settings/templates`);
 await page.getByLabel("Signing link template").selectOption("t1");await page.getByLabel("Public title").fill("Fictional link");const hold=gate();set("POST /api/manage/signing-links",[],{hold});await page.getByRole("button",{name:"Publish signing link"}).click();await page.waitForTimeout(200);
 assert.equal(await page.getByLabel("Public title").isDisabled(),true);assert.equal(await page.getByLabel("Signing link template").isDisabled(),true);hold.release();await page.getByText("Signing link published.").waitFor();
});
await check("page forms: links and Back wait for the answer",async f=>{
 const {page,set}=f;await page.goto(`${origin}/team`);await page.getByText("Team members").waitFor();await page.locator(".settings-link").click();await page.getByRole("link",{name:"Branding"}).click();await page.getByLabel("Brand name",{exact:true}).fill("First");
 const hold=gate();set("POST /api/manage/settings",{error:"Fictional branding failure."},{hold,status:503});await page.getByRole("button",{name:"Save workspace branding"}).click();await page.waitForTimeout(200);const url=page.url();
 await page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:"Team"}).click();await f.back();await page.waitForTimeout(400);assert.equal(page.url(),url,"the page was left before its save was answered");
 await page.getByRole("heading",{name:"Branding",exact:true}).click();const asked=page.waitForEvent("dialog").then(async dialog=>{assert.equal(dialog.type(),"beforeunload");await dialog.dismiss();});await Promise.all([asked,page.evaluate(()=>setTimeout(()=>location.reload()))]);
 hold.release();await page.getByText("Fictional branding failure.").waitFor();assert.equal(await page.getByLabel("Brand name",{exact:true}).inputValue(),"First");
 page.once("dialog",dialog=>void dialog.accept());await page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:"Team"}).click();await page.waitForURL("**/team");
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
 await dialog.getByRole("button",{name:"Add contact"}).click();await page.getByRole("cell",{name:"Jo Park",exact:true}).waitFor();old.release();await page.waitForTimeout(400);assert.equal(await page.getByRole("cell",{name:"Jo Park",exact:true}).count(),1,"an older answer removed the new contact");
});
await check("first file: the drawer stays while the draft is made, and typing goes on",async f=>{
 const {page,set,state}=f;await f.start();await page.getByRole("link",{name:"Create envelope"}).click();const open=page.locator(".envelope-drawer"),hold=gate();
 set("POST /api/envelopes",()=>{const created={...structuredClone(state.envelopes[0]),id:"fixture-draft",title:"held",documents:[{id:"d1",name:"held.pdf",size:1,geometry:[{x:0,y:0,width:600,height:800,rotation:0}]}]};state.envelopes.push(created);return created;},{hold});
 await open.locator("#pdf-upload").setInputFiles({name:"held.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4")});await f.staysOpen(open,{typing:true});await open.getByRole("button",{name:"Add another person",exact:true}).click();await open.getByLabel("Name",{exact:true}).fill("Typed meanwhile");hold.release();
 await open.getByRole("button",{name:"Remove held.pdf"}).waitFor();assert.equal(await open.getByLabel("Name",{exact:true}).inputValue(),"Typed meanwhile");assert.equal(await open.locator("#envelope-title").inputValue(),"held");await page.waitForURL("**/envelopes?envelope=fixture-draft");
 set("PATCH /api/envelopes/fixture-draft",request=>({...structuredClone(state.envelopes[0]),id:"fixture-draft",...request.postDataJSON(),version:2}));await open.getByRole("button",{name:"Close",exact:true}).click();await open.waitFor({state:"detached"});
});
await check("a step waits for its save",async f=>{
 const {page,set,state}=f,open=await toSend(f);await open.getByRole("button",{name:"Change message"}).click();await open.locator("#envelope-title").fill("Fictional held title");const hold=gate();
 set("PATCH /api/envelopes/fixture-envelope",request=>Object.assign(state.envelopes[0],request.postDataJSON(),{version:2}),{hold});await open.getByRole("button",{name:"Continue",exact:true}).click();await f.staysOpen(open,{typing:true});assert.equal(await open.locator(".place-desk").count(),0,"the step went on without its save");
 hold.release();await open.locator(".place-desk").waitFor();assert.equal(state.envelopes[0].title,"Fictional held title");void page;
});
await check("upload: the drawer stays while a file is on its way",async f=>{
 const {set,state}=f,open=await drawer(f),hold=gate();set("POST /api/envelopes/fixture-envelope/documents",()=>({...structuredClone(state.envelopes[0]),version:2,documents:[{id:"d1",name:"held.pdf",size:1,geometry:[{x:0,y:0,width:600,height:800,rotation:0}]}]}),{hold});
 await open.locator("#pdf-upload").setInputFiles({name:"held.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4")});await f.staysOpen(open,{typing:true});hold.release();await open.getByRole("button",{name:"Remove held.pdf"}).waitFor();
});
await check("reminder dialog: locked while saving",async f=>{
 const {page,set,state}=f;state.envelopes[0].state="completed";const open=await drawer(f);const dialog=await part(f,open,"Reminders and retention");await dialog.getByLabel("Retention days").fill("90");
 const hold=gate();set("POST /api/manage/lifecycle",{saved:true},{hold});await dialog.getByRole("button",{name:"Save",exact:true}).click();await f.staysOpen(dialog);hold.release();await dialog.waitFor({state:"hidden"});assert.equal(await open.count(),1);
});
await check("sending: locked while saving",async f=>{
 const {set,state}=f,open=await toSend(f),hold=gate();set("POST /api/envelopes/fixture-envelope/send",()=>{state.envelopes[0].state="sent";return {};},{hold});await open.getByRole("button",{name:"Send",exact:true}).click();
 await f.staysOpen(open);hold.release();await open.getByRole("heading",{name:"Ready for signing"}).waitFor();
});
await check("delete envelope: locked while saving",async f=>{
 const {page,set,state}=f;state.envelopes[0].state="completed";const open=await drawer(f);const dialog=await part(f,open,"Delete","Delete this envelope?");await dialog.getByLabel(/Reason/).fill("Fictional reason");
 const hold=gate();set("POST /api/manage/lifecycle",{},{hold});await dialog.getByRole("button",{name:"Delete envelope"}).click();await f.staysOpen(dialog);hold.release();await dialog.waitFor({state:"hidden"});
});
await check("bulk send: the page waits for the answer and keeps the batch",async f=>{
 const {page,set}=f,history=gate();set("GET /api/manage/templates",[{id:"t1",name:"One signer",owner_id:"fixture-owner",created_at:"2026-11-27T00:00:00Z",roles:[{recipientId:"r1",name:"Client",order:1}]}]);set("GET /api/manage/bulk-send",[],{hold:history});await page.goto(`${origin}/settings/templates`);
 await page.getByLabel("Single-signer template").selectOption("t1");await page.getByLabel("Roster CSV",{exact:true}).fill("name,email\nJo Park,jo@client.test");set("POST /api/manage/bulk-preview",{fingerprint:"a".repeat(64),rows:[{row:1,name:"Jo Park",email:"jo@client.test"}]});await page.getByRole("button",{name:"Preview roster"}).click();
 const hold=gate(),url=page.url();set("POST /api/manage/bulk-send",{id:"b1",created_at:"2026-11-27T00:00:00Z",template_name:"One signer",entries:[{row_number:1,envelope_id:"e1",name:"Jo Park",email:"jo@client.test",state:"sent",delivery:"pending"}]},{hold});await page.getByRole("button",{name:"Confirm bulk send"}).click();
 await page.getByRole("link",{name:"Team",exact:true}).click();await page.waitForTimeout(400);assert.equal(page.url(),url,"the page was left while the batch was being sent");assert.equal(await page.getByLabel("Roster CSV",{exact:true}).isDisabled(),true);hold.release();await page.getByText("Batch saved.",{exact:false}).waitFor();
 history.release();await page.waitForTimeout(300);assert.equal(await page.getByLabel("Bulk send history").getByText("Jo Park").count(),1,"an older history answer dropped the new batch");
});
await check("sharing and template save: locked while saving, for a sent envelope and for a draft",async f=>{
 const {page,set,state,answers}=f;set("GET /api/manage/colleagues",[{id:"u2",name:"Sam Okafor",email:"sam@accord.test",role:"sender"}]);
 const acts=[
  ["Share with a colleague",async where=>{await where.getByLabel("Share with colleague").click();await page.getByRole("option",{name:/Sam Okafor/}).click();},"POST /api/envelopes/fixture-envelope/share"],
  ["Save as a template",async where=>{await where.getByLabel("Template name").fill("Fictional template");await where.getByLabel(/^What is /).first().fill("Client");await where.getByRole("button",{name:"Save template"}).click();},"POST /api/manage/template-save"],
 ];
 const [draft]=state.envelopes;let open=await drawer(f);
 // A template keeps people and fields, so it says so until there are any.
 await open.getByRole("button",{name:"More for this draft"}).click();await page.getByRole("menuitem",{name:"Save as a template"}).click();await page.getByRole("dialog").getByText("Add the people and place the fields first.",{exact:false}).waitFor();assert.equal(await page.getByRole("button",{name:"Save template"}).count(),0);await page.keyboard.press("Escape");
 Object.assign(draft,{recipients:[{id:"r1",name:"Avery Morgan",email:"avery@client.test",routing_order:1,status:"pending"}],fields:[{id:"f1",documentId:"d1",recipientId:"r1",type:"signature",page:0,x:60,y:300,width:180,height:40,required:true}]});open=await drawer(f);
 for(const [title,act,key] of acts){
  await open.getByRole("button",{name:"More for this draft"}).click();await page.getByRole("menuitem",{name:title}).click();const dialog=page.getByRole("dialog",{name:title}),hold=gate();set(key,{},{hold});await act(dialog);await page.waitForTimeout(200);await f.staysOpen(dialog);
  hold.release();await page.waitForFunction(()=>document.querySelector("[data-draft]").getAttribute("aria-busy")==="false");await page.keyboard.press("Escape");await dialog.waitFor({state:"detached"});answers.delete(key);
 }
 state.envelopes[0].state="sent";open=await drawer(f);
 for(const [title,act,key] of acts){const dialog=await part(f,open,title),hold=gate();set(key,{},{hold});await act(dialog);await page.waitForTimeout(200);await f.staysOpen(dialog);hold.release();await page.waitForFunction(()=>document.querySelector(".envelope-view").getAttribute("aria-busy")==="false");await page.keyboard.press("Escape");await dialog.waitFor({state:"detached"});answers.delete(key);}
});
await check("full-page envelope: links and Back wait for the answer",async f=>{
 const {page,set}=f;await f.start();await page.evaluate(()=>window.next.router.push("/envelopes/new"));await page.locator("#envelope-title").fill("Fictional full page");const hold=gate(),url=page.url();set("POST /api/envelopes",{error:"Fictional create failure."},{hold,status:503});await page.locator("#pdf-upload").setInputFiles({name:"held.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4")});await page.locator("[data-draft][aria-busy=true]").waitFor();
 await page.getByRole("link",{name:"Team",exact:true}).click();await f.back();await page.waitForTimeout(400);assert.equal(page.url(),url);hold.release();await page.getByText("Fictional create failure.").waitFor();assert.equal(await page.locator("#envelope-title").inputValue(),"Fictional full page");
});
// ---- A closing dialog
for(const [name,prepare] of [
 ["schedule",async(f,open)=>{const dialog=await part(f,open,"Reminders and retention");await dialog.getByLabel("Retention days").fill("90");return [dialog,"Save","POST /api/manage/lifecycle"];}],
 ["delete",async(f,open)=>{const dialog=await part(f,open,"Delete","Delete this envelope?");await dialog.getByLabel(/Reason/).fill("Fictional reason");return [dialog,"Delete envelope","POST /api/manage/lifecycle"];}],
 ["deleting a draft",async({page},open)=>{await open.getByRole("button",{name:"More for this draft"}).click();await page.getByRole("menuitem",{name:"Delete draft"}).click();return [page.getByRole("dialog",{name:"Delete this draft?"}),"Delete draft","POST /api/manage/lifecycle"];}],
])await check(`closing dialog: a second click or Enter does not send ${name} again`,async f=>{
 const {page,state,sent}=f;if(name!=="deleting a draft")state.envelopes[0].state="completed";const open=await drawer(f),[dialog,button,key]=await prepare(f,open);await page.waitForTimeout(400);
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
 await search.fill("Fictional nav");await page.locator(".document-link").click();await page.locator(".envelope-drawer").locator("#envelope-title").waitFor();await page.goBack();await page.locator(".envelope-drawer").waitFor({state:"detached"});assert.equal(await search.inputValue(),"Fictional nav");
});
await check("search: a refused history write does not stop the page",async f=>{
 const {page,state,start}=f;state.envelopes.push({...structuredClone(state.envelopes[0]),id:"second",title:"Other fictional title"});await refusing(page);await start();const search=page.getByLabel("Search envelopes");
 await page.evaluate(()=>{window.refuse=true;});
 await search.fill("Other");await page.waitForTimeout(500);assert.equal(await page.locator(".document-link").count(),1);await search.fill("Fictional nav");await page.waitForTimeout(500);assert.equal(await search.inputValue(),"Fictional nav");assert.equal(await page.locator(".document-link").innerText().then(text=>text.includes("navigation")),true);
 await page.evaluate(()=>{window.refuse=false;});await page.waitForTimeout(3300);assert.ok(await page.evaluate(()=>window.refusals)<20,"the page kept writing without a pause");await page.reload();await page.locator(".document-link").first().waitFor();assert.equal(await search.inputValue(),"Fictional nav");
});
await check("history: filters, menu links and opening an envelope work while the browser refuses writes",async f=>{
 const {page,state,start}=f;state.envelopes.push({...structuredClone(state.envelopes[0]),id:"second",title:"Other fictional title",state:"completed"});await refusing(page);await start();await page.evaluate(()=>{window.refuse=true;});
 await page.getByRole("button",{name:/^Status: /}).click();await page.getByRole("menuitemcheckbox",{name:"Completed"}).click();await page.keyboard.press("Escape");await page.waitForTimeout(500);assert.equal(await page.locator(".document-link").count(),1);
 await page.getByRole("link",{name:"Team",exact:true}).first().click();await page.getByRole("heading",{name:"Team",exact:true}).first().waitFor();
 await page.goto(`${origin}/envelopes`);await page.locator(".document-link").first().waitFor();await page.evaluate(()=>{window.refuse=true;});await page.locator(".document-link").first().click();await page.locator("#envelope-title").waitFor();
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
 await page.getByRole("button",{name:/^Status: /}).click();await page.getByRole("menuitemcheckbox",{name:"Completed"}).click();await page.keyboard.press("Escape");await page.waitForURL("**status=completed");await search.fill("Other");await page.waitForTimeout(500);await menu.click();await page.waitForURL(url=>!url.search);assert.equal(await rows.count(),2);
 await page.goBack();await page.waitForURL("**status=completed");await page.waitForTimeout(300);assert.equal(await search.inputValue(),"Other");
 await page.evaluate(()=>{window.refuse=true;});await menu.click();await page.waitForTimeout(500);assert.equal(await search.inputValue(),"");assert.equal(await rows.count(),2);
});
// ---- Lost and late connections
await check("typed while the sign-in page is loading: the fields keep it and the button waits",async f=>{
 const {page,state}=f;state.status=401;let arrive;const loaded=new Promise(resolve=>{arrive=resolve;});
 await page.route("**/_next/static/**/*.js*",async route=>{await loaded;await route.continue();});await page.goto(`${origin}/login`,{waitUntil:"commit"});
 const email=page.getByLabel("Email address"),password=page.getByLabel("Password",{exact:true}),go=page.getByRole("button",{name:"Sign in",exact:true});
 await email.fill("alex@accord.test");await password.fill("typed-early");assert.equal(await go.isDisabled(),true);arrive();
 await page.waitForFunction(()=>!document.querySelector("[data-action=primary]").disabled);await page.getByRole("button",{name:"Show password",exact:true}).click();assert.equal(await email.inputValue(),"alex@accord.test");assert.equal(await password.inputValue(),"typed-early");
});
await check("no connection: signing in says so plainly and keeps the email",async f=>{
 const {page,set,state}=f;state.status=401;set("GET /api/auth/managed","offline");await page.goto(`${origin}/envelopes`);await page.getByLabel(/email/i).fill("alex@accord.test");await page.getByLabel("Password",{exact:true}).fill("fictional-value");await page.getByRole("button",{name:"Sign in",exact:true}).click();
 await page.getByText("We couldn’t reach the server. Check your connection and try again.").waitFor();assert.equal(await page.getByLabel(/email/i).inputValue(),"alex@accord.test");
});
for(const [when,message] of [["before sending",offline],["after sending",lost]])await check(`no connection ${when}: a true sentence and the text stays`,async f=>{
 const {page,set,context}=f;await contacts(f);set("POST /api/manage/contacts","offline");await page.getByRole("button",{name:"Add contact"}).click();const dialog=page.getByRole("dialog");await dialog.getByLabel("Contact name").fill("Jo Park");await dialog.getByLabel("Contact email").fill("jo@client.test");await context.setOffline(when==="before sending");await dialog.getByRole("button",{name:"Add contact"}).click();
 await dialog.getByText(message).waitFor();await context.setOffline(false);assert.equal(await dialog.getByLabel("Contact name").inputValue(),"Jo Park");assert.equal(await page.getByText("Failed to fetch").count(),0);
});
for(const action of ["send","void"])await check(`connection lost after ${action}: says it may have happened`,async f=>{
 const {page,set,state}=f;if(action==="void")state.envelopes[0].state="sent";const open=action==="send"?await toSend(f):await drawer(f);set(`POST /api/envelopes/fixture-envelope/${action}`,"offline");
 if(action==="send"){await open.getByRole("button",{name:"Send",exact:true}).click();await open.getByText(lost).waitFor();assert.equal(await open.getByRole("button",{name:"Send",exact:true}).isEnabled(),true);}
 else{const dialog=await part(f,open,"Void envelope","Void this envelope?");await dialog.getByLabel("Reason").fill("Fictional reason");await dialog.getByRole("button",{name:"Void envelope"}).click();await dialog.getByText(lost).waitFor();assert.equal(await dialog.getByLabel("Reason").inputValue(),"Fictional reason");}
 assert.equal(await page.getByText(/Couldn’t save/).count(),0);
});
for(const width of [1440,390])await check(`sign out: a failure says whether the person is still signed in (${width}px)`,async f=>{
 const {page,set,context}=f;await page.goto(`${origin}/team`);await page.getByText("Team members").waitFor();
 if(width===390)await page.getByRole("button",{name:"Toggle menu"}).click();const row=page.locator('[data-ui="user-menu"]').filter({visible:true}),dialog=page.getByRole("dialog",{name:/still signed in|wasn’t confirmed/}),url=page.url();
 set("DELETE /api/auth/managed","offline");await context.setOffline(true);await signOut(page);await dialog.getByText("There is no connection. Check it and try signing out again.").waitFor();assert.equal(await dialog.getByRole("heading").innerText(),"You’re still signed in");await context.setOffline(false);
 await page.waitForTimeout(400);assert.equal(await dialog.evaluate(node=>{const box=node.getBoundingClientRect();return box.left>=0&&box.right<=innerWidth;}),true);if(width===390)for(const button of await dialog.locator("[data-slot=dialog-footer] button").all())assert.ok((await button.boundingBox()).height>=44);
 const hold=gate();set("DELETE /api/auth/managed","offline",{hold});await dialog.getByRole("button",{name:"Try again"}).click();assert.equal(await dialog.getByRole("button",{name:"Signing out…"}).isDisabled(),true);await page.keyboard.press("Escape");await page.waitForTimeout(300);assert.equal(await dialog.count(),1);hold.release();await dialog.getByText("Sign out wasn’t confirmed").waitFor();
 set("DELETE /api/auth/managed",{error:"Fictional."},{status:503});await dialog.getByRole("button",{name:"Try again"}).click();await dialog.getByText("The server couldn’t sign you out. Try again.").waitFor();await dialog.getByRole("button",{name:"Cancel"}).click();await dialog.waitFor({state:"hidden"});assert.equal(page.url(),url);
 await page.waitForFunction(()=>document.activeElement?.getAttribute("data-ui")==="user-menu");assert.equal(await row.evaluate(node=>node===document.activeElement),true);set("DELETE /api/auth/managed",{});await signOut(page);await page.waitForURL("**/login*");
},{width});
await check("no connection: pages, downloads and previews say so plainly",async f=>{
 const {page,set,state}=f;Object.assign(state.envelopes[0],{state:"completed",outputs:[{id:"o1",document_id:"d1",name:"signed.pdf",sha256:"0".repeat(64),size:1,kind:"document"}],documents:[{id:"d1",name:"a.pdf",size:1,geometry:[{x:0,y:0,width:600,height:800}]}]});
 set("GET /api/envelopes/fixture-envelope/outputs","offline");set("GET /api/envelopes/fixture-envelope/documents","offline");const open=await drawer(f);const says="Couldn’t load this. Check your connection and try again.";
 await open.getByRole("button",{name:"View a.pdf"}).click();const view=page.getByRole("dialog",{name:"signed.pdf"});await view.getByText(says).waitFor();await view.getByRole("button",{name:"As sent"}).click();await page.locator(".document-preview").getByText(says).waitFor();await page.keyboard.press("Escape");await page.locator(".document-preview").waitFor({state:"detached"});
 await open.getByRole("button",{name:"Download signed.pdf"}).click();await open.locator("#envelope-documents").getByText(says).waitFor();await open.getByRole("button",{name:"Download signed file"}).click();await open.locator(".envelope-answer").getByText(says).waitFor();
 const evidence=await part(f,open,"Evidence details");await evidence.getByRole("button",{name:"Verify bytes & download"}).click();await evidence.getByText(says).waitFor();
});
await check("saved contacts: Escape closes the list from the moment it is drawn, not the drawer behind it",async f=>{
 const {page,set,state}=f,hold=gate();state.envelopes[0].recipients=[{id:"11111111-1111-4111-8111-111111111111",name:"",email:"",routing_order:1,status:"pending"}];set("GET /api/manage/contacts",[contact],{hold});
 const open=await drawer(f),name=open.getByLabel("Name",{exact:true}).first();await name.pressSequentially(contact.name.slice(0,2));
 // The contacts come after the typing. Escape is pressed as soon as their list is in the page, earlier than any person could.
 await page.evaluate(()=>{window.pressed=0;new MutationObserver((_,watch)=>{if(!document.querySelector("[role=listbox]"))return;watch.disconnect();window.pressed++;document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",code:"Escape",bubbles:true,cancelable:true,composed:true}));}).observe(document.body,{childList:true,subtree:true});});
 hold.release();await page.waitForFunction(()=>window.pressed===1);await page.waitForTimeout(400);
 assert.deepEqual([await open.count(),await page.getByRole("alertdialog").count()],[1,0],"Escape reached the drawer");assert.equal(await page.getByRole("listbox").count(),0,"the list is still open");assert.equal(await name.inputValue(),contact.name.slice(0,2));
});
await check("no answer: times out, says it may be saved and keeps the text",async f=>{
 const {page,set}=f;await page.clock.install();const open=await drawer(f),hold=gate(),title=open.locator("#envelope-title");await title.fill("Fictional kept title");set("PATCH /api/envelopes/fixture-envelope",{},{hold});await page.clock.runFor(1600);await open.getByText("Saving…").waitFor();
 await page.clock.fastForward(61000);await open.getByText("The server took too long to answer. Your change may have been saved, so check before trying again.").waitFor();await open.getByText("Not saved yet.").waitFor();assert.equal(await title.inputValue(),"Fictional kept title");assert.equal(await title.isEnabled(),true);
 hold.release();await page.waitForTimeout(300);assert.equal(await title.inputValue(),"Fictional kept title");await open.getByRole("button",{name:"Try again"}).waitFor();
});
await check("no answer: a large upload is given longer",async f=>{
 const {page,set}=f;await page.clock.install();const open=await drawer(f),hold=gate();set("POST /api/envelopes/fixture-envelope/documents",{},{hold});await open.locator("#pdf-upload").setInputFiles({name:"held.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4")});await page.waitForTimeout(100);
 await page.clock.fastForward(61000);await page.waitForTimeout(200);assert.equal(await open.getByText("took too long",{exact:false}).count(),0);assert.equal(await open.getByRole("button",{name:"Close",exact:true}).isDisabled(),true);await page.clock.fastForward(240000);await open.getByText("The server took too long to answer.",{exact:false}).waitFor();hold.release();
});
// ---- Saved, but the refresh after it failed
await check("saved, refresh failed: the drawer says it was saved",async f=>{
 const {set,state}=f;state.envelopes[0].state="completed";const open=await drawer(f);const dialog=await part(f,open,"Archive","Archive this envelope?");set("GET /api/workspace","offline");await dialog.getByRole("button",{name:"Archive",exact:true}).click();await dialog.waitFor({state:"detached"});await open.getByText("Envelope archived.").waitFor();await open.getByText(saved).waitFor();
 for(const text of [offline,lost])assert.equal(await open.getByText(text).count(),0);
 assert.equal(await open.locator(".envelope-answer").evaluate(node=>{const boxes=[...node.children].filter(child=>child.offsetHeight).map(child=>child.getBoundingClientRect());return boxes[1].top-boxes[0].bottom;}),10);
});
await check("saved, refresh failed: reminder settings close and say they were saved",async f=>{
 const {page,set,state}=f;state.envelopes[0].state="completed";const open=await drawer(f);const dialog=await part(f,open,"Reminders and retention");await dialog.getByLabel("Retention days").fill("90");
 set("GET /api/envelopes/fixture-envelope","offline");await dialog.getByRole("button",{name:"Save",exact:true}).click();await dialog.waitFor({state:"hidden"});await open.getByText(saved).waitFor();await open.getByText("Reminder and retention saved.").waitFor();
});
await check("sent, refresh failed: the envelope is not offered for sending again",async f=>{
 const {set}=f,open=await toSend(f);set("POST /api/envelopes/fixture-envelope/send",{});set("GET /api/envelopes/fixture-envelope","offline");
 await open.getByRole("button",{name:"Send",exact:true}).click();await open.getByRole("heading",{name:"Ready for signing"}).waitFor();await open.getByText(saved).waitFor();for(const name of ["Send","Back","Continue"])assert.equal(await open.getByRole("button",{name,exact:true}).count(),0);
});
await check("voided, replacement failed: says the envelope was voided",async f=>{
 const {page,set,state}=f;state.envelopes[0].state="sent";const open=await drawer(f);const dialog=await part(f,open,"Void envelope","Void this envelope?");await dialog.getByLabel("Reason").fill("Fictional reason");await dialog.getByLabel("Make a corrected copy to send again").click();set("POST /api/envelopes/fixture-envelope/void",()=>{state.envelopes[0].state="voided";return {};});set("POST /api/manage/reissue",{error:"Fictional reissue failure."},{status:503});
 await dialog.getByRole("button",{name:"Void and make a copy"}).click();await dialog.getByText("The envelope was voided, but its replacement wasn’t confirmed. Fictional reissue failure.").waitFor();
 // It can't be voided a second time; the copy is offered on the page instead.
 assert.equal(await dialog.getByRole("button",{name:/^Void/}).count(),0);await dialog.locator("[data-slot=dialog-footer]").getByRole("button",{name:"Close"}).click();await dialog.waitFor({state:"detached"});await open.getByRole("button",{name:"Make a corrected copy"}).waitFor();void page;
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
 const {page,set,state}=f;await contacts(f);await page.getByRole("cell",{name:contact.email,exact:true}).waitFor();state.status=403;await page.evaluate(()=>window.dispatchEvent(new Event("focus")));await page.getByRole("heading",{name:"You no longer have access"}).waitFor();
 assert.equal(await page.getByText(contact.email).count(),0);state.status=200;const hold=gate();set("GET /api/manage/contacts",[contact],{hold});await page.getByRole("button",{name:/again|retry/i}).click();await page.locator(".settings-nav").waitFor();await page.waitForTimeout(300);
 assert.equal(await page.getByText(contact.email).count(),0,"the old list came back after access was lost");hold.release();await page.getByRole("cell",{name:contact.email,exact:true}).waitFor();
 const stored=await page.evaluate(()=>JSON.stringify([{...localStorage},{...sessionStorage}]));for(const text of [contact.name,contact.email,"Fictional"])assert.ok(!stored.includes(text),`browser storage holds ${text}`);
 set("DELETE /api/auth/managed",{});state.status=401;const before=(await f.identity()).sentinel;await signOut(page);await page.waitForURL("**/login*");await page.goBack();await page.getByRole("heading",{name:"Welcome back"}).waitFor();
 assert.notEqual((await f.identity()).sentinel,before,"Back brought the signed-in page back");assert.equal(await page.getByText(contact.email).count(),0);
});
// ---- Private links to copy
const clipboard=page=>page.addInitScript(()=>{window.copied=[];const answer=async items=>{if(window.refuseCopy)throw new DOMException("Refused","NotAllowedError");window.copied.push(await (await items[0].getType("text/plain")).text());};Object.defineProperty(navigator,"clipboard",{value:{write:answer}});});
const fits=async(page,area)=>assert.deepEqual(await area.locator("button:visible,label:visible,input:visible").evaluateAll(all=>all.filter(e=>{const card=e.closest("[data-slot=card],section")?.getBoundingClientRect().right??innerWidth,box=e.getBoundingClientRect();return box.right>card+1||box.right>innerWidth;}).map(e=>e.textContent||e.value)),[],"something is cut off at the right edge");
for(const width of [1440,390])await check(`signing link: copy it, or show it when the browser refuses (${width}px)`,async f=>{
 const {page,set,state}=f,link=`${origin}/sign/${"fictional-link-".repeat(4)}`;await clipboard(page);const envelope=structuredClone(state.envelopes.find(e=>e.id==="fixture-envelope"));set("GET /api/envelopes/fixture-envelope",{...envelope,state:"sent",recipients:[{id:"r1",name:"Avery Morgan",email:"avery@client.test",status:"pending",routing_order:1}]});set("POST /api/manage/copy-signing-link",{url:link});
 await page.goto(`${origin}/envelopes/fixture-envelope`);const copy=page.getByRole("button",{name:/^Copy link for /}).first();await copy.click();await page.getByText(/^Link copied\. Send it only to /).waitFor();assert.deepEqual(await page.evaluate(()=>window.copied),[link]);
 await page.evaluate(()=>{window.refuseCopy=true;});await copy.click();const byHand=page.getByLabel(/didn’t allow copying/);await byHand.waitFor();assert.equal(await byHand.inputValue(),link);await fits(page,page.locator(".envelope-view"));
},{width});
for(const width of [1440,390])await check(`undelivered email: shown by name, sent again or passed on, and only readable for viewers (${width}px)`,async f=>{
 const {page,set,state}=f,link=`${origin}/sign/${"fictional-link-".repeat(4)}`;await clipboard(page);const open=state.envelopes.find(e=>e.id==="fixture-envelope"),person=(id,name,more)=>({id,name,email:`${id}@client.test`,status:"pending",routing_order:1,...more});
 let recipients=[person("avery","Avery Morgan",{mail_problem:"failed"}),person("jordan","Jordan Lee",{mail_problem:"uncertain"}),person("robin","Robin Vale")];const detail=()=>({...structuredClone(open),state:"sent",recipients});set("GET /api/envelopes/fixture-envelope",detail);
 set("POST /api/manage/copy-signing-link",{url:link});const sent=[],hold=gate();set("POST /api/manage/send-again",request=>{sent.push(request.postDataJSON());recipients=recipients.map(r=>r.id==="avery"?{...r,mail_problem:undefined}:r);return {queued:true};},{hold});
 await page.goto(`${origin}/envelopes/fixture-envelope`);const box=page.getByRole("list",{name:"Emails that did not arrive"}),avery=box.getByRole("listitem").filter({hasText:"Avery Morgan"});
 await avery.getByText("The email to Avery Morgan could not be delivered.").waitFor();await box.getByText("We don’t know whether the email to Jordan Lee arrived. Ask them before you send it again.").waitFor();assert.equal(await box.getByText("Robin Vale").count(),0);await fits(page,page.locator(".envelope-view"));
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
 const {page,set,state}=f;await signInAnswers(f);const open=await drawer(f),title=open.locator("#envelope-title");await title.fill("Typed before the session ended");
 state.status=401;set("PATCH /api/envelopes/fixture-envelope",{error:"Sign in to your workspace.",code:"SIGN_IN_REQUIRED"},{status:401});
 const dialog=page.getByRole("dialog",{name:"You were signed out"}),password=dialog.getByLabel("Password",{exact:true});await dialog.getByText("Sign in to continue. Your work is still here.").waitFor();
 assert.equal(await dialog.getByLabel("Email address").inputValue(),"alex@accord.test");await page.waitForFunction(()=>document.activeElement?.id==="session-password");
 await page.keyboard.press("Escape");await page.mouse.click(4,4);await page.evaluate(()=>window.dispatchEvent(new Event("focus")));await page.waitForTimeout(400);assert.equal(await dialog.count(),1);assert.equal(await title.inputValue(),"Typed before the session ended");
 const box=await dialog.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width);
 await password.fill("wrong password");await dialog.getByRole("button",{name:"Show password",exact:true}).click();assert.equal(await password.getAttribute("type"),"text");assert.equal(await password.inputValue(),"wrong password");await dialog.getByRole("button",{name:"Hide password",exact:true}).click();assert.equal(await password.getAttribute("type"),"password");await password.press("Enter");await dialog.getByText(/The email or password is wrong/).waitFor();assert.equal(await password.inputValue(),"");
 state.status=200;const writes=state.saves;await password.fill("a fictional password");await page.keyboard.press("Enter");await dialog.waitFor({state:"hidden"});assert.equal(await title.inputValue(),"Typed before the session ended");
 await page.waitForTimeout(300);assert.equal(f.sent.filter(key=>key.startsWith("PATCH")).length,1,"the draft was saved by itself");assert.equal(state.saves,writes);await open.getByText("You were signed out, so this wasn’t saved. Save it again.").waitFor();await open.getByText("Not saved yet.").waitFor();
 f.answers.delete("PATCH /api/envelopes/fixture-envelope");await open.getByRole("button",{name:"Try again"}).click();await open.getByText("Your draft is saved.").waitFor();assert.equal(state.saves,writes+1);
},{width});
await check("ended session: another person gets a fresh app without the typed text",async f=>{
 const {page,state}=f,asked=[];page.on("dialog",box=>{asked.push(box.type());void box.accept();});await signInAnswers(f,{person:"sam@accord.test"});const open=await drawer(f);
 // Nothing typed reaches the list, so it can only be seen when the app keeps it.
  f.set("PATCH /api/envelopes/fixture-envelope",{error:"Sign in to your workspace.",code:"SIGN_IN_REQUIRED"},{status:401});await open.locator("#envelope-title").fill("Private words");
 state.status=401;await page.evaluate(()=>window.dispatchEvent(new Event("focus")));const dialog=page.getByRole("dialog",{name:"You were signed out"});await dialog.getByLabel("Email address").fill("sam@accord.test");await dialog.getByLabel("Password",{exact:true}).fill("a fictional password");
 state.status=200;state.user="fixture-second-person";const before=(await f.identity()).timeOrigin;await dialog.getByRole("button",{name:"Sign in"}).click();await page.waitForURL(`${origin}/`);await page.locator(".app-sidebar").waitFor();
 assert.notEqual((await f.identity()).timeOrigin,before,"the page was not loaded again");assert.equal(await page.getByText("Private words").count(),0);assert.deepEqual(asked,[]);
});
await check("signing out in one tab clears the others",async f=>{
 const {page,set,context,state}=f;await drawer(f);const second=await context.newPage();await second.goto(`${origin}/envelopes`);await second.locator(".document-link").first().waitFor();
 set("DELETE /api/auth/managed",{});state.status=401;await signOut(second);await page.waitForURL("**/login*");assert.equal(await page.locator(".envelope-drawer").count(),0);await second.close();
});
}finally{await finish();}
}
if(process.argv[1]===fileURLToPath(import.meta.url))await runSavingTests(choice(process.argv[2]));
