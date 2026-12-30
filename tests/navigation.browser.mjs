// Use the existing managed preview. All APIs are fictional, isolated browser
// fixtures; unknown API calls and every non-fixture write are blocked.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

let debug;
function gate(){let release;const promise=new Promise(resolve=>{release=resolve;});return {promise,release};}

export async function navigationFixture(browser,origin,{role="admin",width=1440,height=960,dark=false,reducedMotion="no-preference"}={}){
 assert.ok(["127.0.0.1","localhost","[::1]"].includes(new URL(origin).hostname));
 const context=await browser.newContext({viewport:{width,height},serviceWorkers:"block",reducedMotion,colorScheme:dark?"dark":"light"});
 const envelope={id:"fixture-envelope",owner_id:"fixture-owner",owner_name:"Alex Rivera",title:"Fictional navigation agreement",state:"draft",version:1,routing:"parallel",folder:"",tags:[],created_at:"2026-11-27T00:00:00Z",documents:[],recipients:[],fields:[],events:[],outputs:[],deliveries:[]};
 const state={role,company:"fixture-company",user:"fixture-owner",status:200,resourceStatus:200,mutationStatus:200,workspaceReads:0,active:0,maxActive:0,requests:[],blocked:[],errors:[],documents:0,saves:0,envelopes:[envelope],gates:new Map()};
 const json=(route,value,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(value)});
 await context.addInitScript(()=>{window.documentSentinel=crypto.randomUUID();window.logoInsertions=0;new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(node instanceof Element&&(node.matches(".workspace-loading")||node.querySelector(".workspace-loading")))window.logoInsertions++;}).observe(document,{subtree:true,childList:true});});
 await context.route("**/*",async route=>{
  const request=route.request(),url=new URL(request.url()),method=request.method(),path=url.pathname,write=!["GET","HEAD"].includes(method);
  if(url.origin!==origin){if(write)state.blocked.push(`${method} external`);return route.abort();}
  if(!path.startsWith("/api/")){
   if(write){state.blocked.push(`${method} ${path}`);return route.abort();}
   if(request.isNavigationRequest()&&request.resourceType()==="document")state.documents++;
   const held=state.gates.get(`route:${path}`);if(held&&request.headers().rsc)await held.promise;
   return route.continue();
  }
  state.requests.push(`${method} ${path}`);
  if(path==="/api/workspace"&&method==="GET"){
   state.workspaceReads++;state.active++;state.maxActive=Math.max(state.maxActive,state.active);
   // Capture a response before waiting, so revocation tests exercise old data.
   const status=state.status,value=status===200?{company:{id:state.company,name:"Northstar Studio",...state.brand},role:state.role,userId:state.user,user:{name:state.name??"Alex Rivera",email:"alex@accord.test"},pictures:state.pictures??{},verificationOnly:!state.email,developmentLinks:false,envelopes:structuredClone(state.envelopes)}:{error:"Fictional workspace access denied.",code:{401:"SIGN_IN_REQUIRED",403:"MEMBERSHIP_REQUIRED"}[status]??"INTERNAL_ERROR"};
   const held=state.gates.get(path);if(held)await held.promise;state.active--;return json(route,value,status);
  }
  const held=state.gates.get(path);if(held)await held.promise;
  if(method==="GET"){
   if(state.resourceStatus!==200)return json(route,{error:"Fictional resource unavailable.",code:"FIXTURE_FAILURE"},state.resourceStatus);
   if(path==="/api/team")return json(route,[]);
   if(path==="/api/setup")return json(route,{firstCompany:!!state.firstCompany});
   if(path==="/api/profile")return json(route,{emails:{signed:true,finished:true}});
   if(path==="/api/manage/settings")return json(route,{brand_name:"Northstar Studio",brand_color:"#2563eb",logo:null,retention_days:365,webhook_url:null,webhook_configured:false,emailConfigured:false,emailDispatchEnabled:false,schedulerConfigured:false,webhookDispatchEnabled:false});
   if(path==="/api/manage/templates")return json(route,[{id:"fixture-template",name:"Fixture reusable agreement",owner_id:"fixture-owner",created_at:envelope.created_at,roles:[]}]);
   if(["/api/manage/contacts","/api/manage/colleagues","/api/manage/bulk-send","/api/manage/signing-links","/api/manage/invites"].includes(path))return json(route,[]);
   const match=path.match(/^\/api\/envelopes\/([^/]+)(?:\/(.+))?$/),item=match&&state.envelopes.find(e=>e.id===match[1]);
   if(item){if(!match[2])return json(route,item);if(match[2]==="shares")return json(route,[]);if(match[2]==="completion-copy")return json(route,{version:item.version,copies:[]});}
  }
  if(path==="/api/manage/template-use"&&method==="POST"){
   assert.equal(request.postDataJSON().templateId,"fixture-template");state.envelopes.push({...structuredClone(envelope),id:"fixture-created",title:request.postDataJSON().title});return json(route,{id:"fixture-created"});
  }
  if(path===`/api/envelopes/${envelope.id}`&&method==="PATCH"){
   if(state.mutationStatus!==200)return json(route,{error:"Fictional editor access denied.",code:"MEMBERSHIP_REQUIRED"},state.mutationStatus);
   const body=request.postDataJSON();assert.equal(body.version,envelope.version);state.saves++;Object.assign(envelope,body,{version:envelope.version+1});return json(route,envelope);
  }
  if(path==="/api/envelopes"&&method==="POST"){
   const name=decodeURIComponent(request.headers()["x-file-name"]),created={...structuredClone(envelope),id:"fixture-draft",title:name.replace(/\.pdf$/,""),documents:[{id:"fixture-file",name,size:1,geometry:[{x:0,y:0,width:600,height:800,rotation:0}]}]};state.envelopes.push(created);return json(route,created);
  }
  if(path==="/api/manage/lifecycle"&&method==="POST"){
   const {envelopeId,action}=request.postDataJSON(),item=state.envelopes.find(e=>e.id===envelopeId),now="2026-12-01T00:00:00Z";
   if(action==="schedule"){
    const {reminderDays,retentionDays}=request.postDataJSON();state.schedules=[...(state.schedules??[]),request.postDataJSON()];if(state.failSchedule)return json(route,{error:"Fictional schedule failure."},503);
    item.lifecycle={reminder_days:3,retention_at:null,...item.lifecycle,...(reminderDays===undefined?{}:{reminder_days:reminderDays}),...(retentionDays===undefined?{}:{retention_at:new Date(Date.now()+retentionDays*86400000).toISOString()})};return json(route,{saved:true});
   }
   const dates=action==="archive"?{archived_at:now}:action==="restore"?{archived_at:null,deleted_at:null}:{deleted_at:now};Object.assign(item,dates,{lifecycle:{reminder_days:3,retention_at:null,...item.lifecycle,...dates}});return json(route,{});
  }
  state.blocked.push(`${method} ${path}`);return json(route,{error:"Non-fixture request blocked."},418);
 });
 const page=await context.newPage();page.setDefaultTimeout(12000);page.on("pageerror",error=>state.errors.push(error.message));
 debug={page,state};
 const waitReady=async()=>{await page.locator('.document-link').first().waitFor();await page.locator('main[aria-busy="false"]').waitFor();};
 const start=async(path="/envelopes")=>{await page.goto(`${origin}${path}`);if(path==="/envelopes")await waitReady();};
 const identity=async()=>page.evaluate(()=>({sentinel:window.documentSentinel,timeOrigin:performance.timeOrigin,navigation:performance.getEntriesByType("navigation").length,logos:window.logoInsertions}));
 const remember=async()=>page.evaluate(()=>{window.retainedSidebar=document.querySelector(".app-sidebar");window.retainedHeader=document.querySelector(".topbar");});
 const stable=async()=>{assert.equal(await page.evaluate(()=>window.retainedSidebar===document.querySelector(".app-sidebar")&&window.retainedHeader===document.querySelector(".topbar")),true);assert.equal(await page.locator(".workspace-loading").count(),0);};
 const finish=async()=>{assert.deepEqual(state.blocked,[]);assert.deepEqual(state.errors,[]);await context.close();};
 return {context,page,state,start,identity,remember,stable,finish,waitReady};
}

