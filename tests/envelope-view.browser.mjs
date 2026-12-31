// An envelope after it was sent, on one page: every state and role, the files, the people, the menu and older addresses. Run it against a running local copy.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import { choice } from "./helpers/browser-checks.mjs";
import { bytes,envelope,envelopeChecks,file,fits,gate,opensAnywhere,person,wait } from "./helpers/envelopes.mjs";
import { outputsOf,sentEnvelope,sentStates,signed } from "./helpers/sent-envelopes.mjs";

const {check,finish}=await envelopeChecks(process.env.ACCORD_VIEW_ORIGIN||"http://127.0.0.1:56327",choice(process.argv[2]));
const button=(where,name)=>where.getByRole("button",{name,exact:true});
const menuOf=async(page,drawer)=>{await button(drawer,"More for this envelope").click();await page.getByRole("menu").waitFor();const items=await page.getByRole("menuitem").allInnerTexts();await page.keyboard.press("Escape");await page.getByRole("menu").waitFor({state:"detached"});return items;};
const part=async(page,where,name,title=name)=>{await button(where,"More for this envelope").click();await page.getByRole("menuitem",{name,exact:true}).click();const dialog=page.getByRole("dialog",{name:title,exact:true});await dialog.waitFor();return dialog;};
const focusOn=(page,what)=>wait(()=>page.evaluate(what=>[document.activeElement?.getAttribute("aria-label"),document.activeElement?.id,document.activeElement?.textContent].includes(what),what),`the focus is not on ${what}`);
const sentence=drawer=>drawer.locator("#envelope-now").innerText().then(text=>text.replaceAll("\u00a0"," "));
const look=async(page,name)=>{await page.waitForTimeout(250);if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/${name}.png`});await fits(page,name);};
const tab=(drawer,name)=>drawer.getByRole("tab",{name,exact:true}),activity=where=>where.getByRole("table",{name:"Envelope activity",exact:true});
const bottom=drawer=>drawer.locator(".draft-body").evaluate(el=>{el.scrollTop=el.scrollHeight;});
/** Signed files whose fingerprint fits what the fictional server gives back. */
const real=documents=>outputsOf(documents).map(output=>({...output,size:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")}));
const signedFiles=page=>page.route("**/api/envelopes/*/outputs?*",route=>route.fulfill({contentType:"application/pdf",body:bytes}));

const expected={
  sent:["Waiting for Avery Morgan and Jordan Lee.","Remind 2 people"],viewed:["Waiting for Avery Morgan and Jordan Lee.","Remind 2 people"],
  "part-signed":["Waiting for Jordan Lee. Avery Morgan signed on Dec 22, 2026.","Send a reminder"],completed:["Everyone has signed. It was completed on Dec 23, 2026.","Download signed files"],
  declined:["Jordan Lee declined to sign on Dec 23, 2026. 1 of 2 people had signed.","Make a corrected copy"],expired:[/^The time to sign ended on Dec 27, 2026 at .* 1 of 2 people had signed\.$/,"Make a corrected copy"],
  voided:["This envelope was voided on Dec 23, 2026. Nobody can sign it any more.","Make a corrected copy"],
};
/** Every card has the same size and holds its own text. The button that opens it lies on its border too, which is one pixel more. */
const cards=async drawer=>{const all=await drawer.locator(".file-tiles>li").evaluateAll(all=>all.map(one=>{const {width,height}=one.getBoundingClientRect();return {size:`${Math.round(width)}x${Math.round(height)}`,fits:one.scrollHeight<=one.clientHeight+1&&one.scrollWidth<=one.clientWidth+1};}));assert.equal(new Set(all.map(one=>one.size)).size,1,"the cards differ");assert.equal(all.every(one=>one.fits),true,"a card is too small for its text");};
const waiting=["sent","viewed","part-signed"],offers=(state,role)=>role==="read-only"?["Evidence details"]:["Share with a colleague","Save as a template","Reminders and retention","Evidence details",...(waiting.includes(state)?["Test links","Void envelope"]:[...(state==="completed"?["Test links"]:[]),"Archive",...(role==="admin"?["Delete"]:[])])];
for(const [width,dark] of [[1440,false],[1440,true],[390,false],[390,true],[320,false]])for(const state of sentStates)await check(`${state}: says what is happening, has the one action that fits, and stays in its place (${width}px, ${dark?"dark":"light"})`,async({page,show})=>{
  const drawer=await show(),[text,action]=expected[state],said=await sentence(drawer);if(text instanceof RegExp)assert.match(said,text);else assert.equal(said,text);
  assert.deepEqual(await drawer.locator(".envelope-now>button").allInnerTexts(),[action]);await look(page,`${width}${dark?"-dark":""}-${state}`);await bottom(drawer);await look(page,`${width}${dark?"-dark":""}-${state}-end`);
  assert.deepEqual(await menuOf(page,drawer),offers(state,"admin"));
  assert.equal(await drawer.evaluate(el=>[el,...el.querySelectorAll(".envelope-drawer-body,.draft-editor")].every(one=>one.scrollHeight<=one.clientHeight+1)),true,"the drawer itself can scroll");
  const small=await drawer.locator("button:visible").evaluateAll(all=>all.filter(one=>!one.matches("[data-variant=link],[role=tab]")&&one.getBoundingClientRect().height+(one.closest(".file-buttons")?12:0)<(innerWidth<700?44:36)).map(one=>one.getAttribute("aria-label")??one.textContent));assert.deepEqual(small,[],"too small to press");
  await cards(drawer);
},()=>({width,height:width<500?844:960,dark,touch:width<500,email:true,list:[sentEnvelope(state)]}));

for(const [who,options] of [["the sender",{role:"sender"}],["a viewer",{role:"read-only"}],["a colleague it is shared with",{role:"sender",theirs:true}]])for(const state of sentStates)await check(`${state}, for ${who}: only what this person may do`,async({page,state:server,show})=>{
  await signedFiles(page);const drawer=await show(),reads=who!=="the sender",action=reads?state==="completed"?["Download signed files"]:[]:[expected[state][1]];
  assert.deepEqual(await drawer.locator(".envelope-now>button").allInnerTexts(),action);assert.deepEqual(await menuOf(page,drawer),offers(state,reads?"read-only":"sender"));
  assert.equal(await drawer.locator(".signing-people button").count()>0,!reads&&waiting.includes(state));assert.equal(await drawer.getByRole("button",{name:"Change reminders and retention"}).count(),reads?0:1);
  await button(drawer,"View Price list 2027.pdf").click();const view=page.locator(".document-preview");if(state==="completed")await button(view,"As sent").click();await view.locator(".document-page[data-drawn]").first().waitFor();
  assert.equal(server.calls.some(call=>!call.startsWith("GET")),false);
},()=>({role:options.role,email:true,list:[sentEnvelope(state,options.theirs?{owner_id:"another-fixture-owner"}:{})]}));

const long="Fictional_"+"studio_services_agreement_".repeat(4),crowd=()=>Array.from({length:10},(_,at)=>at<3?signed(at?`Signer Number ${at+1}`:`Maximiliana ${"Featherstonehaugh-".repeat(4)}Cholmondeley`,at+1):person(at===4?`${"Verylongname".repeat(6)}`:`Signer Number ${at+1}`,at+1,{email:`${"a-long-address-".repeat(at===4?5:1)}${at}@client.test`,has_access_code:at===5}));
for(const [width,dark] of [[1440,false],[390,true],[320,false]])for(const routing of ["parallel","sequential"])await check(`ten people and long names stay in their place, ${routing} (${width}px)`,async({page,show})=>{
  const drawer=await show();await look(page,`crowd-${width}-${routing}`);
  assert.equal(await sentence(drawer),routing==="parallel"?`Waiting for Signer Number 4, ${"Verylongname".repeat(6)} and 5 others. 3 of 10 people have signed.`:`Waiting for Signer Number 4. ${"Verylongname".repeat(6)} signs next. 3 of 10 people have signed.`);
  assert.equal(await drawer.getByRole("button",{name:/^Send a reminder to /}).count(),routing==="parallel"?7:1);assert.equal(await drawer.getByText(/^Gets the email when /).count(),routing==="parallel"?0:6);
  await drawer.locator("#envelope-documents").scrollIntoViewIfNeeded();await look(page,`crowd-${width}-${routing}-files`);await bottom(drawer);await look(page,`crowd-${width}-${routing}-end`);
  await cards(drawer);
  for(const [name,title] of [["Share with a colleague"],["Evidence details"],["Void envelope","Void this envelope?"]]){await part(page,drawer,name,title);await look(page,`crowd-${width}-${routing}-${name}`);await page.keyboard.press("Escape");await page.getByRole("dialog",{name:title??name,exact:true}).waitFor({state:"detached"});}
  await drawer.getByRole("button",{name:/^View Fictional/}).first().click();await page.locator(".document-preview .document-page[data-drawn]").first().waitFor();await look(page,`crowd-${width}-${routing}-file`);
},()=>({width,height:width<500?844:960,dark,touch:width<500,email:true,list:[sentEnvelope("part-signed",{title:long,routing,documents:[file(`${long}a.pdf`),file(`${long}b.pdf`)],recipients:crowd(),folder:long.slice(0,60),tags:["averylongtagwithoutanyspaces12","averylongtagwithoutanyspaces13"],note:`${long} `.repeat(3)})]}));

// Files
for(const [width,dark] of [[1440,false],[1440,true],[390,false],[320,true]])for(const state of ["part-signed","completed"])await check(`${state}: a document opens from anywhere on its card, and only that (${width}px${dark?", dark":""})`,async({page,show})=>{
  const read=[];await signedFiles(page);page.on("request",request=>{const url=new URL(request.url());if(/\/(documents|outputs)$/.test(url.pathname))read.push(url.searchParams.get("for"));});
  const drawer=await show(),done=state==="completed",cards=drawer.locator(".file-tiles>li"),eye=cards.first().locator(".lucide-eye"),card=text=>cards.filter({hasText:text}),places=await cards.evaluateAll(all=>[...new Set(all.map(one=>one.querySelector(".lucide-eye")).filter(Boolean).map(eye=>{const a=eye.parentElement.getBoundingClientRect(),b=eye.closest("li").getBoundingClientRect();return `${Math.round(b.right-a.right)} ${Math.round(a.top-b.top)} ${a.width}`;}))]);
  assert.deepEqual(places,["17 17 32"],"the eyes are not in one place");await eye.waitFor();
  await opensAnywhere(page,card("Price list 2027.pdf"),"Price list 2027.pdf",done?"Price list 2027-signed.pdf":"Price list 2027.pdf");assert.ok(read.length>0&&read.every(use=>use==="view"),"looking at a file asks for a download");
  if(!done)return;
  await opensAnywhere(page,card("Certificate of completion"),"Certificate of completion");
  // The receipt has no pages: nothing to open, no eye, no hand. Its download still works beside it.
  const receipt=card("Completion receipt");assert.equal(await receipt.locator(".lucide-eye").count(),0);assert.deepEqual(await receipt.getByRole("button").evaluateAll(all=>all.map(one=>one.getAttribute("aria-label"))),["Download completion-receipt.json"]);assert.equal(await receipt.evaluate(node=>getComputedStyle(node).cursor),"auto");
  read.length=0;await card("Price list 2027.pdf").getByRole("button",{name:/^Download/}).click();await wait(()=>read.length===1,"nothing was asked for");assert.deepEqual(read,[null]);assert.equal(await page.locator(".document-preview").count(),0,"downloading opened the document");
},()=>({width,height:width<500?844:960,dark,touch:width<500,list:[sentEnvelope(state)]}));
await check("a file opens large with every page and its fields, as signed or as sent, and gives the focus back",async({page,show})=>{
  await signedFiles(page);const drawer=await show();await button(drawer,"View Studio services agreement.pdf").click();const view=page.locator(".document-preview");await view.locator(".document-page[data-drawn]").first().waitFor();
  assert.equal(await button(view,"Signed").getAttribute("aria-pressed"),"true");assert.equal(await view.locator(".place-box").count(),0,"the signed file shows no boxes");assert.equal(await view.locator(".document-page").count(),2);
  await button(view,"As sent").click();await view.locator(".place-box").first().waitFor();assert.deepEqual(await view.locator(".place-box").evaluateAll(all=>all.map(one=>one.getAttribute("aria-label"))),["Signature for Avery Morgan","Date for Avery Morgan","Signature for Jordan Lee","Date for Jordan Lee"]);
  for(const dark of [false,true]){await page.evaluate(on=>document.documentElement.classList.toggle("dark",on),dark);await page.waitForTimeout(250);const [one,two]=await view.locator(".file-version button").evaluateAll(all=>all.map(one=>getComputedStyle(one).borderColor));assert.notEqual(one,two,"nobody can see which version is open");}
  await view.getByRole("region",{name:"Pages"}).evaluate(el=>{el.scrollTop=el.scrollHeight;});await view.locator(".document-page").nth(1).and(page.locator("[data-drawn]")).waitFor();
  await page.keyboard.press("Escape");await view.waitFor({state:"detached"});await focusOn(page,"View Studio services agreement.pdf");assert.equal(await drawer.getAttribute("data-state"),"open");
},()=>({list:[sentEnvelope("completed")]}));
await check("downloads are checked first: one file as it is, all of them in one zip, and a changed one is refused",async({page,list,show})=>{
  await signedFiles(page);const drawer=await show(),saved=async name=>{const [download]=await Promise.all([page.waitForEvent("download"),button(drawer,name).click()]);return [download.suggestedFilename(),await readFile(await download.path())];};
  const [one,content]=await saved("Download Price list 2027-signed.pdf");assert.equal(one,"Price list 2027-signed.pdf");assert.ok(content.equals(bytes));await drawer.getByText("Checked and saved").waitFor();
  const [all,packed]=await saved("Download signed files");assert.equal(all,"Studio services agreement-signed.zip");assert.deepEqual(Object.keys(unzipSync(new Uint8Array(packed))),["Studio services agreement-signed.pdf","Price list 2027-signed.pdf","certificate-of-completion.pdf","completion-receipt.json"]);
  await page.unroute("**/api/envelopes/*/outputs?*");await page.route("**/api/envelopes/*/outputs?*",route=>route.fulfill({contentType:"application/pdf",body:Buffer.from("changed")}));let more=0;page.on("download",()=>more++);
  await button(drawer,"Download signed files").click();await drawer.locator(".envelope-answer [role=alert]").waitFor();await button(drawer,"Download Price list 2027-signed.pdf").click();await drawer.locator("#envelope-documents [role=alert]").waitFor();assert.equal(more,0,"a changed file was saved");void list;
},()=>{const documents=[file("Studio services agreement.pdf"),file("Price list 2027.pdf")];return {list:[sentEnvelope("completed",{documents,outputs:real(documents)})]};});

// People
await check("reminders: to everyone who can sign, to one person, and a refusal names the person",async({page,state,list,show})=>{
  const asked=[];state.answers.set("POST manage/reminder",request=>{const {recipientId}=request.postDataJSON();asked.push(recipientId);return state.refuse&&recipientId===state.refuse?{status:429,body:{error:"A reminder went out less than a minute ago."}}:{body:{}};});
  const drawer=await show(),people=[...await drawer.locator(".signing-people b").allInnerTexts()];assert.equal(people.length,2);
  await button(drawer,"Remind 2 people").click();await drawer.getByText("Avery Morgan and Jordan Lee get a reminder.").waitFor();assert.equal(new Set(asked).size,2);
  state.refuse=asked[1];await button(drawer,"Remind 2 people").click();await drawer.getByText("Avery Morgan gets a reminder.").waitFor();await drawer.getByText("Jordan Lee: A reminder went out less than a minute ago.").waitFor();
  await button(drawer,"Send a reminder to Jordan Lee").click();await drawer.locator(".signing-people").getByText("A reminder went out less than a minute ago.").waitFor();state.refuse=null;await button(drawer,"Send a reminder to Jordan Lee").click();await drawer.locator(".signing-people").getByText("Jordan Lee gets a reminder.").waitFor();
  await button(drawer,"Remind 2 people").click();const told=drawer.getByText("Avery Morgan and Jordan Lee get a reminder.");await told.waitFor();Object.assign(list[0],sentEnvelope("declined",{id:list[0].id}));await page.evaluate(()=>window.dispatchEvent(new Event("focus")));await drawer.getByRole("heading",{name:/declined to sign/}).waitFor();assert.equal(await told.count(),0,"an old answer stays");assert.equal(await drawer.getByText(/gets a reminder/).count(),0);
},()=>({email:true,list:[sentEnvelope("sent")]}));
await check("without email: one link to copy at the top, the signing page opens from the person, and a new link replaces the old one",async({page,context,state,list,show})=>{
  await page.addInitScript(()=>{window.copied=[];Object.defineProperty(navigator,"clipboard",{value:{write:async items=>{window.copied.push(await (await items[0].getType("text/plain")).text());}}});});
  state.answers.set("POST manage/recipient-link",{body:{}});const drawer=await show();await button(drawer,"Copy the link for Jordan Lee").click();await drawer.locator(".envelope-now").getByText("Link copied. Send it only to Jordan Lee.").waitFor();assert.equal(await page.evaluate(()=>window.copied.length),1);
  await button(drawer,"More for Jordan Lee").click();const opened=context.waitForEvent("page");await page.getByRole("menuitem",{name:"Open signing page"}).click();const tab=await opened;await tab.waitForURL("**/sign/fixture-*",{waitUntil:"commit"});await tab.close();await page.bringToFront();await focusOn(page,"More for Jordan Lee");
  await button(drawer,"More for Jordan Lee").click();await page.getByRole("menuitem",{name:"Reissue this link"}).click();await drawer.getByText("There is a new link to copy. The one before no longer works.").waitFor();assert.ok(state.calls.includes("POST manage/recipient-link"));
  // Once the person has signed, the note about their link goes.
  await button(drawer,"Copy link for Jordan Lee").click();await drawer.locator(".signing-people").getByText("Link copied. Send it only to Jordan Lee.").waitFor();Object.assign(list[0],{state:"completed",version:4,recipients:list[0].recipients.map((one,at)=>signed(one.name,at+1))});await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await drawer.getByRole("heading",{name:/^Everyone has signed/}).waitFor();assert.equal(await drawer.getByText(/Link copied/).count(),0);
},()=>({list:[sentEnvelope("part-signed")]}));
await check("an email that did not arrive stays at the top with its fixes, and is not reminded about",async({page,state,list,show})=>{
  state.answers.set("POST manage/send-again",()=>{delete list[0].recipients[0].mail_problem;return {body:{}};});const drawer=await show(),box=drawer.getByRole("list",{name:"Emails that did not arrive"});await look(page,"mail-problem");
  assert.ok((await box.boundingBox()).y<(await drawer.locator("#envelope-people").boundingBox()).y);await button(drawer,"Send a reminder").waitFor();assert.equal(await button(drawer,"Send a reminder to Avery Morgan").count(),0);await drawer.locator(".signing-people").getByText("The email did not arrive").waitFor();
  await button(drawer,"Send the email to Avery Morgan again").click();await drawer.locator(".envelope-answer").getByText(/The email to Avery Morgan is being sent again/).waitFor();await box.waitFor({state:"detached"});await button(drawer,"Remind 2 people").waitFor();
},()=>({email:true,list:[sentEnvelope("sent",{recipients:[person("Avery Morgan",1,{mail_problem:"failed"}),person("Jordan Lee",2)]})]}));

const saving=page=>button(page.getByRole("dialog"),"Save"),correct=async(page,drawer,name)=>{await button(drawer,`More for ${name}`).click();await page.getByRole("menuitem",{name:"Change name or email"}).click();const dialog=page.getByRole("dialog",{name:"Change name or email",exact:true});await dialog.waitFor();return dialog;};
for(const [width,dark] of [[1440,false],[390,true],[320,false]])await check(`a wrong name or email is put right while the person has not signed (${width}px)`,async({page,state,list,show})=>{
  const [envelope]=list,jordan=envelope.recipients[1],asked=[];state.answers.set("POST manage/recipient-correct",request=>{const change=request.postDataJSON();asked.push(change);if(state.refuse)return {status:409,body:{error:"Jordan Lee has already signed, so this can’t be changed.",code:"RECIPIENT_UNAVAILABLE"}};const moved=change.email!==jordan.email;Object.assign(jordan,{name:change.name,email:change.email});return {body:{emailed:moved,newLink:moved}};});
  const drawer=await show();assert.equal(await button(drawer,"More for Avery Morgan").count(),0,"someone who has signed can be changed");let dialog=await correct(page,drawer,"Jordan Lee");
  assert.equal(await saving(page).isDisabled(),true);assert.equal(await dialog.getByLabel("Email",{exact:true}).inputValue(),"jordan@client.test");await dialog.getByText("The same address keeps the same link.").waitFor();
  // Typed like a person does: an instant fill leaves the browser remembering the whole text as selected.
  await dialog.getByLabel("Email",{exact:true}).click({clickCount:3});await page.keyboard.type("jordan.lee@");await saving(page).click();await dialog.getByText("Enter a full email address.").waitFor();await focusOn(page,"correct-email");await page.keyboard.type("client.test");
  await dialog.getByText("The new address gets an email with a new link. The one before stops working.").waitFor();await look(page,`correct-${width}`);
  // What is typed is not lost without a question.
  await page.keyboard.press("Escape");await page.getByRole("alertdialog").waitFor();await page.getByRole("button",{name:"Keep editing"}).click();await page.getByRole("alertdialog").waitFor({state:"detached"});
  state.refuse=true;await saving(page).click();await dialog.getByRole("alert").getByText("Jordan Lee has already signed, so this can’t be changed.").waitFor();assert.equal(await dialog.getByLabel("Email",{exact:true}).inputValue(),"jordan.lee@client.test");
  state.refuse=false;await saving(page).click();await dialog.waitFor({state:"detached"});await drawer.getByText("Saved. Jordan Lee gets an email at jordan.lee@client.test. The link sent before no longer works.").waitFor();await drawer.locator(".signing-people").getByText("jordan.lee@client.test").waitFor();
  assert.deepEqual(asked.at(-1),{envelopeId:envelope.id,recipientId:jordan.id,name:"Jordan Lee",email:"jordan.lee@client.test"});await focusOn(page,"More for Jordan Lee");await look(page,`corrected-${width}`);
  // Another person instead, with the same address: the link stays.
  dialog=await correct(page,drawer,"Jordan Lee");await dialog.getByLabel("Name",{exact:true}).fill("Casey Stone");await saving(page).click();await drawer.getByText("Saved. Casey Stone keeps the same link.").waitFor();
},()=>({width,dark,touch:width<500,email:true,list:[sentEnvelope("part-signed")]}));
await check("correcting someone whose turn has not come, someone with an access code, and without email",async({page,state,list,show})=>{
  const [envelope]=list,[,jordan]=envelope.recipients,asked=[];state.answers.set("POST manage/recipient-correct",request=>{const change=request.postDataJSON();asked.push(change);if(!change.accessCode)return {status:409,body:{error:"The access code is locked after five wrong tries. Set a new one for this person.",code:"CODE_LOCKED"}};Object.assign(jordan,{name:change.name,email:change.email});return {body:{emailed:false,newLink:true}};});
  const drawer=await show();await button(drawer,"More for Jordan Lee").click();assert.deepEqual(await page.getByRole("menuitem").allInnerTexts(),["Change name or email"]);await page.keyboard.press("Escape");await page.getByRole("menu").waitFor({state:"detached"});
  const dialog=await correct(page,drawer,"Jordan Lee");await dialog.getByText("The access code stays the same.").waitFor();await dialog.getByLabel("Email",{exact:true}).fill("jl@client.test");await dialog.getByText("You get a new link to pass on. The one before stops working.").waitFor();
  await saving(page).click();await dialog.getByRole("alert").getByText(/The access code is locked/).waitFor();await dialog.getByLabel("New access code").fill("123");await saving(page).click();await dialog.getByText("Use 6 characters or more.").waitFor();await focusOn(page,"correct-code");
  await page.keyboard.type("456");await look(page,"correct-code");await page.keyboard.press("Enter");await drawer.getByText("Saved. There is a new link for Jordan Lee to pass on. The one before no longer works.").waitFor();assert.equal(asked.at(-1).accessCode,"123456");
},()=>({list:[sentEnvelope("sent",{routing:"sequential",recipients:[person("Avery Morgan"),person("Jordan Lee",2,{has_access_code:true})]})]}));
for(const [why,options] of [["for a viewer",{role:"read-only",list:()=>[sentEnvelope("sent")]}],["after signing has ended",{list:()=>[sentEnvelope("declined")]}],["when the signer confirmed their own address",{list:()=>[sentEnvelope("sent",{started_by_signer:true})]}]])await check(`names and addresses can’t be changed ${why}`,async({page,drawer,show})=>{
  await show();for(const more of await drawer.locator(".person-more").all()){await more.click();assert.ok(!(await page.getByRole("menuitem").allInnerTexts()).includes("Change name or email"));await page.keyboard.press("Escape");}await drawer.getByText("The documents, fields and people can’t be changed after sending.").waitFor();
},()=>({...options,list:options.list()}));
const copied=[{id:"c1",name:"Rui Costa",email:"rui@client.test",gets:"both"},{id:"c2",name:"",email:"records@client.test",gets:"signed"},{id:"c3",name:"Kim Duarte",email:"kim@client.test",gets:"sent"}];
for(const [width,dark] of [[1440,false],[390,true],[320,false]])await check(`people who get a copy: listed, stopped, let in again and their link copied (${width}px)`,async({page,state,list,show})=>{
  await page.addInitScript(()=>{window.copied=[];Object.defineProperty(navigator,"clipboard",{value:{write:async items=>{window.copied.push(await (await items[0].getType("text/plain")).text());}}});});
  const status=copied.map((copy,index)=>({...copy,has:index===1?null:"sent",state:["active","waiting","revoked"][index],expiresAt:null,delivery:index===1?null:"not_configured"})),answer=()=>({version:3,copies:status}),asked=[];
  state.answers.set("GET completion-copy",()=>({body:answer()}));state.answers.set("POST completion-copy",request=>{const {action,copyId}=request.postDataJSON(),copy=status.find(one=>one.id===copyId);asked.push([action,copyId]);if(action==="link")return {body:{url:"http://127.0.0.1/complete/rui"}};copy.state=action==="revoke"?"revoked":"active";return {body:answer()};});
  const drawer=await show();await drawer.getByText("rui@client.test · Both times").waitFor();await button(drawer,"Change who gets a copy").click();const dialog=page.getByRole("dialog",{name:"People who get a copy",exact:true});await dialog.getByText("Gets it when everyone has signed",{exact:true}).waitFor();await dialog.getByText("No email went out, because email is switched off. Copy the link and pass it on.").waitFor();await dialog.getByText("When it was sent · Access stopped").waitFor();await look(page,`copies-${width}`);
  await button(dialog,"Copy the link for Rui Costa").click();await dialog.getByText("Link for Rui Costa copied.").waitFor();assert.deepEqual(await page.evaluate(()=>window.copied),["http://127.0.0.1/complete/rui"]);
  await button(dialog,"Stop access for Rui Costa").click();await dialog.getByText("Rui Costa can no longer open the documents.").waitFor();await button(dialog,"Give Kim Duarte access again").click();await dialog.getByText("Kim Duarte has access again, with a new link.").waitFor();
  assert.deepEqual(asked,[["link","c1"],["revoke","c1"],["renew","c3"]]);await page.keyboard.press("Escape");await dialog.waitFor({state:"detached"});await focusOn(page,"Change who gets a copy");void list;
},()=>({width,dark,touch:width<500,list:[sentEnvelope("sent",{copies:copied})]}));
for(const width of [1440,390])await check(`the certificate has a name people understand and opens like a document (${width}px)`,async({page,show})=>{
  await signedFiles(page);const drawer=await show();await drawer.getByText(/^1 page · \d+ KB$/).waitFor();await drawer.locator("#envelope-documents").scrollIntoViewIfNeeded();await look(page,`certificate-${width}`);await button(drawer,"View Certificate of completion").click();const view=page.getByRole("dialog",{name:"Certificate of completion",exact:true});await view.locator(".document-page[data-drawn]").first().waitFor();
  assert.equal(await view.locator(".document-page").count(),1);assert.equal(await view.locator(".place-box,.file-version").count(),0);await page.keyboard.press("Escape");await view.waitFor({state:"detached"});await focusOn(page,"View Certificate of completion");await button(drawer,"Download certificate-of-completion.pdf").waitFor();
},()=>({width,touch:width<500,list:[sentEnvelope("completed")]}));
await check("the activity says who was corrected, from what to what",async({page,drawer,show})=>{
  await show();await tab(drawer,"Activity").click();const cells=await activity(drawer).getByRole("row").nth(1).getByRole("cell").all();assert.deepEqual([await cells[0].innerText(),await cells[1].innerText(),(await cells[2].innerText()).split("\n")],["Changed who signs","Alex Rivera",["Jordan Le → Jordan Lee","jordn@client.test → jordan@client.test"]]);await look(page,"activity-corrected");
},()=>{const one=sentEnvelope("sent");return {list:[{...one,events:[...one.events,{id:"e8",event:"recipient_corrected",actor:"Alex Rivera",created_at:"2026-12-22T15:00:00Z",data:{from:{name:"Jordan Le",email:"jordn@client.test"},to:{name:"Jordan Lee",email:"jordan@client.test"}}}]}]};});

// Corrected copies
for(const [name,state] of [["voiding","sent"],["a declined envelope","declined"],["an expired envelope","expired"]])await check(`a corrected copy after ${name}: made once, opened from the answer, and Back returns`,async({page,state:server,list,show})=>{
  const [shown,copy]=list,calls=[];server.answers.set("POST void",()=>{calls.push("void");Object.assign(shown,{state:"voided",version:4});return {body:{}};});server.answers.set("POST manage/reissue",request=>{calls.push(["reissue",request.postDataJSON().reason]);return {body:{id:copy.id}};});
  const drawer=await show(shown.title);let dialog;
  if(state==="sent"){dialog=await part(page,drawer,"Void envelope","Void this envelope?");await dialog.getByLabel("Make a corrected copy to send again").click();}else{await button(drawer,"Make a corrected copy").click();dialog=page.getByRole("dialog",{name:"Make a corrected copy"});}
  const make=button(dialog,state==="sent"?"Void and make a copy":"Make a copy");await dialog.getByLabel("Reason",{exact:true}).fill("ab");assert.equal(await make.isDisabled(),true);await dialog.getByLabel("Reason",{exact:true}).fill("Fictional reason");await make.click();await dialog.waitFor({state:"detached"});
  assert.deepEqual(calls,[...(state==="sent"?["void"]:[]),["reissue","Fictional reason"]]);assert.equal(await drawer.locator(".draft-heading .status").innerText(),{sent:"Voided",declined:"Declined",expired:"Expired"}[state]);
  await button(drawer,"Open the corrected copy").click();await drawer.locator("[data-draft]").waitFor();assert.equal(new URL(page.url()).searchParams.get("envelope"),copy.id);await page.goBack();await drawer.locator("#envelope-now").waitFor();assert.equal(new URL(page.url()).searchParams.get("envelope"),shown.id);
},()=>({list:[sentEnvelope(state),envelope("Fixture corrected copy")]}));

// Archive, deletion, activity, refresh
await check("archived and deleted envelopes say so and come back from the page or the menu",async({page,state,list,show})=>{
  state.answers.set("POST manage/lifecycle",request=>{const {action}=request.postDataJSON();list[0].lifecycle=action==="restore"?{retention_at:"2027-12-20T09:05:00Z"}:list[0].lifecycle;return {body:{retentionAt:"2027-12-20T09:05:00Z",restarted:false}};});
  const drawer=await show();await drawer.getByText(/^Archived Dec 24, 2026 at 10:00 AM UTC\. It is listed under/).waitFor();assert.ok((await menuOf(page,drawer)).includes("Restore"));
  const dialog=await part(page,drawer,"Restore","Restore this envelope?");await button(dialog,"Restore").click();await drawer.getByText("Envelope restored. Its retention date is still Dec 20, 2027 at 9:05 AM UTC.").waitFor();
  list[0].lifecycle={deleted_at:"2026-12-24T10:00:00Z"};await page.reload();await drawer.getByText("This envelope was deleted. The signed originals are kept.").waitFor();assert.deepEqual(await drawer.locator(".envelope-now>button").allInnerTexts(),["Restore"]);assert.equal((await menuOf(page,drawer)).includes("Delete"),false);
},()=>({list:[sentEnvelope("completed",{lifecycle:{archived_at:"2026-12-24T10:00:00Z",retention_at:"2027-12-20T09:05:00Z"}})]}));
await check("activity: one table with the newest first, everything at once, and older entries below",async({page,drawer,show})=>{
  await page.route("**/api/envelopes/*/activity?*",route=>route.fulfill({contentType:"application/json",body:JSON.stringify({events:[{id:"old",event:"template_used",actor:"Alex Rivera",created_at:"2026-12-01T00:00:00Z",data:{}}],nextActivityCursor:null})}));
  await show();await tab(drawer,"Activity").click();const rows=async()=>(await activity(drawer).getByRole("row").all()).slice(1),what=async()=>Promise.all((await rows()).map(row=>row.getByRole("cell").first().innerText()));
  assert.deepEqual(await activity(drawer).getByRole("columnheader").allInnerTexts(),["What happened","Who","Details","Time (UTC)"]);
  assert.deepEqual(await what(),["Everyone has signed, and the signed files were made","Signed","Agreed to sign electronically","Saw the documents for the first time","Sent the envelope","Added a file","Made the draft"]);assert.equal(await activity(drawer).locator("time").first().getAttribute("title"),"2026-12-23T14:12:01.000Z");
  assert.equal(await button(drawer,"Show all").count(),0);await button(drawer,"Load older activity").click();await wait(async()=>(await what()).at(-1)==="Made this from a template","older entries are not at the end");await wait(()=>activity(drawer).evaluate(node=>node===document.activeElement),"the focus is lost with the button");
},()=>({list:[sentEnvelope("completed",{nextActivityCursor:"fixture-cursor"})]}));
const told=()=>{const one=sentEnvelope("completed"),alex={actor:"u1",actor_name:"Alex Rivera"},add=(id,event,time,values)=>({id,event,created_at:`2026-12-23T${time}Z`,data:{},...values});return {...one,events:[...one.events,
  add("f1","recipient_corrected","15:00:00",{...alex,data:{from:{name:"Jordan Le",email:"a-rather-long-address-with-a-mistake@client.test"},to:{name:"Jordan Lee",email:"a-rather-long-address-without-one@client.test"}}}),
  add("f2","sender_downloaded","15:01:00",{...alex,file:"Price list 2027.pdf"}),add("f3","sender_downloaded","15:02:00",{...alex,file:"Price list 2027.pdf",data:{purpose:"download"}}),add("f4","sender_opened","15:03:00",{...alex,file:"Price list 2027.pdf"}),add("f5","voided","15:04:00",{...alex,data:{reason:"The wrong price list was attached, so everyone gets a new envelope."}})]};};
for(const [width,dark] of [[1440,false],[1440,true],[800,false],[390,false],[390,true],[320,false]])await check(`activity reads like the other tables: normal weight, muted details, and blocks where it is narrow (${width}px, ${dark?"dark":"light"})`,async({page,drawer,show})=>{
  await show();await tab(drawer,"Activity").click();const table=activity(drawer),looks=await table.locator("td,td *").evaluateAll(all=>[...new Set(all.map(one=>getComputedStyle(one).fontWeight))]);assert.deepEqual(looks,["400"],"something in the table is bold");
  const colour=at=>table.locator("tbody tr").first().locator("td").nth(at).evaluate(node=>getComputedStyle(node).color);assert.notEqual(await colour(2),await colour(0),"the details are as strong as what happened");
  const rows=await table.locator("tbody tr").evaluateAll(all=>all.slice(0,4).map(row=>[...row.cells].slice(0,3).map(cell=>cell.innerText.trim())));
  assert.deepEqual(rows,[["Voided the envelope","Alex Rivera","Reason: The wrong price list was attached, so everyone gets a new envelope."],["Opened a file","Alex Rivera","Price list 2027.pdf"],["Downloaded a file","Alex Rivera","Price list 2027.pdf"],["Opened or downloaded a file","Alex Rivera","Price list 2027.pdf"]]);
  // Still a table for a screen reader when its rows are blocks.
  assert.equal(await table.getByRole("columnheader").count(),4);assert.equal(await table.getByRole("row").count(),13);
  const stacked=await table.locator("tbody tr").first().evaluate(row=>row.cells[3].getBoundingClientRect().top>row.cells[0].getBoundingClientRect().bottom-1);assert.equal(stacked,width<700);assert.equal(await table.evaluate(node=>node.parentElement.scrollWidth<=node.parentElement.clientWidth),true,"the table scrolls sideways");
  await look(page,`activity-${width}${dark?"-dark":""}`);
},()=>({width,height:width<500?844:960,dark,touch:width<500,list:[told()]}));

// Overview and Activity
for(const place of ["drawer","page"])await check(`overview and activity are tabs: by click, keyboard, address, reload and Back, in the ${place}`,async({page,drawer,list,show,start})=>{
  const where=place==="drawer"?drawer:page.locator("main"),asked=()=>new URL(page.url()).searchParams.get("tab"),on=async name=>{await wait(async()=>await tab(where,name).getAttribute("aria-selected")==="true",`${name} is not open`);assert.equal(await where.getByRole("tabpanel",{name,exact:true}).count(),1);assert.equal(await where.getByRole("tabpanel").count(),1);assert.equal(await where.locator("#envelope-now").isVisible(),name==="Overview");assert.equal(await activity(where).isVisible(),name==="Activity");await wait(()=>asked()===(name==="Activity"?"activity":null),"the address does not follow");};
  await start();if(place==="drawer")await show();else{await page.goto(new URL(`/envelopes/${list[0].id}`,page.url()).href);await page.locator("#envelope-now").waitFor();}
  await on("Overview");const before=await page.evaluate(()=>history.length);
  await tab(where,"Activity").click();await on("Activity");for(const [key,name] of [["ArrowLeft","Overview"],["ArrowRight","Activity"],["Home","Overview"],["End","Activity"]]){await page.keyboard.press(key);await on(name);assert.equal(await tab(where,name).evaluate(node=>node===document.activeElement),true);}
  await page.reload();await activity(where).waitFor();await on("Activity");await focusOn(page,"envelope-activity");assert.equal(await page.evaluate(()=>history.length),before,"changing the tab adds steps for Back");
  // The head stays while the content scrolls, and each tab keeps its place.
  await tab(where,"Overview").click();await on("Overview");const body=where.locator(".draft-body"),scroll=to=>body.evaluate((el,to)=>{if(to!==undefined)el.scrollTop=to;return el.scrollTop;},to),head=await tab(where,"Overview").boundingBox();await scroll(300);await page.waitForTimeout(100);assert.deepEqual(await tab(where,"Overview").boundingBox(),head);
  await tab(where,"Activity").click();await on("Activity");assert.equal(await scroll(),0);await tab(where,"Overview").click();await on("Overview");assert.equal(await scroll(),300,"the overview lost its place");
  for(const what of ["Completed"])assert.equal(await where.locator(".draft-heading .status").innerText(),what);assert.equal(await button(where,"More for this envelope").count(),1);
  if(place==="page")return;
  await tab(where,"Activity").click();await on("Activity");await button(drawer,"Close").click();assert.equal(await tab(drawer,"Activity").getAttribute("aria-selected"),"true","the tab jumps while the drawer leaves");await drawer.waitFor({state:"detached"});assert.equal(asked(),null);
  await show();await tab(where,"Activity").click();await on("Activity");await page.goBack();await drawer.waitFor({state:"detached"});assert.equal(new URL(page.url()).searchParams.get("envelope"),null);await page.goForward();await activity(where).waitFor();await on("Activity");
},()=>({height:600,list:[sentEnvelope("completed")]}));
for(const [width,dark] of [[1440,false],[800,false],[390,false],[390,true],[320,false],[320,true]])await check(`the name, the status, both tabs, the menu and Close fit in the head (${width}px, ${dark?"dark":"light"})`,async({page,drawer,show})=>{
  await show();const boxes=()=>drawer.locator(".draft-heading").evaluate(head=>[...head.querySelectorAll("[data-slot=dialog-title],.status,[role=tab],.draft-heading-actions button")].map(one=>{const {left,right,top,bottom}=one.getBoundingClientRect();return {left,right,top,bottom,tall:bottom-top,name:one.getAttribute("aria-label")??one.textContent};}));
  for(const name of ["Overview","Activity"]){await tab(drawer,name).click();await page.waitForTimeout(350);const all=await boxes();assert.equal(all.length,6);
    for(const [index,one] of all.entries()){assert.ok(one.left>=0&&one.right<=width,`${one.name} leaves the window`);for(const other of all.slice(index+1))assert.ok(one.right<=other.left+.5||other.right<=one.left+.5||one.bottom<=other.top+.5||other.bottom<=one.top+.5,`${one.name} and ${other.name} lie on each other`);}
    const mark=await drawer.locator(".envelope-tabs").evaluate(list=>{const a=list.querySelector("[data-slide-mark]").getBoundingClientRect(),b=list.querySelector("[aria-selected=true]").getBoundingClientRect();return Math.abs(a.left-b.left)+Math.abs(a.width-b.width);});assert.ok(mark<1.5,"the mark is not under the open tab");await look(page,`tabs-${width}${dark?"-dark":""}-${name}`);}
  assert.equal(await drawer.locator(".envelope-tabs").evaluate(node=>node.getBoundingClientRect().height),width<500?44:36);
  // A press on the very edge of the bar counts too.
  for(const [name,edge] of [["Overview",1],["Activity",-1]]){const bar=await drawer.locator(".envelope-tabs").boundingBox(),one=await tab(drawer,name).boundingBox();await page.mouse.click(one.x+one.width/2,edge>0?bar.y+1:bar.y+bar.height-1);assert.equal(await tab(drawer,name).getAttribute("aria-selected"),"true",`the edge of ${name} does nothing`);}
},()=>({width,height:width<500?844:960,dark,touch:width<500,list:[sentEnvelope("part-signed",{title:"Fictional studio services and equipment agreement for the whole year"})]}));
await check("the tabs slide in from their side, and stand still for whoever asked for less motion",async({page,drawer,show})=>{
  const moving=()=>drawer.evaluate(el=>el.getAnimations({subtree:true}).filter(one=>/^ui-from/.test(one.animationName??"")).map(one=>one.animationName));
  await show();assert.deepEqual(await moving(),[]);await tab(drawer,"Activity").click();assert.deepEqual(await moving(),["ui-from-end"]);await tab(drawer,"Overview").click();assert.deepEqual(await moving(),["ui-from-start"]);
  await page.emulateMedia({reducedMotion:"reduce"});await tab(drawer,"Activity").click();assert.deepEqual(await moving(),[]);assert.equal(await drawer.locator("[data-slide-mark]").evaluate(node=>getComputedStyle(node).transitionDuration),"0s");
},()=>({list:[sentEnvelope("completed")]}));
await check("what was done a moment ago is there when Activity is opened",async({page,drawer,list,show})=>{
  await show();list[0].events.push({id:"late",event:"sender_opened",actor:"u1",actor_name:"Alex Rivera",file:"Price list 2027.pdf",created_at:"2026-12-24T10:00:00Z",data:{}});await tab(drawer,"Activity").click();await activity(drawer).getByRole("cell",{name:"Opened a file"}).waitFor();void page;
},()=>({list:[sentEnvelope("completed")]}));
await check("the activity of a draft is the same table, in its own window",async({page,drawer,show})=>{
  await show();await button(drawer,"More for this draft").click();await page.getByRole("menuitem",{name:"Activity",exact:true}).click();const dialog=page.getByRole("dialog",{name:"Activity",exact:true});await activity(dialog).waitFor();assert.deepEqual(await activity(dialog).getByRole("columnheader").allInnerTexts(),["What happened","Who","Details","Time (UTC)"]);await look(page,"activity-draft");
},()=>({list:[envelope("Fixture draft",{events:[{id:"d1",event:"draft_created",actor:"u1",actor_name:"Alex Rivera",created_at:"2026-12-20T09:00:00Z",data:{}},{id:"d2",event:"document_added",actor:"u1",actor_name:"Alex Rivera",file:"Fixture agreement.pdf",created_at:"2026-12-20T09:01:00Z",data:{}}]})]}));
await check("an envelope opened before is there at once, and what changed meanwhile follows",async({page,drawer,list,show})=>{
  const link=page.locator(".document-link").first(),close=async()=>{await page.keyboard.press("Escape");await drawer.waitFor({state:"detached"});};
  await show();const whole=await drawer.innerText();await close();
  let open;const held=new Promise(resolve=>{open=resolve;});await page.route("**/api/envelopes/*",async route=>{await held;await route.fallback();});
  await link.click();await drawer.locator("#envelope-now").waitFor();assert.equal(await drawer.locator("[data-page-loader]").count(),0);assert.equal(await drawer.innerText(),whole);
  Object.assign(list[0],{state:"part-signed",version:list[0].version+1,recipients:[signed("Avery Morgan",1),list[0].recipients[1]]});open();await wait(async()=>/^Waiting for Jordan Lee\./.test(await sentence(drawer)),"the newer state did not follow");
},()=>({list:[sentEnvelope("sent")]}));
await check("while people sign, the page keeps up by itself and leaves an open dialog alone",async({page,list,show})=>{
  await page.clock.install();const drawer=await show(),dialog=await part(page,drawer,"Void envelope","Void this envelope?");await dialog.getByLabel("Reason",{exact:true}).fill("Still typing");
  Object.assign(list[0],{state:"part-signed",version:4,recipients:[signed("Avery Morgan",1),list[0].recipients[1]]});await page.clock.runFor(21000);await wait(async()=>/^Waiting for Jordan Lee\./.test(await sentence(drawer)),"the page did not keep up");
  assert.equal(await dialog.getByLabel("Reason",{exact:true}).inputValue(),"Still typing");
},()=>({list:[sentEnvelope("sent")]}));

// Addresses and keyboard
for(const place of ["drawer","page"])await check(`older addresses still lead to the right part, in the ${place}`,async({page,list,state,start})=>{
  await start();const {origin}=new URL(page.url()),[one]=list,go=async query=>{await page.goto(place==="drawer"?`${origin}/envelopes?envelope=${one.id}&${query}`:`${origin}/envelopes/${one.id}?${query}`);await page.locator(".envelope-view").waitFor();};
  for(const [query,area] of [["step=recipients","people"],["step=signing","people"],["step=fields","documents"],["tab=activity","activity"]]){await go(query);await focusOn(page,`envelope-${area}`);await page.waitForTimeout(350);const box=await page.locator(`#envelope-${area}`).boundingBox();assert.ok(box.y>=0&&box.y<900,`${query} is not in view (${box.y})`);if(place==="drawer")assert.equal(await page.evaluate(()=>window.scrollY),0);}
  for(const [query,title] of [["step=sharing","Share with a colleague"],["step=lifecycle","Reminders and retention"]]){await go(query);const dialog=page.getByRole("dialog",{name:title,exact:true});await dialog.waitFor();await page.keyboard.press("Escape");await dialog.waitFor({state:"detached"});assert.equal(new URL(page.url()).searchParams.get("step"),null);await focusOn(page,"More for this envelope");}
  await go("step=review");assert.equal(await page.getByRole("dialog",{name:"Share with a colleague"}).count(),0);state.role="read-only";await go("step=sharing");await page.waitForTimeout(300);assert.equal(await page.getByRole("dialog",{name:"Share with a colleague"}).count(),0);
},()=>({list:[sentEnvelope("completed")]}));
await check("by keyboard: every action is reached in reading order, and the menu opens, chooses and closes",async({page,drawer,show})=>{
  await show();await button(drawer,"More for this envelope").focus();const passed=[];
  for(let i=0;i<9;i++){await page.keyboard.press("Tab");passed.push(await page.evaluate(()=>{const {activeElement:at}=document,{outlineWidth,boxShadow}=getComputedStyle(at);return [at.getAttribute("aria-label")??at.textContent,outlineWidth!=="0px"||boxShadow!=="none"];}));}
  assert.deepEqual(passed.map(([name])=>name),["Close","Send a reminder","Send a reminder to Jordan Lee","More for Jordan Lee","View Studio services agreement.pdf","View Price list 2027.pdf","Change reminders and retention","Overview","More for this envelope"]);assert.ok(passed.every(([,seen])=>seen),`focus is not visible: ${JSON.stringify(passed)}`);
  await page.keyboard.press("Enter");await focusOn(page,"Share with a colleague");await page.keyboard.press("End");await focusOn(page,"Void envelope");await page.keyboard.press("Enter");const dialog=page.getByRole("dialog",{name:"Void this envelope?"});await dialog.waitFor();await focusOn(page,"part-reason");await page.keyboard.press("Escape");await dialog.waitFor({state:"detached"});await focusOn(page,"More for this envelope");
},()=>({email:true,list:[sentEnvelope("part-signed")]}));
await check("nothing on the page runs twice: every action waits while one is running",async({page,state,show})=>{
  const drawer=await show();state.answers.set("POST manage/reminder",{body:{}});state.hold=gate();await button(drawer,"Send a reminder").click();await wait(()=>button(drawer,"Close").isDisabled(),"Close stays available");
  for(const name of ["Send a reminder","Send a reminder to Jordan Lee","More for this envelope","Change reminders and retention"])assert.equal(await button(drawer,name).isDisabled(),true,name);await page.keyboard.press("Escape");await page.waitForTimeout(250);assert.equal(await drawer.getAttribute("data-state"),"open");
  state.hold.release();state.hold=null;await drawer.getByText("Jordan Lee gets a reminder.").waitFor();assert.equal(state.calls.filter(call=>call==="POST manage/reminder").length,1);
},()=>({email:true,list:[sentEnvelope("part-signed")]}));

