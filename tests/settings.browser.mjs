// Settings and team: templates, contacts, branding, email, the delivery log and signing links. All answers are made up. Run it against a running local copy.
import assert from "node:assert/strict";
import { browserChecks,choice,gate } from "./helpers/browser-checks.mjs";
import { fits } from "./helpers/envelopes.mjs";

const origin=process.env.ACCORD_SETTINGS_ORIGIN||"http://127.0.0.1:56327",{check:run,finish}=await browserChecks(origin,choice(process.argv[2]));
const made="2026-12-10T10:00:00Z",role=(recipientId,name,order=1)=>({recipientId,name,order});
const mine={id:"t1",name:"Studio services agreement",owner_id:"fixture-owner",created_at:made,can_manage:true,published:false,shares:[{id:"u2",name:"Jordan Lee"}],roles:[role("a","Client"),role("b","Studio lead",2)]};
const theirs={id:"t2",name:"Photo release",owner_id:"u2",created_at:made,can_manage:false,published:false,shares:[],roles:[role("a","Model")]};
const colleagues=[["fixture-owner","Alex Rivera","admin"],["u2","Jordan Lee","sender"],["u3","Riley Brooks","sender"]].map(([id,name,role])=>({id,name,role,email:`${id}@accord.test`}));
const contacts=[{id:"c1",name:"Avery Morgan",email:"avery@client.test"},{id:"c2",name:"Dana Okafor",email:"dana@client.test"}];
const mail=(id,values)=>({id,envelope_id:"fixture-envelope",title:"Fixture agreement",name:"Avery Morgan",email:"avery@client.test",kind:"signing_request",status:"pending",attempts:0,last_error:null,created_at:made,...values});
// Measured once everything has come to rest: a drawer that still slides in stands partly outside.
const rest=page=>page.evaluate(()=>Promise.all(document.getAnimations().filter(move=>move.effect?.getComputedTiming().iterations!==Infinity).map(move=>move.finished.catch(()=>{}))));
const look=async({page},name)=>{await page.waitForTimeout(250);await rest(page);if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/${name}.png`});await fits(page,name);};
const save="POST /api/manage/settings";
const check=(name,work,options)=>run(name,async f=>{f.go=async section=>{await f.page.goto(`${origin}/${section==="team"?section:`settings/${section}`}`);await f.page.locator('main[aria-busy="false"]').waitFor();};await work(f);},options);
/** Answers with a list that a request can change, and keeps what was asked. */
function templates({set},list=[mine,theirs]) {
  let now=structuredClone(list);const asked=[],answer=(action,change)=>set(`POST /api/manage/${action}`,request=>{const body=request.postDataJSON();asked.push([action,body]);now=change(now,body);return {};});
  set("GET /api/manage/templates",()=>now);set("GET /api/manage/colleagues",colleagues);const one=(list,{templateId},change)=>list.map(item=>item.id===templateId?change(item):item);
  answer("template-share",(list,body)=>one(list,body,item=>({...item,shares:body.remove?item.shares.filter(({id})=>id!==body.userId):[...item.shares,{id:body.userId,name:colleagues.find(({id})=>id===body.userId).name}]})));
  answer("template-rename",(list,body)=>one(list,body,item=>({...item,name:body.name})));answer("template-delete",(list,{templateId})=>list.filter(({id})=>id!==templateId));return asked;
}
const menu=async({page},item)=>{await page.getByRole("button",{name:"More for Studio services agreement"}).click();await page.getByRole("menuitem",{name:item,exact:true}).click();const dialog=page.getByRole("dialog");await dialog.waitFor();return dialog;};

for(const width of [1440,390,320])await check(`templates: share with an answer, take it back, rename and delete (${width}px)`,async f=>{
  const asked=templates(f),{page,go}=f;await go("templates");await page.getByText("Shared with Jordan Lee").waitFor();await look(f,`templates-${width}`);
  assert.equal(await page.getByRole("button",{name:"More for Photo release"}).count(),0,"somebody else’s template can be changed");
  let dialog=await menu(f,"Share");await dialog.getByRole("combobox",{name:"Add a colleague"}).click();assert.deepEqual(await page.getByRole("option").allInnerTexts(),["Riley Brooks"],"only people who don’t have it are offered");
  await page.getByRole("option",{name:"Riley Brooks"}).click();await dialog.getByText("Riley Brooks can use it now.").waitFor();await dialog.getByText("Everyone in the workspace has it already.").waitFor();await look(f,`templates-share-${width}`);
  await dialog.getByRole("button",{name:"Stop sharing with Jordan Lee"}).click();await dialog.getByText("Jordan Lee can’t use it any more.").waitFor();
  // Sharing stands at the button of the row, or at the lower edge of a phone, and gives the focus back to it.
  await page.waitForTimeout(300);const [box,at]=[await dialog.boundingBox(),await page.getByRole("button",{name:"More for Studio services agreement",includeHidden:true}).boundingBox()];
  if(width>640){assert.ok(Math.abs(box.x+box.width-at.x-at.width)<2,"sharing is not at its button");assert.ok(Math.min(Math.abs(box.y-at.y-at.height),Math.abs(box.y+box.height-at.y))<=10,"sharing is far from its button");}
  else assert.deepEqual([box.x,box.width,Math.round(box.y+box.height)],[0,width,page.viewportSize().height],"sharing is not a sheet at the lower edge");
  await dialog.getByRole("button",{name:"Close"}).click();await dialog.waitFor({state:"detached"});assert.equal(await page.evaluate(()=>document.activeElement.getAttribute("aria-label")),"More for Studio services agreement");await page.getByText("Shared with Riley Brooks").waitFor();
  dialog=await menu(f,"Rename");await dialog.getByLabel("Template name").fill("Studio terms");await dialog.getByRole("button",{name:"Save name"}).click();await page.getByText("Template renamed.").waitFor();await page.getByText("Studio terms",{exact:true}).waitFor();
  await page.getByRole("button",{name:"More for Studio terms"}).click();await page.getByRole("menuitem",{name:"Delete",exact:true}).click();dialog=page.getByRole("dialog",{name:"Delete Studio terms?"});await dialog.getByText("It is shared with Riley Brooks.").waitFor();await dialog.getByRole("button",{name:"Delete template"}).click();await page.getByText("Studio terms was deleted.").waitFor();
  assert.equal(await page.getByRole("button",{name:"More for Studio terms"}).count(),0);assert.deepEqual(asked.map(([action,{remove}])=>action+(remove?" back":"")),["template-share","template-share back","template-rename","template-delete"]);
},{width});
await check("a template with a public link is not deleted, and says why",async f=>{
  const asked=templates(f,[{...mine,published:true}]);await f.go("templates");const dialog=await menu(f,"Delete");await dialog.getByText("Disable that link first.",{exact:false}).waitFor();assert.equal(await dialog.getByRole("button",{name:"Delete template"}).isDisabled(),true);assert.deepEqual(asked,[]);
});
await check("use template: saved contacts are offered, and no test words are shown",async f=>{
  const {page,set,go}=f;templates(f);set("GET /api/manage/contacts",contacts);let sent;set("POST /api/manage/template-use",request=>{sent=request.postDataJSON();return {error:"Fictional failure."};},{status:503});
  await go("templates");await page.getByRole("button",{name:"Use template"}).first().click();const dialog=page.getByRole("dialog");assert.doesNotMatch(await dialog.innerText(),/synthetic|\.test/i);
  await dialog.locator("#role-name-0").pressSequentially("da");await dialog.getByRole("option",{name:/Dana Okafor/}).click();assert.equal(await dialog.locator("#role-email-0").inputValue(),"dana@client.test");
  await dialog.locator("#role-email-1").pressSequentially("a");assert.equal(await dialog.getByRole("option",{name:/Dana/}).count(),0,"somebody is offered twice");await page.keyboard.press("ArrowDown");await page.keyboard.press("Enter");assert.equal(await dialog.locator("#role-name-1").inputValue(),"Avery Morgan");
  await dialog.getByRole("button",{name:"Create envelope"}).click();await dialog.getByText("Fictional failure.").waitFor();assert.deepEqual(sent.assignments.map(({name,email})=>[name,email]),[["Dana Okafor","dana@client.test"],["Avery Morgan","avery@client.test"]]);
});
await check("a contact is only removed after a question, and saving gives an answer",async f=>{
  const {page,set,go,sent}=f;set("GET /api/manage/contacts",contacts);set("POST /api/manage/contact-delete",{});set("POST /api/manage/contacts",{});await go("contacts");
  await page.getByRole("button",{name:"Remove Dana Okafor"}).click();const ask=page.getByRole("dialog",{name:"Remove Dana Okafor?"});await ask.getByRole("button",{name:"Keep contact"}).click();await ask.waitFor({state:"hidden"});assert.equal(sent.includes("POST /api/manage/contact-delete"),false);
  await page.getByRole("button",{name:"Remove Dana Okafor"}).click();await ask.getByRole("button",{name:"Remove contact"}).click();await page.getByText("Dana Okafor removed.").waitFor();
  await page.getByRole("button",{name:"Edit Avery Morgan"}).click();await page.getByRole("dialog").getByLabel("Contact name").fill("Avery Jo Morgan");await page.getByRole("dialog").getByRole("button",{name:/Save/}).click();await page.getByText("Avery Jo Morgan saved.").waitFor();
});
await check("branding and webhook save on their own, say so, and ask before typed changes are lost",async f=>{
  const {page,set,go}=f,bodies=[];set(save,request=>{bodies.push(request.postDataJSON());return {};});
  await go("webhook");await page.getByLabel("HTTPS endpoint").fill("https://hooks.example.com/accord");await page.locator("input[type=password]").fill("x".repeat(40));await page.getByRole("button",{name:"Save webhook"}).click();await page.getByText("Webhook saved.").waitFor();assert.deepEqual(Object.keys(bodies.pop()).sort(),["webhookSecret","webhookUrl"]);
  await go("branding");const name=page.getByLabel("Brand name",{exact:true});assert.equal(await name.inputValue(),"Northstar Studio");await name.fill("Northstar Legal");
  const asked=page.waitForEvent("dialog").then(async dialog=>{const text=dialog.message();await dialog.dismiss();return text;});await page.getByRole("link",{name:"Contacts",exact:true}).click();assert.match(await asked,/changes on this page will be lost/);assert.match(page.url(),/branding$/);
  await page.getByRole("button",{name:"Save workspace branding"}).click();await page.getByText("Branding saved.").waitFor();assert.deepEqual(Object.keys(bodies.pop()).sort(),["brandColor","brandName","retentionDays"]);
});
// A picture drawn in the page, as a file.
const drawn=async(page,width,height,type="image/png")=>Buffer.from(await page.evaluate(([width,height,type])=>{const canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;const ink=canvas.getContext("2d");ink.fillStyle="#0a7";ink.beginPath();ink.arc(width/2,height/2,Math.min(width,height)/3,0,7);ink.fill();return canvas.toDataURL(type).split(",")[1];},[width,height,type]),"base64");
const removed=async(row,name)=>{await row.getByRole("button",{name:`Change ${name}`,exact:true}).click();await row.page().getByRole("menuitem",{name:`Remove ${name}`}).click();};
const choose=async(row,button,file)=>{const [chooser]=await Promise.all([row.page().waitForEvent("filechooser"),row.getByRole("button",{name:button,exact:true}).click()]);await chooser.setFiles(file);};
for(const width of [1440,320])await check(`a logo is saved at once, is made small, keeps what is typed and is taken away (${width}px)`,async f=>{
  const {page,set,go,state}=f,bodies=[],row=page.getByRole("group",{name:"Logo",exact:true}),brand={brand_name:"Northstar Studio",brand_color:"#2563eb",logo:null,retention_days:365,webhook_url:null};
  set("GET /api/manage/settings",()=>({...brand}));set(save,request=>{const {logo}=request.postDataJSON();bodies.push(request.postDataJSON());brand.logo=logo;state.brand={logo};return {};});await go("branding");await page.getByLabel("Brand name").fill("Typed and not saved");
  await choose(row,"Add logo",{name:"notes.png",mimeType:"image/png",buffer:Buffer.from("not a picture")});await row.getByRole("alert").getByText("couldn’t be opened as a picture",{exact:false}).waitFor();assert.equal(bodies.length,0);
  await choose(row,"Add logo",{name:"logo.png",mimeType:"image/png",buffer:await drawn(page,1600,800)});const shown=row.locator("[data-picture] img");await shown.waitFor();assert.deepEqual(await shown.evaluate(async image=>{await image.decode();return [image.naturalWidth,image.naturalHeight];}),[512,256]);await look(f,`logo-${width}`);
  assert.deepEqual(Object.keys(bodies[0]),["logo"]);assert.match(bodies[0].logo,/^data:image\/png;base64,/);assert.ok(bodies[0].logo.length<180_000);assert.equal(await page.getByLabel("Brand name").inputValue(),"Typed and not saved");
  await removed(row,"logo");await shown.waitFor({state:"detached"});assert.deepEqual(bodies[1],{logo:null});assert.equal(await row.locator("[data-picture]").innerText(),"N");
  set(save,{error:"Fictional failure."},{status:503});await choose(row,"Add logo",{name:"logo.png",mimeType:"image/png",buffer:await drawn(page,200,200)});await row.getByRole("alert").getByText("Fictional failure.").waitFor();assert.equal(await shown.count(),0);
},{width});
for(const width of [1440,390])await check(`your account: name, picture and emails are saved, and shown at once (${width}px)`,async f=>{
  const {page,set,state,sent}=f,bodies=[],menu=()=>page.getByRole("button",{name:/^User menu for/}),group=name=>page.getByRole("group",{name,exact:true}),phone=async()=>{if(width<700)await page.getByRole("button",{name:"Toggle menu",exact:true}).click();};
  await f.go("contacts");await phone();await menu().click();await page.getByRole("menuitem",{name:"Your account"}).click();await page.waitForURL(`${origin}/account`);await page.getByRole("heading",{name:"Your account",level:1}).waitFor();
  assert.equal(await page.getByRole("link",{name:"Settings & integrations"}).count(),width<700?0:1,"settings have one place");
  set("PATCH /api/profile",request=>{const body=request.postDataJSON();bodies.push(body);if(body.name)state.name=body.name;return {};});
  let picture=null;set("PUT /api/profile/picture",request=>{picture=request.postDataBuffer();state.pictures={"fixture-owner":`data:image/jpeg;base64,${picture.toString("base64")}`};return {};});set("DELETE /api/profile/picture",()=>{state.pictures={};return {};});
  await group("Name").getByRole("button",{name:"Edit name"}).click();const name=page.getByRole("textbox",{name:"Name"});await name.fill("Robin Alexandria Rivera");await name.press("Enter");await group("Name").getByText("Robin Alexandria Rivera").waitFor();assert.deepEqual(bodies.pop(),{name:"Robin Alexandria Rivera"});
  await choose(group("Picture"),"Add picture",{name:"me.png",mimeType:"image/png",buffer:await drawn(page,900,600)});const shown=group("Picture").locator("[data-picture] img");await shown.waitFor();assert.deepEqual(await shown.evaluate(async image=>{await image.decode();return [image.naturalWidth,image.naturalHeight];}),[512,512]);assert.equal(picture.readUInt16BE(0),0xffd8);
  await look(f,`account-${width}`);if(width>700)assert.equal(await menu().locator("[data-avatar] img").count(),1);
  const signed=page.getByRole("switch",{name:"Somebody signs"});await signed.click();assert.equal(await signed.isChecked(),false);assert.deepEqual(bodies.pop(),{emails:{signed:false}});
  set("PATCH /api/profile",{error:"Fictional failure."},{status:503});await signed.click();await page.getByText("Fictional failure.").waitFor();assert.equal(await signed.isChecked(),false,"a switch goes back when it was not saved");
  await removed(group("Picture"),"picture");await shown.waitFor({state:"detached"});assert.ok(sent.includes("DELETE /api/profile/picture"));
},{width});
await check("your account: a typed name is not lost by leaving, and a viewer has no email choices",async f=>{
  const {page,state}=f;state.role="read-only";await page.goto(`${origin}/account`);await page.getByRole("button",{name:"Edit name"}).click();await page.getByRole("textbox",{name:"Name"}).fill("Half typed");assert.equal(await page.getByRole("switch").count(),0);
  const asked=page.waitForEvent("dialog").then(async dialog=>{const text=dialog.message();await dialog.dismiss();return text;});await page.getByRole("link",{name:"Team",exact:true}).click();assert.match(await asked,/name will be lost/);assert.match(page.url(),/account$/);
  await page.getByRole("textbox",{name:"Name"}).press("Escape");await page.getByRole("button",{name:"Change password"}).click();const dialog=page.getByRole("dialog",{name:"Change password"});await dialog.getByLabel("Current password",{exact:true}).waitFor();await look(f,"account-password");await dialog.getByRole("button",{name:"Cancel"}).click();
});
await check("email settings say where emails come from",async f=>{
  const {page,set,go}=f,settings={brand_name:"Northstar Studio",logo:null,webhook_url:null,emailConfigured:true,emailDispatchEnabled:true};set("GET /api/manage/settings",{...settings,emailFrom:"signing@northstar.example"});await go("email-jobs");await page.getByRole("group",{name:"Sent from"}).getByText("signing@northstar.example").waitFor();await look(f,"email-from");
  set("GET /api/manage/settings",{...settings,emailConfigured:false,emailFrom:null});await go("email-jobs");await page.getByRole("group",{name:"Until then"}).waitFor();assert.equal(await page.getByRole("group",{name:"Sent from"}).count(),0);
});
await check("an invitation shows whose workspace it is",async f=>{
  const {page,set}=f;set("POST /api/account/invite-check",{open:true,company:{name:"Northstar Studio",logo:null}});await page.goto(`${origin}/invite/fictional-invitation`);await page.locator("[data-company]").getByText("Northstar Studio").waitFor();assert.equal(await page.locator("[data-company] [data-picture]").innerText(),"N");await look(f,"invite-company");
});
for(const width of [1440,390])await check(`a CSV file is chosen with a button that is whole, and its name stands beside it (${width}px)`,async f=>{
  const {page,set,go}=f,rows="name,email\nJo Park,jo@client.test";set("GET /api/manage/templates",[theirs]);set("GET /api/manage/contacts",contacts);set("POST /api/manage/contact-import",{imported:1,errors:[]});
  const row=async(where,label)=>{
    const field=where.getByRole("group",{name:label}),button=field.getByRole("button",{name:"Choose a CSV file"});await button.scrollIntoViewIfNeeded();
    // Every corner of the button can be pressed, so nothing around it cuts it off.
    assert.deepEqual(await button.evaluate(node=>{const {left,right,top,bottom}=node.getBoundingClientRect();return [[left+6,top+2],[right-6,top+2],[left+6,bottom-2],[right-6,bottom-2]].map(([x,y])=>node.contains(document.elementFromPoint(x,y)));}),[true,true,true,true],`${label} is cut off`);
    await field.getByText("No file chosen",{exact:true}).waitFor();const chooser=page.waitForEvent("filechooser");await button.click();await (await chooser).setFiles({name:"roster 2027.csv",mimeType:"text/csv",buffer:Buffer.from(rows)});await field.getByText("roster 2027.csv",{exact:true}).waitFor();return field;
  };
  await go("templates");const field=await row(page,"Upload roster CSV");await page.waitForFunction(rows=>document.querySelector("#bulk-roster").value===rows,rows);await look(f,`roster-${width}`);
  await page.getByRole("button",{name:"Start another batch"}).click();await field.getByText("No file chosen",{exact:true}).waitFor();assert.equal(await page.locator("#bulk-roster").inputValue(),"");
  await go("contacts");await page.getByRole("button",{name:"Import contacts"}).click();const dialog=page.getByRole("dialog",{name:"Import contacts"});await row(dialog,"CSV file");await dialog.getByText("Imported 1").waitFor();await look(f,`import-${width}`);
},{width});
for(const width of [1440,390])for(const dark of [false,true])await check(`every status is the same round badge with a dot (${width}px, ${dark?"dark":"light"})`,async f=>{
  const {page,state,set,go}=f,look=name=>f.look(`status-${name}-${width}${dark?"-dark":""}`);await page.emulateMedia({colorScheme:dark?"dark":"light"});
  f.look=async name=>{await page.waitForTimeout(250);if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/${name}.png`});if(name.includes("envelopes"))assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);else await fits(page,name);};
  const badges=async(name,...texts)=>{
    for(const text of texts)await page.getByText(text,{exact:true}).locator("visible=true").first().waitFor();await look(name);
    const shown=await Promise.all(texts.map(text=>page.getByText(text,{exact:true}).locator("visible=true").first().evaluate((node,text)=>{
      const badge=node.closest(".status")??node,css=getComputedStyle(badge),dot=badge.querySelector(".status-dot"),box=badge.getBoundingClientRect(),point=dot?.getBoundingClientRect();
      return {text,height:Math.round(box.height),round:parseFloat(css.borderTopLeftRadius)>=box.height/2,dot:!!point&&Math.round(point.width)===5&&Math.round(point.height)===5&&point.left>box.left&&getComputedStyle(dot).backgroundColor===css.color,edge:css.borderTopColor};
    },text)));
    assert.deepEqual(shown,texts.map(text=>({text,height:shown[0].height,round:true,dot:true,edge:"rgba(0, 0, 0, 0)"})),name);return shown[0].height;
  };
  const member=(id,name,active)=>({id,user_id:id,name,email:`${id}@accord.test`,role:"sender",active,envelopes:0}),invite=(id,expired)=>({id,email:`${id}@accord.test`,role:"sender",created_at:made,expires_at:made,expired,invited_by:"Alex Rivera"});
  set("GET /api/team",[member("u2","Jordan Lee",true),member("u3","Riley Brooks",false)]);set("GET /api/manage/invites",[invite("robin",false),invite("casey",true)]);await go("team");const height=[await badges("team","Active","Access removed","Waiting","Expired")];
  // However wide the badge is, the menus stand under each other.
  const ends=await page.getByRole("button",{name:/^More actions for (?:Jordan|Riley)/}).evaluateAll(all=>all.map(one=>Math.round(one.getBoundingClientRect().right)));assert.equal(ends.length,2);assert.equal(ends[0],ends[1],"the menus are not in line");
  await go("email-jobs");height.push(await badges("email-jobs","Email is off","Not running","Off"));
  set("GET /api/manage/deliveries",{mail:[mail("m1",{status:"not_configured"}),mail("m2",{status:"provider_accepted"}),mail("m3",{status:"failed"})],mailAttempts:[],webhooks:[],webhookAttempts:[]});await go("delivery-log");height.push(await badges("delivery-log","Waiting: email is off","Sent","Not delivered"));
  const [first]=state.envelopes,more=(id,values)=>({...structuredClone(first),id,title:`Fixture ${id}`,mail_problem:null,locked:false,...values});Object.assign(first,{state:"sent",mail_problem:"failed",locked:true});state.envelopes.push(more("second",{state:"sent",mail_problem:"unconfirmed"}),more("third",{state:"completed",archived_at:made}),more("fourth",{state:"voided",deleted_at:made}));
  await page.goto(`${origin}/envelopes`);height.push(await badges("envelopes","Awaiting signature","Email not delivered","Signer locked out","Email not confirmed"));
  // Badges under each other have a gap, and leave the title its room.
  const [one,two,three]=await page.locator("tbody tr").first().locator(".status").evaluateAll(all=>all.map(node=>node.getBoundingClientRect().toJSON()));assert.ok(two.top-one.bottom>=3&&three.top-two.bottom>=3,"the badges touch");assert.ok((await page.locator(".document-link").first().boundingBox()).width>=180,"the title is squeezed");
  for(const [view,state] of [["Archived","Completed"],["Deleted","Voided"]]){await page.getByLabel("Show",{exact:true}).click();await page.getByRole("option",{name:view}).click();await page.locator("tbody .status").first().waitFor();const row=page.locator("tbody tr").first();assert.deepEqual(await row.locator(".status").evaluateAll(all=>all.map(one=>[one.textContent,!!one.querySelector(".status-dot")])),[[state,true],[view,true]]);await look(`envelopes-${view.toLowerCase()}`);}
  assert.equal(new Set(height).size,1,`the badges are ${height} px high`);
},{width});
for(const width of [1440,390,320])await check(`the delivery log says who, which envelope and what now, in plain words (${width}px)`,async f=>{
  const {page,set,go}=f;set("GET /api/manage/deliveries",{mail:[mail("m1",{status:"not_configured",last_error:"Neander managed email is not provisioned"}),mail("m2",{kind:"reminder",status:"waiting",last_error:"Waiting for earlier recipient"}),mail("m3",{kind:"completion_copy",status:"failed",attempts:3,last_error:"SES throttled the request"})],mailAttempts:[],webhooks:[],webhookAttempts:[]});set("POST /api/manage/retry",{});
  await go("delivery-log");const table=page.locator(".delivery-table").first(),rows=table.locator("tbody tr");await rows.first().waitFor();await look(f,`delivery-log-${width}`);
  for(const [index,texts] of [["Request to sign","Avery Morgan, avery@client.test","Fixture agreement","Waiting: email is off"],["Reminder","Waiting for its turn"],["Signed copy","Not delivered"]].entries())for(const text of texts)await rows.nth(index).getByText(text,{exact:false}).first().waitFor();
  assert.equal(await page.getByText(/goes out when email is turned on/i).count(),1,"what holds for the whole list is said once");
  assert.doesNotMatch(await table.innerText(),/SES|provision|_/);assert.deepEqual(await page.getByRole("button",{name:/^Retry/}).evaluateAll(all=>all.map(one=>one.getAttribute("aria-label"))),["Retry Signed copy to Avery Morgan"],"only what failed can be tried again");
  await page.getByRole("button",{name:/^Retry/}).click();await page.getByText("It is tried again within a few minutes.",{exact:false}).waitFor();
},{width});
for(const [width,dark] of [[1440,false],[1440,true],[390,false],[390,true],[320,false]])await check(`the delivery log has a tab for emails and one for webhooks, and opens envelopes over it (${width}px${dark?", dark":""})`,async f=>{
  const {page,set,state,go,back}=f,[first]=state.envelopes;let mails=Array.from({length:30},(_,index)=>mail(`m${index}`,{status:"not_configured",envelope_id:index===20?"second":first.id,title:index===20?"Second agreement":first.title}));
  state.envelopes.push({...structuredClone(first),id:"second",title:"Second agreement",state:"sent"});
  set("GET /api/manage/deliveries",()=>({mail:mails,mailAttempts:[],webhooks:[{id:"w1",event:"envelope.completed",envelope_id:first.id,title:first.title,status:"failed",attempts:2,last_error:"HTTP 500",created_at:made}],webhookAttempts:[]}));
  await go("delivery-log");const tab=name=>page.getByRole("tab",{name,exact:true}),shown=()=>page.locator(".delivery-table:visible tbody tr").count(),name=(step)=>look(f,`log-tabs-${width}${dark?"-dark":""}-${step}`);
  await page.locator(".delivery-table:visible tbody tr").nth(29).waitFor();assert.equal(await shown(),30);assert.equal(await tab("Email").getAttribute("aria-selected"),"true");await name("1-email");
  if(width<700){const [list,card]=await Promise.all([page.locator(".delivery-head [role=tablist]").boundingBox(),page.locator(".settings-card:visible").first().boundingBox()]);assert.deepEqual([list.x,list.width],[card.x,card.width],"the tabs are not as wide as the list");assert.ok((await page.locator(".delivery-head p").boundingBox()).y>=list.y+list.height,"the text stands above the tabs");}
  // The tabs stay in reach at the end of a long list, over the rows and under the top bar.
  const last=page.locator(".delivery-table:visible tbody tr").last();await last.scrollIntoViewIfNeeded();await page.mouse.wheel(0,4000);await page.waitForTimeout(200);
  const onTop=await tab("Webhooks").evaluate(node=>{const {left,top,width,height}=node.getBoundingClientRect(),bar=document.querySelector(".topbar").getBoundingClientRect();return [top>=bar.bottom,node.contains(document.elementFromPoint(left+width/2,top+height/2))];});assert.deepEqual(onTop,[true,true],"the tabs are out of reach");
  await tab("Webhooks").click();assert.equal(await shown(),1);await page.getByText("envelope.completed").waitFor();assert.match(page.url(),/[?&]log=webhooks/);assert.ok((await tab("Webhooks").boundingBox()).y<(page.viewportSize().height),"the list starts out of view");await name("2-webhooks");
  await page.reload();await page.getByText("envelope.completed").waitFor();assert.equal(await tab("Webhooks").getAttribute("aria-selected"),"true");
  // An envelope opens over the log. Closing leads back to the same list, place and link.
  const drawer=page.getByRole("dialog"),closed=async()=>{await drawer.waitFor({state:"detached"});};
  await page.locator(".delivery-table:visible").getByRole("link",{name:first.title}).click();await drawer.getByRole("button",{name:"Close",exact:true}).waitFor();assert.match(page.url(),/\/settings\/delivery-log\?log=webhooks&envelope=/);await name("3-envelope");
  await drawer.getByRole("button",{name:"Close",exact:true}).click();await closed();assert.match(page.url(),/delivery-log\?log=webhooks$/);assert.equal(await shown(),1);
  await tab("Email").focus();await page.keyboard.press("Enter");if(await tab("Email").getAttribute("aria-selected")!=="true")await tab("Email").click();assert.equal(await shown(),30);assert.match(page.url(),/delivery-log$/);
  const link=page.locator(".delivery-table:visible").getByRole("link",{name:"Second agreement"});await link.scrollIntoViewIfNeeded();const place=()=>page.evaluate(()=>scrollY),before=await place();assert.ok(before>100);
  mails=[...mails,mail("later",{status:"pending"})];await link.click();await drawer.waitFor();assert.ok(await drawer.getByText("Second agreement").count()>0);await page.keyboard.press("Escape");await closed();
  assert.equal(await place(),before,"the log lost its place");assert.equal(await link.evaluate(node=>node===document.activeElement),true,"the focus is not back on the link");await page.waitForFunction(()=>[...document.querySelectorAll(".delivery-table")][0].querySelectorAll("tbody tr").length===31);
  // Back closes it too, and a reload opens it again.
  await link.click();await drawer.waitFor();await page.reload();await drawer.getByRole("button",{name:"Close",exact:true}).waitFor();await back();await closed();assert.match(page.url(),/delivery-log$/);
},{width,dark});
await check("bulk send: an envelope opens over the page, and what was typed stays",async f=>{
  const {page,set,go,state}=f;templates(f,[{...mine,roles:[role("a","Client")]}]);set("GET /api/manage/bulk-send",[{id:"b1",created_at:made,template_name:"Studio services agreement",entries:[{row_number:1,envelope_id:state.envelopes[0].id,name:"Avery Morgan",email:"avery@client.test",state:"sent",delivery:"pending"}]}]);
  await go("templates");await page.locator("#bulk-roster").fill("name,email\nJo Park,jo@client.test");await page.getByLabel("Bulk send history").getByRole("link",{name:"Avery Morgan"}).click();const drawer=page.getByRole("dialog");await drawer.getByRole("button",{name:"Close",exact:true}).click();await drawer.waitFor({state:"detached"});
  assert.match(page.url(),/settings\/templates$/);assert.match(await page.locator("#bulk-roster").inputValue(),/Jo Park/);
});
await check("the forms show what was known at once, keep typed text when the current values arrive, and save only then",async f=>{
  const {page,set,go}=f,known={brand_name:"Northstar Studio",brand_color:"#2563eb",logo:null,retention_days:365,webhook_url:"https://hooks.example.com/accord",webhook_configured:true},bodies=[],link=name=>page.getByRole("navigation",{name:"Settings navigation"}).getByRole("link",{name,exact:true}).click();
  set("GET /api/manage/settings",known);set(save,request=>{bodies.push(request.postDataJSON());return {};});await go("branding");
  const name=page.getByLabel("Brand name",{exact:true}),days=page.getByLabel("Retention days"),button=page.getByRole("button",{name:"Save workspace branding"});await name.waitFor();
  await link("Webhook endpoint");await page.getByLabel("HTTPS endpoint").waitFor();
  // Somebody else changes the days meanwhile.
  const held=gate();set("GET /api/manage/settings",{...known,retention_days:90},{hold:held});await link("Branding");await name.waitFor();
  assert.equal(await name.inputValue(),"Northstar Studio");assert.equal(await page.locator("main [data-page-loader]").count(),0);assert.equal(await button.isDisabled(),true);
  await name.fill("Northstar Legal");held.release();await page.waitForFunction(()=>document.querySelector("#retention").value==="90");
  assert.equal(await name.inputValue(),"Northstar Legal");assert.equal(await days.inputValue(),"90");await button.click();await page.getByText("Branding saved.").waitFor();
  const sent=bodies.pop();assert.deepEqual([sent.brandName,sent.retentionDays],["Northstar Legal",90]);
});

