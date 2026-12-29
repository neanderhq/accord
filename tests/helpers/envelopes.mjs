// A small envelope server inside the browser: fictional envelopes, no database, and no other request gets through.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { degrees,PDFDocument } from "pdf-lib";

export const wait=async(fn,message)=>{for(let i=0;i<120;i++){if(await fn())return;await new Promise(resolve=>setTimeout(resolve,50));}throw new Error(message);};
export function gate(){let release;const promise=new Promise(resolve=>{release=resolve;});return {promise,release};}
const page=(rotation=0,width=612,height=792)=>({x:0,y:0,width,height,rotation});
async function paper(geometry){const file=await PDFDocument.create();for(const {width,height,rotation} of geometry)file.addPage([width,height]).setRotation(degrees(rotation));return Buffer.from(await file.save());}
export const bytes=await paper([page(),page()]);
export const upload=(name,buffer=bytes,mimeType="application/pdf")=>({name,mimeType,buffer});

const owner="fixture-owner";
export const file=(name,geometry=[page(),page()])=>({id:randomUUID(),name,size:bytes.length,sha256:"0".repeat(64),geometry});
export const person=(name,order=1,values={})=>({id:randomUUID(),name,email:`${name.split(" ")[0].toLowerCase()}@client.test`,routing_order:order,status:"pending",...values});
export const signature=(envelope,at=0,values={})=>({id:randomUUID(),documentId:envelope.documents[0].id,recipientId:envelope.recipients[at].id,type:"signature",page:0,x:60,y:500-at*80,width:180,height:40,required:true,...values});
export function envelope(title,values={}){
 const made={id:randomUUID(),owner_id:owner,owner_name:"Alex Rivera",title,state:"draft",version:1,routing:"parallel",folder:"",tags:[],note:"",copies:[],created_at:"2026-11-27T00:00:00Z",documents:[file("Fixture agreement.pdf")],recipients:[person("Avery Morgan")],fields:[],events:[{id:"fixture-event",event:"envelope_created",actor:"Alex Rivera",created_at:"2026-11-27T00:15:00Z",data:{}}],outputs:[],deliveries:[],...values};
 if(!values.fields)made.fields=[signature(made)];
 return made;
}
export {page as paperPage};

/** Nothing sticks out of its card or the window. A shortened name keeps its full text at hand. */
export const fits=async(page,where)=>assert.deepEqual(await page.evaluate(()=>{
 const wrong=[],top=[...document.querySelectorAll("[role=dialog],[role=alertdialog]")].at(-1)??document.body;
 for(const el of top.querySelectorAll("*")){
  const box=el.getBoundingClientRect(),css=getComputedStyle(el);if(box.width<2||box.height<2||css.visibility==="hidden"||el.closest(".sr-only,svg,.place-layer,canvas")||el.closest("thead")?.getBoundingClientRect().width<2)continue;
  const scroller=el.parentElement.closest(".place-jump,.place-people");if(!scroller&&(box.right>innerWidth+1||box.left<-1))wrong.push(`${el.tagName}.${String(el.className).split(" ").slice(-2).join(" ")} leaves the window`);
  const card=el.parentElement.closest("li,button,section,dd,h2,p,[data-slot=card]")?.getBoundingClientRect();if(card&&box.right>card.right+1&&!scroller)wrong.push(`${el.tagName}.${String(el.className).split(" ").slice(-2).join(" ")} leaves its card`);
  const says=[...el.childNodes].some(node=>node.nodeType===3&&node.textContent.trim());
  // Buttons drawn as links have a larger press area around them, which counts as their content.
  if(says&&!el.matches("[data-variant=link]")&&el.scrollWidth>el.clientWidth+1&&css.display!=="inline"&&!["auto","scroll"].includes(css.overflowX)&&!el.matches("input,textarea")){
   if(css.textOverflow!=="ellipsis")wrong.push(`${el.tagName}.${String(el.className).split(" ").slice(-2).join(" ")} is cut off or spills over: ${el.textContent.slice(0,40)}`);
   else if(!el.closest("[title]"))wrong.push(`${el.tagName}.${String(el.className).split(" ").slice(-2).join(" ")} is shortened without its full name`);
  }
  if(says&&css.webkitLineClamp!=="none"&&el.scrollHeight>el.clientHeight+1&&!el.closest("[title]"))wrong.push(`${el.tagName} is shortened without its full name`);
 }
 return [...new Set(wrong)];
}),[],where);

