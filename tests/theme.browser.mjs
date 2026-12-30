// Light and dark, against an already-running loopback preview with the fictional API fixtures.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { navigationFixture } from "./navigation.browser.mjs";

const origin=process.env.ACCORD_NAVIGATION_ORIGIN||"http://127.0.0.1:56327";
const browser=await chromium.launch({headless:true,...(process.platform==="darwin"?{executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}:{})});
const checks=[],pass=name=>{checks.push(name);console.log(`PASS ${name}`);};
const look=page=>page.evaluate(()=>{
 const canvas=new OffscreenCanvas(1,1).getContext("2d");canvas.fillStyle=getComputedStyle(document.body).backgroundColor;canvas.fillRect(0,0,1,1);
 return {dark:document.documentElement.classList.contains("dark"),scheme:getComputedStyle(document.documentElement).colorScheme,ground:canvas.getImageData(0,0,1,1).data[0],saved:localStorage.getItem("theme")};
});
const expectLook=async(page,mode,saved,place)=>{
 const seen=await look(page);
 assert.deepEqual({...seen,ground:seen.ground>127?"light":"dark"},{dark:mode==="dark",scheme:mode,ground:mode,saved},place);
};
try{
 for(const width of [1440,390]){
  const f=await navigationFixture(browser,origin,{width}),{page}=f,phone=width===390;
  const becomes=mode=>page.waitForFunction(dark=>document.documentElement.classList.contains("dark")===dark,mode==="dark");
  const panel=phone?page.getByRole("dialog",{name:"Workspace menu"}):page.locator("#desktop-workspace-navigation");
  const person=panel.getByRole("button",{name:"User menu for Alex Rivera Administrator"}),item=page.getByRole("menuitem",{name:/^(Dark|Light) theme$/});
  const openMenu=async()=>{if(phone&&!await panel.count())await page.getByRole("button",{name:"Toggle menu"}).click();await person.focus();await page.keyboard.press("Enter");await item.waitFor();};
  // Nothing is saved yet, so the page follows the computer, also while it is open.
  await page.emulateMedia({colorScheme:"light"});await f.start("/envelopes");await expectLook(page,"light",null,"a light computer");
  await page.emulateMedia({colorScheme:"dark"});await becomes("dark");await expectLook(page,"dark",null,"a dark computer");
  // A choice wins over the computer on every page, signed in or not. The user menu is the only place for it.
  for(const mode of ["dark","light"]){
   const label=mode==="dark"?"Dark theme":"Light theme",back=mode==="dark"?"Light theme":"Dark theme",against=mode==="dark"?"light":"dark";
   await page.emulateMedia({colorScheme:against});await becomes(against);
   assert.equal(await page.locator('[data-ui="theme-switch"]').count(),0,"no switch outside the menu");
   await openMenu();assert.equal(await item.innerText(),label);assert.equal(await page.locator("[data-account-email]").innerText(),"alex@accord.test");assert.equal(await person.locator('[data-ui="avatar"]').innerText(),"AR");
   assert.ok(await item.evaluate(node=>node.offsetHeight)>=(phone?44:36));
   await item.focus();await page.keyboard.press("Enter");await becomes(mode);
   await page.getByRole("menuitem",{name:back}).waitFor();await expectLook(page,mode,mode,`${label} chosen`);
   await page.keyboard.press("Escape");await item.waitFor({state:"detached"});
   assert.equal(await person.evaluate(node=>node===document.activeElement),true,"Escape closes only the user menu");
   await page.reload();await f.waitReady();await expectLook(page,mode,mode,`${label} after a reload`);
   for(const path of ["/login","/no-such-page"]){await page.goto(origin+path);await page.locator("h1").first().waitFor();await expectLook(page,mode,mode,path);if(path==="/login")assert.equal(await page.locator('[data-ui="user-menu"]').count(),0);}
   await page.evaluate(()=>localStorage.removeItem("theme"));await f.start("/envelopes");
  }
  // A choice made in another tab arrives here too.
  const other=await f.context.newPage();await other.goto(origin+"/login");await page.emulateMedia({colorScheme:"light"});await becomes("light");
  await other.evaluate(()=>localStorage.setItem("theme","dark"));await becomes("dark");await other.close();
  assert.deepEqual(f.state.errors,[]);await f.context.close();
  pass(`${width}px: the user menu switches light and dark by keyboard, and the choice is kept on every page and in other tabs`);
 }
 {
  // When the workspace cannot load, the row names nobody and the menu still switches.
  const f=await navigationFixture(browser,origin),{page}=f,row=page.locator('#desktop-workspace-navigation [data-ui="user-menu"]');
  f.state.status=503;await page.goto(origin+"/envelopes");await page.getByRole("heading",{name:"Your workspace couldn’t be opened",exact:true}).waitFor();
  assert.equal((await row.innerText()).trim(),"User menu");const size=await row.boundingBox();
  await row.click();await page.getByRole("menuitem",{name:"Dark theme"}).click();await page.waitForFunction(()=>document.documentElement.classList.contains("dark"));
  assert.equal(await page.locator("[data-account-email]").count(),0);await page.keyboard.press("Escape");
  f.state.status=200;await page.getByRole("button",{name:"Check again"}).click();await page.getByRole("button",{name:"User menu for Alex Rivera Administrator"}).waitFor();
  assert.deepEqual(await row.boundingBox(),size,"the row does not jump when the name arrives");await f.context.close();
 }
 pass("without the workspace the user row names nobody, keeps its size and still switches light and dark");
 // With every script file held back only the inline script can run, as at the first paint.
 for(const path of ["/envelopes","/login","/sign/fictional-token"]){
  const context=await browser.newContext({colorScheme:"light"}),page=await context.newPage();
  await context.addInitScript(()=>localStorage.setItem("theme","dark"));
  await context.route("**/*.js*",route=>route.abort());
  await page.goto(origin+path,{waitUntil:"domcontentloaded"});await page.waitForLoadState("load");
  await expectLook(page,"dark","dark",`${path} before the app starts`);await context.close();
 }
 pass("a saved dark choice is applied before the first paint, with no white flash");
 {
  const context=await browser.newContext({colorScheme:"dark"}),page=await context.newPage();
  await context.addInitScript(()=>{Object.defineProperty(window,"localStorage",{get(){throw new Error("Storage is off");}});});
  await page.goto(origin+"/login");await page.locator("h1").waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.classList.contains("dark")),true);await context.close();
 }
 pass("without browser storage the page still follows the computer");
 console.log(JSON.stringify({checks:checks.length,origin}));
}finally{await browser.close();}