export async function runNavigationTests(){
const origin=process.env.ACCORD_NAVIGATION_ORIGIN||"http://127.0.0.1:56327";
const evidence=".next/navigation-review";
await mkdir(evidence,{recursive:true});
const browser=await chromium.launch({headless:true,...(process.platform==="darwin"?{executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}:{})});
const deadline=setTimeout(()=>void browser.close(),180000);
const fixture=options=>navigationFixture(browser,origin,options),checks=[];
function pass(name){checks.push(name);console.log(`PASS ${name}`);}
try{
 const f=await fixture(),{page,state}=f;
 const boot=gate();state.gates.set("/api/workspace",boot);
 // Held from the start, since a release build loads linked pages ahead of the click.
 const slow=gate();state.gates.set("/api/team",slow);state.gates.set("route:/team",slow);
 await page.goto(`${origin}/envelopes`,{waitUntil:"domcontentloaded"});await page.locator(".workspace-loading").waitFor();
 // The logo stays until the workspace is known; the shell never shows placeholder names or counts.
 await page.waitForTimeout(500);assert.equal(await page.locator(".workspace-loading").count(),1);assert.equal(await page.locator(".app-sidebar").count(),0);
 // React mounts twice in development and aborts the first read, so count from here.
 state.maxActive=0;boot.release();state.gates.delete("/api/workspace");await f.waitReady();
 pass("initial document load shows the Accord star until workspace bootstrap finishes");
 await f.remember();const initial=await f.identity(),documentCount=state.documents;
 await page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:"Team",exact:true}).click();
 // The highlight answers the click while the route itself is still held back.
 await page.locator('.app-sidebar nav a[aria-label="Team"][aria-current="page"]').waitFor();assert.equal(await page.locator('.app-sidebar [aria-current="page"]').count(),1);assert.ok(page.url().endsWith("/envelopes"));
 await page.locator('main .content-loading [data-slot="skeleton"]').first().waitFor();await f.stable();assert.equal(await page.locator('main [role="status"][aria-busy="true"]').count()>0,true);
 await page.screenshot({path:`${evidence}/desktop-soft-loading.png`});slow.release();state.gates.clear();await page.getByRole("heading",{name:"Team",exact:true}).waitFor();await page.getByText("Team members",{exact:true}).waitFor();await f.stable();
 await page.goBack();await page.getByRole("heading",{name:"Envelopes",exact:true}).waitFor();await f.stable();await page.goForward();await page.getByRole("heading",{name:"Team",exact:true}).waitFor();await f.stable();
 assert.deepEqual(await f.identity(),initial);assert.equal(state.documents,documentCount);assert.ok(state.workspaceReads>=3);assert.equal(state.maxActive,1);
 pass("slow soft routes and back/forward retain shell DOM identity with zero document reloads");
 const again=gate();await page.goBack();await page.getByRole("heading",{name:"Envelopes",exact:true}).waitFor();for(const path of ["/api/team","/api/manage/invites","/api/workspace"])state.gates.set(path,again);await page.goForward();
 await page.getByText("Team members",{exact:true}).waitFor();await page.waitForTimeout(300);assert.equal(await page.locator('main :is([role="status"][aria-busy="true"],[data-slot="skeleton"]):visible').count(),0,"a page seen before shows that it is refreshing");again.release();state.gates.clear();
 await page.evaluate(()=>{window.arrivals=0;document.addEventListener("animationstart",event=>{if(event.animationName==="ui-rise")window.arrivals++;},true);});
 await page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:/Envelopes/}).click();await f.waitReady();await page.waitForFunction(()=>window.arrivals>0&&!document.querySelector("[data-page-enter]").getAnimations({subtree:true}).length);
 const arrivals=await page.evaluate(()=>window.arrivals);await page.getByLabel("Search envelopes",{exact:true}).fill("Fictional");await page.evaluate(()=>window.dispatchEvent(new Event("focus")));await page.waitForTimeout(300);await f.waitReady();
 assert.equal(await page.evaluate(()=>window.arrivals),arrivals);
 pass("known data returns without a loader; pages arrive once and searches or refreshes do not replay it");
 await page.locator(".settings-link").click();await page.getByRole("heading",{name:"Contacts",exact:true}).waitFor();await page.locator(".contacts-panel").waitFor();
 await page.locator(".settings-nav").evaluate(node=>{window.retainedSettingsNav=node;});
 const settingsGate=gate();state.gates.set("/api/manage/settings",settingsGate);
 await page.getByRole("navigation",{name:"Settings navigation"}).getByRole("link",{name:"Branding",exact:true}).click();await page.locator('.settings-content .content-loading').waitFor();await f.stable();
 assert.equal(await page.locator(".settings-nav").evaluate(node=>node===window.retainedSettingsNav),true);assert.equal(await page.getByRole("heading",{name:"Branding",exact:true}).count(),1);
 await page.screenshot({path:`${evidence}/settings-content-loading.png`});settingsGate.release();state.gates.clear();await page.getByLabel("Brand name",{exact:true}).waitFor();
 state.resourceStatus=503;await page.getByRole("navigation",{name:"Settings navigation"}).getByRole("link",{name:"Contacts",exact:true}).click();await page.getByText("Fictional resource unavailable.",{exact:true}).waitFor();await f.stable();assert.equal(await page.locator(".settings-nav").count(),1);
 state.resourceStatus=200;await page.getByRole("button",{name:"Try again",exact:true}).click();await page.locator(".contacts-panel").waitFor();
 pass("settings keeps its navigation and heading through slow data, errors and local retry");
 await page.getByRole("navigation",{name:"Settings navigation"}).getByRole("link",{name:"Reusable templates",exact:true}).click();await page.getByRole("button",{name:"Use template",exact:true}).click();await page.getByRole("dialog").getByRole("button",{name:"Create envelope",exact:true}).click();await page.locator("#envelope-title").waitFor();assert.ok(page.url().endsWith("/envelopes/fixture-created"));assert.equal(await page.locator(".app-sidebar [data-count-badge]").textContent(),"2");await f.stable();assert.equal(state.documents,documentCount);assert.equal((await f.identity()).sentinel,initial.sentinel);
 pass("template success navigates with the client router and refreshes workspace counts");
 await page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:/Envelopes/}).click();await f.waitReady();
 const envelopeGate=gate();state.gates.set("/api/envelopes/fixture-envelope",envelopeGate);await page.locator('.document-link[href="/envelopes/fixture-envelope"]').click();await page.locator(".envelope-drawer .content-loading").waitFor();await f.stable();envelopeGate.release();state.gates.clear();
 // A draft saves itself, also on the way out. Only a save that fails asks before anything is lost.
 const drawer=page.locator(".envelope-drawer"),typed=drawer.locator("#envelope-title"),shut=drawer.getByRole("button",{name:"Close",exact:true}),leave=page.getByRole("alertdialog",{name:"Discard unsaved changes?"});
 state.mutationStatus=503;await typed.fill("Fictional unsaved drawer title");await shut.click();await leave.waitFor();await leave.getByRole("button",{name:"Keep editing",exact:true}).click();await leave.waitFor({state:"detached"});assert.equal(await typed.inputValue(),"Fictional unsaved drawer title");assert.equal(await drawer.count(),1);
 state.mutationStatus=200;const saving=gate(),saves=state.saves;state.gates.set("/api/envelopes/fixture-envelope",saving);await shut.click();await page.waitForTimeout(300);assert.equal(await drawer.count(),1,"the drawer closed before its draft was saved");saving.release();state.gates.clear();await drawer.waitFor({state:"hidden"});assert.equal(state.saves,saves+1);assert.equal(state.envelopes[0].title,"Fictional unsaved drawer title");await f.waitReady();await f.stable();
 pass("drawer content shimmers locally; closing saves the draft first, asks only when that fails, and refreshes the list");
 await page.goto(`${origin}/envelopes/fixture-envelope`);await page.locator("#envelope-title").waitFor();await page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:"Team",exact:true}).click();await page.getByRole("heading",{name:"Team",exact:true}).waitFor();await page.goBack();await page.locator("#envelope-title").waitFor();await page.locator("#envelope-title").fill("Fictional dirty standalone");
 state.mutationStatus=503;page.once("dialog",dialog=>dialog.dismiss());await page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:"Team",exact:true}).click();await page.waitForTimeout(400);assert.equal(await page.locator("#envelope-title").inputValue(),"Fictional dirty standalone");assert.ok(page.url().endsWith("/envelopes/fixture-envelope"));
 const canceledBack=page.waitForEvent("dialog").then(dialog=>dialog.dismiss());await page.evaluate(()=>history.back());await canceledBack;assert.equal(await page.locator("#envelope-title").inputValue(),"Fictional dirty standalone");
 state.mutationStatus=200;await page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:/Envelopes/}).click();await f.waitReady();assert.equal(state.envelopes[0].title,"Fictional dirty standalone");
 pass("a standalone draft is saved before a link is followed; when that fails, links and browser back ask first");
 const refreshGate=gate();state.gates.set("/api/workspace",refreshGate);await page.reload({waitUntil:"domcontentloaded"});await page.locator(".workspace-loading").waitFor();refreshGate.release();state.gates.clear();await f.waitReady();
 pass("hard refresh shows the initial logo again");await f.finish();

 for(const status of [401,403]){
  const f=await fixture();await f.start();await f.page.goto(`${origin}/envelopes/fixture-envelope`);await f.page.locator("#envelope-title").waitFor();
  const held=gate();f.state.gates.set("/api/workspace",held);await f.page.evaluate(()=>window.dispatchEvent(new Event("focus")));await f.page.waitForFunction(()=>document.querySelector('main[aria-busy="true"]'));
  f.state.mutationStatus=status;await f.page.locator("#envelope-title").fill("Fictional refused title");
  // An ended session keeps the page under a sign-in dialog; lost access removes it. Neither lets the older answer back in.
  const kept=status===401?1:0,dialog=f.page.getByRole("dialog",{name:"You were signed out"});
  if(status===401)await dialog.waitFor();else await f.page.getByRole("heading",{name:"You no longer have access",exact:true}).waitFor();
  assert.equal(await f.page.locator(".draft-editor").count(),kept);assert.equal(await f.page.locator("#envelope-title,.draft-editor input").first().isVisible().catch(()=>false),status===401);held.release();f.state.gates.clear();await f.page.waitForTimeout(80);assert.equal(await f.page.locator(".draft-editor").count(),kept);assert.equal(await dialog.count(),kept);assert.equal(await f.page.locator(".workspace-loading").count(),0);await f.finish();
  pass(`${status} invalidates the editor and rejects an older successful workspace response`);
 }

 const signedOut=await fixture();signedOut.state.status=401;await signedOut.page.goto(`${origin}/envelopes/fixture-envelope`);await signedOut.page.getByLabel("Password",{exact:true}).waitFor();
 assert.equal(new URL(signedOut.page.url()).pathname,"/envelopes/fixture-envelope");assert.equal(await signedOut.page.getByRole("link",{name:"Sign in",exact:true}).count(),0);assert.equal(await signedOut.page.getByRole("button",{name:"Sign in",exact:true}).count(),1);await signedOut.finish();
 pass("a signed-out deep link shows the sign-in form at the same address");

 const roles=await fixture();await roles.start();roles.state.role="sender";await roles.page.evaluate(()=>window.dispatchEvent(new Event("focus")));await roles.page.locator(".user-block small").filter({hasText:"Sender"}).waitFor();assert.equal(await roles.page.getByRole("link",{name:"Create envelope",exact:true}).count(),1);
 const teamReads=roles.state.requests.filter(request=>request==="GET /api/team").length;await roles.page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:"Team",exact:true}).click();await roles.page.getByText("Only company administrators can manage the team.",{exact:true}).waitFor();assert.equal(roles.state.requests.filter(request=>request==="GET /api/team").length,teamReads);await roles.page.locator(".settings-link").click();await roles.page.locator(".contacts-panel").waitFor();assert.equal(await roles.page.getByRole("navigation",{name:"Settings navigation"}).getByRole("link").count(),2);await roles.page.locator(".contacts-panel").getByRole("button",{name:"Add contact",exact:true}).click();await roles.page.getByLabel("Contact name",{exact:true}).fill("Fictional previous company contact");
 roles.state.company="fixture-other-company";roles.state.user="fixture-other-user";roles.state.envelopes=[];await roles.page.evaluate(()=>window.dispatchEvent(new Event("focus")));await roles.page.waitForFunction(()=>document.querySelector(".app-sidebar [data-count-badge]")?.textContent==="0");await roles.page.getByLabel("Contact name",{exact:true}).waitFor({state:"detached"});await roles.page.locator(".contacts-panel").getByRole("button",{name:"Add contact",exact:true}).click();await roles.page.getByLabel("Contact name",{exact:true}).waitFor();assert.equal(await roles.page.getByLabel("Contact name",{exact:true}).inputValue(),"");assert.equal(await roles.page.locator(".workspace-loading").count(),0);await roles.finish();pass("fresh roles remove admin controls; identity/company changes discard prior page data");

 const failed=await fixture();failed.state.status=503;await failed.page.goto(`${origin}/envelopes`);await failed.page.getByRole("button",{name:"Check again",exact:true}).waitFor();
 assert.doesNotMatch(await failed.page.locator("body").innerText(),/Team workspace|Member|Your workspace\n|Email delivery is off/);assert.equal(await failed.page.locator("[data-count-badge]").count(),0);assert.equal(await failed.page.getByRole("link",{name:"Envelopes",exact:true}).first().getAttribute("aria-label"),"Envelopes");await failed.page.locator('[data-ui="user-menu"]').click();await failed.page.getByRole("menuitem",{name:"Sign out",exact:true}).waitFor();await failed.page.keyboard.press("Escape");
 failed.state.status=200;await failed.page.getByRole("button",{name:"Check again",exact:true}).click();await failed.waitReady();await failed.page.locator(".workspace-home").getByText("Northstar Studio",{exact:true}).waitFor();assert.equal(await failed.page.locator(".app-sidebar [data-count-badge]").textContent(),"1");await failed.finish();
 pass("a failed first request leaves out the workspace name, role and counts until they are known");

 const address=await fixture(),shared=address.page,opened=shared.locator(".envelope-drawer"),title=opened.locator("#envelope-title"),ask=shared.getByRole("alertdialog",{name:"Discard unsaved changes?"}),at=path=>shared.waitForURL(`${origin}${path}`);
 Object.assign(address.state.envelopes[0],{state:"sent",events:Array.from({length:8},(_,index)=>({id:`e${index}`,event:"viewed",actor:"Fixture",created_at:`2026-11-28T00:00:0${index}Z`,data:{}}))});await address.start();const reads=address.state.documents,name=opened.getByRole("heading",{name:"Fictional navigation agreement"});await shared.getByLabel("Search envelopes").fill("Fictional");await shared.locator(".document-link").click();await name.waitFor();await at("/envelopes?envelope=fixture-envelope");
 await shared.goBack();await opened.waitFor({state:"detached"});await at("/envelopes");assert.equal(await shared.getByLabel("Search envelopes").inputValue(),"Fictional");
 await shared.goForward();await name.waitFor();await opened.getByRole("tab",{name:"Activity",exact:true}).click();await at("/envelopes?envelope=fixture-envelope&tab=activity");assert.equal(address.state.documents,reads);
 await shared.reload();await opened.getByRole("table",{name:"Envelope activity"}).waitFor();await shared.waitForFunction(()=>document.activeElement?.id==="envelope-activity");assert.equal(await opened.getByRole("table",{name:"Envelope activity"}).getByRole("row").count(),9);
 await shared.evaluate(()=>history.replaceState(history.state,"","/envelopes?envelope=fixture-envelope"));address.state.envelopes[0].state="draft";await shared.reload();await title.waitFor();address.state.mutationStatus=503;await title.fill("Fictional unsaved address");
 for(let i=0;i<2;i++){await shared.evaluate(()=>history.back());await ask.waitFor();await ask.getByRole("button",{name:"Keep editing"}).click();await ask.waitFor({state:"detached"});await at("/envelopes?envelope=fixture-envelope");assert.equal(await title.inputValue(),"Fictional unsaved address");}
 await shared.evaluate(()=>history.back());await ask.getByRole("button",{name:"Discard changes"}).click();await opened.waitFor({state:"detached"});await at("/envelopes");
 await shared.goto(`${origin}/?envelope=fixture-envelope`);await title.waitFor();await opened.getByRole("button",{name:"Close",exact:true}).click();await opened.waitFor({state:"detached"});await at("/");
 await shared.getByRole("link",{name:"Create envelope",exact:true}).click();await at("/?envelope=new");await opened.evaluate(node=>{window.createDrawer=node;});await opened.locator("#pdf-upload").setInputFiles({name:"Fictional new draft.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4")});
 await at("/?envelope=fixture-draft");await opened.getByRole("button",{name:"Remove Fictional new draft.pdf"}).waitFor();assert.equal(await opened.evaluate(node=>window.createDrawer===node),true);
 await shared.goBack();await opened.waitFor({state:"detached"});await at("/");await address.finish();
 pass("an open envelope and its Activity tab have an address; reload and Forward restore them, Back closes and still asks before discarding");

 const kept=await fixture(),list=kept.page,search=list.getByLabel("Search envelopes"),chosen=list.getByRole("button",{name:/^Status: /}),more=list.getByRole("button",{name:/^Additional filters/});
 Object.assign(kept.state.envelopes[0],{state:"completed",folder:"Harbor Ltd",tags:["harbor"],recipients:[{id:"r1",name:"Avery Morgan",email:"avery@client.test",routing_order:1,status:"signed"}]});const addresses=[];list.on("request",request=>addresses.push(request.url(),request.headers()["next-url"]??"",decodeURIComponent(request.headers()["next-router-state-tree"]??"")));kept.state.envelopes.push({...structuredClone(kept.state.envelopes[0]),id:"fixture-draft",title:"Fictional other draft",state:"draft"});
 const showing=async()=>{await list.locator(".document-link").first().waitFor();assert.equal(await search.inputValue(),"Fictional");assert.equal(await chosen.innerText(),"Completed");assert.match(await more.getAttribute("aria-label"),/5 applied/);assert.equal(await list.locator(".document-link").count(),1);};
 const filtered="/envelopes?status=completed&from=2026-11-01&to=2026-11-30",entries=()=>list.evaluate(()=>history.length);
 await kept.start();const before=await entries();await search.focus();await list.keyboard.type("Fictional");assert.equal(await search.inputValue(),"Fictional");await chosen.click();await list.getByRole("menuitemcheckbox",{name:"Completed",exact:true}).click();await list.keyboard.press("Escape");
 await more.click();const from=list.getByLabel("Created from",{exact:true}),to=list.getByLabel("Created to",{exact:true});await from.fill("31 Feb 2026");await list.getByRole("button",{name:"Apply",exact:true}).click();assert.equal(await from.evaluate(node=>node.validationMessage),"Enter a date like Nov 27, 2026.");
 await from.fill("1 november 2026");await to.fill("2026-11-30");await to.blur();await list.getByLabel("Recipient",{exact:true}).fill("avery@client.test");for(const [name,value] of [["Folder","Harbor Ltd"],["Tag","harbor"]]){await list.getByRole("combobox",{name,exact:true}).click();await list.getByRole("option",{name:value,exact:true}).click();}assert.deepEqual([await from.inputValue(),await to.inputValue()],["Nov 1, 2026","Nov 30, 2026"]);await list.getByRole("button",{name:"Apply",exact:true}).click();
 await list.waitForURL(url=>url.pathname+url.search===filtered);assert.equal(await entries(),before);await showing();await list.reload();await showing();
 await list.locator(".document-link").click();const steps=list.locator(".envelope-drawer");await steps.locator("#envelope-now").waitFor();
 // An older address names a section that is now a dialog.
 await list.evaluate(()=>history.replaceState(history.state,"",`${location.href}&step=lifecycle`));await list.reload();const older=list.getByRole("dialog",{name:"Reminders and retention",exact:true});await older.waitFor();await list.keyboard.press("Escape");await older.waitFor({state:"detached"});await list.waitForURL(url=>!url.searchParams.has("step")&&url.searchParams.has("envelope"));await steps.getByRole("button",{name:"Close",exact:true}).click();await steps.waitFor({state:"detached"});await list.waitForURL(url=>url.pathname+url.search===filtered);await showing();
 const menu=list.getByRole("navigation",{name:"Main navigation"});await menu.getByRole("link",{name:"Team",exact:true}).click();await list.getByRole("heading",{name:"Team",exact:true}).waitFor();await list.goBack();await showing();
 await menu.getByRole("link",{name:/Envelopes/}).click();await list.waitForURL(url=>!url.search);await list.waitForFunction(()=>document.querySelectorAll(".document-link").length===2);assert.equal(await search.inputValue(),"");await list.goBack();await showing();
 // Nothing that can name a client reaches the address or the server.
 for(const address of [...addresses,list.url()])assert.ok(!/fictional|avery|client\.test|harbor/i.test(address),`a client in ${address}`);
 const other=await kept.context.newPage();await other.goto(list.url());await other.locator(".document-link").first().waitFor();assert.equal(await other.getByLabel("Search envelopes").inputValue(),"");assert.match(await other.getByRole("button",{name:/^Additional filters/}).getAttribute("aria-label"),/2 applied/);await other.close();
 pass("filters and the open step live in the address, search, recipient, folder and tag only in the history entry: reload, Back, Forward and Close bring both back");
 await list.goto(`${origin}/envelopes?search=Fictional&recipient=avery%40client.test&folder=Harbor+Ltd&tag=harbor&status=completed&from=2026-11-01&to=2026-11-30`);await list.waitForURL(url=>url.pathname+url.search===filtered);await showing();await list.reload();await showing();
 pass("an older link with a search, recipient, folder and tag still applies them and leaves a clean address");
 await menu.getByRole("link",{name:/Envelopes/}).click();await list.waitForURL(url=>!url.search);await search.fill("Fictional other");await list.waitForFunction(()=>document.querySelectorAll(".document-link").length===1);await list.reload();await list.locator(".document-link").first().waitFor();assert.equal(await search.inputValue(),"Fictional other");
 await menu.getByRole("link",{name:/Envelopes/}).click();await list.waitForFunction(()=>document.querySelectorAll(".document-link").length===2);assert.equal(await search.inputValue(),"");
 await search.fill("Fictional other");kept.state.user="fixture-second-user";await list.reload();await list.locator(".document-link").first().waitFor();assert.equal(await search.inputValue(),"");
 const folders=async()=>{await list.locator(".document-link").first().waitFor();return await more.getAttribute("aria-label");};
 await more.click();await list.getByRole("combobox",{name:"Folder",exact:true}).click();await list.getByRole("option",{name:"Harbor Ltd",exact:true}).click();await list.getByRole("button",{name:"Apply",exact:true}).click();assert.match(await folders(),/1 applied/);assert.equal(new URL(list.url()).search,"");await list.reload();assert.match(await folders(),/1 applied/);
 await menu.getByRole("link",{name:/Envelopes/}).click();await list.waitForFunction(()=>!/applied/.test(document.querySelector('[aria-label^="Additional filters"]').getAttribute("aria-label")));await kept.finish();
 pass("the page's own link clears what the address leaves out, and another person never gets it back");

 const counts=await fixture();Object.assign(counts.state.envelopes[0],{state:"completed"});counts.state.envelopes.push({...structuredClone(counts.state.envelopes[0]),id:"fixture-second",title:"Fictional second agreement"},{...structuredClone(counts.state.envelopes[0]),id:"fixture-archived",title:"Fictional archived agreement",archived_at:"2026-11-28T00:00:00Z"});
 const matches=async count=>{await counts.page.waitForFunction(value=>document.querySelector(".app-sidebar [data-count-badge]")?.textContent===value,String(count));assert.equal(await counts.page.locator(".document-link").count(),count);};
 await counts.start();await matches(2);await counts.page.locator('.document-link[href="/envelopes/fixture-second"]').click();const lifecycle=counts.page.locator(".envelope-drawer"),pick=async name=>{await lifecycle.getByRole("button",{name:"More for this envelope",exact:true}).click();await counts.page.getByRole("menuitem",{name,exact:true}).click();const asks=counts.page.getByRole("dialog",{name:`${name} this envelope?`,exact:true});if(name==="Delete")await asks.getByLabel("Reason",{exact:true}).fill("Fictional reason");await asks.getByRole("button",{name:name==="Delete"?"Delete envelope":name,exact:true}).click();await asks.waitFor({state:"detached"});};
 await pick("Archive");await lifecycle.getByText("Envelope archived.",{exact:true}).waitFor();await matches(1);
 await pick("Restore");await lifecycle.getByText(/^Envelope restored\./).waitFor();await matches(2);
 await pick("Delete");await lifecycle.getByText("Envelope deleted. The reason is recorded.",{exact:true}).waitFor();await matches(1);await counts.finish();
 pass("the sidebar count matches the active list after archiving, restoring and deleting");

 for(const width of [1440,390]){
  const f=await fixture({width}),{page,state}=f;Object.assign(state.envelopes[0],{state:"completed"});await f.start();await page.locator(".document-link").click();
  const drawer=page.locator(".envelope-drawer"),edit=drawer.getByRole("button",{name:"Change reminders and retention",exact:true}),dialog=page.getByRole("dialog",{name:"Reminders and retention",exact:true}),ask=page.getByRole("alertdialog",{name:"Discard unsaved changes?"});
  const days=dialog.getByLabel("Remind every … days",{exact:true}),keep=dialog.getByLabel("Retention days",{exact:true}),save=dialog.getByRole("button",{name:"Save",exact:true}),values=drawer.locator(".draft-summary>div").filter({hasText:"Retention"}).locator("dd");
  const closed=async()=>{await dialog.waitFor({state:"detached"});assert.equal(await drawer.isVisible(),true);assert.equal(await edit.evaluate(node=>node===document.activeElement),true);};
  await edit.waitFor();assert.deepEqual(await values.allInnerTexts(),["Not set. It stays in the active list until you archive it."]);assert.equal(await drawer.locator("#reminder-days,#retention-days").count(),0);
  await edit.click();await days.waitFor();assert.equal(await days.inputValue(),"3");assert.equal(await keep.inputValue(),"");assert.equal(await save.isDisabled(),true);
  assert.equal(await dialog.evaluate(node=>{const box=node.getBoundingClientRect();return box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight;}),true);
  await page.keyboard.press("Escape");await closed();
  // An Escape right behind the edit, before the page has drawn it, still asks.
  await edit.click();await days.evaluate(node=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(node,"1");node.dispatchEvent(new Event("input",{bubbles:true}));node.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));});
  await ask.getByRole("button",{name:"Keep editing"}).click();await ask.waitFor({state:"detached"});assert.equal(await days.inputValue(),"1");
  for(const leave of [()=>page.keyboard.press("Escape"),()=>dialog.getByRole("button",{name:"Cancel",exact:true}).click(),()=>page.evaluate(()=>history.back())]){await leave();await ask.waitFor();await ask.getByRole("button",{name:"Keep editing"}).click();await ask.waitFor({state:"detached"});assert.equal(await days.inputValue(),"1");}
  await page.keyboard.press("Escape");await ask.getByRole("button",{name:"Discard changes"}).click();await closed();assert.equal(state.schedules,undefined);
  await edit.click();assert.equal(await days.inputValue(),"3");await days.fill("31");await save.click();assert.equal(state.schedules,undefined);await days.fill("1");
  state.failSchedule=true;await save.click();await dialog.getByText("Fictional schedule failure.",{exact:true}).waitFor();assert.equal(await days.inputValue(),"1");
  state.failSchedule=false;await save.click();await closed();await drawer.getByText("Reminder and retention saved.",{exact:true}).waitFor();assert.deepEqual(await values.allInnerTexts(),["Not set. It stays in the active list until you archive it."]);
  await edit.click();await days.fill("0");await keep.fill("30");await save.click();await closed();const shown=await values.allInnerTexts();assert.equal(shown.length,1);assert.match(shown[0],/^Moves to the archived envelopes on \w{3} \d{1,2}, \d{4} at \d{1,2}:\d\d [AP]M UTC$/);
  // Only the changed setting is sent, so one edit never moves the other.
  assert.deepEqual(state.schedules.slice(-2).map(({envelopeId,...change})=>change),[{action:"schedule",reminderDays:1},{action:"schedule",reminderDays:0,retentionDays:30}]);
  await edit.click();assert.equal(await keep.inputValue(),"30");await page.evaluate(()=>history.back());await closed();await page.goBack();await drawer.waitFor({state:"detached"});await f.finish();
 }
 pass("reminder and retention show as text and change in a dialog that asks before discarding, keeps failed input and returns focus");

 const named=await fixture(),tab=named.page,says=name=>tab.waitForFunction(title=>document.title===title,`${name} · Neander E-Signatures`);
 const rowOf=id=>tab.locator(`.document-link[href="/envelopes/${id}"]`),mainMenu=tab.getByRole("navigation",{name:"Main navigation"}),record="Fictional navigation agreement";
 await named.start();await says("Envelopes");await mainMenu.getByRole("link",{name:"Team",exact:true}).click();await says("Team");await mainMenu.getByRole("link",{name:"Overview",exact:true}).click();await says("Overview");
 await mainMenu.getByRole("link",{name:/Envelopes/}).click();await says("Envelopes");await rowOf("fixture-envelope").click();await says(record);
 // The title keeps up with what is typed, and an open drawer never leaves its name behind.
 await tab.locator("#envelope-title").fill("Fictional harbour lease");await says("Fictional harbour lease");await tab.locator("#envelope-title").fill(record);await says(record);
 await tab.locator(".envelope-drawer").getByRole("button",{name:"Close",exact:true}).click();await says("Envelopes");await tab.goForward();await says(record);await tab.reload();await says(record);await tab.goBack();await says("Envelopes");
 await tab.locator(".settings-link").click();await says("Contacts");await tab.getByRole("navigation",{name:"Settings navigation"}).getByRole("link",{name:"Webhook endpoint",exact:true}).click();await says("Webhook endpoint");
 await tab.goto(`${origin}/envelopes/fixture-envelope`);await says(record);await mainMenu.getByRole("link",{name:"Team",exact:true}).click();await says("Team");
 await tab.goto(`${origin}/envelopes/new`);await says("New envelope");await tab.goto(`${origin}/envelopes/fixture-missing`);await says("Envelope unavailable");
 // The first answer of the server names no record, since it does not know yet who asks.
 assert.match(await (await fetch(`${origin}/envelopes/fixture-envelope`)).text(),/<title>Envelope details · Neander E-Signatures</);
 const wrong=await tab.goto(`${origin}/no/such/page`);assert.equal(wrong.status(),404);await says("Page not found");await tab.getByRole("heading",{name:"This page does not exist",exact:true}).waitFor();await tab.getByRole("link",{name:"Go to the overview",exact:true}).click();await says("Overview");
 named.state.status=401;await tab.goto(`${origin}/team`);await says("Sign in");assert.ok(named.state.blocked.every(call=>call==="GET /api/envelopes/fixture-missing"),named.state.blocked.join());assert.deepEqual(named.state.errors,[]);await named.context.close();
 pass("the browser tab names the page, the open envelope or the sign-in, through menus, drawers, Back, Forward and reload");

 const mobile=await fixture({width:390,reducedMotion:"reduce",role:"read-only"});await mobile.start();assert.equal(await mobile.page.getByRole("link",{name:"Create envelope",exact:true}).count(),0);await mobile.page.getByRole("button",{name:"Toggle menu",exact:true}).click();await mobile.page.locator(".mobile-open .settings-link").click();await mobile.page.getByRole("heading",{name:"Contacts",exact:true}).waitFor();await mobile.page.getByText("Saved contacts",{exact:true}).waitFor();assert.equal(await mobile.page.getByRole("navigation",{name:"Settings navigation"}).getByRole("link").count(),2);assert.equal(await mobile.page.getByRole("button",{name:"Add contact",exact:true}).count(),0);
 const mobileGate=gate();mobile.state.gates.set("/api/manage/templates",mobileGate);await mobile.page.getByRole("navigation",{name:"Settings navigation"}).getByRole("link",{name:"Reusable templates",exact:true}).click();await mobile.page.locator('.settings-content [data-slot="skeleton"]').first().waitFor();assert.equal(await mobile.page.locator('.settings-content [data-slot="skeleton"]').first().evaluate(node=>getComputedStyle(node,"::after").animationName),"none");assert.equal(await mobile.page.locator(".workspace-loading").count(),0);assert.equal(await mobile.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await mobile.page.screenshot({path:`${evidence}/mobile-reduced-motion.png`});mobileGate.release();mobile.state.gates.clear();await mobile.page.getByText("Fixture reusable agreement",{exact:true}).waitFor();await mobile.finish();
 pass("mobile navigation respects viewer access and reduced motion without horizontal overflow");
 console.log(JSON.stringify({checks:checks.length,evidence,origin}));
}catch(error){if(debug&&!debug.page.isClosed()){console.error(JSON.stringify({url:debug.page.url(),errors:debug.state.errors,blocked:debug.state.blocked,requests:debug.state.requests.slice(-15),body:(await debug.page.locator("body").innerText()).slice(-3000)}));await debug.page.screenshot({path:`${evidence}/failure.png`});}throw error;}finally{clearTimeout(deadline);await browser.close();}
}
if(process.argv[1]===fileURLToPath(import.meta.url))await runNavigationTests();