/** A press on the eye, the padding, the size line or the picture opens the document, and nothing else does. Closing gives the focus back to the one control. */
export async function opensAnywhere(page,card,name,title=name){
 const window=page.getByRole("dialog",{name:title,exact:true}),open=card.getByRole("button",{name:`View ${name}`,exact:true});
 assert.equal(await card.getByRole("button",{name:/^(View|Move|Open) /}).count(),1,"more than one control for the same document");assert.equal(await card.locator("button button,button [role=button]").count(),0,"a button in a button");
 await card.scrollIntoViewIfNeeded();
 for(const spot of ["eye","padding","size line","middle"]){
  const box=await card.boundingBox(),inside=async what=>{const {x,y,width,height}=await what.boundingBox();return [x+width/2,y+height/2];};
  const at=spot==="eye"?await inside(card.locator(".lucide-eye")):spot==="size line"?await inside(card.locator("small")):spot==="padding"?[box.x+4,box.y+box.height-5]:[box.x+box.width/2,box.y+box.height/2];
  await page.mouse.click(...at);await window.waitFor({timeout:3000}).catch(()=>{throw new Error(`a press on the ${spot} of ${name} does not open it`);});
  await page.keyboard.press("Escape");await window.waitFor({state:"detached"});await wait(()=>open.evaluate(node=>node===document.activeElement),`${spot}: the focus does not come back`);
  assert.equal(await page.evaluate(([x,y])=>getComputedStyle(document.elementFromPoint(x,y)).cursor,at),"pointer",`${spot}: no hand`);
 }
}

