// The drawer around an envelope: opening, closing, sizes and roles, and a sent envelope inside it. Run it against a running local copy.
import assert from "node:assert/strict";
import { choice } from "./helpers/browser-checks.mjs";
import { envelope,envelopeChecks,file,gate,person,signature,wait } from "./helpers/envelopes.mjs";

const {check,finish}=await envelopeChecks(process.env.ACCORD_DRAWER_ORIGIN||"http://127.0.0.1:56327",choice(process.argv[2]));
const button=(where,name)=>where.getByRole("button",{name,exact:true});
const opened=drawer=>drawer.locator("#envelope-now").waitFor();
const part=async(page,where,name)=>{await button(where,"More for this envelope").click();await page.getByRole("menuitem",{name,exact:true}).click();};
const discarding=page=>page.getByRole("alertdialog",{name:"Discard unsaved changes?"});
const sent=(values={})=>envelope("Fixture sent agreement",{state:"sent",note:"A fictional note",folder:"Fixture folder",tags:["fixture"],...values});
// Browsers may write the same colour as rgb() or lab(), so compare the painted pixel.
const painted=(locator,color)=>locator.evaluate((_,value)=>{const paint=new OffscreenCanvas(1,1).getContext("2d");paint.fillStyle=value;paint.fillRect(0,0,1,1);return [...paint.getImageData(0,0,1,1).data];},color);

async function layout(drawer){
 const result=await drawer.evaluate(el=>{
  const rect=node=>node.getBoundingClientRect(),close=rect([...el.querySelectorAll(".envelope-close")].at(-1)),title=rect(el.querySelector('[data-slot="dialog-title"]')),sections=[...el.querySelectorAll(".draft-form>section")].filter(one=>one.checkVisibility());
  return {gaps:sections.slice(1).map((one,at)=>rect(one).top-rect(sections[at]).bottom),insets:sections.map(one=>rect(one).left),beside:close.top<title.bottom&&close.left>=title.right-1,headings:el.querySelectorAll('[data-slot="dialog-title"]').length,overflow:el.scrollWidth>el.clientWidth||el.querySelector(".draft-body").scrollWidth>el.querySelector(".draft-body").clientWidth,background:getComputedStyle(el).backgroundColor};
 });
 assert.equal(result.headings,1);assert.equal(result.beside,true,"Close is not beside the title");assert.equal(result.overflow,false);assert.deepEqual(await painted(drawer,result.background),[255,255,255,255]);
 assert.equal(result.gaps.length,3);assert.ok(result.gaps.every(gap=>gap>=24),JSON.stringify(result.gaps));assert.ok(result.insets.every(inset=>inset===result.insets[0]));
}

await check("a sent envelope: one title, status, a white page to read, a fixed bar, and nothing to fill in",async({page,list,show})=>{
 const drawer=await show(),[shown]=list,box=await drawer.boundingBox();assert.equal(box.x,468);assert.equal(box.width,960);
 assert.equal(await drawer.locator(".app-sidebar,.workspace-loading,.app-layout").count(),0);assert.equal(await page.getByRole("dialog",{name:shown.title,exact:true}).count(),1);assert.equal(await drawer.locator(".draft-heading .status").textContent(),"Awaiting signature");
 await layout(drawer);assert.equal(await drawer.locator("input,textarea,select,[role=combobox],ol").count(),0);assert.deepEqual(await drawer.getByRole("tab").allInnerTexts(),["Overview","Activity"]);
 const heading=drawer.locator(".draft-heading"),before=await heading.boundingBox();await drawer.locator(".draft-body").evaluate(el=>{el.scrollTop=600;});assert.deepEqual(await heading.boundingBox(),before);
 for(const text of ["Fixture folder","fixture","A fictional note","avery@client.test","Fixture agreement.pdf"])await drawer.getByText(text,{exact:true}).first().waitFor();assert.doesNotMatch(await drawer.evaluate(el=>el.textContent),/routing|freeze|frozen|crop box/i);
},()=>({list:[sent()]}));

