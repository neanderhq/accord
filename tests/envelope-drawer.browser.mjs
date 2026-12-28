// The drawer around an envelope: opening, closing, sizes and roles, and a sent envelope inside it. Run it against a running local copy.
import assert from "node:assert/strict";
import { choice } from "./helpers/browser-checks.mjs";
import { envelope,envelopeChecks,file,gate,person,wait } from "./helpers/envelopes.mjs";

const {check,finish}=await envelopeChecks(process.env.ACCORD_DRAWER_ORIGIN||"http://127.0.0.1:56327",choice(process.argv[2]));
const button=(where,name)=>where.getByRole("button",{name,exact:true});
const section=(drawer,name)=>button(drawer.getByRole("list",{name:"Envelope steps"}),name).click();
const discarding=page=>page.getByRole("alertdialog",{name:"Discard unsaved changes?"});
const sent=(values={})=>envelope("Fixture sent agreement",{state:"sent",note:"A fictional note",folder:"Fixture folder",tags:["fixture"],...values});
// Browsers may write the same colour as rgb() or lab(), so compare the painted pixel.
const painted=(locator,color)=>locator.evaluate((_,value)=>{const paint=new OffscreenCanvas(1,1).getContext("2d");paint.fillStyle=value;paint.fillRect(0,0,1,1);return [...paint.getImageData(0,0,1,1).data];},color);

async function layout(drawer){
 const result=await drawer.evaluate(el=>{
  const rect=node=>node.getBoundingClientRect(),visible=node=>rect(node).width>0&&rect(node).height>0,colour=selector=>getComputedStyle(el.querySelector(selector)).backgroundColor;
  const labels=[...el.querySelectorAll(".composer-form label")].filter(visible).map(label=>({text:label.textContent,height:rect(label).height,lineHeight:parseFloat(getComputedStyle(label).lineHeight),overflow:label.scrollWidth>label.clientWidth+1}));
  const cards=[...el.querySelectorAll('.composer-form [data-slot="card"]')].filter(visible),close=rect(el.querySelector(".envelope-close")),title=rect(el.querySelector('[data-slot="dialog-title"]'));
  return {labels,gaps:cards.slice(1).map((card,i)=>rect(card).top-rect(cards[i]).bottom),insets:cards.map(card=>rect(card).left-rect(el.querySelector(".composer-form")).left),beside:close.top<title.bottom&&close.left>=title.left,headings:el.querySelectorAll('[data-slot="dialog-title"]').length,overflow:el.scrollWidth>el.clientWidth,heading:colour(".envelope-heading"),form:colour(".composer-form"),stroke:getComputedStyle(el.querySelector(".composer-form")).borderWidth,preview:colour(".pdf-frame,.preview-empty")};
 });
 assert.equal(result.headings,1);assert.equal(result.beside,true,"Close is not beside the title");assert.equal(result.overflow,false);
 assert.deepEqual(await painted(drawer,result.heading),[255,255,255,255]);assert.equal(result.preview,result.heading);assert.equal(result.form,result.heading);assert.equal(result.stroke,"1px");
 assert.deepEqual(result.labels.filter(label=>label.height>label.lineHeight+1||label.overflow),[]);
 assert.ok(result.gaps.every(gap=>gap>=24),JSON.stringify(result.gaps));assert.ok(result.insets.every(inset=>inset===result.insets[0]));
}

await check("a sent envelope: one title, status, white surfaces, its sections, and nothing that can be changed",async({page,list,show})=>{
 const drawer=await show(),[shown]=list,box=await drawer.boundingBox();assert.equal(box.x,144);assert.equal(box.width,1296);
 assert.equal(await drawer.locator(".app-sidebar,.workspace-loading,.app-layout").count(),0);assert.equal(await page.getByRole("dialog",{name:shown.title,exact:true}).count(),1);assert.equal(await drawer.locator(".envelope-title-row .status").textContent(),"Awaiting signature");
 await layout(drawer);for(const label of ["Title","Folder","Tags","Note to the signers"])assert.equal(await drawer.getByLabel(label,{exact:true}).isDisabled(),true);
 const heading=drawer.locator(".envelope-heading"),before=await heading.boundingBox(),panel=drawer.getByRole("tabpanel",{name:"Details",exact:true});
 await section(drawer,"Signing & evidence");await layout(drawer);await panel.evaluate(el=>{el.scrollTop=600;});assert.deepEqual(await heading.boundingBox(),before);await panel.evaluate(el=>{el.scrollTop=0;});
 for(const text of ["Who has signed","Completion copy recipient","Reminders & links"])await drawer.getByText(text,{exact:true}).waitFor();
 await section(drawer,"Recipients & order");await drawer.locator(".recipient-line").getByText("Avery Morgan",{exact:true}).waitFor();assert.doesNotMatch(await drawer.evaluate(el=>el.textContent),/routing|freeze|frozen|crop box/i);
},()=>({list:[sent()]}));