/** `only` runs the checks with these words in their name. `part` "1/2" runs every second one, so that parts can run at the same time. */
export async function envelopeChecks(origin,{only,part:share="1/1"}={}){
 assert.ok(["127.0.0.1","localhost","[::1]"].includes(new URL(origin).hostname),"Use a loopback preview");
 const [part,parts]=share.split("/").map(Number);assert.ok(part>=1&&part<=parts,"use a part such as 1/2");
 const browser=await chromium.launch({headless:true,...(process.platform==="darwin"?{executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}:{})});
 const failed=[];let passed=0,seen=0;
 async function open({role="admin",width=1440,height=960,touch=false,dark=false,email=false,list=[envelope("Fixture existing agreement",{folder:"Fixture folder",tags:["fixture"]})]}={}){
  const context=await browser.newContext({viewport:{width,height},serviceWorkers:"block",hasTouch:touch,...(dark?{colorScheme:"dark"}:{})}),envelopes=new Map(list.map(one=>[one.id,one]));
  // `answers` replaces an answer by "METHOD action": a function, "offline", or an object with status and body. `lost` saves the change and then drops the answer.
  const state={role,created:0,saves:0,uploads:0,uploadTypes:[],sends:0,reads:0,calls:[],patches:[],sent:[],answers:new Map(),lost:new Set(),hold:null,contacts:[],allow:[],blocked:[],errors:[]};
  const json=(route,value,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(value)});
  await context.route("**/*",async route=>{
   const request=route.request(),url=new URL(request.url()),method=request.method(),write=!["GET","HEAD"].includes(method);
   if(url.origin!==origin){if(write)state.blocked.push(`${method} external`);return route.abort();}
   if(!url.pathname.startsWith("/api/")){if(write){state.blocked.push(`${method} ${url.pathname}`);return route.abort();}return route.continue();}
   const match=url.pathname.match(/^\/api\/envelopes\/([^/]+)(?:\/(.+))?$/),e=match&&envelopes.get(match[1]),action=match?match[2]??"envelope":url.pathname.replace("/api/",""),key=`${method} ${action}`;
   if(write||action==="envelope")state.calls.push(key);
   if(write&&state.hold)await state.hold.promise;
   const instead=state.answers.get(key),answer=typeof instead==="function"?instead(request):instead;
   if(answer==="offline")return route.abort("internetdisconnected");
   if(answer)return json(route,answer.body??{},answer.status??200);
   const reply=value=>state.lost.delete(key)?route.abort("connectionreset"):json(route,value);
   const add=to=>{const name=decodeURIComponent(request.headers()["x-file-name"]);state.uploads++;state.uploadTypes.push(request.headers()["content-type"]);to.documents.push({...file(name)});return to;};
   if(key==="GET workspace"){state.reads++;return json(route,{company:{id:"fixture-company",name:"Northstar Studio"},role:state.role,userId:owner,user:{name:"Alex Rivera",email:"alex@accord.test"},verificationOnly:!email,developmentLinks:true,envelopes:[...envelopes.values()].filter(one=>!one.lifecycle?.deleted_at).map(one=>({...one,document_count:one.documents.length}))});}
   if(key==="GET manage/contacts")return json(route,state.contacts);
   if(key==="GET manage/colleagues")return json(route,[{id:"fixture-colleague",name:"Jordan Lee",email:"jordan@client.test",role:"sender"}]);
   if(key==="POST envelopes"){
    state.created++;const typed=request.headers()["content-type"]==="application/json",made=envelope("Untitled",{documents:[],recipients:[],fields:[],events:[]});
    if(typed)made.title=request.postDataJSON().title;else{add(made);made.title=made.documents[0].name.replace(/\.(pdf|docx)$/i,"");}
    envelopes.set(made.id,made);return reply(made);
   }
   if(key==="POST manage/copy-signing-link"){const {recipientId}=request.postDataJSON();return json(route,{url:`${origin}/sign/fixture-${recipientId}`});}
   if(key==="POST manage/lifecycle"){const {envelopeId,action:what}=request.postDataJSON(),target=envelopes.get(envelopeId);if(what==="delete")target.lifecycle={...target.lifecycle,deleted_at:"2026-11-28T00:00:00Z"};return json(route,{});}
   if(e){
    if(key==="GET envelope")return json(route,e);
    if(key==="GET shares")return json(route,[]);
    if(key==="GET documents"){const shown=e.documents.find(one=>one.id===url.searchParams.get("file"));return route.fulfill({contentType:"application/pdf",body:shown?await paper(shown.geometry):bytes});}
    if(key==="GET completion-copy")return json(route,{version:e.version,copies:(e.copies??[]).map(copy=>({...copy,has:null,state:"waiting",expiresAt:null,delivery:null}))});
    const fresh=version=>version===e.version;
    if(key==="POST documents"){if(!fresh(Number(request.headers()["x-envelope-version"])))return json(route,{error:"This envelope changed.",code:"VERSION_CONFLICT"},409);add(e);e.version++;return reply(e);}
    const body=write?request.postDataJSON():{};
    if(write&&!fresh(body.version))return json(route,{error:"This envelope changed in another tab.",code:"VERSION_CONFLICT"},409);
    if(key==="POST remove-document"){e.documents=e.documents.filter(one=>one.id!==body.documentId);e.fields=e.fields.filter(field=>field.documentId!==body.documentId);e.version++;return reply(e);}
    if(key==="PATCH envelope"){
     state.saves++;state.patches.push(body);const {version:_,documentOrder,reminderDays,recipients,...rest}=body;
     Object.assign(e,rest,{version:e.version+1,lifecycle:{...e.lifecycle,reminder_days:reminderDays},recipients:recipients.map(r=>({id:r.id,name:r.name,email:r.email,routing_order:r.order,status:"pending",has_access_code:r.accessCode===null?false:!!r.accessCode||!!e.recipients.find(old=>old.id===r.id)?.has_access_code}))});
     if(documentOrder)e.documents=documentOrder.map(id=>e.documents.find(one=>one.id===id));
     return reply(e);
    }
    if(key==="POST send"){assert.equal(body.confirmed,true);state.sends++;state.sent.push(body);e.state="sent";e.version++;return reply({state:"sent"});}
   }
   state.blocked.push(key);return json(route,{error:"Non-fixture API request blocked."},403);
  });
  const page=await context.newPage();page.setDefaultTimeout(8000);page.on("pageerror",error=>state.errors.push(error.message));
  const drawer=page.locator(".envelope-drawer");
  const settled=()=>drawer.evaluate(async el=>{await Promise.all(el.getAnimations({subtree:true}).map(one=>one.finished.catch(()=>{})));});
  const start=async()=>{await page.goto(`${origin}/envelopes`);await page.getByRole("heading",{name:"Envelopes",exact:true}).waitFor();if(list.length)await page.locator(".document-link").first().waitFor();};
  const show=async title=>{await start();await page.locator(".document-link").filter({hasText:title??list[0].title}).first().click();await drawer.locator(".draft-editor[aria-busy]").waitFor();await settled();return drawer;};
  const create=async()=>{await start();await page.getByRole("link",{name:"Create envelope",exact:true}).click();await drawer.locator("[data-draft]").waitFor();await settled();return drawer;};
  const finish=async()=>{assert.deepEqual(state.blocked,[]);assert.deepEqual(state.errors,[]);await context.close();};
  return {context,page,state,envelopes,list,drawer,settled,start,show,create,finish};
 }
 async function check(name,run,options){
  if(only&&!name.includes(only)||(seen++%parts)!==part-1)return;
  const f=await open(typeof options==="function"?options():options);
  try{await run(f);await f.finish();passed++;console.log(`PASS ${name}`);}
  catch(error){failed.push(name);const at=error.stack?.match(/\.browser\.mjs:\d+/)?.[0]??"";console.log(`FAIL ${name}\n     ${at} ${error.message.split("\n").slice(0,12).join(" ").slice(0,700)}`);if(process.env.SHOT_ON_FAILURE)await f.page.screenshot({path:`${process.env.SHOT_ON_FAILURE}/${failed.length}-${part}.png`}).catch(()=>{});await f.context.close();}
 }
 return {check,open,async finish(){await browser.close();console.log(`${passed} passed, ${failed.length} failed`);if(failed.length)process.exitCode=1;}};
}
