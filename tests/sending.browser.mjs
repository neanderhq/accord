// Sending in three steps: documents and people, placing the fields, reviewing. Run it against a running local copy.
import assert from "node:assert/strict";
import { choice } from "./helpers/browser-checks.mjs";
import { bytes,envelope,envelopeChecks,file,fits,gate,opensAnywhere,paperPage,person,signature,upload,wait } from "./helpers/envelopes.mjs";

const {check,finish}=await envelopeChecks(process.env.ACCORD_SENDING_ORIGIN||"http://127.0.0.1:56327",choice(process.argv[2]));
const button=(where,name)=>where.getByRole("button",{name,exact:true});
const cont=drawer=>button(drawer,"Continue").click();
const named=(drawer,at=0)=>drawer.getByLabel("Name",{exact:true}).nth(at),mailed=(drawer,at=0)=>drawer.getByLabel("Email",{exact:true}).nth(at);
const footer=drawer=>drawer.locator(".draft-footer p");
/** Focus may move one frame after the press. */
const focusOn=(page,what)=>wait(async()=>{const now=await focused(page);return what instanceof RegExp?what.test(now):now===what;},`the focus is not on ${what}`);
const focused=page=>page.evaluate(()=>document.activeElement?.getAttribute("aria-label")||document.activeElement?.id||document.activeElement?.textContent);
const saved=(state,count)=>wait(()=>state.saves>=count,`the draft was not saved ${count} times`);
const drawn=drawer=>drawer.locator(".document-page[data-drawn]").first().waitFor();
const layer=(drawer,at=0)=>drawer.locator(".place-layer").nth(at);
const boxes=drawer=>drawer.locator(".place-box");
const at=(box,x,y)=>[box.x+box.width*x,box.y+box.height*y];
/** Two people, one file with two pages, nothing placed yet. */
const two=(values={})=>envelope("Fixture agreement",{recipients:[person("Avery Morgan"),person("Jordan Lee",2)],fields:[],...values});
const toFields=async({show})=>{const drawer=await show();await cont(drawer);await drawn(drawer);return drawer;};