await check("what is typed in a dialog over the drawer is asked about, also by Back, and the drawer stays",async({page,drawer,show})=>{
 await show();await part(page,drawer,"Void envelope");const dialog=page.getByRole("dialog",{name:"Void this envelope?"}),reason=dialog.getByLabel("Reason",{exact:true});await reason.fill("Retained reason");
 for(const leave of [()=>page.keyboard.press("Escape"),()=>button(dialog,"Cancel").click(),()=>button(dialog,"Close").click(),()=>page.evaluate(()=>history.back())]){await leave();await button(discarding(page),"Keep editing").click();await discarding(page).waitFor({state:"detached"});assert.equal(await reason.inputValue(),"Retained reason");assert.equal(await drawer.getAttribute("data-state"),"open");}
 await page.keyboard.press("Escape");await button(discarding(page),"Discard changes").click();await dialog.waitFor({state:"detached"});await wait(()=>page.evaluate(()=>document.activeElement?.getAttribute("aria-label")==="More for this envelope"),"the focus is not back on the menu");
 await part(page,drawer,"Void envelope");assert.equal(await reason.inputValue(),"");await page.keyboard.press("Escape");await dialog.waitFor({state:"detached"});await page.keyboard.press("Escape");await drawer.waitFor({state:"detached"});
},()=>({list:[sent()]}));

await check("the drawer gives back the focus and keeps search and filters",async({page,list,drawer,settled,start})=>{
 await start();const search=page.getByRole("textbox",{name:"Search envelopes"}),recipient=page.getByLabel("Recipient",{exact:true}),filters=page.getByRole("button",{name:/^Additional filters/});
 await search.fill("Fixture");await filters.click();await recipient.fill("Avery");await button(page,"Apply").click();await page.evaluate(()=>{window.sentinel="kept";});
 await page.locator(".document-link").click();await drawer.locator("#envelope-title").waitFor();await settled();assert.equal((await drawer.boundingBox()).width,960);await button(drawer,"Close").click();await drawer.waitFor({state:"detached"});
 assert.equal(await search.inputValue(),"Fixture");assert.equal(await page.evaluate(()=>document.activeElement?.classList.contains("document-link")),true);await filters.click();assert.equal(await recipient.inputValue(),"Avery");await page.keyboard.press("Escape");await recipient.waitFor({state:"detached"});
 await page.getByRole("link",{name:`Open ${list[0].title}`,exact:true}).click();await drawer.locator("#envelope-title").waitFor();await page.keyboard.press("Escape");await drawer.waitFor({state:"detached"});assert.equal(await page.evaluate(()=>window.sentinel),"kept");
});

await check("the overview uses the same drawer, keeps the scroll position and leaves modified clicks alone",async({page,context,drawer,start})=>{
 await start();await page.goto(`${new URL(page.url()).origin}/`);await page.getByRole("heading",{name:"Overview",exact:true}).waitFor();
 await page.getByRole("link",{name:"Create envelope",exact:true}).click();await drawer.locator("[data-draft]").waitFor();await button(drawer,"Close").click();await drawer.waitFor({state:"detached"});
 const link=page.locator(".document-link").nth(8);await link.scrollIntoViewIfNeeded();const top=await page.evaluate(()=>window.scrollY);assert.ok(top>0);
 await link.click();await drawer.locator("#envelope-title").waitFor();await button(drawer,"Close").focus();await page.keyboard.press("Tab");assert.equal(await drawer.evaluate(el=>el.contains(document.activeElement)),true);await page.keyboard.press("Escape");await drawer.waitFor({state:"detached"});assert.equal(await page.evaluate(()=>window.scrollY),top);
 const opened=context.waitForEvent("page",{timeout:10000});await link.click({modifiers:[process.platform==="darwin"?"Meta":"Control"]});const tab=await opened;await tab.waitForLoadState("domcontentloaded");assert.ok(tab.url().includes("/envelopes/"));assert.equal(await drawer.count(),0);await tab.close();
},()=>({list:Array.from({length:19},(_,index)=>envelope(`Fixture scroll agreement ${index}`))}));