// Somebody locked out, reminders, templates and the list
for(const width of [1440,390,320])await check(`somebody locked out is shown in the list and gets a new code in one step (${width}px)`,async({page,state,list,show,start})=>{
  const [one]=list,jordan=one.recipients[1],asked=[];state.answers.set("POST manage/recipient-correct",request=>{asked.push(request.postDataJSON());delete jordan.locked;one.locked=false;return {body:{emailed:false,newLink:false}};});
  await start();await page.getByText("Signer locked out").first().waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);if(process.env.SHOTS){await page.waitForTimeout(250);await page.screenshot({path:`${process.env.SHOTS}/locked-list-${width}.png`});}const drawer=await show();await drawer.getByText("Locked: too many wrong access codes").waitFor();assert.equal(await button(drawer,"Send a reminder").count(),0,"a locked person is reminded");await look(page,`locked-${width}`);
  await button(drawer,"Set a new access code for Jordan Lee").click();const dialog=page.getByRole("dialog",{name:"Set a new access code",exact:true});await dialog.getByLabel("New access code").fill("654321");await look(page,`locked-code-${width}`);await saving(page).click();await dialog.waitFor({state:"detached"});assert.equal(asked[0].accessCode,"654321");await drawer.getByText("Locked: too many wrong access codes").waitFor({state:"detached"});
},()=>{const one=sentEnvelope("part-signed",{locked:true});Object.assign(one.recipients[1],{locked:true,has_access_code:true});return {width,touch:width<500,email:true,list:[one]};});
await check("deleting an envelope first names the templates that stop working",async({page,show})=>{
  const drawer=await show(),dialog=await part(page,drawer,"Delete","Delete this envelope?");await dialog.getByText("The template “Studio terms” uses its files, so it can’t be used until the envelope is restored.").waitFor();
},()=>({list:[sentEnvelope("completed",{templates:["Studio terms"]})]}));
await check("a change from elsewhere keeps the typed reason and offers to load the newest state",async({page,state,list,show})=>{
  const drawer=await show(),dialog=await part(page,drawer,"Void envelope","Void this envelope?");await dialog.getByLabel("Reason",{exact:true}).fill("Wrong price list");state.answers.set("POST void",{status:409,body:{error:"This envelope changed.",code:"VERSION_CONFLICT"}});await button(dialog,"Void envelope").click();
  list[0].version=5;state.answers.clear();await button(dialog,"Reload").click();await wait(async()=>await button(dialog,"Reload").count()===0,"the newest state was not loaded");assert.equal(await dialog.getByLabel("Reason",{exact:true}).inputValue(),"Wrong price list");
},()=>({list:[sentEnvelope("sent")]}));
await check("the list tells no match from no envelopes, and clears the filters",async({page,start})=>{
  await start();const search=page.getByRole("textbox",{name:"Search envelopes"}).or(page.getByRole("searchbox",{name:"Search envelopes"}));await search.fill("nothing like this");await page.getByText("No envelope fits the search and filters.").waitFor();assert.equal(await page.getByText("No envelopes here yet").count(),0);await page.getByRole("button",{name:"Clear search and filters"}).click();await page.locator(".document-link").first().waitFor();assert.equal(await search.inputValue(),"");
});
await check("saving as a template asks what each person is, and refuses the same word twice",async({page,state,list,show})=>{
  let saved;state.answers.set("POST manage/template-save",request=>{saved=request.postDataJSON();return {body:{id:"t1"}};});const drawer=await show(),dialog=await part(page,drawer,"Save as a template"),save=button(dialog,"Save template");
  await dialog.getByLabel("Template name").fill("Studio terms");await dialog.getByLabel("What is Avery Morgan?").fill("Client");assert.equal(await save.isDisabled(),true);await dialog.getByLabel("What is Jordan Lee?").fill("client");await dialog.getByText("Somebody else has this role already.",{exact:false}).waitFor();assert.equal(await save.isDisabled(),true);
  await dialog.getByLabel("What is Jordan Lee?").fill("Owner, Studio");await save.click();await dialog.getByText("Template saved.",{exact:false}).waitFor();assert.deepEqual(saved.roles.map(({name})=>name),["Client","Owner, Studio"]);void list;
},()=>({list:[sentEnvelope("sent")]}));
await finish();