// Documents and people
const longName=`Fictional_${"studio_services_agreement_".repeat(3)}2027`,longFiles=()=>["_a.pdf","_b.pdf"].map(end=>file(longName+end));
for(const [width,dark] of [[1440,false],[1440,true],[390,false],[390,true],[320,false]])await check(`long file names without spaces stay in their place in every step (${width}px, ${dark?"dark":"light"})`,async({page,state,show})=>{
 const look=async name=>{await page.waitForTimeout(250);if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/long-${width}${dark?"-dark":""}-${name}.png`});await fits(page,name);};
 const drawer=await show();await look("1-files");
 state.answers.set("POST documents",{status:400,body:{error:`“${longName}.pdf” is damaged or not a PDF. Open it on your computer, save it as a new PDF and upload that.`,code:"PDF_INVALID"}});
 await page.locator("#pdf-upload").setInputFiles(upload(`${longName}.pdf`));await drawer.getByText(/is damaged or not a PDF/).waitFor();await look("1-refused");
 await button(drawer,`Remove ${longName}_a.pdf`).click();const ask=page.getByRole("alertdialog");await ask.waitFor();await look("1-remove");await ask.getByRole("button",{name:/^Keep/}).click();await ask.waitFor({state:"detached"});
 await cont(drawer);await drawn(drawer);await drawer.getByText(`Still needs a field: ${longName}_b.pdf`).waitFor();await look("2-place");
 await cont(drawer);await look("2-missing");await layer(drawer,2).scrollIntoViewIfNeeded();await look("2-second");
 if(await drawer.locator("[data-tool=signature][aria-pressed=true]").count()===0)await drawer.locator("[data-tool=signature]").click();await layer(drawer,2).click({position:{x:90,y:90}});await cont(drawer);await drawer.locator(".draft-summary").waitFor();await look("3-review");
 await button(drawer,"Send").click();await drawer.getByRole("heading",{name:"Ready for signing"}).waitFor();await look("4-sent");await button(drawer,"Envelope details").click();await drawer.locator("#envelope-now").waitFor();await look("5-details");await button(drawer,`View ${longName}_a.pdf`).click();await page.locator(".document-preview .document-page[data-drawn]").first().waitFor();await look("5-file");
},()=>({width,dark,touch:width<500,list:[(()=>{const documents=longFiles(),one=envelope(longName,{documents,fields:[]});one.fields=[signature(one)];return one;})()]}));
await check("one draft comes from the first file, takes its name and is sent once, through every step and problem",async({page,state,envelopes,create})=>{
 const drawer=await create();
 assert.equal(await drawer.locator("[data-slot=dialog-title]").textContent(),"Send for signature");assert.equal(await button(drawer,"More for this draft").count(),0);
 await cont(drawer);await focusOn(page,"choose-files");
 for(const text of ["Add at least one file.","Add at least one person who signs.","Enter a name for the envelope."])await drawer.getByText(text,{exact:true}).waitFor();
 assert.equal(state.created,0,"nothing is made by a Continue that went nowhere");
 state.answers.set("POST envelopes",{status:400,body:{error:"“Broken.pdf” is damaged or not a PDF.",code:"PDF_INVALID"}});
 await drawer.locator("#pdf-upload").setInputFiles(upload("Broken.pdf"));await drawer.locator("li[data-state=refused]").waitFor();await drawer.getByRole("alert").getByText("“Broken.pdf” is damaged or not a PDF.").waitFor();assert.equal(state.created,0);
 state.answers.clear();
 await drawer.locator("#pdf-upload").setInputFiles([upload("Studio_agreement.pdf"),upload("Price list.pdf")]);await button(drawer,"Remove Price list.pdf").waitFor();
 assert.equal(state.created,1);assert.equal(state.uploads,2);assert.equal(await drawer.locator("li[data-state=refused]").count(),0,"an older refusal goes when new files are chosen");
 assert.equal(await drawer.locator("#envelope-title").inputValue(),"Studio agreement");assert.match(page.url(),/[?&]envelope=[\w-]{36}/);
 // Another person is not wrong before anything was typed.
 for(const at of [0,1]){await button(drawer,"Add another person").click();await focusOn(page,"Name");assert.equal(await named(drawer,at).getAttribute("aria-invalid"),null);}
 assert.equal(await drawer.getByText("Add at least one person who signs.").count(),0);
 await named(drawer).fill("Dana Okafor");await mailed(drawer).fill("dana@client.test");await named(drawer,1).fill("Luis Moreno");await mailed(drawer,1).fill("luis@");
 await cont(drawer);await drawer.getByText("Enter a full email address.",{exact:true}).waitFor();await wait(()=>mailed(drawer,1).evaluate(node=>node===document.activeElement),"the wrong address has no focus");
 await mailed(drawer,1).fill("luis@client.test");await drawer.locator("#envelope-note").fill("Please sign by Friday.");await cont(drawer);await drawn(drawer);
 // Continue without a field picks the person and the tool.
 assert.equal(await footer(drawer).textContent(),"Still needs a signature field: Dana Okafor, Luis Moreno");
 for(const [index,name] of ["Dana Okafor","Luis Moreno"].entries()){
  await cont(drawer);const tool=button(drawer,"Signature");assert.equal(await tool.getAttribute("aria-pressed"),"true");
  assert.match(await drawer.locator(".place-people [aria-pressed=true]").textContent(),new RegExp(name));await drawer.getByText(`${name} still needs a signature field.`).waitFor({state:"attached"});
  await layer(drawer).click({position:{x:150+index*250,y:200}});await wait(async()=>await boxes(drawer).count()===index+1,"the field was not placed");await button(drawer,"Done").click();
 }
 assert.equal(await footer(drawer).textContent(),"Still needs a field: Price list.pdf");await cont(drawer);await drawer.getByText("Price list.pdf still needs a field.").waitFor({state:"attached"});
 await button(drawer,"Initials").click();await drawer.locator("[id^=draft-document-]").nth(1).locator(".place-layer").first().click({position:{x:200,y:120}});
 assert.equal(await footer(drawer).textContent(),"Everyone has a signature field.");await cont(drawer);
 const summary=drawer.locator(".draft-summary");for(const text of ["Studio_agreement.pdf","dana@client.test · 1 field","Please sign by Friday.","3 fields on 2 pages"])await summary.getByText(text).waitFor();
 // Change goes to the right place and back again.
 await button(drawer,"Change message").click();await focusOn(page,"envelope-title");await cont(drawer);await drawn(drawer);await cont(drawer);
 state.answers.set("POST send",{status:503,body:{error:"Fixture send failed. Try again."}});await button(drawer,"Send").click();await drawer.getByText("Fixture send failed. Try again.").waitFor();assert.equal(state.sends,0);
 state.answers.clear();state.hold=gate();await button(drawer,"Send").click();await button(drawer,"Sending…").waitFor();
 await page.keyboard.press("Escape");await page.mouse.click(4,4);await page.evaluate(()=>history.back());await page.waitForTimeout(300);assert.equal(await drawer.getAttribute("data-state"),"open");assert.equal(await button(drawer,"Close").isDisabled(),true);
 state.hold.release();state.hold=null;await drawer.getByRole("heading",{name:"Ready for signing"}).waitFor();await focusOn(page,"Ready for signing");
 assert.equal(state.sends,1);assert.equal(state.created,1);const [made]=envelopes.values();
 assert.deepEqual([made.title,made.note,made.recipients.map(one=>one.name),made.fields.length],["Studio agreement","Please sign by Friday.",["Dana Okafor","Luis Moreno"],3]);assert.equal(state.sent[0].expiresInDays,7);
},{list:[]});

await check("closing without a file leaves nothing behind, and typing asks first",async({page,state,drawer,create})=>{
 await create();await button(drawer,"Close").click();await drawer.waitFor({state:"detached"});assert.equal(state.created,0);
 await create();await button(drawer,"Add another person").click();await named(drawer).fill("Dana Okafor");await page.keyboard.press("Escape");const ask=page.getByRole("alertdialog",{name:"Discard unsaved changes?"});await ask.getByText("No draft has been made yet").waitFor();
 await button(ask,"Keep editing").click();await ask.waitFor({state:"detached"});assert.equal(await named(drawer).inputValue(),"Dana Okafor");
 await button(drawer,"Close").click();await button(ask,"Discard changes").click();await drawer.waitFor({state:"detached"});assert.equal(state.created,0);
},{list:[]});

await check("a draft saves itself while typing, before closing, and keeps an unfinished address",async({page,state,list,drawer,show})=>{
 const [draft]=list;await show();await mailed(drawer).fill("avery@");await saved(state,1);assert.equal(draft.recipients[0].email,"avery@");await wait(async()=>await footer(drawer).textContent()==="Your draft is saved.","the draft does not say that it is saved");
 await drawer.locator("#envelope-title").fill("Renamed agreement");await button(drawer,"Close").click();await drawer.waitFor({state:"detached"});assert.equal(draft.title,"Renamed agreement");assert.equal(await page.getByRole("alertdialog").count(),0);
 await page.locator(".document-link").filter({hasText:"Renamed agreement"}).click();await drawer.locator("#envelope-title").waitFor();assert.equal(await mailed(drawer).inputValue(),"avery@");
 // What can't be saved is a question.
 state.answers.set("PATCH envelope","offline");await drawer.locator("#folder").fill("Unsaved folder");await button(drawer,"Close").click();await page.getByRole("alertdialog").getByText("Your last changes couldn’t be saved.").waitFor();await button(page.getByRole("alertdialog"),"Keep editing").click();
 assert.equal(await footer(drawer).textContent(),"Not saved yet.");state.answers.clear();await page.evaluate(()=>window.dispatchEvent(new Event("online")));await wait(()=>draft.folder==="Unsaved folder","the draft was not saved after the connection came back");
},()=>({list:[envelope("Fixture agreement",{folder:"Fixture folder"})]}));

await check("an automatic save that fails is told without taking the focus from someone who types",async({page,state,list,show})=>{
 const drawer=await show();state.answers.set("PATCH envelope",{status:503,body:{error:"Fixture save failed."}});
 await named(drawer).fill("Avery");await drawer.getByText("Fixture save failed.").waitFor();assert.equal(await named(drawer).evaluate(node=>node===document.activeElement),true);await page.keyboard.type(" Kept");assert.equal(await named(drawer).inputValue(),"Avery Kept");
 state.answers.clear();await button(drawer,"Try again").click();await wait(()=>list[0].recipients[0].name==="Avery Kept","the draft was not saved");await drawer.getByText("Fixture save failed.").waitFor({state:"detached"});
});

await check("a draft changed elsewhere offers the latest version instead of writing over it",async({page,state,list,show})=>{
 const drawer=await show(),[draft]=list;draft.version=9;draft.title="Changed elsewhere";await named(drawer).fill("Mine");
 await button(drawer,"Open the latest version").click();await button(page.getByRole("alertdialog"),"Open the latest version").click();await wait(async()=>await drawer.locator("#envelope-title").inputValue()==="Changed elsewhere","the latest version was not opened");assert.equal(await named(drawer).inputValue(),"Avery Morgan");assert.equal(state.saves,0);
 await named(drawer).fill("Mine again");await saved(state,1);assert.equal(draft.recipients[0].name,"Mine again");
});

await check("a lost answer to a save, a file or the sending is looked up, and nothing happens twice",async({state,list,show})=>{
 const drawer=await show(),[draft]=list;
 state.lost.add("PATCH envelope");await named(drawer).fill("Avery Kept");await saved(state,1);await drawer.getByText("Your draft is saved.").waitFor();assert.equal(await drawer.locator(".draft-error").count(),0);
 await mailed(drawer).fill("avery.kept@client.test");await saved(state,2);assert.equal(draft.recipients[0].email,"avery.kept@client.test");
 state.lost.add("POST documents");await drawer.locator("#pdf-upload").setInputFiles(upload("Added once.pdf"));await button(drawer,"Remove Added once.pdf").waitFor();assert.equal(state.uploads,1);assert.equal(draft.documents.length,2);
 await button(drawer,"Remove Added once.pdf").click();await button(drawer,"Remove Added once.pdf").waitFor({state:"detached"});
 await cont(drawer);await drawn(drawer);await cont(drawer);state.lost.add("POST send");await button(drawer,"Send").click();await drawer.getByRole("heading",{name:"Ready for signing"}).waitFor();assert.equal(state.sends,1);
});

await check("files: several at once, each with its own result, order by keyboard and by dragging, and removal",async({page,state,list,show})=>{
 const drawer=await show(),[draft]=list;
 const chooser=page.waitForEvent("filechooser");await button(drawer,"Add file").click();assert.equal((await chooser).isMultiple(),true);
 await (await chooser).setFiles([upload("Second.pdf"),upload("Third.docx",Buffer.from("Fictional"),"application/vnd.openxmlformats-officedocument.wordprocessingml.document"),upload("Too large.pdf",Buffer.alloc(8*1024*1024+1))]);
 await drawer.locator("li[data-state=refused]").getByText("Not added",{exact:true}).waitFor();await drawer.getByRole("alert").getByText("“Too large.pdf” is larger than 8 MB. Make it smaller or split it.").waitFor();
 const sizes=await drawer.locator(".file-tiles>li").evaluateAll(all=>all.map(one=>{const {width,height}=one.getBoundingClientRect();return `${Math.round(width)}x${Math.round(height)}`;}));assert.equal(new Set(sizes).size,1,`the cards differ: ${sizes}`);
 assert.equal(state.uploads,2);assert.deepEqual(state.uploadTypes,["application/pdf","application/vnd.openxmlformats-officedocument.wordprocessingml.document"]);
 await button(drawer,"Close the message about Too large.pdf").click();assert.equal(await drawer.locator("li[data-state]").count(),0);
 const order=()=>drawer.locator(".file-tiles b").allTextContents();assert.deepEqual(await order(),["Fixture agreement.pdf","Second.pdf","Third.docx"]);
 await drawer.getByRole("button",{name:"View Third.docx"}).focus();await page.keyboard.press("ArrowLeft");assert.deepEqual(await order(),["Fixture agreement.pdf","Third.docx","Second.pdf"]);await focusOn(page,"View Third.docx");await page.waitForTimeout(450);await drawer.getByText("Third.docx is now file 2 of 3.").waitFor({state:"attached"});
 const from=await drawer.getByRole("button",{name:"View Second.pdf"}).boundingBox(),to=await drawer.getByRole("button",{name:"View Fixture agreement.pdf"}).boundingBox();
 await page.mouse.move(...at(from,.5,.5));await page.mouse.down();await page.mouse.move(...at(to,.6,.5),{steps:8});await page.mouse.move(...at(to,.3,.5),{steps:4});await page.mouse.up();
 assert.deepEqual(await order(),["Second.pdf","Fixture agreement.pdf","Third.docx"]);await wait(()=>draft.documents.map(one=>one.name).join()==="Second.pdf,Fixture agreement.pdf,Third.docx","the order was not saved");
 // A file with fields asks, one without does not.
 await button(drawer,"Remove Third.docx").click();await button(drawer,"Remove Third.docx").waitFor({state:"detached"});assert.equal(await page.getByRole("alertdialog").count(),0);
 await button(drawer,"Remove Fixture agreement.pdf").click();const ask=page.getByRole("alertdialog",{name:"Remove Fixture agreement.pdf?"});await ask.getByText("1 field placed on this file will be removed too.").waitFor();await page.keyboard.press("Escape");await ask.waitFor({state:"detached"});await focusOn(page,"Remove Fixture agreement.pdf");
 state.answers.set("POST remove-document",{status:409,body:{error:"A template uses this file.",code:"DOCUMENT_IN_TEMPLATE"}});await button(drawer,"Remove Fixture agreement.pdf").click();await button(ask,"Remove").click();await drawer.getByRole("alert").filter({hasText:"Fixture agreement.pdf"}).getByText("A template uses this file.").waitFor();
 state.answers.clear();await button(drawer,"Remove Fixture agreement.pdf").click();await button(ask,"Remove").click();await button(drawer,"Remove Fixture agreement.pdf").waitFor({state:"detached"});assert.deepEqual(draft.fields,[]);
});

await check("files can be dropped anywhere on the first step",async({page,state,show})=>{
 const drawer=await show(),body=drawer.locator(".draft-body"),data=await page.evaluateHandle(raw=>{const files=new DataTransfer();files.items.add(new File([Uint8Array.from(raw)],"Dropped.pdf",{type:"application/pdf"}));return files;},[...bytes]);
 await body.dispatchEvent("dragover",{dataTransfer:data});assert.equal(await body.getAttribute("data-over"),"true");await body.dispatchEvent("drop",{dataTransfer:data});await button(drawer,"Remove Dropped.pdf").waitFor();assert.equal(await body.getAttribute("data-over"),null);assert.equal(state.uploads,1);
});

await check("people: order by keyboard and by dragging, access codes, and removing someone with fields",async({page,state,list,show})=>{
 const drawer=await show(),[draft]=list,order=()=>drawer.locator(".person-row input[aria-label=Name]").evaluateAll(all=>all.map(one=>one.value));
 assert.equal(await drawer.getByRole("button",{name:/^Move Avery/}).count(),0,"the order matters only when people sign one after another");
 await drawer.getByRole("checkbox",{name:/one after another/}).click();await drawer.getByRole("button",{name:/^Move Jordan Lee/}).focus();await page.keyboard.press("ArrowUp");assert.deepEqual(await order(),["Jordan Lee","Avery Morgan"]);await focusOn(page,/^Move Jordan Lee, signs as number 1/);await page.waitForTimeout(450);
 const from=await drawer.getByRole("button",{name:/^Move Jordan/}).boundingBox(),to=await drawer.getByRole("button",{name:/^Move Avery/}).boundingBox();await page.mouse.move(...at(from,.5,.5));await page.mouse.down();await page.mouse.move(...at(to,.5,.5),{steps:8});await page.mouse.move(...at(to,.5,1.1),{steps:4});
 // While dragging a slot shows the new place and nothing is changed yet. Escape puts the person back.
 const slot=drawer.locator(".sort-slot"),aim=async()=>{await wait(async()=>Math.abs((await slot.boundingBox()).y-first.y)>20,"the slot stays at the old place");assert.deepEqual(await order(),["Jordan Lee","Avery Morgan"]);},first=await drawer.locator("[data-dragging]").evaluate(node=>{const {top,height}=node.parentElement.getBoundingClientRect();return {y:top,height};});
 // The whole row travels, faded, also sideways. It is not only the handle.
 const carried=drawer.locator("[data-dragging]"),was=await carried.boundingBox();await page.mouse.move(...at(to,.5,1.1).map((value,index)=>index?value:value+30),{steps:3});const now=await carried.boundingBox();assert.ok(Math.abs(now.x-was.x-30)<2&&now.width>250,"the row does not follow the pointer");assert.equal(await carried.evaluate(node=>getComputedStyle(node).opacity),"0.6");
 await aim();await page.keyboard.press("Escape");assert.equal(await slot.count(),0);assert.deepEqual(await order(),["Jordan Lee","Avery Morgan"]);assert.equal(await page.getByRole("dialog").count(),1);await page.mouse.up();
 await page.waitForTimeout(450);await page.mouse.move(...at(from,.5,.5));await page.mouse.down();await page.mouse.move(...at(to,.5,1.1),{steps:8});await aim();await page.mouse.up();assert.deepEqual(await order(),["Avery Morgan","Jordan Lee"]);assert.equal(await drawer.locator(".sort-slot,[data-sorting],[data-dragging]").count(),0);
 await wait(()=>draft.routing==="sequential"&&draft.recipients[1].name==="Jordan Lee"&&draft.recipients[1].routing_order===2,"the order was not saved");
 const code=drawer.getByLabel("Access code",{exact:true});await button(drawer,"Protect with an access code for Jordan Lee").click();await code.fill("short");await cont(drawer);await drawer.getByText("Use 6 characters or more.").waitFor();await code.fill("Fixture-1");
 await wait(()=>draft.recipients[1].has_access_code,"the code was not saved");const count=state.saves;await named(drawer).fill("Avery Kept");await saved(state,count+1);assert.equal("accessCode" in state.patches.at(-1).recipients[1],false,"a saved code is not sent again");
 await button(drawer,"Remove the access code for Jordan Lee").click();await wait(()=>!draft.recipients[1].has_access_code,"the code was not removed");
 await button(drawer,"Remove Avery Kept").click();const ask=page.getByRole("alertdialog",{name:"Remove Avery Kept?"});await ask.getByText("1 field placed for this person will be removed too.").waitFor();await button(ask,"Remove").click();
 assert.deepEqual(await order(),["Jordan Lee"]);await wait(()=>draft.recipients.length===1&&!draft.fields.length,"the person was not removed");
},()=>{const draft=two();draft.fields=[signature(draft)];return {list:[draft]};});

for(const [width,dark] of [[1440,false],[390,true],[320,false]])await check(`people who only get a copy: added below, chosen when, checked and reviewed (${width}px)`,async f=>{
 const {page,list,show}=f,drawer=await show(),[draft]=list,look=async name=>{await page.waitForTimeout(250);if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/copies-${width}-${name}.png`});await fits(page,name);},row=name=>drawer.getByRole("group",{name:`Copy for ${name}`,exact:true}),field=(where,name)=>where.getByLabel(name,{exact:true});
 assert.equal(await drawer.getByText(/^They get the documents by email/).count(),0,"nothing to read before it is needed");
 await button(drawer,"Add another person who only gets a copy").click();await page.keyboard.type("Rui Costa");await field(row("Rui Costa"),"Email").fill("rui@");await button(drawer,"Add another person who only gets a copy").click();
 // A row nobody typed in is no problem; an unfinished address is.
 await cont(drawer);await drawer.getByText("Enter a full email address.",{exact:true}).waitFor();assert.equal(await drawer.locator(".draft-problem").count(),1);await focusOn(page,"Email");await page.keyboard.press("End");await page.keyboard.type("client.test");
 await field(row("Copy 2"),"Email").fill("RUI@client.test");await cont(drawer);await drawer.getByText("This address is listed twice.").waitFor();await field(row("RUI@client.test"),"Email").fill("records@client.test");
 await drawer.getByRole("combobox",{name:"When Rui Costa gets it"}).click();await page.getByRole("option",{name:"Both times"}).click();await look("1-people");
 await button(drawer,"Add another person who only gets a copy").click();await button(drawer,"Remove Copy 3").click();await focusOn(page,"Name");
 await wait(()=>draft.copies.length===2&&draft.copies[0].gets==="both","the copies were not saved");assert.deepEqual(draft.copies.map(({name,email,gets})=>[name,email,gets]),[["Rui Costa","rui@client.test","both"],["","records@client.test","signed"]]);
 await cont(drawer);await drawn(drawer);await cont(drawer);const review=drawer.locator(".draft-summary");await review.getByText("Only get a copy").waitFor();await review.getByText("rui@client.test · Both times").waitFor();
 for(const [name,below] of [["Rui Costa","rui@client.test · Both times"],["records@client.test","When everyone has signed"]]){
  const line=review.getByText(below,{exact:true});assert.equal(await line.count(),1,below);
  assert.deepEqual(await line.evaluate(small=>{const range=document.createRange();range.selectNode(small.previousSibling);return [range.toString(),small.getBoundingClientRect().top>=range.getBoundingClientRect().bottom-2];}),[name,true],`${name} runs into the line that belongs below it`);
 }await look("2-review");
 await button(drawer,"Change copies").click();await focusOn(page,"Name");await button(drawer,"Remove Rui Costa").click();await button(drawer,"Remove records@client.test").click();await focusOn(page,"add-copy");await wait(()=>draft.copies.length===0,"the copies were not removed");
},()=>({width,dark,touch:width<500,list:[envelope("Fixture agreement")]}));
for(const [width,dark] of [[1440,false],[1440,true],[800,false],[390,false],[390,true],[320,false]])await check(`who signs and who only gets a copy stand in the same row (${width}px, ${dark?"dark":"light"})`,async({page,drawer,list,show})=>{
 await show();const add=drawer.getByRole("button",{name:/^Add another/}),look=async name=>{await page.waitForTimeout(250);if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/rows-${width}${dark?"-dark":""}-${name}.png`});await fits(page,name);};
 // Left and right edge of the name, the email address and the delete icon, for every row of a list.
 const edges=at=>drawer.locator(".people-rows").nth(at).evaluate(list=>[...list.querySelectorAll(".person-row")].map(row=>[row.querySelector("[aria-label=Name]"),row.querySelector("[aria-label=Email]"),row.querySelector(".lucide-trash-2")?.closest("button")].map(one=>{if(!one)return "missing";const {left,right}=one.getBoundingClientRect();return `${Math.round(left)}-${Math.round(right)}`;}).join(" ")));
 const same=async(rows,copies,when)=>{const [signers,others]=[await edges(0),await edges(1)];assert.deepEqual([signers.length,others.length],[rows,copies]);assert.deepEqual([...new Set([...signers,...others])].length,1,`${when}: ${signers.join(" | ")} against ${others.join(" | ")}`);return signers[0];};
 // From the title to the first field.
 const gaps=at=>drawer.locator(".people-rows").nth(at).evaluate(list=>{const box=one=>one.getBoundingClientRect();return Math.round(box(list.querySelector("input")).top-box(list.previousElementSibling).bottom);});
 await button(drawer,"Add another person who only gets a copy").click();await page.keyboard.type("Rui Costa");const alone=await same(1,1,"one person");await look("1-one");assert.equal(await gaps(1),await gaps(0),"the lists have different spaces");
 await add.first().click();assert.equal(await same(2,1,"two people"),alone,"a second person moves the fields");
 await add.last().click();assert.equal(await same(2,2,"two of each"),alone);assert.deepEqual((await add.allInnerTexts()).map(text=>text.split("\n")[0].trim()),["Add another person","Add another person"]);for(const name of ["Add another person","Add another person who only gets a copy"])assert.equal(await button(drawer,name).count(),1,name);
 await button(drawer,`Protect with an access code for ${list[0].recipients[0].name}`).click();assert.equal(await same(2,2,"with an access code"),alone);
 // What belongs to a person stands in the same place under the fields.
 const under=await drawer.locator(".person-extra").evaluateAll(all=>all.map(one=>{const row=one.previousElementSibling.getBoundingClientRect(),first=one.firstElementChild.getBoundingClientRect(),control=one.querySelector("input,[role=combobox]").getBoundingClientRect();return [first.left-row.left,control.top-row.bottom,control.height].map(Math.round);}));assert.equal(under.length,3);assert.equal(new Set(under.map(String)).size,1,JSON.stringify(under));await look("2-two");
 // The order pushes the name in and nothing else.
 await named(drawer,1).fill("Jordan Lee");await drawer.getByRole("checkbox",{name:/one after another/}).click();const parts=text=>text.split(" ").map(one=>one.split("-").map(Number)),[first,other]=[parts((await edges(0))[0]),parts((await edges(1))[0])];
 assert.ok(first[0][0]>other[0][0]);assert.equal(first[0][1],other[0][1]);assert.equal(first[1][1],other[1][1]);assert.deepEqual(first[2],other[2]);if(width>700)assert.deepEqual(first[1],other[1]);await look("3-order");
},()=>({width,height:width<500?844:960,dark,touch:width<500,list:[envelope("Fixture agreement")]}));
await check("the last signer can be removed too: it asks when fields go along, and Continue then asks for somebody",async({page,list,drawer,show})=>{
 await show();const [draft]=list;await button(drawer,"Remove Avery Morgan").click();const ask=page.getByRole("alertdialog",{name:"Remove Avery Morgan?"});await ask.getByText("2 fields placed for this person will be removed too.").waitFor();
 await ask.getByRole("button",{name:/^Keep/}).click();await ask.waitFor({state:"detached"});assert.equal(await named(drawer).inputValue(),"Avery Morgan");
 await button(drawer,"Remove Avery Morgan").click();await button(ask,"Remove").click();await focusOn(page,"add-person");assert.equal(await drawer.locator(".person-row").count(),0);
 await wait(()=>!draft.recipients.length&&!draft.fields.length,"the person was not removed");
 await cont(drawer);await drawer.getByText("Add at least one person who signs.",{exact:true}).waitFor();await focusOn(page,"add-person");
 await page.keyboard.press("Enter");await focusOn(page,"Name");assert.equal(await drawer.getByText("Add at least one person who signs.").count(),0);
},()=>{const draft=envelope("Fixture agreement");draft.fields=[signature(draft),{...signature(draft),id:"sender-text",type:"text",label:"Fee",value:"$5,000"}];return {list:[draft]};});
for(const [width,dark] of [[1440,false],[1440,true],[800,false],[390,false],[390,true],[320,false]])await check(`a new envelope shows two titles with their buttons, a line between them, and no empty rows (${width}px, ${dark?"dark":"light"})`,async({page,create})=>{
 const drawer=await create(),look=async name=>{await page.waitForTimeout(250);if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/titles-${width}${dark?"-dark":""}-${name}.png`});await fits(page,name);};
 const box=one=>one.boundingBox(),names=["Who needs to sign?","Who only gets a copy?"],adds=["Add another person","Add another person who only gets a copy"];
 const measure=async()=>{const all=[];for(const at of [0,1]){const title=await box(drawer.getByRole("heading",{name:names[at],exact:true})),add=await box(button(drawer,adds[at])),area=await box(drawer.getByRole("region",{name:names[at],exact:true}));all.push({title,add,area});}return all;};
 assert.equal(await drawer.locator(".person-row,.people-rows").count(),0,"a row before anybody asked for one");await look("1-empty");
 const [signs,copies]=await measure();assert.equal(signs.title.x,copies.title.x);
 if(width>=390)for(const {title,add,area} of [signs,copies]){assert.ok(Math.abs(title.y+title.height/2-add.y-add.height/2)<=1,"the button is not on the line of its title");assert.ok(Math.abs(area.x+area.width-add.x-add.width)<=1,"the button is not at the right edge");}
 const line=await drawer.getByRole("region",{name:names[1],exact:true}).evaluate(one=>{const {borderTopWidth,borderTopColor}=getComputedStyle(one);return [borderTopWidth,/, 0\)|transparent/.test(borderTopColor)];});assert.deepEqual(line,["1px",false]);assert.ok(copies.area.y>signs.area.y+signs.area.height,"the line stands inside the first section");
 // A press adds one row to its own list, and the buttons stay where they are.
 await button(drawer,adds[0]).click();await focusOn(page,"Name");assert.equal(await drawer.locator(".person-row").count(),1);await page.keyboard.type("Dana Okafor");await button(drawer,adds[1]).click();await focusOn(page,"Name");await page.keyboard.type("Rui Costa");
 assert.deepEqual(await drawer.locator(".people-rows").evaluateAll(all=>all.map(list=>[...list.querySelectorAll("[aria-label=Name]")].map(one=>one.value))),[["Dana Okafor"],["Rui Costa"]]);
 const after=await measure();assert.deepEqual(after.map(({add})=>add.x),[signs.add.x,copies.add.x]);assert.equal(after[0].add.y-after[0].title.y,signs.add.y-signs.title.y);await look("2-one-each");
},()=>({width,height:width<500?844:960,dark,touch:width<500,list:[]}));
for(const [width,dark] of [[1440,false],[1440,true],[390,false],[320,true]])await check(`a document opens from anywhere on its card and its line in the review (${width}px${dark?", dark":""})`,async({page,list,show})=>{
 const drawer=await show(),[draft]=list,[first,second]=draft.documents,window=page.getByRole("dialog",{name:first.name,exact:true}),card=drawer.locator(".file-tiles>li").first();
 // The eye looks like a button and is there without pointing at the card.
 await page.mouse.move(1,1);assert.deepEqual(await card.locator(".lucide-eye").evaluate(eye=>{const {width,height}=eye.parentElement.getBoundingClientRect(),{borderTopWidth}=getComputedStyle(eye.parentElement);let seen=1;for(let up=eye;up;up=up.parentElement)seen*=Number(getComputedStyle(up).opacity);return [width,height,borderTopWidth,seen];}),[32,32,"1px",1]);
 await opensAnywhere(page,card,first.name);
 const line=drawer.locator(".draft-summary li").filter({hasText:first.name}),look=()=>card.locator("button").first().evaluate(node=>{const {borderTopColor,outlineStyle}=getComputedStyle(node);return [borderTopColor,outlineStyle];});
 if(width>=1440){await page.mouse.move(1,1);const rest="rgba(0, 0, 0, 0)";await wait(async()=>(await look())[0]===rest,"the card does not come to rest");await page.mouse.move(...at(await card.boundingBox(),.5,.9));await wait(async()=>(await look())[0]!==rest,"the card does not answer to the pointer");await page.mouse.move(1,1);}
 await button(drawer,`Remove ${second.name}`).focus();await page.keyboard.press("Shift+Tab");await focusOn(page,`View ${second.name}`);assert.equal(await drawer.locator(".file-tiles>li").nth(1).locator(":focus-visible").evaluate(node=>{const box=node.getBoundingClientRect(),card=node.closest("li").getBoundingClientRect();return getComputedStyle(node).outlineStyle!=="none"&&Math.abs(box.width-card.width)<3&&Math.abs(box.height-card.height)<3;}),true,"the focus is not shown around the card");
 await button(drawer,`View ${first.name}`).click();await drawn(window);assert.equal(await window.locator(".document-page").count(),first.geometry.length);assert.equal(await window.locator(".place-shown").count(),2);
 await page.keyboard.press("Escape");await window.waitFor({state:"detached"});await focusOn(page,`View ${first.name}`);assert.equal(await page.getByRole("dialog").count(),1,"only the window closes");
 await cont(drawer);await drawn(drawer);await cont(drawer);await opensAnywhere(page,line,first.name);
},()=>{const draft=two();draft.documents.push(file("Fixture schedule.pdf"));draft.fields=[signature(draft),{...signature(draft),id:"00000000-0000-4000-8000-0000000000f2",recipientId:draft.recipients[1].id,x:300},{...signature(draft),id:"00000000-0000-4000-8000-0000000000f3",documentId:draft.documents[1].id}];return {width,dark,touch:width<500,list:[draft]};});
await check("a press that moves changes the order and opens nothing, a press that stays opens, and a finger can scroll from the card",async({page,context,list,show})=>{
 const drawer=await show(),names=list[0].documents.map(one=>one.name),order=()=>drawer.locator(".file-tiles b").allTextContents(),cards=drawer.locator(".file-tiles>li"),none=async()=>{await page.waitForTimeout(200);assert.equal(await page.locator(".document-preview").count(),0,"dragging opened the document");};
 // From the size line, which is not the picture.
 const drag=async(from,to,drop=true)=>{const a=await cards.nth(from).locator("small").boundingBox(),b=await cards.nth(to).locator("small").boundingBox();await page.mouse.move(a.x+5,a.y+5);await page.mouse.down();await page.mouse.move(b.x+5,b.y+5,{steps:10});if(drop)await page.mouse.up();};
 await drag(0,1);assert.deepEqual(await order(),[names[1],names[0]]);await none();await page.waitForTimeout(450);
 await drag(0,1,false);await page.keyboard.press("Escape");await page.mouse.move(...at(await cards.nth(0).boundingBox(),.5,.8));await page.mouse.up();assert.deepEqual(await order(),[names[1],names[0]]);await none();await page.waitForTimeout(450);
 await page.mouse.click(...at(await cards.nth(0).locator("small").boundingBox(),.5,.5));await page.locator(".document-preview").waitFor();await page.keyboard.press("Escape");await page.locator(".document-preview").waitFor({state:"detached"});
 assert.match(await button(drawer,`View ${names[0]}`).evaluate(node=>document.getElementById(node.getAttribute("aria-describedby")).textContent),/2 pages.*arrow keys/);
 // The picture is dragged by a finger; everywhere else the finger scrolls.
 const touch=await context.newCDPSession(page),swipe=async(x,y,dx,dy)=>{await touch.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});for(let i=1;i<=8;i++){await touch.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x+dx*i/8,y:y+dy*i/8}]});await page.waitForTimeout(16);}await touch.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await page.waitForTimeout(500);};
 const [one,two]=[await cards.nth(0).boundingBox(),await cards.nth(1).boundingBox()],top=()=>drawer.locator(".draft-body").evaluate(node=>node.scrollTop);
 await swipe(one.x+50,one.y+60,two.x-one.x,0);assert.deepEqual(await order(),names,"a finger on the picture does not drag");await none();
 const line=await cards.nth(0).locator("small").boundingBox();await swipe(line.x+5,line.y+5,0,-120);assert.ok(await top()>40,"a finger on the text does not scroll the page");assert.deepEqual(await order(),names);await none();
},()=>{const draft=two();draft.documents.push(file("Fixture schedule.pdf"));return {width:390,height:600,touch:true,list:[draft]};});
await check("what cannot be viewed has no eye and no hand",async({page,state,show})=>{
 const drawer=await show();state.answers.set("POST documents",{status:400,body:{error:"“Broken.pdf” is damaged or not a PDF.",code:"PDF_INVALID"}});await drawer.locator("#pdf-upload").setInputFiles(upload("Broken.pdf"));const card=drawer.locator("li[data-state=refused]");await card.waitFor();
 assert.equal(await card.locator(".lucide-eye").count(),0);assert.equal(await card.getByRole("button",{name:/^View/}).count(),0);assert.equal(await card.evaluate(node=>getComputedStyle(node).cursor),"auto");
});