await check("every number of the overview opens the list it counts",async({page,start})=>{
 await start();const home=`${new URL(page.url()).origin}/`,cards=page.getByRole("list",{name:"Envelopes in numbers"});
 for(const [name,count] of [["All envelopes",4],["Awaiting signature",2],["Completed",1],["Drafts",1]]){
  await page.goto(home);await cards.getByRole("link",{name:new RegExp(`^${name}`)}).click();await page.waitForURL(/\/envelopes/);await page.getByText(`${count} envelope${count===1?"":"s"}`,{exact:true}).waitFor();
 }
 await page.goto(home);for(const [name,count] of [["All envelopes",4],["Awaiting signature",2],["Completed",1],["Drafts",1]])assert.equal(await cards.getByRole("link",{name:new RegExp(`^${name}`)}).locator("strong").innerText(),String(count));
 await cards.getByRole("button",{name:"Show sender usage"}).click();const usage=page.getByRole("dialog",{name:"Sender usage"});await usage.waitFor();await page.keyboard.press("Escape");await usage.waitFor({state:"detached"});
 for(const width of [320,768,1024,1200,1440]){await page.setViewportSize({width,height:900});assert.equal(await cards.evaluate(list=>{const all=[...list.children].map(e=>e.getBoundingClientRect()),end=list.getBoundingClientRect().right;return all.at(-1).right>end-2&&all.every(b=>b.right<=end+1);}),true,`the row ends without a hole at ${width}px`);}
},()=>({list:[...["draft","sent","viewed","completed"].map(state=>envelope(`Fixture ${state}`,{state})),envelope("Fixture put away",{state:"sent",archived_at:"2026-12-01T00:00:00Z"})]}));

await check("envelopes and new ones also open on a page of their own, which fits the window",async({page,list,start})=>{
 await start();const {origin}=new URL(page.url()),[draft,done]=list;
 for(const path of [draft.id,"new"]){
  await page.goto(`${origin}/envelopes/${path}`);const editor=page.locator("main [data-draft]");await editor.waitFor();assert.equal(await page.locator(".app-sidebar").count(),1);
  const box=await editor.locator(".draft-footer").boundingBox();assert.ok(box.y+box.height<=960,"Continue is below the edge of the window");
 }
 await page.goto(`${origin}/envelopes/${done.id}`);await opened(page);assert.equal(await page.locator(".app-sidebar").count(),1);assert.equal(await page.locator("main h1").textContent(),done.title);await part(page,page.locator("main"),"Share with a colleague");await page.getByRole("dialog",{name:"Share with a colleague"}).waitFor();
},()=>({list:[envelope("Fixture draft"),sent()]}));

for(const [width,height] of [[1440,1300],[390,1100],[1280,600]])await check(`the bar with the buttons ends the drawer on every step of a draft at ${width} by ${height}`,async({page,drawer,settled,show})=>{
 const ends=async(bar,area,name)=>{await settled();const gaps=await drawer.locator(bar).evaluate((node,selector)=>{const scroller=node.closest(".envelope-drawer").querySelector(selector),end=node.closest(".envelope-drawer").getBoundingClientRect().bottom;return [0,scroller.scrollHeight].map(top=>{scroller.scrollTop=top;return end-node.getBoundingClientRect().bottom;});},area);assert.ok(gaps.every(gap=>Math.abs(gap)<=2),`${name}: the bar ends ${gaps.map(Math.round)}px above the bottom`);};
 await show();for(const name of ["Documents and people","Place fields","Review and send"]){await ends(".draft-footer",".draft-body",name);if(name!=="Review and send")await button(drawer,"Continue").click();if(name==="Documents and people")await drawer.locator(".place-desk").waitFor();}
},()=>({width,height,list:[envelope("Fixture draft")]}));

