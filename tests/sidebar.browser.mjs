// Run against the existing preview; the shared navigation fixture blocks real
// API traffic and writes. No server, database, login or credentials are needed.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { navigationFixture } from "./navigation.browser.mjs";

const origin=process.env.ACCORD_NAVIGATION_ORIGIN||"http://127.0.0.1:56327";
const evidence=".next/sidebar-review";
await mkdir(evidence,{recursive:true});
const browser=await chromium.launch({headless:true,...(process.platform==="darwin"?{executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}:{})});
const deadline=setTimeout(()=>void browser.close(),180000),checks=[];
let current;
function pass(name){checks.push(name);console.log(`PASS ${name}`);}
const fixture=async options=>{current=await navigationFixture(browser,origin,options);return current;};
const sidebar=page=>page.locator('#desktop-workspace-navigation');
const toggle=page=>sidebar(page).locator('.sidebar-toggle');
async function settled(page,collapsed){
 await page.waitForFunction(collapsed=>{
  const side=document.querySelector('#desktop-workspace-navigation'),main=document.querySelector('.app-main');
  const width=collapsed?76:256;
  return side?.dataset.collapsed===String(collapsed)&&Math.abs(side.getBoundingClientRect().width-width)<.01&&Math.abs(main.getBoundingClientRect().left-width)<.01;
 },collapsed);
}
async function layout(page,collapsed){
 await settled(page,collapsed);
 const boxes=await page.evaluate(()=>{
  const rect=selector=>{const {x,width}=document.querySelector(selector).getBoundingClientRect();return {x,width};};
  return {side:rect('#desktop-workspace-navigation'),main:rect('.app-main'),content:rect('main'),viewport:innerWidth,scroll:document.documentElement.scrollWidth};
 });
 assert.equal(boxes.side.width,collapsed?76:256);assert.ok(Math.abs(boxes.main.width-(boxes.viewport-boxes.side.width))<1);
 assert.ok(boxes.content.width<=boxes.main.width);assert.ok(boxes.scroll<=boxes.viewport);
 return boxes;
}
async function hint(page,target,label,focus=false){
 await page.mouse.move(700,60);
 if(focus)await target.focus();else{await page.evaluate(()=>document.activeElement?.blur());await target.hover();}
 const content=page.locator('[data-slot="tooltip-content"]').filter({hasText:label}).first();await content.waitFor();
 assert.ok((await content.innerText()).includes(label));
 await page.keyboard.press('Escape');await page.mouse.move(700,60);await page.evaluate(()=>document.activeElement?.blur());await content.waitFor({state:'detached'});
}
async function noClippedControls(page){
 const side=sidebar(page);
 for(const target of [side.locator('.settings-link'),side.locator('[data-ui="user-menu"]')]){
  await target.scrollIntoViewIfNeeded();
  assert.equal(await target.evaluate(node=>{const r=node.getBoundingClientRect(),p=node.closest('aside').getBoundingClientRect();return r.left>=p.left&&r.right<=p.right&&r.top>=-.5&&r.bottom<=innerHeight+.5&&r.width>=30&&r.height>=30;}),true);
 }
}