// Placing fields
await check("a tool follows the pointer, lands where the page is pressed and is put away with Escape",async f=>{
 const {page,state,list}=f,drawer=await toFields(f),ghost=page.locator(".place-ghost");
 const paper=await layer(drawer).boundingBox();await button(drawer,"Signature").click();await page.mouse.move(...at(paper,.5,.3));await wait(()=>ghost.isVisible(),"the tool does not follow the pointer");
 const shown=await ghost.boundingBox();assert.ok(Math.abs(shown.x+shown.width/2-paper.x-paper.width*.5)<1.5&&Math.abs(shown.y+shown.height/2-paper.y-paper.height*.3)<1.5);
 await page.keyboard.press("Escape");await ghost.waitFor({state:"detached"});assert.equal(await drawer.getAttribute("data-state"),"open");assert.equal(await boxes(drawer).count(),0);
 await button(drawer,"Signature").click();await page.mouse.click(...at(paper,.5,.3));const box=await boxes(drawer).boundingBox();assert.ok(Math.abs(box.x-shown.x)<2&&Math.abs(box.y-shown.y)<2&&Math.abs(box.width-shown.width)<2,"the field is where the tool was");
 assert.equal(await ghost.count(),0);await drawer.getByRole("region",{name:"Signature field"}).waitFor();
 // Dragging a tool works too, and letting go beside the page places nothing.
 const tool=await button(drawer,"Date").boundingBox();await page.mouse.move(...at(tool,.5,.5));await page.mouse.down();await page.mouse.move(...at(paper,.3,.15),{steps:8});await page.mouse.up();assert.equal(await boxes(drawer).count(),2);
 await page.mouse.move(...at(tool,.5,.5));await page.mouse.down();await page.mouse.move(tool.x+60,tool.y+200,{steps:6});await page.mouse.up();assert.equal(await boxes(drawer).count(),2);assert.equal(await button(drawer,"Date").getAttribute("aria-pressed"),"false");
 await wait(()=>list[0].fields.length===2,"the fields were not saved");assert.equal(state.sends,0);assert.doesNotMatch(await drawer.innerText(),/\bpt\b|crop box|freeze|routing/i);
},()=>({list:[two()]}));

