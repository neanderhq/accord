// The signer's page: agree at the bottom, fill in on the document, finish. All answers of
// the server are made up; nothing reaches a database.
import { signaturePng,signaturePngAtSize } from "./helpers/signature-image.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";
import { browserChecks, choice, gate, pdf } from "./helpers/browser-checks.mjs";
import { opensAnywhere, wait } from "./helpers/envelopes.mjs";

const token="fictional-signing-token",submit=`POST /api/sign/${token}/submit`,documentPath=`GET /api/sign/${token}/document`,closedLink={error:"Signing is closed for this recipient or envelope.",code:"SIGNING_CLOSED"};
const maybe=/couldn’t confirm your signature, but it may have been recorded/;
const part=(id,type,more)=>({id,documentId:"d1",recipientId:"r1",type,page:0,x:60,y:100,width:160,height:36,required:true,...more});
const paper=(rotation=0)=>({x:0,y:0,width:600,height:800,rotation});
const today=()=>new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
async function pages(count){const file=await PDFDocument.create();for(let page=0;page<count;page++)file.addPage([600,800]).drawText(`Fictional page ${page+1}`,{x:40,y:740});return file.save();}

export async function runSigningTests(options){
const origin=process.env.ACCORD_SIGNING_ORIGIN||process.env.ACCORD_SAVING_ORIGIN||"http://127.0.0.1:56327";
const {check,finish}=await browserChecks(origin,options);
async function signingAnswers({set},{consented=true,fields=[part("f1","text",{required:false})],documents,...more}={}){
 set(`GET /api/sign/${token}`,()=>({branding:{name:"Northstar Studio",color:"#2563eb",logo:null},id:"e1",title:"Fictional agreement",state:"sent",now:new Date().toISOString(),expiresAt:"2026-12-31T00:00:00Z",recipient:{id:"r1",name:"Avery Morgan",email:"avery@client.test",consented},fields,documents:documents??[{id:"d1",name:"a.pdf",sha256:"0",size:1,geometry:[paper()]}],...more}));
 set(documentPath,null,{file:await pdf()});return token;
}
async function signingPage(f,options){await signingAnswers(f,options);await f.page.goto(`${origin}/sign/${token}`);await f.page.getByRole("heading",{name:"Fictional agreement"}).waitFor();await f.page.locator(".document-page[data-drawn]").first().waitFor();return parts(f.page);}
// The page has no links of its own, so this one stands for any way to another page.
const leave=page=>page.evaluate(()=>{const link=document.createElement("a");link.href="/login";document.body.append(link);link.click();link.remove();});
// Locators only, so one set works for the whole check.
const parts=page=>({field:page.locator("#field-f1"),agree:page.getByRole("checkbox",{name:"I agree to use electronic records and signatures"}),go:page.getByRole("button",{name:"Continue",exact:true}),end:page.getByRole("button",{name:"Finish",exact:true}),next:page.getByRole("button",{name:"Next field"}),refuse:page.getByRole("button",{name:"Decline to sign"}),guide:page.getByRole("region",{name:"What to do next"}),dialog:page.getByRole("dialog")});
const locked=async field=>assert.equal(await field.evaluate(node=>node.readOnly||node.getAttribute("aria-disabled")==="true"),true,"a field is open too early");
const free=async field=>assert.equal(await field.evaluate(node=>node.readOnly||node.getAttribute("aria-disabled")==="true"),false,"a field is locked");
const focused=(page,id)=>page.waitForFunction(id=>document.activeElement?.id===id,id);
const signed=page=>page.getByText("Your signature is recorded",{exact:false}).waitFor();
try{
for(const width of [1440,390])await check(`signing: image-prefixed signer and sender text stays literal (${width}px)`,async f=>{
 const {page,set}=f,bodies=[],literal="image:v1: reference";
 set(submit,request=>{bodies.push(request.postDataJSON());return {state:"completed"};});
 const {end}=await signingPage(f,{fields:[part("f1","text",{y:300,width:240}),part("sender","text",{y:400,width:240,value:literal})]});
 assert.equal(await page.locator(".sender-text .answer-ink").textContent(),literal);
 await page.locator("#field-f1").fill(literal);
 assert.equal(await page.locator('.sign-box[data-type="text"] .answer-ink').textContent(),literal);
 assert.equal(await page.locator(".answer-ink image").count(),0);
 await end.click();await signed(page);assert.deepEqual(bodies[0].values,{f1:literal});
},{width});
// ---- The way through
for(const width of [1440,390])await check(`signing: agree, fill in and finish without a second question (${width}px)`,async f=>{
 const {page,set}=f,bodies=[],fields=[part("sign-2","signature",{page:1,y:300}),part("pick","checkbox",{page:1,y:200,width:18,height:18}),part("letters","initials",{x:470,y:60,width:60,height:32}),part("name","name",{page:1,y:260,height:24}),part("day","date",{page:1,x:330,y:300,height:24}),part("sign-3","signature",{page:1,x:330,y:120})];
 set(`POST /api/sign/${token}/consent`,request=>{bodies.push(request.postDataJSON());return {consented:true};});set(submit,request=>{bodies.push(request.postDataJSON());return {state:"part-signed"};});
 await signingAnswers(f,{consented:false,fields,documents:[{id:"d1",name:"a.pdf",sha256:"0",size:1,geometry:[paper(),paper()]}]});set(documentPath,null,{file:await pages(2)});await page.goto(`${origin}/sign/${token}`);
 const {agree,go,end,next,guide,dialog}=parts(page);await page.locator(".document-page[data-drawn]").first().waitFor();
 // Consent stays on the screen, wherever the reader is, and the full words are one press away.
 for(const at of [0,500]){await page.mouse.wheel(0,at);await page.waitForTimeout(200);const box=await page.locator(".signing-consent").boundingBox();assert.ok(box.y+box.height<=961&&box.y>500,"consent is not at the bottom of the screen");}
 await page.getByText("What this means").click();await page.getByText("I agree to review these documents electronically",{exact:false}).waitFor();await page.getByText("What this means").click();
 // Too early: the footer says what comes first.
 await page.locator("#field-letters").click();await page.getByText("Agree here first. Then you can fill in the fields.").waitFor();await focused(page,"electronic-consent");
 await go.click();await page.getByText("Tick the box to agree.").waitFor();assert.equal(bodies.length,0);
 await agree.click();await go.click();await next.waitFor();assert.deepEqual(bodies.pop(),{accepted:true,statement:"I agree to use electronic records and signatures"});assert.equal(await page.locator(".signing-consent").count(),0);
 // Name and date are there already.
 await guide.getByText("2 of 6 done. Next: initials on page 1").waitFor();assert.equal(await page.locator("#field-name").inputValue(),"Avery Morgan");
 if(width===390){const box=await guide.boundingBox();assert.ok(box.y>400&&Math.abs(box.y+box.height-960)<=1,"the bar is not at the bottom of the phone");}
 await next.click();await focused(page,"field-letters");await page.keyboard.press("Enter");await dialog.waitFor();
 // Each kind is asked for on its own, so nothing is shown that this field won't have.
 const initials=dialog.getByRole("textbox",{name:"Initials"}),full=dialog.getByRole("textbox",{name:"Full name"}),fits=async()=>{const inside=await dialog.boundingBox();assert.ok(inside.x>=0&&inside.x+inside.width<=width&&inside.y>=0&&inside.y+inside.height<=960);};
 assert.equal(await initials.inputValue(),"AM");assert.equal(await full.count(),0);await initials.fill("A.M.");await fits();await dialog.getByRole("button",{name:"Use these initials"}).click();await dialog.waitFor({state:"hidden"});
 await focused(page,"field-sign-2");await page.keyboard.press("Enter");await dialog.waitFor();assert.equal(await full.inputValue(),"Avery Morgan");assert.equal(await dialog.getByRole("radio",{name:"Full name"}).isChecked(),true);assert.deepEqual(await dialog.locator(".signature-sample").allTextContents(),["Avery Morgan","A.M."]);await fits();
 await dialog.getByRole("button",{name:"Use this signature"}).click();await dialog.waitFor({state:"hidden"});
 // Made once: every further signature is one press, and each press leads to the next field.
 await focused(page,"field-pick");assert.equal(await dialog.count(),0,"the signature was asked for twice");await page.keyboard.press("Space");await next.click();await focused(page,"field-sign-3");await page.keyboard.press("Enter");
 await guide.getByText("Everything is filled in. By choosing Finish you sign this document.").waitFor();await page.waitForFunction(()=>document.activeElement?.textContent==="Finish");
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await end.click();await signed(page);assert.equal(await dialog.count(),0,"Finish asked a second question");
 assert.deepEqual(bodies[0].values,{"sign-2":"Avery Morgan",pick:true,letters:"A.M.",name:"Avery Morgan",day:today(),"sign-3":"Avery Morgan"});
},{width});
await check("signing: a filled signature opens the dialog again, and a correction is used everywhere",async f=>{
 const {page}=f,{dialog,guide}=await signingPage(f,{fields:[part("f1","signature"),part("f2","signature",{y:300})]}),second=page.locator("#field-f2"),written=field=>field.locator(".answer-ink").textContent();
 await page.locator("#field-f1").click();await dialog.getByRole("textbox",{name:"Full name"}).fill("");await dialog.getByRole("button",{name:"Use this signature"}).click();await dialog.getByText("Type your name.").waitFor();await dialog.getByRole("textbox",{name:"Full name"}).fill("Łukasz");await dialog.getByRole("button",{name:"Use this signature"}).click();await dialog.getByText(/Choose Draw instead/).waitFor();
 await dialog.getByRole("textbox",{name:"Full name"}).fill("A. Morgan");await dialog.getByRole("button",{name:"Use this signature"}).click();await dialog.waitFor({state:"hidden"});await page.locator("#field-f1").click();await dialog.waitFor();
 await dialog.getByRole("button",{name:"Cancel"}).click();await second.click();assert.deepEqual([await written(page.locator("#field-f1")),await written(second)],["A. Morgan","A. Morgan"]);
 await second.click();await dialog.getByRole("textbox",{name:"Full name"}).fill("Avery Morgan");await dialog.getByRole("button",{name:"Use this signature"}).click();await dialog.waitFor({state:"hidden"});assert.deepEqual([await written(page.locator("#field-f1")),await written(second)],["Avery Morgan","Avery Morgan"]);
 await second.click();await dialog.getByRole("button",{name:"Remove from this field"}).click();await guide.getByText("1 of 2 done.",{exact:false}).waitFor();
});
await check("signing: the signature shows the full name or the initials, as chosen",async f=>{
 const {page,set}=f,bodies=[];set(submit,request=>{bodies.push(request.postDataJSON());return {state:"completed"};});
 const {dialog,end}=await signingPage(f,{fields:[part("f1","signature",{y:300}),part("f2","signature"),part("i1","initials",{x:400,width:60})]}),first=page.locator("#field-f1"),ink=field=>page.locator(`#field-${field} .answer-ink`).textContent(),choose=async name=>{await dialog.getByRole("radio",{name}).click();await dialog.getByRole("button",{name:"Use this signature"}).click();await dialog.waitFor({state:"hidden"});};
 await first.click();await choose("Initials");assert.equal(await ink("f1"),"AM");await page.locator("#field-f2").click();await page.locator("#field-i1").click();assert.deepEqual([await ink("f2"),await ink("i1")],["AM","AM"],"asked for the same thing twice");
 // The name and the choice are still there, and a change reaches every field.
 await first.click();assert.equal(await dialog.getByRole("textbox",{name:"Full name"}).inputValue(),"Avery Morgan");assert.equal(await dialog.getByRole("radio",{name:"Initials"}).isChecked(),true);
 await dialog.getByRole("textbox",{name:"Full name"}).fill("Zoë van Dijk");assert.deepEqual(await dialog.locator(".signature-sample").allTextContents(),["Zoë van Dijk","ZVD"]);await choose("Full name");
 assert.deepEqual([await ink("f1"),await ink("f2"),await ink("i1")],["Zoë van Dijk","Zoë van Dijk","ZVD"]);
 // The signature font is there, and the writing stays inside its box.
 assert.equal(await page.evaluate(()=>document.fonts.check("20px 'Mr De Haviland'")&&[...document.fonts].some(font=>font.family.includes("Haviland")&&font.status==="loaded")),true,"the signature font did not load");
 for(const field of ["f1","f2","i1"]){const [box,text]=await page.locator(`#field-${field}`).evaluate(node=>[node.getBoundingClientRect(),node.querySelector("text").getBoundingClientRect()].map(({left,width})=>({left,width})));assert.ok(text.left>=box.left-1&&text.width<box.width+8,`${field} leaves its box`);}
 await end.click();await signed(page);assert.deepEqual(bodies[0].values,{f1:"Zoë van Dijk",f2:"Zoë van Dijk",i1:"ZVD"});
});
for(const width of [1440,1024,820,390,320])await check(`signing: the words stand in the middle, the steps at the left or on a phone above them (${width}px)`,async f=>{
 const {page,set}=f;set(`POST /api/sign/${token}/consent`,()=>({consented:true}));await signingAnswers(f,{consented:false,fields:[part("f1","signature")]});await page.goto(`${origin}/sign/${token}`);const {agree,go,next}=parts(page);await page.locator(".document-page[data-drawn]").first().waitFor();
 const off=()=>page.evaluate(()=>{const middle=document.documentElement.clientWidth/2,items=[...document.querySelectorAll(".signing-steps li")].map(node=>node.getBoundingClientRect()),words=document.createRange();words.selectNodeContents(document.querySelector(".signing-say"));const text=words.getBoundingClientRect();return [innerWidth>640?items[0].left-document.querySelector(".signing-brand").getBoundingClientRect().left:(items[0].left+items.at(-1).right)/2-middle,(text.left+text.right)/2-middle].map(Math.abs);});
 assert.ok((await off()).every(value=>value<=2),`off the middle by ${await off()}`);await agree.click();await go.click();await next.waitFor();const later=await off();assert.ok(later.every(value=>value<=2),`off the middle by ${later}`);
 const [say,button]=[await page.locator(".signing-say").boundingBox(),await next.boundingBox()];assert.ok(width<=640?button.y>=say.y+say.height:button.x>=say.x+say.width,"the button covers the words");
 if(width>640){const steps=await page.locator(".signing-steps li").last().boundingBox();assert.ok(steps.x+steps.width<=say.x&&Math.abs(steps.y+steps.height/2-button.y-button.height/2)<=2,"the steps, the words and the button are not in one row");}
},{width});
for(const width of [1440,820,390,320])await check(`signing: one line says what is next, and the line under the header shows how far (${width}px)`,async f=>{
 const {page}=f,long="Riverbank_Holdings_Consultancy_Agreement_Northwind_Private_Limited copy.pdf",{next,end,guide}=parts(page);
 await signingAnswers(f,{fields:[part("f1","text"),part("f2","text",{y:300})],documents:[{id:"d1",name:long,sha256:"0",size:1,geometry:[paper()]},{id:"d2",name:"annex.pdf",sha256:"0",size:1,geometry:[paper()]}]});await page.goto(`${origin}/sign/${token}`);await next.waitFor();
 const box=locator=>locator.boundingBox(),bar=await box(page.locator(".signing-bar")),far=()=>box(page.locator(".signing-progress"));
 await guide.getByText(`0 of 2 done. Next: text on page 1 of ${long}`).waitFor();assert.ok((await box(page.locator(".signing-say"))).height<30,"the words need more than one line");
 if(width>640){const [button,decline]=[await box(next),await box(page.getByRole("button",{name:"Decline to sign"}))];assert.ok(Math.abs(button.x+button.width-decline.x-decline.width)<=1&&button.y>=decline.y+decline.height,"the button is not under Decline to sign");}
 for(const [id,share] of [["f1",.5],["f2",1]]){await page.locator(`#field-${id}`).fill("Yes");await page.waitForTimeout(400);const line=await far();assert.ok(Math.abs(line.width-width*share)<=1&&Math.abs(line.y+line.height-bar.y-bar.height)<=2,`the line is ${line.width}px wide at ${line.y}px`);}
 await end.or(guide.getByRole("button",{name:"Show document"})).first().waitFor();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"the page is wider than the window");
},{width});
for(const width of [1440,390])await check(`signing: a field is asked for by its name, and the sender's text is there to read (${width}px)`,async f=>{
 const {page,set}=f,bodies=[];set(submit,request=>{bodies.push(request.postDataJSON());return {state:"completed"};});
 const {guide,end}=await signingPage(f,{fields:[part("f1","text",{y:700,height:24,label:"Job title"}),part("f2","checkbox",{y:640,width:18,height:18,label:"I read the terms"}),part("price","text",{y:580,height:24,recipientId:"r2",value:"$5,000"})]});
 await guide.getByText("0 of 2 done. Next: “Job title” on page 1").waitFor();const job=page.getByRole("textbox",{name:"Job title, page 1 of a.pdf, required"});assert.equal(await job.getAttribute("placeholder"),"Job title");
 const price=page.getByRole("img",{name:"$5,000. Filled in by the sender"});await price.waitFor();assert.equal(await price.textContent(),"$5,000");
 if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/named-sign-${width}.png`});
 await job.fill("Łódź");await guide.getByText("Check “Job title” on page 1.",{exact:false}).waitFor();await job.fill("Head of Design");await guide.getByText("Next: “I read the terms” on page 1",{exact:false}).waitFor();
 await page.getByRole("checkbox",{name:"I read the terms, page 1 of a.pdf, required"}).click();await end.click();await signed(page);assert.deepEqual(bodies[0].values,{f1:"Head of Design",f2:true});
},{width});
await check("signing: a drawn signature fits every field and keeps its shape",async f=>{
 const {page,set}=f,bodies=[];set(submit,request=>{bodies.push(request.postDataJSON());return {state:"completed"};});const {dialog,end,field}=await signingPage(f,{fields:[part("f1","signature",{y:300}),part("f2","signature",{width:60,height:50})]});
 await field.click();await dialog.getByRole("tab",{name:"Draw"}).click();await dialog.getByRole("button",{name:"Use this signature"}).click();await dialog.getByText("Draw your signature first.").waitFor();
 const box=await dialog.locator("canvas").boundingBox();await page.mouse.move(box.x+40,box.y+40);await page.mouse.down();await page.mouse.move(box.x+140,box.y+40,{steps:5});await page.mouse.move(box.x+140,box.y+90,{steps:5});await page.mouse.up();
 await dialog.getByRole("button",{name:"Use this signature"}).click();await dialog.waitFor({state:"hidden"});await page.locator("#field-f2").click();await end.click();await signed(page);
 for(const [id,width,height] of [["f1",160,36],["f2",60,50]]){const points=JSON.parse(bodies[0].values[id].slice("drawn:v1:".length)).flat(),wide=points.map(([x])=>x*width),high=points.map(([,y])=>y*height),shape=(Math.max(...wide)-Math.min(...wide))/(Math.max(...high)-Math.min(...high));assert.ok(Math.abs(shape-2)<.15,`${id} is drawn ${shape} times as wide as high`);}
});
await check("signing: the day is the server's, not this device's",async f=>{
 const {page,set}=f,bodies=[];let now="2026-12-28T12:00:00Z",refused=0;
 // The device is years behind.
 await page.clock.install({time:new Date("2023-03-05T12:00:00Z")});set(submit,request=>{bodies.push(request.postDataJSON());return {state:"completed"};});
 await signingAnswers(f,{fields:[part("f1","date")]});const base=f.answers.get(`GET /api/sign/${token}`).value;set(`GET /api/sign/${token}`,()=>({...base(),now}));
 await page.goto(`${origin}/sign/${token}`);const {end}=parts(page);await page.getByText("Dec 28, 2026",{exact:true}).waitFor();assert.equal(await page.locator("input").count(),0,"the date can be typed over");
 // Midnight passed on the server while the page slept.
 now="2026-12-30T12:00:00Z";const recorded=f.answers.get(submit).value;set(submit,()=>{refused++;return {error:"A date on this page is no longer today. Nothing was signed.",code:"DATE_CHANGED"};},{status:400});await end.click();await page.getByText("The day changed while this page was open.",{exact:false}).waitFor();assert.equal(refused,1);await page.getByText("Dec 30, 2026",{exact:true}).waitFor();
 set(submit,recorded);await end.click();await signed(page);assert.equal(bodies[0].values.f1,"2026-12-30");
});
await check("signing: fields sit where they belong on turned pages, and a long file stays light",async f=>{
 const {page,set}=f,file=await PDFDocument.create(),{degrees}=await import("pdf-lib");for(let index=0;index<60;index++)file.addPage([600,800]).setRotation(degrees(index<4?index*90:0));
 await signingAnswers(f,{fields:[0,1,2,3].map(index=>part(`f${index}`,"checkbox",{page:index,x:60,y:100,width:30,height:20})),documents:[{id:"d1",name:"a.pdf",sha256:"0",size:1,geometry:Array.from({length:60},(_,index)=>paper(index<4?index*90:0))}]});set(documentPath,null,{file:await file.save()});await page.goto(`${origin}/sign/${token}`);await page.locator(".document-page[data-drawn]").first().waitFor();
 // The same lower left corner of the unturned page, clockwise around the shown one.
 for(const [index,left,top] of [[0,.1,.85],[1,.125,.1],[2,.85,.125],[3,.85,.85]]){const seen=await page.locator(`#field-f${index}`).evaluate(node=>{const at=node.getBoundingClientRect(),sheet=node.closest(".document-page").getBoundingClientRect();return [(at.left-sheet.left)/sheet.width,(at.top-sheet.top)/sheet.height];});assert.ok(Math.abs(seen[0]-left)<.01&&Math.abs(seen[1]-top)<.01,`page ${index+1}: ${seen}`);}
 for(let turn=0;turn<12;turn++){await page.mouse.wheel(0,4000);await page.waitForTimeout(60);}await page.waitForTimeout(600);
 const drawn=await page.locator(".document-page canvas").evaluateAll(all=>all.filter(canvas=>canvas.width>300||canvas.height>150).length);assert.ok(drawn>0&&drawn<10,`${drawn} pages are kept in memory`);
});
await check("signing: the keyboard reaches every step, and Enter moves on",async f=>{
 const {page}=f,{field,end,guide}=await signingPage(f,{fields:[part("f1","text",{y:300}),part("f2","text",{y:200})]});await guide.getByRole("button",{name:"Next field"}).focus();await page.keyboard.press("Enter");await focused(page,"field-f1");await page.keyboard.type("First");await page.keyboard.press("Enter");await focused(page,"field-f2");await page.keyboard.type("Second");await page.keyboard.press("Enter");
 await page.waitForFunction(()=>document.activeElement?.textContent==="Finish");assert.equal(await end.isEnabled(),true);assert.equal(await field.inputValue(),"First");
});
// ---- What is sent, lost or refused
for(const width of [1440,390])await check(`signing: declining is aligned, and locked while sending (${width}px)`,async f=>{
 const {page,set}=f,{refuse,dialog}=await signingPage(f);await refuse.click();await dialog.getByLabel("Reason").fill("Fictional reason");await page.waitForTimeout(400);
 const seen=await dialog.evaluate(node=>{const title=getComputedStyle(node.querySelector("[data-slot=dialog-title]").parentElement).textAlign,box=node.getBoundingClientRect(),buttons=[...node.querySelectorAll("[data-slot=dialog-footer] button")].map(button=>({text:button.textContent,...button.getBoundingClientRect().toJSON()}));return {title,box:box.toJSON(),buttons,inside:box.left>=0&&box.right<=innerWidth&&box.bottom<=innerHeight};});
 assert.equal(seen.title,"left");assert.equal(seen.inside,true);assert.deepEqual(seen.buttons.map(button=>button.text),["Keep reading","Decline"]);const [cancel,confirm]=seen.buttons;assert.equal(cancel.top,confirm.top);assert.ok(cancel.right<=confirm.left);assert.ok(Math.abs(seen.box.right-confirm.right-25)<=1,"the action is not at the right edge");for(const button of seen.buttons)assert.ok(button.height>=44,`${button.text} is ${button.height}px high`);
 const hold=gate();set(`POST /api/sign/${token}/decline`,{error:"Fictional signing failure."},{hold,status:503});await dialog.getByRole("button",{name:"Decline",exact:true}).click();await page.waitForTimeout(100);await page.keyboard.press("Escape");await page.mouse.click(4,4);await page.waitForTimeout(300);assert.equal(await dialog.count(),1,"the dialog closed while sending");
 for(const button of ["Keep reading","Close"])assert.equal(await dialog.getByRole("button",{name:button,exact:true}).isDisabled(),true);hold.release();await dialog.getByText("Fictional signing failure.").waitFor();await dialog.getByRole("button",{name:"Keep reading"}).click();await dialog.waitFor({state:"hidden"});
},{width});
await check("signing: everything is locked while the signature is sent",async f=>{
 const {page,set}=f,{field,refuse}=await signingPage(f),hold=gate();await field.fill("Avery");set(submit,{error:"Fictional signing failure."},{hold,status:503});await page.getByRole("button",{name:"Finish"}).click();const busy=page.getByRole("button",{name:"Signing…"});await busy.waitFor();
 assert.equal(await busy.isDisabled(),true);assert.equal(await refuse.isDisabled(),true);await locked(field);hold.release();await page.getByText("Fictional signing failure.").waitFor();await free(field);assert.equal(await field.inputValue(),"Avery");
});
await check("signing: leaving waits for the signature, and a lost answer can be checked safely",async f=>{
 const {page,set}=f,{end}=await signingPage(f),bodies=[],hold=gate();set(submit,request=>{bodies.push(request.postDataJSON());return {state:"completed"};},{hold});const asked=[];page.on("dialog",box=>{asked.push(box.type());void box.dismiss();});
 await end.click();await page.waitForTimeout(100);await page.reload({timeout:1500}).catch(()=>{});assert.deepEqual(asked,["beforeunload"]);
 set(submit,"offline");hold.release();await signed(page);assert.equal(bodies.length,1);await page.reload();await end.waitFor();assert.deepEqual(asked,["beforeunload"]);
 const keys=[];page.on("request",request=>{if(request.url().endsWith("/submit"))keys.push(request.postDataJSON());});await end.click();await page.getByText(maybe).waitFor();
 set(submit,{state:"completed",idempotent:true});await end.click();await signed(page);assert.equal(keys.length,2);assert.deepEqual(keys[0],keys[1],"the second try sent something else");
});
await check("signing: a lost decline or consent says so, and links wait",async f=>{
 const {page,set}=f,hold=gate(),{agree,go,refuse,dialog}=await signingPage(f,{consented:false});set(`POST /api/sign/${token}/consent`,"offline",{hold});await agree.click();await go.click();
 await leave(page);await page.waitForTimeout(400);assert.ok(page.url().endsWith(token),"the page left while consent was being recorded");hold.release();await page.getByText(/couldn’t confirm that your consent was recorded/).waitFor();
 set(`POST /api/sign/${token}/decline`,"offline");await refuse.click();await dialog.getByLabel("Reason").fill("Fictional reason");await dialog.getByRole("button",{name:"Decline",exact:true}).click();await dialog.getByText(/your decline may have been recorded/).waitFor();
});
await check("signing: the expiry reads like every other date",async f=>{
 await signingPage(f);await f.page.getByText(/ · Expires Dec 3[01], 2026 at \d{1,2}:\d\d [AP]M$/).waitFor();
});
await check("signing: after a lost signature the fields wait until the server settles it",async f=>{
 const {page,set,context}=f,{field,end,refuse}=await signingPage(f),locks=page.getByText("Your answers are locked until we know",{exact:false});
 await field.fill("First value");set(submit,undefined,{status:504});await end.click();await page.getByText(maybe).waitFor();
 // Nothing that leaves the first attempt open may call it unsaved.
 await context.setOffline(true);set(submit,"offline");await end.click();await page.waitForTimeout(200);await page.getByText(maybe).waitFor();await context.setOffline(false);
 set(submit,{error:"Fictional busy server.",code:"BUSY"},{status:503});await end.click();await page.waitForTimeout(200);await page.getByText(maybe).waitFor();assert.equal(await page.getByText(/Couldn’t save/).count(),0);
 await locks.waitFor();await locked(field);assert.equal(await refuse.isDisabled(),true);
 // A refusal that proves nothing was recorded opens the fields again.
 set(submit,{error:"Fictional field problem.",code:"FIELDS_REQUIRED"},{status:400});await end.click();await page.getByText("Fictional field problem.").waitFor();await free(field);assert.equal(await field.inputValue(),"First value");assert.equal(await refuse.isEnabled(),true);
 // Lost again, and the link closed meanwhile.
 set(submit,undefined,{status:504});await end.click();await page.getByText(maybe).waitFor();set(submit,closedLink,{status:410});await end.click();await page.getByText(/Your signature may have been recorded before it closed/).waitFor();assert.equal(await locks.count(),0,"the closed link still asks to check again");await locked(field);
});
await check("signing: a refusal that proves nothing was signed says so and unlocks the fields",async f=>{
 const {page,set}=f,{field,end}=await signingPage(f);await field.fill("Avery Morgan");
 for(const [status,code,error] of [[429,"CODE_LOCKED","Fictional locked access code."],[500,"INTEGRITY_FAILED","Fictional failed file check."]]){
  set(submit,undefined,{status:503});await end.click();await page.getByText(/may have been recorded/).waitFor();
  set(submit,{error,code},{status});await end.click();await page.getByText(error).waitFor();assert.equal(await page.getByText(/may have been recorded/).count(),0);await free(field);
 }
});
await check("signing: consent and Finish wait while a decline is unanswered",async f=>{
 const {page,set}=f,{agree,go,refuse,dialog}=await signingPage(f,{consented:false});await agree.click();assert.equal(await go.isEnabled(),true);
 const lose=async()=>{await refuse.click();await dialog.getByLabel("Reason").fill("Fictional reason");set(`POST /api/sign/${token}/decline`,"offline");await dialog.getByRole("button",{name:"Decline",exact:true}).click();await dialog.getByText(/your decline may have been recorded/).waitFor();await page.keyboard.press("Escape");await dialog.waitFor({state:"hidden"});};
 await lose();assert.equal(await go.isDisabled(),true);assert.equal(await agree.isDisabled(),true);
 page.on("dialog",box=>void box.accept());const {field}=await signingPage(f);await lose();await locked(field);assert.equal(await page.getByRole("button",{name:"Finish"}).count(),0);await page.getByText("We don’t know yet whether your decline was recorded.",{exact:false}).waitFor();
});
// ---- Nobody signs a document that was never on their screen
for(const width of [1440,390])await check(`signing: opens once the document is on screen, and Decline is always there (${width}px)`,async f=>{
 const {page,set}=f,hold=gate(),{agree,go,field,refuse,dialog,end}=parts(page);await signingAnswers(f,{consented:false});set(documentPath,null,{file:await pdf(),hold});set(`POST /api/sign/${token}/consent`,{consented:true});
 await page.goto(`${origin}/sign/${token}`);await page.getByRole("heading",{name:"Fictional agreement"}).waitFor();await page.waitForTimeout(500);
 for(const button of [agree,go])assert.equal(await button.isDisabled(),true,"consent was open before the document");await locked(field);assert.equal(await end.count(),0);
 await page.getByText("“a.pdf” is loading. You can agree once it is on screen.").waitFor();await refuse.click();await dialog.getByRole("button",{name:"Keep reading"}).click();
 hold.release();await agree.click();await go.click();await field.fill("Avery Morgan");assert.equal(await page.getByText(/is loading/).count(),0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.equal(await end.isEnabled(),true);
},{width});
await check("signing: a document that can’t load says so and can be tried again",async f=>{
 const {page,set}=f,{end,field}=parts(page),again=page.getByRole("button",{name:"Try again"});await signingAnswers(f);set(documentPath,"offline");await page.goto(`${origin}/sign/${token}`);
 await page.getByText("“a.pdf” couldn’t be shown, so you can’t sign yet.").waitFor();assert.equal(await end.count(),0);
 set(documentPath,null,{file:Buffer.from("not a document")});await again.click();await page.getByText("This document couldn’t be shown.",{exact:true}).waitFor();assert.equal(await end.count(),0);
 set(documentPath,null,{file:await pdf()});await again.click();await end.waitFor();assert.equal(await again.count(),0);await free(field);
});
await check("signing: with several documents every one has to be on screen first, and nothing typed is lost",async f=>{
 const {page}=f,{end,guide}=parts(page),name=page.locator("#field-f1"),place=page.locator("#field-f2"),file=await pages(2);
 await signingAnswers(f,{fields:[part("f1","text"),part("f2","text",{documentId:"d2",page:1})],documents:[{id:"d1",name:"a.pdf",sha256:"0",size:1,geometry:[paper(),paper(),paper()]},{id:"d2",name:"annex.pdf",sha256:"0",size:1,geometry:[paper(),paper()]}]});f.set(documentPath,null,{file:await pages(3)});
 let annex="held",release,opened=0;const answer=new Promise(resolve=>{release=resolve;});await f.context.route(`**/api/sign/${token}/document?file=d2`,async route=>{opened++;if(annex==="held")await answer;if(annex==="failing")return route.fulfill({status:503,json:{error:"Fictional busy server."}});await route.fulfill({contentType:"application/pdf",body:Buffer.from(file)});});
 await page.goto(`${origin}/sign/${token}`);await page.locator(".document-page[data-drawn]").first().waitFor();await name.fill("Avery Morgan");await locked(place);assert.equal(opened,0,"a document that was not looked at counts as opened");
 await guide.getByText("1 of 2 done. Next: text on page 2 of annex.pdf").waitFor();await guide.getByRole("button",{name:"Next field"}).click();await page.waitForTimeout(700);await locked(place);
 annex="failing";release();await guide.getByText("“annex.pdf” couldn’t be shown, so you can’t sign yet. What you filled in is still here.").waitFor();assert.equal(await name.inputValue(),"Avery Morgan");await free(name);
 annex="ready";await page.getByRole("button",{name:"Try again"}).click();await page.locator("#document-d2 .document-page[data-drawn]").first().waitFor();await guide.getByRole("button",{name:"Next field"}).click();await page.waitForTimeout(700);await place.fill("Harbour");await end.waitFor();assert.equal(await name.inputValue(),"Avery Morgan");
});
await check("signing: a document without fields has to be looked at before Finish",async f=>{
 const {page}=f,{end,guide}=await signingPage(f,{fields:[part("f1","text",{required:false})],documents:[{id:"d1",name:"a.pdf",sha256:"0",size:1,geometry:[paper(),paper(),paper()]},{id:"d2",name:"terms.pdf",sha256:"0",size:1,geometry:[paper()]}]});
 await guide.getByText("Look at “terms.pdf” before you finish.").waitFor();assert.equal(await end.count(),0);await guide.getByRole("button",{name:"Show document"}).click();await end.waitFor();
});
await check("signing: leaving asks once something is filled in, and not after signing",async f=>{
 const {page,set}=f,{field,end}=await signingPage(f),asked=[];page.on("dialog",box=>{asked.push([box.type(),box.message()]);void box.dismiss();});
 await page.reload();await field.waitFor();assert.deepEqual(asked,[],"an untouched page asked");await page.locator(".document-page[data-drawn]").waitFor();
 await field.fill("Avery Morgan");await page.reload({timeout:1500}).catch(()=>{});assert.deepEqual(asked.map(([type])=>type),["beforeunload"]);
 await leave(page);await page.waitForTimeout(400);assert.deepEqual(asked[1],["confirm","Leave without signing? What you filled in will be lost."]);assert.ok(page.url().endsWith(token));assert.equal(await field.inputValue(),"Avery Morgan");
 set(submit,{state:"completed"});await end.click();await signed(page);await page.reload();assert.equal(asked.length,2,"a signed page asked");
});
for(const width of [1440,390])await check(`signing: an answer that can’t be printed says so while typing (${width}px)`,async f=>{
 const {page}=f,{field,end,guide}=await signingPage(f,{fields:[part("f1","text")]}),warning=page.locator("#problem-f1");
 await field.fill("Unit 14, Harbour Business Park");await end.waitFor();await field.fill("word ".repeat(80).trim());await warning.getByText(/^This answer is too long for its space in the document\. Shorten it by about \d+ characters\.$/).waitFor();assert.equal(await field.getAttribute("aria-invalid"),"true");assert.equal(await end.count(),0);
 const box=await warning.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width);await guide.getByRole("button",{name:"Next field"}).click();await focused(page,"field-f1");
 await field.fill("Łódź");await warning.getByText("Use Western European characters.",{exact:false}).waitFor();assert.equal(await end.count(),0);await field.fill("Unit 14, Harbour Business Park");await end.waitFor();assert.equal(await warning.count(),0);
},{width});
await check("signing: a first refusal reads as before, and a lost decline explains a closed link",async f=>{
 const {page,set,context}=f,{end,refuse,dialog}=await signingPage(f),send=dialog.getByRole("button",{name:"Decline",exact:true}),decline=`POST /api/sign/${token}/decline`;
 set(submit,closedLink,{status:410});await end.click();await page.getByText(closedLink.error).waitFor();
 await refuse.click();await dialog.getByLabel("Reason").fill("Fictional reason");set(decline,"offline");await send.click();await dialog.getByText(/your decline may have been recorded/).waitFor();
 await context.setOffline(true);await send.click();await page.waitForTimeout(200);await dialog.getByText(/your decline may have been recorded/).waitFor();await context.setOffline(false);set(decline,closedLink,{status:410});await send.click();await dialog.getByText(/Your decline may have been recorded\. Ask the sender/).waitFor();
});
// ---- Around the page
const copied=await pdf(),digest=createHash("sha256").update(copied).digest("hex"),sheet=(n=1)=>Array.from({length:n},()=>({x:0,y:0,width:612,height:792,rotation:0}));
for(const [width,dark] of [[1440,false],[390,false],[320,true]])for(const asSent of [true,false])await check(`${asSent?"a copy without signing":"the finished files"}: says what it is, every document opens from its card and downloads beside it (${width}px${dark?", dark":""})`,async f=>{
 const {page,set}=f,read=[];set(`GET /api/complete/${token}`,()=>({title:"Fictional agreement",sender:"Alex Rivera",asSent,outputs:asSent?[{id:"d1",name:"Agreement.pdf",kind:"sent_pdf",sha256:digest,size:copied.length,geometry:sheet()}]
  :[{id:"d1",name:"Agreement-signed.pdf",kind:"signed_pdf",sha256:digest,size:copied.length,geometry:sheet()},{id:"d2",name:"certificate-of-completion.pdf",kind:"certificate",sha256:digest,size:copied.length,geometry:sheet()},{id:"d3",name:"completion-receipt.json",kind:"receipt",sha256:"0".repeat(64),size:1200}]}));
 await page.route("**/api/complete/*?file=*",route=>{read.push(new URL(route.request().url()).searchParams.get("for"));return route.fulfill({contentType:"application/pdf",body:Buffer.from(copied)});});
 await page.goto(`${origin}/complete/${token}`);if(asSent)await page.getByText("Alex Rivera sent these documents to be signed. This is your copy, before anyone’s signature. You don’t have to do anything.",{exact:false}).waitFor();
 const name=asSent?"Agreement.pdf":"Agreement-signed.pdf",cards=page.locator(".file-tiles>li"),card=cards.filter({hasText:name});await card.waitFor();if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/copy-page-${asSent?"sent":"done"}-${width}.png`});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await opensAnywhere(page,card,name);assert.ok(read.length>0&&read.every(use=>use==="view"));
 read.length=0;const [download]=await Promise.all([page.waitForEvent("download"),card.getByRole("button",{name:`Download ${name}`}).click()]);assert.equal(download.suggestedFilename(),name);await card.getByText("Checked and saved").waitFor();assert.deepEqual(read,[null]);assert.equal(await page.locator(".document-preview").count(),0);
 if(!asSent){await opensAnywhere(page,cards.filter({hasText:"Certificate of completion"}),"Certificate of completion");assert.equal(await cards.filter({hasText:"Completion receipt"}).locator(".lucide-eye").count(),0);await cards.filter({hasText:"Completion receipt"}).getByRole("button").click();await page.getByText("File integrity mismatch. Download stopped.").waitFor();}
 await page.getByText("Fingerprints of the files (SHA-256)").click();await page.getByText(digest,{exact:false}).first().waitFor();
},{width,dark,touch:width<500});
await check("public signing: the one-time email link waits for its answer",async f=>{
 const {page,set}=f,path="/start/verify/fictional-verify-token",hold=gate();await signingAnswers(f);set("POST /api/public-signing/verify/fictional-verify-token",{path:"/sign/fictional-signing-token"},{hold});const asked=[];page.on("dialog",box=>{asked.push(box.type());void box.accept();});
 await page.goto(origin+path);await page.getByRole("button",{name:"Continue to signing"}).click();assert.equal(await page.locator("[data-ui=auth-brand] a,a[data-ui=auth-brand]").count(),0);await page.waitForTimeout(500);assert.equal(new URL(page.url()).pathname,path,"the page left before its answer");
 hold.release();await page.waitForURL("**/sign/fictional-signing-token");await page.getByRole("heading",{name:"Fictional agreement"}).waitFor();assert.deepEqual(asked,[],"opening the document asked whether to leave");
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
await check("public signing: a closed link says the person may already have signed",async f=>{
 const {page,set}=f;await signingAnswers(f);set(`GET /api/sign/${token}`,{error:"Signing is closed for this recipient or envelope.",code:"SIGNING_CLOSED"},{status:410});await page.goto(`${origin}/sign/${token}`);await page.getByText("You may already have signed it.",{exact:false}).waitFor();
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
 await signingPage(f);await page.waitForFunction(()=>{const canvas=document.querySelector(".document-page[data-drawn] canvas");if(!canvas||canvas.width<=500)return false;const data=canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data;for(let index=0;index<data.length;index+=4)if(data[index]<200&&data[index+3]>0)return true;return false;});
 assert.ok(workers>0,"the PDF worker did not run");assert.equal(await page.locator(".document").getByRole("alert").count(),0);
});
await check("documents: a slow one keeps loading, a silent one stops",async f=>{
 const {page}=f,bytes=[...await pdf()];await page.clock.install();
 await page.addInitScript(()=>{const real=window.fetch;window.fetch=(path,init)=>{if(!String(path).includes("/document?"))return real(path,init);window.opened=(window.opened??0)+1;return Promise.resolve(new Response(new ReadableStream({start(controller){window.part=controller;init.signal.addEventListener("abort",()=>{try{controller.error(new DOMException("Stopped","AbortError"));}catch{}});}})));};});
 await signingAnswers(f);await page.goto(`${origin}/sign/${token}`);await page.waitForFunction(()=>window.part);const frame=page.locator(".document"),size=Math.ceil(bytes.length/4);
 for(let part=0;part<4;part++){await page.clock.fastForward(50000);await page.evaluate(values=>window.part.enqueue(new Uint8Array(values)),bytes.slice(part*size,(part+1)*size));await page.waitForTimeout(50);}
 assert.equal(await frame.getByRole("alert").count(),0);await page.evaluate(()=>window.part.close());await page.locator(".document-page[data-drawn]").waitFor();
 await page.reload();await page.waitForFunction(()=>window.part);await page.evaluate(()=>window.part.enqueue(new Uint8Array([1])));await page.waitForTimeout(50);await page.clock.fastForward(61000);await frame.getByText("This is taking too long to load.",{exact:false}).waitFor();
});
// ---- Uploaded signature: the same fictional flow, with no database or external calls.
for(const width of [1440,1280,390,320])await check(`signing: uploaded image preview, explicit apply, replacement and cancellation (${width}px)`,async f=>{
 const {page,set}=f,bodies=[],{dialog,end}=await signingPage(f,{fields:[part("f1","signature"),part("f2","signature",{y:200})]});
 set(submit,request=>{bodies.push(request.postDataJSON());return {state:"completed"};});
 const field=page.locator("#field-f1"),image=()=>field.locator("image"),input=()=>dialog.getByLabel("Upload your signature"),choose=(buffer,mimeType="image/png",name="fictional-signature.png")=>input().setInputFiles({name,mimeType,buffer});
 await field.click();await dialog.getByRole("tab",{name:"Upload",exact:true}).click();
 await dialog.getByText("PNG or JPEG, up to 128 KiB",{exact:false}).waitFor();await dialog.getByText("No picture selected.").waitFor();
 const button=dialog.getByRole("button",{name:"Choose a file",exact:true});await button.focus();
 const [chooser]=await Promise.all([page.waitForEvent("filechooser"),page.keyboard.press("Enter")]);await chooser.setFiles({name:"too-large.png",mimeType:"image/png",buffer:Buffer.alloc(128*1024+1)});
 await dialog.getByRole("alert").getByText("This file is too large. Choose a PNG or JPEG up to 128 KiB (131,072 bytes).").waitFor();
 await choose(Buffer.from("not PNG"));await dialog.getByRole("alert").getByText("This picture couldn’t be read.",{exact:false}).waitFor();
 await choose(signaturePng(2049,1));await dialog.getByRole("alert").getByText("Choose a picture no larger than 2048 × 2048 pixels.").waitFor();
 // Hold the decoder to observe loading and cancellation without a late apply.
 await page.evaluate(()=>{const decode=Image.prototype.decode;Image.prototype.decode=function(){const ready=decode.call(this);return this.src.startsWith("blob:")&&window.holdSignatureDecode?ready.then(()=>new Promise(resolve=>window.releaseSignatureDecode=resolve)):ready;};window.holdSignatureDecode=true;});
 await choose(signaturePngAtSize(128*1024));await dialog.getByRole("status").getByText("Preparing preview…").waitFor();assert.equal(await dialog.getByRole("button",{name:"Use this signature"}).isDisabled(),true);
 await page.waitForFunction(()=>window.releaseSignatureDecode);await page.evaluate(()=>{window.holdSignatureDecode=false;window.releaseSignatureDecode();});
 await dialog.getByRole("img",{name:"signature preview"}).waitFor();assert.equal(await image().count(),0,"selection applied before Use");
 await dialog.getByRole("button",{name:"Cancel",exact:true}).click();await focused(page,"field-f1");assert.equal(await image().count(),0);
 await field.click();await dialog.getByRole("tab",{name:"Upload",exact:true}).click();await choose(signaturePng());await dialog.getByRole("img",{name:"signature preview"}).waitFor();
 const use=dialog.getByRole("button",{name:"Use this signature",exact:true}),bounds=await use.boundingBox();assert.ok(bounds.x>=0&&bounds.x+bounds.width<=width&&bounds.y+bounds.height<=page.viewportSize().height,"primary action is outside viewport");
 await page.waitForTimeout(500);
 const active=await dialog.getByRole("tab",{name:"Upload",exact:true}).boundingBox(),highlight=await dialog.locator("[data-slide-mark]").boundingBox();assert.ok(Math.abs(active.x-highlight.x)<2,"tab highlight does not match Upload");
 if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/signature-upload-${width}.png`});
 await use.click();await image().waitFor();const first=await image().getAttribute("href");
 await page.locator("#field-f2").click();await page.locator("#field-f2 image").waitFor();
 await field.click();await dialog.getByRole("img",{name:"signature preview"}).waitFor();
 // Replacement stays in the dialog until explicit Use, including JPEG conversion.
 const jpeg=await page.evaluate(()=>{const canvas=document.createElement("canvas");canvas.width=80;canvas.height=40;const c=canvas.getContext("2d");c.fillStyle="white";c.fillRect(0,0,80,40);c.fillStyle="black";c.fillRect(4,4,15,30);return canvas.toDataURL("image/jpeg").split(",")[1];});
 await choose(Buffer.from(jpeg,"base64"),"image/jpeg","fictional.jpg");await dialog.getByRole("img",{name:"signature preview"}).waitFor();assert.equal(await image().getAttribute("href"),first);
 await use.click();await page.waitForFunction(old=>document.querySelector("#field-f1 image")?.getAttribute("href")!==old,first);
 assert.equal(await image().getAttribute("href"),await page.locator("#field-f2 image").getAttribute("href"));
 await field.click();await choose(signaturePng());await dialog.getByRole("img",{name:"signature preview"}).waitFor();await page.keyboard.press("Escape");await focused(page,"field-f1");
 await end.click();await signed(page);assert.equal(bodies.length,1);assert.match(bodies[0].values.f1,/^image:v1:data:image\/png;base64,/);assert.equal(bodies[0].values.f1,bodies[0].values.f2);assert.ok(Buffer.byteLength(JSON.stringify(bodies[0]))<1024*1024);
},{width,height:width===1280?800:960});
await check("signing: uploaded initials survive typing a signature, and changing to Draw replaces only signatures",async f=>{
 const {page}=f,{dialog}=await signingPage(f,{fields:[part("f1","initials"),part("f2","signature",{y:200})]});
 await page.locator("#field-f1").click();await dialog.getByRole("tab",{name:"Upload",exact:true}).click();
 await dialog.getByLabel("Upload your initials").setInputFiles({name:"fictional-initials.png",mimeType:"image/png",buffer:signaturePng()});
 await dialog.getByRole("img",{name:"initials preview"}).waitFor();await dialog.getByRole("button",{name:"Use these initials"}).click();
 const initials=await page.locator("#field-f1 image").getAttribute("href");
 await page.locator("#field-f2").click();await dialog.getByRole("button",{name:"Use this signature"}).click();assert.equal(await page.locator("#field-f2 text").textContent(),"Avery Morgan");
 await page.locator("#field-f2").click();await dialog.getByRole("tab",{name:"Draw",exact:true}).click();
 const pad=await dialog.getByRole("img",{name:"Draw your signature here"}).boundingBox();await page.mouse.move(pad.x+20,pad.y+20);await page.mouse.down();await page.mouse.move(pad.x+120,pad.y+70,{steps:8});await page.mouse.up();
 await dialog.getByRole("button",{name:"Use this signature"}).click();await page.locator("#field-f2 polyline").waitFor();assert.equal(await page.locator("#field-f2 image").count(),0);assert.equal(await page.locator("#field-f1 image").getAttribute("href"),initials);
});
// ---- Before the document
for(const [code,title,text] of [["WAITING_FOR_RECIPIENT","It is not your turn yet","Somebody else signs first."],["CODE_LOCKED","Signing is locked","Ask the sender for a new code."]])await check(`signing: ${title.toLowerCase()}, without a field for a code`,async f=>{
 const {page,set}=f;set(`GET /api/sign/${token}`,{error:text,code},{status:409});await page.goto(`${origin}/sign/${token}`);await page.getByRole("heading",{name:title}).waitFor();await page.getByText(text).waitFor();assert.equal(await page.getByLabel("Access code").count(),0);
 await signingAnswers(f);await page.getByRole("button",{name:"Check again"}).click();await page.getByRole("heading",{name:"Fictional agreement"}).waitFor();
});
await check("signing: the logo leads nowhere, before and after the code",async f=>{
 const {page,set}=f;set(`GET /api/sign/${token}`,{error:"Enter the code.",code:"CODE_REQUIRED"},{status:401});await page.goto(`${origin}/sign/${token}`);await page.getByRole("heading",{name:"Enter your access code"}).waitFor();assert.equal(await page.locator("a").count(),0);await signingAnswers(f);await page.getByLabel("Access code",{exact:true}).fill("fixture-code");await page.getByRole("button",{name:"Continue"}).click();await page.getByRole("heading",{name:"Fictional agreement"}).waitFor();assert.equal(await page.locator("a[href^='/']").count(),0);
});
await check("signing: letters that can’t be typed are named while typing",async f=>{
 const {page}=f,{dialog}=await signingPage(f,{fields:[part("f1","signature")]});await page.locator("#field-f1").click();await dialog.getByRole("textbox",{name:"Full name"}).fill("Дана");await dialog.getByText("Choose Draw instead.",{exact:false}).waitFor();await dialog.getByRole("textbox",{name:"Full name"}).fill("Dana");await dialog.getByText("Choose Draw instead.",{exact:false}).waitFor({state:"detached"});
});
for(const width of [1440,390,320])await check(`signing: zoom keeps the spot and the bar, and two fingers still work (${width}px)`,async f=>{
 const {page,set}=f;await signingAnswers(f,{fields:[part("f1","text",{y:600})]});set(documentPath,null,{file:await pages(2)});set(`GET /api/sign/${token}`,()=>({branding:{name:"Northstar Studio",color:"#2563eb",logo:null},id:"e1",title:"Fictional agreement",state:"sent",now:new Date().toISOString(),expiresAt:"2026-12-31T00:00:00Z",recipient:{id:"r1",name:"Avery Morgan",email:"avery@client.test",consented:true},fields:[part("f1","text",{y:600})],documents:[{id:"d1",name:"a.pdf",sha256:"0",size:1,geometry:[paper(),paper()]}]}));
 await page.goto(`${origin}/sign/${token}`);await page.locator(".document-page[data-drawn]").first().waitFor();const zoom=page.getByRole("group",{name:"Zoom"}),sheet=()=>page.locator(".document-page").first().boundingBox(),before=await sheet(),middle=box=>(480-box.y)/box.height,was=middle(before);
 for(const _ of [1,2,3])await zoom.getByRole("button",{name:"Zoom in"}).click();await page.waitForFunction(width=>document.querySelector(".document-page").getBoundingClientRect().width>width*1.9,before.width);if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/zoom-sign-${width}.png`});
 const now=await sheet();assert.ok(Math.abs(middle(now)-was)<.05,`what was in the middle moved away: ${was} and ${middle(now)}`);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,"the bar scrolls away sideways");
 for(const area of [zoom,page.locator(".signing-bar")]){const box=await area.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width&&box.y>=0&&box.y<300,"the bar or the zoom control left the screen");}
 await page.locator("#field-f1").fill("Typed while larger");assert.equal(await page.locator("#field-f1").inputValue(),"Typed while larger");assert.doesNotMatch(await page.locator("meta[name=viewport]").getAttribute("content"),/user-scalable|maximum-scale/);assert.equal(await page.locator(".signing-documents").evaluate(node=>["auto","manipulation"].includes(getComputedStyle(node).touchAction)),true);
 await zoom.getByRole("button",{name:/Back to 100%/}).click();await page.waitForFunction(width=>Math.abs(document.querySelector(".document-page").getBoundingClientRect().width-width)<1,before.width);
},{width});
}finally{await finish();}
}
if(process.argv[1]===fileURLToPath(import.meta.url))await runSigningTests(choice(process.argv[2]));