/** One height for every button and field: 36px with a mouse, 44px on phones and for touch. Cards and the small buttons on them are not part of it, and no shadow: a focused one may have its ring. */
const heights=(where,wanted,name)=>where.evaluate((el,wanted)=>[...el.querySelectorAll("[data-slot=button],[data-slot=dropdown-menu-trigger],[data-slot=input],[data-slot=select-trigger],.place-tools button,.place-jump button,.zoom button,summary")]
 .filter(one=>one.checkVisibility()&&!one.closest(".file-tiles")&&(!one.matches("[data-variant=link]")||one.matches(".add-person")))
 .map(one=>[one.getAttribute("aria-label")||one.textContent.trim()||one.id,one.getBoundingClientRect().height,one.matches(":focus")?"":getComputedStyle(one).boxShadow])
 .flatMap(([label,height,shadow])=>[...(Math.abs(height-wanted)>.5?[`${label}: ${height}px`]:[]),...(/(?:rgba?|lab|oklch|oklab|color)\((?![^)]*[,/] ?0\))/.test(shadow)?[`${label}: ${shadow}`]:[])]),wanted).then(wrong=>assert.deepEqual(wrong,[],name));
/** What stands in one row has one middle. */
const level=async(name,...all)=>{const middles=await Promise.all(all.map(async one=>{const box=await one.boundingBox();return box.y+box.height/2;}));assert.ok(Math.max(...middles)-Math.min(...middles)<=1,`${name} is not in line: ${middles}`);};
for(const [width,touch,dark] of [[1440,false,false],[1440,false,true],[720,false,false],[1024,true,false],[390,true,true]])await check(`buttons and fields have one height and stand in line on every step (${width}px, ${touch?"touch":"mouse"}, ${dark?"dark":"light"})`,async({page,list,drawer,settled,show})=>{
 const wanted=touch?44:36,phone=width<700;await show("Fixture draft");
 const bar=async()=>level("the bar at the top",...(await drawer.locator(".draft-heading-actions button").all()),...(width>900?[...(await drawer.locator(".envelope-steps li").all()),drawer.locator("[data-slot=dialog-title]")]:[]));
 const foot=async()=>{const box=await drawer.locator(".draft-footer").boundingBox();if(!phone)assert.ok(Math.abs(box.height-Math.max(65,wanted+25))<=1,`the bar below is ${box.height}px high`);await level("the bar below",...(await drawer.locator(".draft-footer>:visible").all()));};
 for(const more of await drawer.locator("summary").all())await more.click();await heights(drawer,wanted,"Documents and people");await bar();await foot();
 const row=drawer.locator(".person-row").first();await level("a person",row.locator(".person-grip"),row.locator("[data-avatar]"),row.locator("input").first(),row.locator(".person-buttons"),...(phone?[]:[row.locator("input").nth(1)]));
 await button(drawer,"Continue").click();await drawer.locator(".document-page[data-drawn]").first().waitFor();await settled();await heights(drawer,wanted,"Place fields");await bar();await foot();
 await drawer.locator(".place-box>button").first().click();await drawer.locator(".place-field").waitFor();await heights(drawer,wanted,"a chosen field");await page.keyboard.press("Escape");
 await button(drawer,"Continue").click();await drawer.locator(".draft-summary").waitFor();await settled();await heights(drawer,wanted,"Review and send");await bar();const changes=await drawer.getByRole("button",{name:/^Change /}).all();assert.ok(changes.length>3);for(const change of changes)await level(await change.getAttribute("aria-label"),change,change.locator("xpath=../dt"));await foot();
 await button(drawer,"Close").click();await drawer.waitFor({state:"detached"});await page.locator(".document-link").filter({hasText:list[1].title}).click();await opened(drawer);await settled();await heights(drawer,wanted,"a sent envelope");await bar();
 const signer=drawer.locator(".signing-people li").first();await level("a person who signs",...(await signer.getByRole("button").all()),...(phone?[]:[signer.locator("[data-avatar]")]));
 await part(page,drawer,"Reminders and retention");const dialog=page.getByRole("dialog",{name:"Reminders and retention"});await dialog.waitFor();await dialog.evaluate(node=>Promise.all(node.getAnimations().map(one=>one.finished)));if(!touch)await heights(dialog,wanted,"a dialog");await page.keyboard.press("Escape");await dialog.waitFor({state:"detached"});
},()=>{
 const draft=envelope("Fixture draft",{routing:"sequential",recipients:[person("Avery Morgan"),person("Jordan Lee",2)],documents:[file("Fixture agreement.pdf"),file("Fixture schedule.pdf")]});draft.fields.push(signature(draft,1),signature(draft,1,{documentId:draft.documents[1].id}));
 return {width,height:960,touch,dark,email:true,list:[draft,sent()]};
});