await check("a field moves, changes its size and stays on the paper, by pointer and by keyboard",async f=>{
 const {page,list}=f,drawer=await toFields(f),[draft]=list,size=async()=>{const {x,y,width,height}=await boxes(drawer).first().boundingBox();return {x,y,width,height};};
 await button(drawer,"Text").focus();await page.keyboard.press("Enter");await focusOn(page,/^Text for Avery Morgan\. Arrow keys/);
 const start=await size(),desk=await drawer.locator(".place-desk").boundingBox();assert.ok(Math.abs(start.y+start.height/2-desk.y-desk.height/2)<4,"a tool from the keyboard lands in the middle of what is on the screen");
 for(const key of ["ArrowRight","ArrowRight","ArrowDown"])await page.keyboard.press(key);const moved=await size();assert.ok(moved.x>start.x+4&&moved.y>start.y+2&&Math.abs(moved.width-start.width)<.5);
 await page.keyboard.press("Shift+ArrowRight");await page.keyboard.press("Shift+ArrowDown");const larger=await size();assert.ok(larger.width>moved.width+2&&larger.height>moved.height+2&&Math.abs(larger.x-moved.x)<.5);
 const paper=await layer(drawer).boundingBox();await page.mouse.move(...at(larger,.5,.5));await page.mouse.down();await page.mouse.move(paper.x+paper.width-4,larger.y+20,{steps:8});await page.mouse.up();const edge=await size();assert.ok(edge.x+edge.width<=paper.x+paper.width+.5,"the field left the paper");
 const grip=await drawer.locator(".place-resize").boundingBox();await page.mouse.move(...at(grip,.5,.5));await page.mouse.down();await page.mouse.move(grip.x-40,grip.y+30,{steps:6});await page.mouse.up();const smaller=await size();assert.ok(smaller.width<edge.width-20&&smaller.height>edge.height+15);
 // Escape gives back a field in motion, then closes the field, and only then the drawer.
 await page.mouse.move(...at(smaller,.5,.5));await page.mouse.down();await page.mouse.move(smaller.x-80,smaller.y+60,{steps:5});await page.keyboard.press("Escape");await page.mouse.up();assert.equal(await drawer.locator(".place-field").count(),1,"letting go closed the field");const back=await size();assert.ok(Math.abs(back.x-smaller.x)<1&&Math.abs(back.y-smaller.y)<1);
 await page.keyboard.press("Escape");assert.equal(await drawer.locator(".place-field").count(),0);assert.equal(await drawer.getAttribute("data-state"),"open");
 await boxes(drawer).getByRole("button").focus();await page.keyboard.press("Delete");assert.equal(await boxes(drawer).count(),0);await focusOn(page,"Text");await drawer.getByText("Text removed").waitFor({state:"attached"});await wait(()=>!draft.fields.length,"the removal was not saved");
},()=>({list:[two()]}));