await check("switching between Details and Activity keeps the page, what is typed and the section",async({page,drawer,show})=>{
 await show();await drawer.getByRole("combobox",{name:"Preview page",exact:true}).click();await page.getByRole("option",{name:"Page 2",exact:true}).click();await drawer.getByLabel("PDF page 2",{exact:true}).waitFor();await drawer.locator("canvas").evaluate(el=>{window.retained=el;});
 await section(drawer,"Signing & evidence");await drawer.getByLabel("Reason for voiding",{exact:true}).fill("Retained reason");await section(drawer,"Sharing & template");await drawer.getByLabel("Template name",{exact:true}).fill("Retained template");
 await drawer.getByRole("tab",{name:"Activity",exact:true}).click();assert.equal(await drawer.getByRole("tabpanel",{name:"Details",exact:true}).isVisible(),false);
 const activity=drawer.getByRole("tabpanel",{name:"Activity",exact:true});await activity.getByText("envelope created",{exact:true}).waitFor();assert.equal(await activity.locator("time").evaluate(node=>`${node.textContent} | ${node.title}`),"Nov 27, 2026, 00:15:00 | 2026-11-27T00:15:00.000Z");assert.equal(await activity.getByText("Alex Rivera",{exact:true}).count(),1);
 await button(drawer,"Close").click();await button(discarding(page),"Keep editing").click();await page.waitForFunction(()=>document.activeElement?.classList.contains("envelope-close"));
 await drawer.getByRole("tab",{name:"Activity",exact:true}).focus();await page.keyboard.press("ArrowLeft");await drawer.getByRole("tab",{name:"Details",exact:true,selected:true}).waitFor();
 assert.equal(await drawer.getByLabel("Template name",{exact:true}).inputValue(),"Retained template");assert.equal(await drawer.getByLabel("Reason for voiding",{exact:true}).inputValue(),"Retained reason");
 assert.equal(await drawer.getByRole("combobox",{name:"Preview page",exact:true}).textContent(),"Page 2");assert.equal(await drawer.locator("canvas").evaluate(el=>window.retained===el),true);
 await page.keyboard.press("Escape");await button(discarding(page),"Discard changes").click();await drawer.waitFor({state:"detached"});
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

await check("envelopes and new ones also open on a page of their own, which fits the window",async({page,list,start})=>{
 await start();const {origin}=new URL(page.url()),[draft,done]=list;
 for(const path of [draft.id,"new"]){
  await page.goto(`${origin}/envelopes/${path}`);const editor=page.locator("main [data-draft]");await editor.waitFor();assert.equal(await page.locator(".app-sidebar").count(),1);
  const box=await editor.locator(".draft-footer").boundingBox();assert.ok(box.y+box.height<=960,"Continue is below the edge of the window");
 }
 await page.goto(`${origin}/envelopes/${done.id}`);await page.getByLabel("Title",{exact:true}).waitFor();assert.equal(await page.locator(".app-sidebar").count(),1);await section(page,"Sharing & template");await page.getByText("Sharing",{exact:true}).waitFor();
},()=>({list:[envelope("Fixture draft"),sent()]}));

for(const [width,height] of [[1440,1300],[390,1100],[1280,600]])await check(`the bar with the buttons ends the drawer on every step at ${width} by ${height}`,async({page,drawer,settled,show})=>{
 const ends=async(bar,area,name)=>{await settled();const gaps=await drawer.locator(bar).evaluate((node,selector)=>{const scroller=selector?node.closest(".envelope-drawer").querySelector(selector):node.parentElement,end=node.closest(".envelope-drawer").getBoundingClientRect().bottom;return [0,scroller.scrollHeight].map(top=>{scroller.scrollTop=top;return end-node.getBoundingClientRect().bottom;});},area);assert.ok(gaps.every(gap=>Math.abs(gap)<=2),`${name}: the bar ends ${gaps.map(Math.round)}px above the bottom`);};
 await show("Fixture draft");for(const name of ["Documents and people","Place fields","Review and send"]){await ends(".draft-footer",".draft-body",name);if(name!=="Review and send")await button(drawer,"Continue").click();if(name==="Documents and people")await drawer.locator(".place-desk").waitFor();}
 await button(drawer,"Close").click();await drawer.waitFor({state:"detached"});await page.locator(".document-link").filter({hasText:"Fixture sent agreement"}).click();await drawer.getByLabel("Title",{exact:true}).waitFor();
 for(const name of ["Documents & details","Recipients & order","Signing & evidence","Sharing & template"]){await section(drawer,name);await ends(".envelope-wizard-footer",null,name);}
},()=>({width,height,list:[envelope("Fixture draft"),sent()]}));

await check("on a phone the drawer fills the screen, scrolls inside and never sideways",async({page,drawer,settled,show})=>{
 await show("Fixture draft");const box=await drawer.boundingBox();assert.equal(box.x,0);assert.equal(box.width,390);
 for(const name of ["Place fields","Review and send",""]){assert.equal(await drawer.evaluate(el=>el.scrollWidth<=el.clientWidth),true);if(name)await button(drawer,"Continue").click();await settled();}
 await button(drawer,"Close").click();await drawer.waitFor({state:"detached"});await page.locator(".document-link").filter({hasText:"Fixture sent agreement"}).click();await drawer.getByLabel("Title",{exact:true}).waitFor();await settled();await layout(drawer);
 await section(drawer,"Signing & evidence");const scroll=drawer.getByRole("tabpanel",{name:"Details",exact:true});await scroll.evaluate(el=>{el.scrollTop=400;});assert.ok(await scroll.evaluate(el=>el.scrollTop)>0);await layout(drawer);
},()=>({width:390,height:844,list:[envelope("Fixture draft"),sent()]}));

for(const role of ["read-only","sender"])await check(`${role==="sender"?"a colleague’s draft":"a draft without the right to send"} can be read, not changed`,async({page,state,drawer,start,show})=>{
 await start();assert.equal(await page.getByRole("link",{name:"Create envelope",exact:true}).count(),role==="sender"?1:0);await show();
 assert.equal(await drawer.getByLabel("Title",{exact:true}).isDisabled(),true);for(const name of ["Continue","Send","Add file","More for this draft"])assert.equal(await button(drawer,name).count(),0,name);assert.equal(await drawer.getByText("Sharing",{exact:true}).count(),0);
 await drawer.getByRole("tab",{name:"Activity",exact:true}).click();await drawer.getByText("envelope created",{exact:true}).waitFor();assert.equal(state.calls.some(call=>!call.startsWith("GET")),false);
},()=>({role,list:[envelope("Fixture draft",role==="sender"?{owner_id:"another-fixture-owner"}:{})]}));

await check("a draft that was deleted can only be brought back, by an administrator",async({state,list,drawer,show})=>{
 state.answers.set("POST manage/lifecycle",()=>{list[0].lifecycle={};return {body:{}};});
 list[0].lifecycle={};await show();await button(drawer,"Close").click();await drawer.waitFor({state:"detached"});
 list[0].lifecycle={deleted_at:"2026-11-28T00:00:00Z"};
 // By its address: the list may already be without it.
 await drawer.page().goto(new URL(`/envelopes?envelope=${list[0].id}`,drawer.page().url()).href);await drawer.getByText("This draft was deleted.").waitFor();assert.equal(await button(drawer,"Continue").count(),0);
 await button(drawer,"Restore").click();await button(drawer,"Continue").waitFor();
});

for(const width of [1440,390,320])await check(`the page menus stay above the page and work by touch and keyboard at ${width}`,async({page,list,drawer,show})=>{
 await show();const activate=locator=>width<500?locator.tap():locator.click(),files=drawer.getByRole("combobox",{name:"Preview document",exact:true}),pages=drawer.getByRole("combobox",{name:"Preview page",exact:true});
 async function above(truncated){
  await drawer.locator(".preview-surface").scrollIntoViewIfNeeded();await drawer.locator(".pdf-loading").waitFor({state:"hidden"});
  const result=await drawer.locator(".preview-surface").evaluate(el=>{
   const rect=node=>{const {x,y,width,height,right,bottom}=node.getBoundingClientRect();return {x,y,width,height,right,bottom};},bar=el.querySelector(".preview-toolbar"),frame=el.querySelector(".pdf-frame");
   return {bar:rect(bar),frame:rect(frame),canvas:rect(el.querySelector(".pdf-canvas")),background:getComputedStyle(frame).backgroundColor,overflow:el.scrollWidth>el.clientWidth,menus:[...bar.querySelectorAll('[data-slot="select-trigger"]')].map(menu=>{const value=menu.querySelector('[data-slot="select-value"]');return {box:rect(menu),gap:rect(menu.querySelector("svg")).x-rect(value).right,border:getComputedStyle(menu).borderWidth,truncated:value.scrollWidth>value.clientWidth};})};
  });
  assert.deepEqual(await painted(drawer,result.background),[255,255,255,255]);assert.equal(result.overflow,false);assert.ok(result.bar.y>=result.frame.y&&result.bar.bottom<=result.canvas.y,"the menus cover the page");
  const [first,second]=result.menus;assert.equal(result.menus.length,2);assert.ok(first.box.x>=result.frame.x&&second.box.right<=result.frame.right&&first.box.right+15<=second.box.x);assert.equal(first.box.y,second.box.y);if(truncated!==undefined)assert.equal(first.truncated,truncated);
  for(const menu of result.menus)assert.ok(Math.abs(menu.gap-4)<.1&&menu.border==="0px"&&menu.box.height>=44,JSON.stringify(menu));
 }
 await above();await activate(pages);await activate(page.getByRole("option",{name:"Page 2",exact:true}));await drawer.getByLabel("PDF page 2",{exact:true}).waitFor();
 await activate(files);await page.getByRole("option",{name:list[0].documents[0].name,exact:true}).waitFor();await page.keyboard.press("Escape");assert.equal(await drawer.getAttribute("data-state"),"open");
 await activate(files);await activate(page.getByRole("option",{name:list[0].documents[1].name,exact:true}));assert.equal(await pages.textContent(),"Page 1");await above(true);
 await files.focus();await page.keyboard.press("Tab");assert.equal(await pages.evaluate(el=>document.activeElement===el&&getComputedStyle(el).outlineWidth),"2px");
 await page.keyboard.press("Enter");const second=page.getByRole("option",{name:"Page 2",exact:true});await wait(()=>page.getByRole("option",{name:"Page 1",exact:true}).evaluate(el=>document.activeElement===el),"the current page has no focus");await page.keyboard.press("ArrowDown");await wait(()=>second.evaluate(el=>document.activeElement===el),"ArrowDown did not go to the next page");await page.keyboard.press("Enter");
 await drawer.getByLabel("PDF page 2",{exact:true}).waitFor();await drawer.getByRole("tab",{name:"Activity",exact:true}).click();await drawer.getByRole("tab",{name:"Details",exact:true}).click();assert.equal(await files.textContent(),list[0].documents[1].name);assert.equal(await pages.textContent(),"Page 2");
},()=>({width,touch:width<500,list:[sent({documents:[file("Fixture agreement.pdf"),file(`Fixture ${"long agreement name ".repeat(12)}appendix.pdf`)]})]}));

await check("nothing closes the drawer while a change to a sent envelope is running",async({page,state,list,drawer,show})=>{
 await show();await section(drawer,"Signing & evidence");await drawer.getByLabel("Reason for voiding",{exact:true}).fill("Fictional reason");state.answers.set("POST void",()=>{list[0].state="voided";list[0].version++;return {body:{}};});state.hold=gate();await button(drawer,"Void envelope").click();
 await wait(()=>button(drawer,"Close").isDisabled(),"Close stays available");for(const name of ["Preview document","Preview page"])assert.equal(await drawer.getByRole("combobox",{name,exact:true}).isDisabled(),true);
 await page.keyboard.press("Escape");await page.mouse.click(4,4);await page.waitForTimeout(300);assert.equal(await drawer.getAttribute("data-state"),"open");
 state.hold.release();state.hold=null;await drawer.locator(".envelope-title-row .status").getByText("Voided").waitFor();assert.equal(await button(drawer,"Close").isDisabled(),false);
},()=>({list:[sent({recipients:[person("Avery Morgan"),person("Jordan Lee",2)]})]}));
await finish();