try{
 const f=await fixture(),{page,state}=f;await f.start();await f.remember();
 const identity=await f.identity(),documents=state.documents,expanded=await layout(page,false);
 await page.screenshot({path:`${evidence}/expanded.png`});
 await hint(page,toggle(page),'Collapse sidebar',true);
 await toggle(page).click();const compact=await layout(page,true);
 assert.ok(Math.abs(compact.main.width-expanded.main.width-180)<.1);assert.ok(Math.abs(compact.content.width-expanded.content.width-180)<.1);
 assert.deepEqual(await sidebar(page).getByRole('navigation',{name:'Main navigation'}).getByRole('link').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),['Overview','Envelopes','Team']);
 assert.equal(await sidebar(page).getByRole('link',{name:/^Envelopes( \d+)?$/}).getAttribute('aria-current'),'page');
 await f.stable();assert.deepEqual(await f.identity(),identity);assert.equal(state.documents,documents);
 pass('expanded 256px and compact 76px widths resize main content together and keep shell, icon order and active state');

 await page.mouse.move(700,60);await toggle(page).evaluate(node=>node.blur());
 await page.waitForFunction(()=>+getComputedStyle(document.querySelector('.sidebar-toggle-mark')).opacity>.99);
 for(const focus of [false,true]){
  if(focus)await toggle(page).focus();else await toggle(page).hover();
  await page.waitForFunction(()=>+getComputedStyle(document.querySelector('.sidebar-expand-icon')).opacity>.99&&+getComputedStyle(document.querySelector('.sidebar-toggle-mark')).opacity<.01);
  assert.equal(await toggle(page).getAttribute('aria-expanded'),'false');await layout(page,true);
  await page.keyboard.press('Escape');await page.mouse.move(700,60);await toggle(page).evaluate(node=>node.blur());
  await page.waitForFunction(()=>+getComputedStyle(document.querySelector('.sidebar-toggle-mark')).opacity>.99);
 }
 await page.screenshot({path:`${evidence}/compact.png`});
 await toggle(page).hover();await page.screenshot({path:`${evidence}/logo-expand-hover.png`});
 await toggle(page).click();await layout(page,false);await toggle(page).click();await layout(page,true);
 pass('top logo mark crossfades to expand on hover and keyboard focus; only activation expands');

 for(const name of ['Overview','Envelopes','Team','Settings & integrations']){
  const link=sidebar(page).getByRole('link',{name,exact:true});assert.equal(await link.count(),1);
  await hint(page,link,name);await hint(page,link,name,true);
 }
 // The panel closed: one hint at a time while the pointer runs along the icons, and none is left when it leaves.
 await page.evaluate(()=>{window.most=0;const look=()=>{const now=[...document.querySelectorAll('[data-slot="tooltip-content"]')].filter(node=>node.checkVisibility()&&+getComputedStyle(node).opacity>.2).length;window.most=Math.max(window.most,now);window.look=requestAnimationFrame(look);};look();});
 const icons=await sidebar(page).locator('nav a,.settings-link').evaluateAll(all=>all.map(node=>{const at=node.getBoundingClientRect();return [at.x+at.width/2,at.y+at.height/2];}));
 await page.mouse.move(...icons[0]);await page.waitForTimeout(500);for(const icon of icons)await page.mouse.move(...icon,{steps:4});await page.waitForTimeout(500);await page.mouse.move(700,450,{steps:6});
 await page.waitForFunction(()=>!document.querySelector('[data-slot="tooltip-content"]'));assert.equal(await page.evaluate(()=>{cancelAnimationFrame(window.look);return window.most;}),1);
 assert.equal(await sidebar(page).locator('.email-setup-note').count(),0);assert.match(await page.locator('.app-main .email-setup-note').innerText(),/Email delivery is off/);
 const row=sidebar(page).locator('[data-ui="user-menu"]'),person=await row.locator('[data-account-name]').innerText();
 await hint(page,row,person);await hint(page,row,person,true);
 // Collapsed, the picture opens the same menu, beside the panel.
 await row.click();const entries=page.getByRole('menuitem');await entries.last().waitFor();assert.equal(await entries.last().innerText(),'Sign out');
 assert.ok((await page.getByRole('menu').boundingBox()).x>=76);await page.mouse.move(700,60);await page.waitForFunction(()=>getComputedStyle(document.querySelector('#desktop-workspace-navigation [data-ui="user-menu"]')).backgroundColor!=='rgba(0, 0, 0, 0)');await page.keyboard.press('Escape');await entries.first().waitFor({state:'detached'});
 assert.equal(await row.evaluate(node=>node===document.activeElement),true);await page.evaluate(()=>document.activeElement.blur());
 pass('every icon link has an accessible name and hover/focus tooltip; one hint shows at a time and email status stays discoverable');

 await toggle(page).focus();const tabNames=[];
 for(let i=0;i<6;i++){
  await page.keyboard.press('Tab');tabNames.push(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')||document.activeElement.dataset.ui));
 }
 assert.deepEqual(tabNames,['Overview','Envelopes','Team','Settings & integrations','user-menu','What to do while email is off']);
 assert.equal(await sidebar(page).locator('.workspace-home').getAttribute('tabindex'),'-1');
 await toggle(page).focus();await page.keyboard.press('Enter');await layout(page,false);assert.equal(await toggle(page).evaluate(node=>node===document.activeElement),true);
 await page.keyboard.press('Space');await layout(page,true);assert.equal(await toggle(page).evaluate(node=>node===document.activeElement),true);
 pass('Tab skips the hidden workspace link and reaches settings and the user menu; Enter and Space toggle without losing focus');

 await sidebar(page).getByRole('link',{name:'Team',exact:true}).click();await page.getByRole('heading',{name:'Team',exact:true}).waitFor();await layout(page,true);await f.stable();
 await sidebar(page).getByRole('link',{name:'Settings & integrations',exact:true}).click();await page.locator('.contacts-panel').waitFor();await layout(page,true);await f.stable();
 assert.equal(await sidebar(page).locator('.settings-link').getAttribute('aria-current'),'page');
 await page.goBack();await page.getByRole('heading',{name:'Team',exact:true}).waitFor();await layout(page,true);
 assert.equal((await f.identity()).sentinel,identity.sentinel);assert.equal(state.documents,documents);assert.equal((await f.identity()).logos,identity.logos);
 await page.reload();await page.getByText('Team members',{exact:true}).waitFor();await layout(page,true);
 assert.equal(await page.evaluate(()=>localStorage.getItem('accord:sidebar-collapsed')),'true');
 await toggle(page).click();await layout(page,false);await page.reload();await page.getByText('Team members',{exact:true}).waitFor();await layout(page,false);
 assert.equal(await page.evaluate(()=>localStorage.getItem('accord:sidebar-collapsed')),'false');
 await f.remember();
 pass('preference survives soft routes, settings redirect, browser back and hard refresh without soft-route logo spinners');

 const reversals=await page.evaluate(async()=>{
  const button=document.querySelector('.sidebar-toggle'),side=document.querySelector('#desktop-workspace-navigation'),main=document.querySelector('.app-main'),samples=[];
  let recording=true;
  function record(){if(!recording)return;const width=side.getBoundingClientRect().width;samples.push({width,left:main.getBoundingClientRect().left,overflow:document.documentElement.scrollWidth>innerWidth});requestAnimationFrame(record);}
  requestAnimationFrame(record);
  const pause=()=>new Promise(resolve=>setTimeout(resolve,110)),read=()=>side.getBoundingClientRect().width;
  button.click();await pause();const collapsing=read();button.click();const afterExpand=read();await pause();const expanding=read();
  button.click();const afterCollapse=read();await pause();const recollapsing=read();
  button.click();await new Promise(resolve=>setTimeout(resolve,500));recording=false;
  return {collapsing,afterExpand,expanding,afterCollapse,recollapsing,samples};
 });
 assert.ok(reversals.collapsing>76&&reversals.collapsing<256);assert.ok(Math.abs(reversals.afterExpand-reversals.collapsing)<1);
 assert.ok(reversals.expanding>reversals.collapsing);assert.ok(Math.abs(reversals.afterCollapse-reversals.expanding)<1);assert.ok(reversals.recollapsing<reversals.expanding);
 assert.ok(reversals.samples.length>10);for(const s of reversals.samples){assert.ok(Math.abs(s.width-s.left)<1);assert.equal(s.overflow,false);}
 await layout(page,false);await f.stable();
 assert.equal(await sidebar(page).evaluate(node=>getComputedStyle(node).transitionTimingFunction),'cubic-bezier(0.22, 0.61, 0.36, 1)');
 pass('rapid reversals continue from the current width; content follows each eased frame without overflow');

 await sidebar(page).getByRole('link',{name:/^Envelopes( \d+)?$/}).click();await f.waitReady();
 for(const width of [901,1024,1280,1440,1920]){
  await page.setViewportSize({width,height:800});await layout(page,false);await noClippedControls(page);
  // The longest status keeps its place and does not run into the date.
  assert.ok(await page.locator('.envelopes-card .status-stack').evaluateAll(all=>all.length&&all.every(node=>[...node.children].every(badge=>badge.scrollWidth<=badge.clientWidth+1&&badge.getBoundingClientRect().right<=node.closest('td').getBoundingClientRect().right+.5))),`the status fits its column at ${width}px`);
  await toggle(page).click();await layout(page,true);await noClippedControls(page);await toggle(page).click();await layout(page,false);
 }
 for(const height of [600,480]){
  await page.setViewportSize({width:1024,height});await noClippedControls(page);
  const guide=page.getByRole('link',{name:'What to do while email is off',exact:true});await guide.scrollIntoViewIfNeeded();assert.equal(await guide.isVisible(),true);
  await toggle(page).scrollIntoViewIfNeeded();await toggle(page).click();await layout(page,true);await noClippedControls(page);await toggle(page).scrollIntoViewIfNeeded();await toggle(page).click();await layout(page,false);
 }
 pass('desktop/tablet widths 901–1920px and short viewports keep settings, setup and the user menu reachable without horizontal overflow');

 await toggle(page).scrollIntoViewIfNeeded();await toggle(page).click();await layout(page,true);
 for(const width of [900,768,390]){
  await page.setViewportSize({width,height:800});
  assert.equal(await sidebar(page).isVisible(),false);assert.equal(await page.locator('.app-main').evaluate(node=>node.getBoundingClientRect().left),0);
  await page.getByRole('button',{name:'Toggle menu',exact:true}).click();const menu=page.getByRole('dialog',{name:'Workspace menu'});
  await menu.waitFor();assert.equal(await menu.evaluate(node=>node===document.activeElement),true,'the menu itself has focus, not an entry');assert.equal(await menu.locator('aside').getAttribute('data-collapsed'),'false');assert.equal(await menu.locator('.sidebar-toggle').count(),0);
  for(const name of ['Northstar Studio overview','Overview','Envelopes','Team','Settings & integrations'])assert.equal(await menu.getByRole('link',name==='Envelopes'?{name:/^Envelopes \d+$/}:{name,exact:true}).isVisible(),true);
  // The workspace is on top, the person below, and the product signs the panel.
  const tops=await menu.evaluate(node=>['.workspace-home','.user-block','.sidebar-product'].map(part=>node.querySelector(part).getBoundingClientRect().top));assert.deepEqual([...tops].sort((a,b)=>a-b),tops);
  assert.equal(await menu.locator('.workspace-home').innerText(),'N\nNorthstar Studio');assert.equal(await menu.locator('.sidebar-product').innerText(),'Neander E-Signatures');
  // Nothing stands beside the person, whose menu is as wide as the row and ends with Sign out.
  assert.equal(await menu.locator('.user-block button').count(),1);const row=menu.locator('[data-ui="user-menu"]'),wide=(await row.boundingBox()).width;await row.click();const last=page.getByRole('menuitem').last();await last.waitFor();
  assert.equal(await last.innerText(),'Sign out');assert.ok(await last.evaluate(node=>node.offsetHeight)>=(width<720?44:36));assert.ok(Math.abs(await page.getByRole('menu').evaluate(node=>node.offsetWidth)-wide)<1);
  await page.keyboard.press('Escape');await last.waitFor({state:'detached'});assert.equal(await menu.isVisible(),true,'Escape closes the user menu first');
  // So does a press beside the panel. The second one closes the panel.
  await row.click();await last.waitFor();await page.waitForTimeout(250);await page.mouse.click(width-20,400);await last.waitFor({state:'detached'});await page.waitForTimeout(300);assert.equal(await menu.isVisible(),true,'the first press closes only the user menu');
  await page.mouse.click(width-20,400);await menu.waitFor({state:'hidden'});await page.getByRole('button',{name:'Toggle menu',exact:true}).click();await menu.waitFor();
  assert.equal(await menu.locator('.sidebar-label').first().evaluate(node=>+getComputedStyle(node).opacity),1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await menu.getByRole('link',{name:'Team',exact:true}).click();await menu.waitFor({state:'hidden'});await page.getByRole('heading',{name:'Team',exact:true}).waitFor();
 }
 await page.getByRole('button',{name:'Toggle menu',exact:true}).click();
 const reopenedMenu=page.getByRole('dialog',{name:'Workspace menu'});await reopenedMenu.getByRole('link',{name:'Northstar Studio overview',exact:true}).focus();
 await reopenedMenu.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 await page.keyboard.press('Escape');await reopenedMenu.waitFor({state:'hidden'});
 // A phone shows the page and its parent on one line; wider screens show every step.
 for(const [path,width,steps] of [['/settings/templates',390,'Settings/Reusable templates'],['/settings/templates',320,'Settings/Reusable templates'],['/settings/templates',768,'Workspace/Settings/Reusable templates'],['/team',390,'Workspace/Team']]){
  await page.setViewportSize({width,height:800});await f.start(path);const trail=page.locator('.breadcrumb');await trail.waitFor();
  const seen=await trail.evaluate(node=>({text:node.innerText.replace(/\s*\/\s*/g,'/').trim(),height:node.getBoundingClientRect().height,wide:document.documentElement.scrollWidth>innerWidth}));
  assert.equal(seen.text,steps);assert.ok(seen.height<=24,'the breadcrumb stays on one line');assert.equal(seen.wide,false);
 }
 await page.setViewportSize({width:1440,height:960});await f.start('/team');await page.locator('.app-layout[data-sidebar-ready="true"]').waitFor();await layout(page,true);
 assert.equal(await page.evaluate(()=>localStorage.getItem('accord:sidebar-collapsed')),'true');
 pass('mobile menu stays fully labeled at 390/768/900px, closes on navigation/Escape, and preserves the desktop preference');
 await f.finish();

 const reduced=await fixture({reducedMotion:'reduce',role:'read-only'});await reduced.start();await toggle(reduced.page).click();await layout(reduced.page,true);
 for(const selector of ['#desktop-workspace-navigation','.app-main','.sidebar-label','.sidebar-toggle-mark','.sidebar-expand-icon']){
  assert.equal(await reduced.page.locator(selector).first().evaluate(node=>getComputedStyle(node).transitionDuration),'0s');
 }
 await reduced.page.keyboard.press('Shift');await toggle(reduced.page).focus();assert.equal(await reduced.page.locator('.sidebar-expand-icon').evaluate(node=>getComputedStyle(node).opacity),'1');
 assert.match(await reduced.page.locator('.app-main .email-setup-note').innerText(),/An administrator can see how to turn it on\./);
 assert.equal(await reduced.page.getByRole('link',{name:'What to do while email is off',exact:true}).count(),0);
 await reduced.page.screenshot({path:`${evidence}/reduced-motion.png`});await reduced.finish();
 pass('reduced motion removes resize/crossfade animation while preserving focus, status discovery and viewer restrictions');

 const tint=await fixture(),blue=[239,246,255,255],grey=[245,245,245,255];await tint.start();
 // Browsers may write the same colour as rgb() or oklch(), so compare the painted pixel.
 const painted=node=>node.evaluate(el=>{const paint=new OffscreenCanvas(1,1).getContext('2d');paint.fillStyle=getComputedStyle(el).backgroundColor;paint.fillRect(0,0,1,1);return [...paint.getImageData(0,0,1,1).data];});
 // The highlight sits exactly on the current item, which stays clear above it. Hovering another item is grey.
 async function highlighted(track,mark,name,other){
  const link=track.getByRole('link',{name,exact:true}).first(),next=track.getByRole('link',{name:other,exact:true});
  await tint.page.waitForFunction(([mark,link])=>{const a=mark.getBoundingClientRect(),b=link.getBoundingClientRect();return b.width>0&&['x','y','width','height'].every(key=>Math.abs(a[key]-b[key])<1);},[await track.locator(mark).elementHandle(),await link.elementHandle()]);
  // In a menu that just opened, the item’s own blue still fades out over the same blue.
  await tint.page.waitForFunction(link=>link.closest('[data-slide-ready]')&&!link.getAnimations().length,await link.elementHandle());
  assert.deepEqual(await painted(track.locator(mark)),blue);assert.deepEqual(await painted(link),[0,0,0,0]);
  await next.hover();await tint.page.waitForTimeout(300);assert.deepEqual(await painted(next),grey);
 }
 // A real click hovers first. No frame may paint the clicked item once it is current.
 async function glides(link){
  await link.hover();await tint.page.waitForTimeout(300);
  await link.evaluate(el=>{window.glide=new Promise(done=>{const frames=[],start=performance.now();const read=()=>{if(el.getAttribute('aria-current')==='page')frames.push(getComputedStyle(el).backgroundColor);if(performance.now()-start<1500)requestAnimationFrame(read);else done(frames);};requestAnimationFrame(read);});});
  await link.click();const frames=await tint.page.evaluate(()=>window.glide);assert.ok(frames.length>10);assert.deepEqual([...new Set(frames)],['rgba(0, 0, 0, 0)']);
 }
 const side=sidebar(tint.page);
 for(const collapsed of [false,true]){
  if(collapsed){await toggle(tint.page).click();await layout(tint.page,true);}
  await highlighted(side,'.nav-mark',/^Envelopes/,'Team');await glides(side.getByRole('link',{name:'Team',exact:true}));await highlighted(side,'.nav-mark','Team','Overview');
  await side.getByRole('link',{name:/^Envelopes/}).click();await tint.waitReady();
 }
 await side.getByRole('link',{name:'Settings & integrations',exact:true}).click();await tint.page.locator('.contacts-panel').waitFor();await highlighted(side,'.nav-mark','Settings & integrations','Team');
 const list=tint.page.locator('.settings-nav');
 // Each section has its own icon, and no name is cut off or broken, also in the columns of a phone. The narrowest one may use two lines.
 for(const width of [1440,1000,390,320]){
  await tint.page.setViewportSize({width,height:844});const looks=await list.getByRole('link').evaluateAll(all=>all.map(link=>({icon:link.querySelector('svg')?.getBoundingClientRect().width,drawn:link.querySelector('svg')?.innerHTML,fits:link.scrollWidth<=link.clientWidth+1,lines:Math.round(link.querySelector('span').offsetHeight/21)})));
  assert.equal(new Set(looks.map(look=>look.drawn)).size,looks.length,'no icon twice');for(const look of looks)assert.deepEqual([look.icon,look.fits,look.lines<=(width<360?2:1)],[16,true,true],`${width}px: ${JSON.stringify(look)}`);
 }
 // Beside the side panel the section menu stands above the page until a table has room next to it.
 for(const width of [901,1100,1101,1200]){
  await tint.page.setViewportSize({width,height:844});const menu=await list.boundingBox(),content=await tint.page.locator('.contacts-panel').boundingBox();
  assert.equal(content.y>=menu.y+menu.height,width<=1100,`${width}px: the menu stands ${width<=1100?'above':'beside'} the page`);
  assert.deepEqual(await tint.page.locator('.content-area [data-slot=table-container]').evaluateAll(all=>all.filter(box=>box.scrollWidth>box.clientWidth+1).length),0,`${width}px: no column is cut off`);
 }
 await tint.page.setViewportSize({width:1440,height:900});await highlighted(list,'.settings-nav-mark','Contacts','Branding');await glides(list.getByRole('link',{name:'Branding',exact:true}));await highlighted(list,'.settings-nav-mark','Branding','Contacts');
 for(const width of [900,390]){
  await tint.page.setViewportSize({width,height:844});await highlighted(list,'.settings-nav-mark','Branding','Contacts');
  await tint.page.getByRole('button',{name:'Toggle menu',exact:true}).click();const menu=tint.page.getByRole('dialog',{name:'Workspace menu'});await menu.waitFor();await highlighted(menu.locator('aside'),'.nav-mark','Settings & integrations','Team');
  await tint.page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});
 }
 await tint.page.goto(`${origin}/team`);await tint.page.locator('.team-table').waitFor();
 for(const width of [1440,390]){
  await tint.page.setViewportSize({width,height:900});
  const edges=await tint.page.evaluate(()=>{const box=selector=>document.querySelector(selector).getBoundingClientRect(),bar=box('.team-toolbar');return {above:bar.top-box('.team-section').top,below:box('.team-table').top-bar.bottom};});
  assert.ok(edges.above<=1&&Math.abs(edges.below)<1,`blank strip on Team at ${width}px: ${JSON.stringify(edges)}`);
 }
 await tint.finish();
 pass('the Team title bar fills the top of its card and the table starts right at its line');
 pass('the current page is muted blue in the open and collapsed side panel, phone menu and settings list; hover stays grey and never covers the gliding highlight');

 const disabled=await fixture();await disabled.context.addInitScript(()=>{
  for(const method of ['getItem','setItem']){const original=Storage.prototype[method];Storage.prototype[method]=function(key,...args){if(key==='accord:sidebar-collapsed')throw new DOMException('Fictional storage disabled','SecurityError');return original.call(this,key,...args);};}
 });
 await disabled.start();await layout(disabled.page,false);await toggle(disabled.page).click();await layout(disabled.page,true);
 await sidebar(disabled.page).getByRole('link',{name:'Team',exact:true}).click();await disabled.page.getByRole('heading',{name:'Team',exact:true}).waitFor();await layout(disabled.page,true);await disabled.finish();
 pass('blocked local storage safely falls back to in-memory state across soft navigation');
 console.log(JSON.stringify({checks:checks.length,evidence,origin}));
}catch(error){if(current&&!current.page.isClosed()){console.error(JSON.stringify({url:current.page.url(),errors:current.state.errors,blocked:current.state.blocked}));await current.page.screenshot({path:`${evidence}/failure.png`});}throw error;}finally{clearTimeout(deadline);await browser.close();}