await check("the open field: another person, not required, copy, every page and remove",async f=>{
 const {page,list}=f,drawer=await toFields(f),[draft]=list;
 await button(drawer,"Initials").click();await layer(drawer).click({position:{x:200,y:200}});const open=drawer.getByRole("region",{name:"Initials field"});
 await open.getByRole("combobox",{name:"For"}).click();await page.getByRole("option",{name:"Jordan Lee"}).click();await drawer.getByRole("button",{name:/^Initials for Jordan Lee/}).waitFor();
 await open.getByRole("checkbox",{name:"Must be filled in"}).click();await button(open,"Copy").click();assert.equal(await boxes(drawer).count(),2);
 await button(open,"Every page").click();assert.equal(await boxes(drawer).count(),5,"one on each of the three other pages");await button(open,"Every page").click();await drawer.getByText("This field is already on every page").waitFor({state:"attached"});assert.equal(await boxes(drawer).count(),5);
 await button(open,"Remove").click();assert.equal(await boxes(drawer).count(),4);await wait(()=>draft.fields.length===4,"the fields were not saved");
 assert.ok(draft.fields.every(field=>field.required===false&&field.recipientId===draft.recipients[1].id));assert.deepEqual(new Set(draft.fields.map(field=>`${draft.documents.findIndex(one=>one.id===field.documentId)}:${field.page}`)).size,4);
 // Someone always has to sign, so a signature can't become optional.
 await button(drawer,"Signature").click();await layer(drawer).click({position:{x:300,y:420}});assert.equal(await drawer.getByRole("checkbox",{name:"Must be filled in"}).isDisabled(),true);
},()=>({list:[two({documents:[file("One.pdf"),file("Two.pdf")]})]}));