await check("on a phone the drawer fills the screen, scrolls inside and never sideways",async({page,drawer,settled,show})=>{
 await show("Fixture draft");const box=await drawer.boundingBox();assert.equal(box.x,0);assert.equal(box.width,390);
 for(const name of ["Place fields","Review and send",""]){assert.equal(await drawer.evaluate(el=>el.scrollWidth<=el.clientWidth),true);if(name)await button(drawer,"Continue").click();await settled();}
 await button(drawer,"Close").click();await drawer.waitFor({state:"detached"});await page.locator(".document-link").filter({hasText:"Fixture sent agreement"}).click();await opened(drawer);await settled();await layout(drawer);
 const scroll=drawer.locator(".draft-body");await scroll.evaluate(el=>{el.scrollTop=400;});assert.ok(await scroll.evaluate(el=>el.scrollTop)>0);await layout(drawer);
},()=>({width:390,height:844,list:[envelope("Fixture draft"),sent()]}));

for(const role of ["read-only","sender"])await check(`${role==="sender"?"a colleague’s draft":"a draft without the right to send"} can be read, not changed`,async({page,state,drawer,start,show})=>{
 await start();assert.equal(await page.getByRole("link",{name:"Create envelope",exact:true}).count(),role==="sender"?1:0);await show();
 assert.equal(await drawer.locator("input").count(),0);await drawer.getByText("This draft hasn’t been sent yet.").waitFor();for(const name of ["Continue","Send","Add file","More for this draft","More for this envelope"])assert.equal(await button(drawer,name).count(),0,name);
 await drawer.getByRole("tab",{name:"Activity",exact:true}).click();await drawer.getByText("envelope created").waitFor();assert.equal(state.calls.some(call=>!call.startsWith("GET")),false);
},()=>({role,list:[envelope("Fixture draft",role==="sender"?{owner_id:"another-fixture-owner"}:{})]}));

await check("a draft that was deleted can only be brought back, by an administrator",async({state,list,drawer,show})=>{
 state.answers.set("POST manage/lifecycle",()=>{list[0].lifecycle={};return {body:{}};});
 list[0].lifecycle={};await show();await button(drawer,"Close").click();await drawer.waitFor({state:"detached"});
 list[0].lifecycle={deleted_at:"2026-11-28T00:00:00Z"};
 // By its address: the list may already be without it.
 await drawer.page().goto(new URL(`/envelopes?envelope=${list[0].id}`,drawer.page().url()).href);await drawer.getByText("This draft was deleted.").waitFor();assert.equal(await button(drawer,"Continue").count(),0);
 await button(drawer,"Restore").click();await button(drawer,"Continue").waitFor();
});

await check("nothing closes the drawer while a change to a sent envelope is running",async({page,state,list,drawer,show})=>{
 await show();await part(page,drawer,"Void envelope");const dialog=page.getByRole("dialog",{name:"Void this envelope?"});await dialog.getByLabel("Reason",{exact:true}).fill("Fictional reason");state.answers.set("POST void",()=>{list[0].state="voided";list[0].version++;return {body:{}};});state.hold=gate();await button(dialog,"Void envelope").click();
 await button(dialog,"Voiding…").waitFor();assert.equal(await button(dialog,"Close").isDisabled(),true);
 await page.keyboard.press("Escape");await page.mouse.click(4,4);await page.waitForTimeout(300);assert.equal(await dialog.getAttribute("data-state"),"open");assert.equal(await drawer.getAttribute("data-state"),"open");
 state.hold.release();state.hold=null;await dialog.waitFor({state:"detached"});await drawer.locator(".draft-heading .status").getByText("Voided").waitFor();await drawer.getByText("Envelope voided. Nobody can sign it any more.").waitFor();assert.equal(await button(drawer,"Close").isDisabled(),false);
},()=>({list:[sent({recipients:[person("Avery Morgan"),person("Jordan Lee",2)]})]}));
await finish();