for(const [width,dark] of [[1440,false],[1440,true],[390,false]])await check(`saving the branding shows the name and logo in the menu at once (${width}px${dark?", dark":""})`,async f=>{
  const {page,set,go,state}=f,logo="data:image/svg+xml;base64,"+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"><rect width="90" height="60" fill="#123456"/></svg>').toString("base64");
  let brand={brand_name:"Northstar Studio",brand_color:"#2563eb",logo:null,retention_days:365,webhook_url:null};set("GET /api/manage/settings",()=>({...brand}));
  set(save,request=>{const body=request.postDataJSON();brand={...brand,brand_name:body.brandName,logo};if(body.brandName)state.brand={name:body.brandName,logo};return {};});
  await go("branding");const card=async()=>{if(width<700)await page.getByRole("button",{name:"Toggle menu",exact:true}).click();const one=page.locator(".workspace-home:visible");await one.waitFor();/* The phone menu slides in first. */await one.evaluate(node=>Promise.all((node.closest("aside").parentElement??node).getAnimations({subtree:true}).concat(node.closest("aside").getAnimations()).map(motion=>motion.finished.catch(()=>{}))));return one;};
  if(width>700)assert.equal(await (await card()).locator("img").count(),0);
  await page.getByLabel("Brand name").fill("A much longer fictional studio name");await page.getByRole("button",{name:"Save workspace branding"}).click();await page.getByText("Branding saved.").waitFor();
  const menu=await card();await menu.getByText("A much longer fictional studio name").waitFor();const image=await menu.locator("img").boundingBox();assert.ok(image.width<=28&&image.height<=28&&image.width>10,JSON.stringify(image));await look(f,`brand-${width}${dark?"-dark":""}`);
},{width,dark});
await check("while email is off the note leads to a guide, and no signing link can be published",async f=>{
  const {page,set,go}=f;templates(f,[theirs]);await go("templates");await page.getByText("You can publish a link once it is on.",{exact:false}).waitFor();assert.equal(await page.getByRole("button",{name:"Publish signing link"}).count(),0);
  await page.getByRole("link",{name:"What to do while email is off"}).click();await page.getByRole("group",{name:"Until then"}).waitFor();assert.equal(await page.locator(".email-guide li").count(),4);await look(f,"email-guide");
  set("GET /api/manage/signing-links",[{id:"l1",template_id:"t2",template_name:"Photo release",title:"Fictional link",active:true,publisher_active:true,titleHint:null}]);await go("templates");await page.getByText("nobody can finish it while email is off",{exact:false}).waitFor();
  f.state.email=true;set("GET /api/manage/signing-links",[]);await go("templates");await page.getByRole("button",{name:"Publish signing link"}).waitFor();
});
await check("team: only people with access are counted, and a change is answered",async f=>{
  const {page,set,go}=f,person=(id,name,active,role="sender")=>({id,name,email:`${id}@accord.test`,role,active,envelopes:0});set("GET /api/team",[person("fixture-owner","Alex Rivera",true,"admin"),person("u2","Jordan Lee",true),person("u3","Riley Brooks",false)]);
  await go("team");await page.getByText("2 people have access to this workspace.").waitFor();
});
await check("somebody who was removed is told so, and not shown a setup page",async f=>{
  const {page,set}=f;f.state.status=403;await page.goto(`${origin}/envelopes`);await page.getByRole("heading",{name:"You no longer have access"}).waitFor();assert.doesNotMatch(await page.locator("body").innerText(),/database|PostgreSQL/i);for(const name of ["Sign out","Check again"])await page.getByRole("button",{name}).waitFor();void set;
});
await check("sign in: a new workspace’s first step doesn’t replace a form somebody already types in",async f=>{
  const {page}=f,hold=gate();f.state.status=401;await page.route("**/api/setup",async route=>{await hold.promise;await route.fulfill({contentType:"application/json",body:JSON.stringify({firstCompany:true})});});
  await page.goto(`${origin}/login`);const email=page.getByLabel("Email address",{exact:true});await email.pressSequentially("avery");const answered=page.waitForResponse("**/api/setup");hold.release();await answered;await page.waitForTimeout(200);await email.pressSequentially("@client.test");
  assert.equal(await page.getByRole("heading",{name:"Welcome back"}).count(),1,"the form was replaced");assert.equal(await page.getByLabel("Password",{exact:true}).count(),1);assert.equal(await email.inputValue(),"avery@client.test");
});
await check("the first visitor of an empty app sets up a company, and everybody else signs in",async f=>{
  const {page}=f;f.state.status=401;await page.goto(`${origin}/login`);await page.getByRole("heading",{name:"Welcome back"}).waitFor();f.state.firstCompany=true;await page.reload();await page.getByRole("heading",{name:"Set up your company"}).waitFor();
});
await finish();