for(const [width,dark] of [[1440,false],[390,true]])await check(`a text field says what to write, or holds the sender's own text (${width}px)`,async f=>{
 const {page,list}=f,drawer=await toFields(f),[draft]=list,open=drawer.getByRole("region",{name:"Text field"}),look=async name=>{await page.waitForTimeout(250);if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/named-${width}-${name}.png`});await fits(page,name);};
 const put=async(tool,x,y)=>{await button(drawer,tool).click();await layer(drawer).click({position:{x,y}});};
 await put("Text",150,90);await focusOn(page,/^Text for Avery/);await open.getByLabel("What to write").click();await page.keyboard.type("Job title");await drawer.getByRole("button",{name:/^Job title for Avery Morgan/}).waitFor();await look("1-named");
 // Backspace belongs to the text while typing, not to the field on the page.
 await page.keyboard.press("Backspace");assert.equal(await boxes(drawer).count(),1);await page.keyboard.type("e");await button(open,"Done").click();
 await put("Text",150,150);await open.getByRole("combobox",{name:"Filled in by"}).click();await page.getByRole("option",{name:"Me, before sending"}).click();await open.getByText("Everyone who signs sees it. Nobody can change it.").waitFor();
 assert.equal(await open.getByRole("checkbox").count(),0);await button(open,"Done").click();
 await put("Signature",150,220);await button(drawer,"Done").click();await drawer.getByRole("button",{name:/^Jordan Lee/}).click();await put("Signature",150,290);await button(drawer,"Done").click();
 // An empty text is asked for before going on.
 await cont(drawer);await focusOn(page,"field-value");await page.keyboard.type("Łódź");await open.getByText(/Western European/).waitFor();await cont(drawer);await focusOn(page,"field-value");
 await open.getByLabel("Text",{exact:true}).fill("$5,000");await look("2-own");assert.equal(await boxes(drawer).locator(".answer-ink").textContent(),"$5,000");
 const readable=async where=>{const [ink,box]=await Promise.all([where.locator(".answer-ink").boundingBox(),where.locator(".place-box",{has:page.locator(".answer-ink")}).boundingBox()]);assert.ok(ink.width>box.width*.9&&ink.height>box.height*.7,`the text does not fill its field: ${JSON.stringify([ink,box])}`);};await readable(drawer);
 await cont(drawer);await drawer.getByText("4 fields on 1 page").waitFor();await drawer.getByText("1 filled in by you").waitFor();await drawer.getByText(/avery@client.test · 2 fields/).waitFor();await look("3-review");
 assert.deepEqual(draft.fields.map(({type,label,value})=>[type,label,value]),[["text","Job title",undefined],["text",undefined,"$5,000"],["signature",undefined,undefined],["signature",undefined,undefined]]);
 await drawer.getByRole("button",{name:/^View Fixture agreement/}).click();const preview=page.getByRole("dialog").last();await preview.getByRole("img",{name:"Filled in before sending: $5,000"}).waitFor();await preview.getByRole("img",{name:"Job title for Avery Morgan"}).waitFor();await readable(preview);await look("4-preview");
},()=>({width,dark,touch:width<500,list:[two()]}));
for(const rotation of [0,90,180,270])await check(`a field on a page turned by ${rotation} degrees is saved where it was dropped`,async f=>{
 const {page,list}=f,drawer=await toFields(f),[draft]=list,paper=await layer(drawer).boundingBox();
 assert.equal(paper.width>paper.height,rotation%180===90);await button(drawer,"Signature").click();const x=.3,y=Math.min(.25,150/paper.height);await page.mouse.click(...at(paper,x,y));await wait(()=>draft.fields.length===1,"the field was not saved");
 const [field]=draft.fields,middle=[field.x+field.width/2,field.y+field.height/2],[W,H]=[612,792];
 // The same spot, counted from the lower left corner of the page as it is stored.
 const want={0:[x*W,(1-y)*H],90:[y*W,x*H],180:[(1-x)*W,y*H],270:[(1-y)*W,(1-x)*H]}[rotation];
 assert.ok(Math.abs(middle[0]-want[0])<2&&Math.abs(middle[1]-want[1])<2,`saved at ${middle.map(Math.round)}, dropped at ${want.map(Math.round)}`);assert.equal(field.width>field.height,rotation%180===0,"the field lies along the text");
},()=>({list:[two({documents:[file("Turned.pdf",[paperPage(rotation)])]})]}));

await check("on a phone a tap picks the tool and another tap places it, and the open field makes room",async f=>{
 const {page,state,list}=f,drawer=await toFields(f);
 await button(drawer,"Signature").tap();const paper=await layer(drawer).boundingBox();await page.touchscreen.tap(paper.x+150,paper.y+90);await drawer.getByRole("region",{name:"Signature field"}).waitFor();
 assert.equal(await drawer.locator(".place-tools").isVisible(),false);await button(drawer,"Done").tap();assert.equal(await drawer.locator(".place-tools").isVisible(),true);
 for(const node of await drawer.locator(".place-tools button,.place-people button,.draft-footer button,.draft-heading button").all()){const box=await node.boundingBox();if(box)assert.ok(box.height>=36,`${await node.textContent()} is ${box.height}px high`);}
 assert.equal(await drawer.evaluate(el=>el.scrollWidth<=el.clientWidth),true);assert.ok((await drawer.locator(".place-desk").boundingBox()).height>250,"the page has room");await wait(()=>list[0].fields.length===1,"the field was not saved");assert.equal(state.sends,0);
},()=>({width:390,height:800,touch:true,list:[two()]}));

// Reviewing, and after sending
await check("a copied envelope keeps the decision about earlier access codes",async({state,show})=>{
 const drawer=await show();await cont(drawer);await drawn(drawer);await cont(drawer);const codes=drawer.getByRole("group",{name:"Access codes from the earlier envelope"});await codes.waitFor();
 assert.equal(await button(drawer,"Send").isDisabled(),true);assert.equal(await footer(drawer).textContent(),"Decide about the access codes first.");
 await codes.getByRole("checkbox",{name:"Avery Morgan no longer needs an access code"}).click();assert.equal(await button(drawer,"Send").isDisabled(),true);await codes.getByLabel("Reason").fill("Known in person");
 await button(drawer,"Send").click();await drawer.getByRole("heading",{name:"Ready for signing"}).waitFor();assert.deepEqual(state.sent[0].reissueCodeDecisions,[{originalRecipientId:"earlier-avery",recipientId:null}]);assert.equal(state.sent[0].reissueCodeRemovalReason,"Known in person");
},()=>{const draft=envelope("Fixture copy");draft.reissueCodeRequirements=[{originalRecipientId:"earlier-avery",recipientId:draft.recipients[0].id,name:"Avery Morgan"}];return {list:[draft]};});

await check("after sending, only the person whose turn it is has a link, and the next one follows by itself",async({page,context,list,show})=>{
 const drawer=await show(),[sent]=list;await context.grantPermissions(["clipboard-read","clipboard-write"]);await cont(drawer);await drawn(drawer);await cont(drawer);await drawer.getByRole("combobox",{name:"Time to sign"}).click();await page.getByRole("option",{name:"14 days"}).click();await page.clock.install();await button(drawer,"Send").click();
 await drawer.getByText("Gets a link when Avery Morgan has signed").waitFor();assert.equal(await button(drawer,"Copy link for Jordan Lee").count(),0);
 await button(drawer,"Copy link for Avery Morgan").click();await drawer.locator(".copied-link").waitFor();assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/\/sign\/fixture-/);
 sent.state="part-signed";sent.version++;sent.recipients[0]={...sent.recipients[0],status:"signed",signed_at:"2026-11-28T10:00:00Z"};await page.clock.runFor(21000);await button(drawer,"Copy link for Jordan Lee").waitFor();assert.equal(await button(drawer,"Copy link for Avery Morgan").count(),0);
 await button(drawer,"Envelope details").click();await drawer.getByRole("heading",{name:/^Waiting for /}).waitFor();await wait(()=>page.evaluate(()=>document.activeElement?.id==="envelope-now"),"the sentence at the top has no focus");
},()=>{const draft=two({routing:"sequential"});draft.fields=[signature(draft),signature(draft,1)];return {list:[draft]};});

await check("with email on, nobody is asked to pass on a link",async({show})=>{
 const drawer=await show();await cont(drawer);await drawn(drawer);await cont(drawer);assert.doesNotMatch(await drawer.innerText(),/switched off/);await button(drawer,"Send").click();await drawer.getByRole("heading",{name:"Sent for signing"}).waitFor();await drawer.getByText("Avery Morgan gets an email with a link.").waitFor();assert.equal(await drawer.getByRole("button",{name:/^Copy link/}).count(),0);
},{email:true});

// Drafts from before, and what belongs to a draft
await check("an address from before opens the step it means, and later steps only when they are ready",async({page,list,drawer,start})=>{
 const [ready,empty]=list,opens=async(id,step,heading)=>{await page.goto(`${new URL(page.url()).origin}/envelopes?envelope=${id}&step=${step}`);await drawer.locator(".envelope-steps [aria-current=step]").waitFor();assert.equal(await drawer.locator(".envelope-steps [aria-current=step] b").textContent(),heading);};
 await start();for(const [step,heading] of [["details","Documents and people"],["recipients","Documents and people"],["sharing","Documents and people"],["fields","Place fields"],["review","Review and send"]])await opens(ready.id,step,heading);
 await opens(empty.id,"review","Place fields");await page.goBack().catch(()=>{});
},()=>({list:[envelope("Fixture ready"),envelope("Fixture unplaced",{fields:[]})]}));

await check("the menu of a draft shares, saves a template, shows the activity and deletes, and gives the focus back",async({page,state,list,show})=>{
 const drawer=await show(),more=button(drawer,"More for this draft"),pick=async(name,title=name)=>{await more.click();await page.getByRole("menuitem",{name}).click();const dialog=page.getByRole("dialog",{name:title});await dialog.waitFor();return dialog;};
 for(const name of ["Share with a colleague","Save as a template","Activity"]){const dialog=await pick(name);if(name==="Activity")await dialog.getByText("envelope created").waitFor();await page.keyboard.press("Escape");await dialog.waitFor({state:"detached"});await focusOn(page,"More for this draft");assert.equal(await drawer.getAttribute("data-state"),"open");}
 const ask=await pick("Delete draft","Delete this draft?");await button(ask,"Keep the draft").click();await ask.waitFor({state:"detached"});
 state.answers.set("POST manage/lifecycle",{status:409,body:{error:"A template uses this draft."}});await pick("Delete draft","Delete this draft?");await button(ask,"Delete draft").click();await ask.getByText("A template uses this draft.").waitFor();
 state.answers.clear();await button(ask,"Delete draft").click();await drawer.waitFor({state:"detached"});assert.ok(list[0].lifecycle.deleted_at);await wait(async()=>await page.locator(".document-link").count()===0,"the deleted draft is still listed");
});

await check("saved contacts are offered for signers and copies, by mouse and keys, and Escape only closes the list",async({page,state,envelopes,create})=>{
 state.contacts=[["Avery Morgan","avery@client.test"],["Dana Okafor","dana@client.test"],["Mina Danvers","mina@client.test"]].map(([name,email],index)=>({id:`c${index}`,name,email}));
 const drawer=await create(),offered=()=>drawer.getByRole("option").allInnerTexts().then(all=>all.map(text=>text.split("\n")[0]));
 await button(drawer,"Add another person").click();await named(drawer).pressSequentially("dan");await drawer.getByRole("option").first().waitFor();assert.deepEqual(await offered(),["Dana Okafor","Mina Danvers"]);if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/contacts.png`});
 await page.keyboard.press("Escape");await drawer.getByRole("listbox").waitFor({state:"detached"});assert.equal(await named(drawer).inputValue(),"dan");assert.equal(await page.getByRole("alertdialog").count(),0);
 await page.keyboard.press("ArrowDown");await page.keyboard.press("ArrowDown");await page.keyboard.press("Enter");assert.deepEqual([await named(drawer).inputValue(),await mailed(drawer).inputValue()],["Dana Okafor","dana@client.test"]);
 await button(drawer,"Add another person").click();await mailed(drawer,1).pressSequentially("d");await page.waitForTimeout(150);assert.deepEqual(await offered(),["Mina Danvers"],"somebody is offered twice");await drawer.getByRole("option",{name:/Mina/}).click();assert.equal(await named(drawer,1).inputValue(),"Mina Danvers");
 await button(drawer,"Add another person who only gets a copy").click();const copy=drawer.locator("[id^=copy-email-]");await copy.pressSequentially("a");await drawer.getByRole("option",{name:/Avery Morgan/}).click();assert.equal(await copy.inputValue(),"avery@client.test");assert.equal(await drawer.locator("[id^=copy-name-]").inputValue(),"Avery Morgan");void envelopes;
},{list:[]});
await check("the email subject is the sender's own, and the usual one shows until then",async({page,list,state,show})=>{
 const drawer=await show(),subject=drawer.locator("#envelope-subject");assert.match(await subject.getAttribute("placeholder"),/Fixture agreement/);await subject.fill("Your studio contract");await saved(state,1);assert.equal(list[0].subject,"Your studio contract");
 await cont(drawer);await drawn(drawer);await cont(drawer);await drawer.locator(".draft-summary").getByText("Your studio contract").waitFor();void page;
},()=>({email:true,list:[envelope("Fixture agreement")]}));
await check("opening the latest version first says what would be lost",async({page,list,state,show})=>{
 const drawer=await show(),[draft]=list;draft.version=9;draft.title="Changed elsewhere";await named(drawer).fill("Mine");await button(drawer,"Open the latest version").click();
 const ask=page.getByRole("alertdialog",{name:"Open the latest version?"});await ask.getByText("will be lost: the people.",{exact:false}).waitFor();await button(ask,"Keep my changes here").click();await ask.waitFor({state:"detached"});assert.equal(await named(drawer).inputValue(),"Mine");assert.equal(state.saves,0);
});
await check("somebody who may only read is told so instead of getting the form",async({page,state,start})=>{
 state.role="read-only";await start();await page.goto(`${new URL(page.url()).origin}/envelopes/new`);await page.getByText("You can’t send envelopes.").waitFor();assert.equal(await page.locator("[data-draft],#pdf-upload").count(),0);assert.equal(state.created,0);
},{list:[]});
await check("a reload brings back the draft that was just made on the page of its own",async({page,state,start})=>{
 await start();await page.goto(`${new URL(page.url()).origin}/envelopes/new`);const form=page.locator("[data-draft]");await form.waitFor();await form.locator("#pdf-upload").setInputFiles(upload("Studio agreement.pdf"));await button(form,"Remove Studio agreement.pdf").waitFor();
 await wait(()=>new URL(page.url()).searchParams.has("envelope"),"the address doesn’t name the draft");await page.reload();await button(form,"Remove Studio agreement.pdf").waitFor();assert.equal(state.created,1);
},{list:[]});
for(const [width,dark] of [[1440,false],[390,true],[320,false]])await check(`zoom while placing: larger, smaller and back, and a field lands where it is put (${width}px)`,async({page,state,show})=>{
 const drawer=await show();await cont(drawer);await drawn(drawer);
 assert.deepEqual(await drawer.locator(".place-tools button").evaluateAll(all=>all.filter(tool=>{const word=document.createRange();word.selectNodeContents(tool);return word.getBoundingClientRect().right>tool.getBoundingClientRect().right-4;}).map(tool=>tool.textContent)),[],"a field name touches the edge of its button");
 const zoom=drawer.getByRole("group",{name:"Zoom"}),sheet=()=>drawer.locator(".document-page").first().boundingBox(),before=await sheet();
 await button(zoom,"Zoom in").click();await button(zoom,"Zoom in").click();await wait(async()=>Math.abs((await sheet()).width/before.width-1.5)<.02,"the page is not one and a half times as large");if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/zoom-place-${width}.png`});
 const box=await zoom.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width&&box.y+box.height<=page.viewportSize().height,"the zoom control is not on the screen");assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,"the whole page became wider");
 await button(drawer,"Signature").click();const area=await drawer.locator(".place-desk").boundingBox(),spot=[area.x+area.width/2,area.y+area.height/2],place=await layer(drawer).boundingBox();await page.mouse.click(...spot);await wait(async()=>await boxes(drawer).count()===1,"the field was not placed");
 // The tools may move the page a little, so the place is compared on the page.
 const now=await layer(drawer).boundingBox(),put=await boxes(drawer).first().boundingBox(),x=spot[0]-place.x+now.x,y=spot[1]-place.y+now.y;assert.ok(x>=put.x-1&&x<=put.x+put.width+1&&y>=put.y-1&&y<=put.y+put.height+1,`the field is not where it was put: ${JSON.stringify({x,y,put})}`);
 await button(zoom,"Zoom 150%. Back to 100%").click();await wait(async()=>Math.abs((await sheet()).width-before.width)<1,"100% is not the size from before");await button(zoom,"Zoom out").click();await wait(async()=>(await sheet()).width<before.width*.8,"the page did not get smaller");void state;
},()=>({width,height:width<500?844:960,dark,touch:width<500,list:[two()]}));
await finish();
