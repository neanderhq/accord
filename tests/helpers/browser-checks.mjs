// Runs browser checks on the fictional fixture, with made-up answers for its requests.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { PDFDocument } from "pdf-lib";
import { navigationFixture } from "../navigation.browser.mjs";

// Refuses where a browser does: beneath Next.js, which writes history too.
export async function refusing(page){await page.addInitScript(()=>{window.refusals=0;for(const kind of ["pushState","replaceState"]){const real=History.prototype[kind];History.prototype[kind]=function(...args){if(window.refuse){window.refusals++;throw new DOMException("Too many calls","SecurityError");}return real.apply(this,args);};}});}
export async function pdf(){const file=await PDFDocument.create();file.addPage([600,800]).drawText("Fictional agreement");return file.save({useObjectStreams:false});}
export function gate(){let release;const promise=new Promise(resolve=>{release=resolve;});return {promise,release};}

/** `only` runs the checks with these words in their name. `part` "1/2" runs every second one, so that parts can run at the same time. */
export async function browserChecks(origin,{only,part:share="1/1",install}={}){
const [part,parts]=share.split("/").map(Number);assert.ok(part>=1&&part<=parts,"use a part such as 1/2");
const browser=await chromium.launch({headless:true,...(process.platform==="darwin"?{executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}:{})});
const failed=[];let passed=0,seen=0;
async function check(name,run,options){
 if(only&&!name.includes(only)||(seen++%parts)!==part-1)return;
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
 if(install)await install(context);
 const back=()=>page.evaluate(()=>history.back());
 // Everything that could close a dialog must leave it alone until the answer arrives.
 async function staysOpen(dialog,{typing=false}={}){
  const address=page.url();
  await page.keyboard.press("Escape");await page.mouse.click(4,4);await back();await page.waitForTimeout(400);
  assert.equal(await dialog.count(),1,"the form closed while its save was running");assert.equal(page.url(),address);
  for(const name of ["Close","Cancel"])for(const button of await dialog.getByRole("button",{name,exact:true}).all())assert.equal(await button.isDisabled(),true,`${name} is available while saving`);
  if(!typing)for(const field of await dialog.locator("input:visible,textarea:visible,select:visible,[role=combobox]:visible").all())assert.equal(await field.isDisabled(),true,"a field can be edited while saving");
 }
 try{await run({...f,set,answers,sent,back,staysOpen});await f.finish();passed++;console.log(`PASS ${name}`);}
 catch(error){failed.push(name);console.log(`FAIL ${name}\n     ${error.message.split("\n").slice(0,12).join(" ").slice(0,700)}`);await context.close();}
}
return {check,async finish(){await browser.close();console.log(`${passed} passed, ${failed.length} failed`);if(failed.length)process.exitCode=1;}};
}
/** Reads the arguments of a suite: some words, or a part such as 1/2. */
export const choice=argument=>/^\d+\/\d+$/.test(argument??"")?{part:argument}:{only:argument};
